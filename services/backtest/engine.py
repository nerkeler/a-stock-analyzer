"""回测引擎 — 核心运行逻辑"""
from typing import List, Dict, Any, Optional, Tuple
from datetime import datetime, date
import json
import math
import logging

logger = logging.getLogger(__name__)

import numpy as np

from services.db import get_conn
from .indicators import calc_all_indicators, indicators_to_dict
from .persistence import load_stock_data, sync_stock_klines, _save_trade, _save_result
from services.sina_kline import make_sina_code as _normalize_code

def _board_limit_pct(code: str) -> float:
    """根据股票代码判断板块涨跌停幅度。"""
    # 科创板(688)、创业板(300): 20%
    if code.startswith(("300", "688")):
        return 0.20
    # ST/*ST: 5%（通过代码特征快速判断，不查名称）
    c = code.lower()
    if "st" in c or "*st" in c or "s*st" in c:
        return 0.05
    # 主板(含中小板 002): 10%
    return 0.10


def _is_limit_up(code: str, prev_close: float, close: float) -> bool:
    """判断是否涨停。"""
    if prev_close <= 0:
        return False
    chg = close / prev_close - 1
    return chg >= _board_limit_pct(code) - 1e-9


def _is_limit_down(code: str, prev_close: float, close: float) -> bool:
    """判断是否跌停。"""
    if prev_close <= 0:
        return False
    chg = close / prev_close - 1
    return chg <= -(_board_limit_pct(code)) + 1e-9


def _check_golden_cross(dif_prev: float, dif_curr: float,
                        dea_prev: float, dea_curr: float) -> bool:
    """MACD 金叉：DIF 从负转正 或 DIF 从下上穿 DEA."""
    # DIF 上穿 DEA 且 DIF >= 0 或 DIF 本身从负变正
    crossed_up = dif_prev < dea_prev and dif_curr >= dea_curr
    dif_turn_positive = dif_prev < 0 and dif_curr >= 0
    return crossed_up or dif_turn_positive


def _check_dead_cross(dif_prev: float, dif_curr: float,
                      dea_prev: float, dea_curr: float) -> bool:
    """MACD 死叉：DIF 从正转负 或 DIF 从上下跌破 DEA."""
    crossed_down = dif_prev >= dea_prev and dif_curr < dea_curr
    dif_turn_negative = dif_prev > 0 and dif_curr <= 0
    return crossed_down or dif_turn_negative


def _check_cross_up_ma(val_prev: float, val_curr: float,
                       ma_prev: float, ma_curr: float) -> bool:
    """价格/量 从下上穿 MA."""
    return val_prev <= ma_prev and val_curr > ma_curr


def _check_cross_below(val_prev: float, val_curr: float, level: float) -> bool:
    """RSI 等指标从上下穿某 level."""
    return val_prev >= level and val_curr < level


def evaluate_condition(
    cond: Dict,
    idx: int,
    stock_data: Dict[str, List],
) -> bool:
    """
    评估单个条件是否触发。
    stock_data 包含: closes, opens, highs, lows, volumes,
                    dif_list, dea_list, macd_hist,
                    rsi_list, ma_dict, vol_ma_dict
    idx 为当前bar索引（从0开始）。
    """
    ind_type = cond.get("type")
    rule = cond.get("rule", "")
    params = cond.get("params", {})

    if ind_type == "indicator":
        indicator = cond.get("indicator", "")

        if indicator == "macd":
            f = params.get("fast", 12)
            s = params.get("slow", 26)
            sig = params.get("signal", 9)
            # 优先从缓存取，缓存未命中则实时计算
            macd_data = stock_data.get("_macd_cache", {}).get((f, s, sig))
            if macd_data is None:
                closes = stock_data["closes"]
                dif_list, dea_list, _ = macd(closes, f, s, sig)
            else:
                dif_list = macd_data["dif"]
                dea_list = macd_data["dea"]
            if idx < 1:
                return False
            if rule == "golden_cross":
                return _check_golden_cross(
                    dif_list[idx - 1], dif_list[idx],
                    dea_list[idx - 1], dea_list[idx],
                )
            elif rule == "dead_cross":
                return _check_dead_cross(
                    dif_list[idx - 1], dif_list[idx],
                    dea_list[idx - 1], dea_list[idx],
                )

        elif indicator == "rsi":
            p = params.get("period", 14)
            rsi_data = stock_data.get("_rsi_cache", {}).get(p)
            if rsi_data is None:
                rsi_data = rsi(stock_data["closes"], p)
            if idx < 1:
                return False
            level = cond.get("level", 70)
            if rule == "cross_below":
                return _check_cross_below(
                    rsi_data[idx - 1], rsi_data[idx], level,
                )

        elif indicator == "volume":
            ma_p = cond.get("ma_period", 5)
            vol_ma = stock_data.get("_vol_ma_cache", {}).get(ma_p)
            if vol_ma is None:
                vol_ma = volume_ma(stock_data["volumes"], ma_p)
            if idx < 1:
                return False
            if rule == "cross_up_ma":
                return _check_cross_up_ma(
                    stock_data["volumes"][idx - 1], stock_data["volumes"][idx],
                    vol_ma[idx - 1], vol_ma[idx],
                )

    return False


def evaluate_signal(signal_def: Dict, bar_idx: int,
                     stock_data: Dict[str, List]) -> bool:
    """
    评估信号（simple 或 composite）。
    signal_def: {"signal_type": "composite", "logic": "AND"/"OR", "conditions": [...]}
              或 {"signal_type": "simple", "condition": {...}}
    """
    if signal_def.get("signal_type") == "simple":
        cond = signal_def.get("condition", {})
        return evaluate_condition(cond, bar_idx, stock_data)

    conditions = signal_def.get("conditions", [])
    logic = signal_def.get("logic", "AND").upper()

    if logic == "AND":
        return all(evaluate_condition(c, bar_idx, stock_data) for c in conditions)
    else:  # OR
        return any(evaluate_condition(c, bar_idx, stock_data) for c in conditions)


def calc_commission(amount: float, brokerage: float = 0.0003,
                    min_brokerage: float = 5.0) -> float:
    """买入/卖出佣金（双向收取，默认万三，最低5元）."""
    c = amount * brokerage
    return max(c, min_brokerage)


def calc_stamp_tax(amount: float, rate: float = 0.001) -> float:
    """印花税（仅卖出时收取，千分之一）."""
    return amount * rate


def calc_slippage(price: float, slippage_rate: float = 0.001) -> float:
    """滑点：价格 × slippage_rate."""
    return price * slippage_rate


def calc_buy_cost(price: float, quantity: int,
                  slippage_rate: float = 0.001,
                  brokerage: float = 0.0003,
                  min_brokerage: float = 5.0) -> Tuple[float, float, float]:
    """
    计算买入成本：返回 (成交额, 滑点成本, 佣金).
    """
    amount = price * quantity
    slippage_cost = amount * slippage_rate
    commission = calc_commission(amount, brokerage, min_brokerage)
    return amount, slippage_cost, commission


def calc_sell_cost(price: float, quantity: int,
                   slippage_rate: float = 0.001,
                   brokerage: float = 0.0003,
                   min_brokerage: float = 5.0,
                   stamp_tax_rate: float = 0.001) -> Tuple[float, float, float, float]:
    """
    计算卖出成本：返回 (成交额, 滑点成本, 佣金, 印花税).
    """
    amount = price * quantity
    slippage_cost = amount * slippage_rate
    commission = calc_commission(amount, brokerage, min_brokerage)
    stamp_tax = calc_stamp_tax(amount, stamp_tax_rate)
    return amount, slippage_cost, commission, stamp_tax


def run_backtest(task_id: str, strategy: Dict, state: dict = None):
    """
    回测主函数，在后台线程中运行。
    strategy 为前端传来的 Strategy DSL JSON。
    """
    try:
        _update_task_status(task_id, "running")

        # ── 解析参数 ───────────────────────────────────────────────────────────
        meta       = strategy.get("meta", {})
        universe   = strategy.get("universe", {})
        signals    = strategy.get("signals", {})
        execution  = strategy.get("execution", {})
        risk_ctrl  = strategy.get("risk_control", {})

        strategy_name = meta.get("name", "未命名策略")
        custom_codes  = universe.get("custom_codes", [])
        start_date    = strategy.get("start_date", "2025-01-01")
        end_date      = strategy.get("end_date", "2026-01-01")
        initial_cash  = float(strategy.get("initial_cash", 1000000.0))

        entry_signal = signals.get("entry", {})
        exit_signal  = signals.get("exit", {})
        lookback_period = int(signals.get("lookback_period", 60))

        # 执行参数
        slippage_rate   = float(execution.get("slippage", 0.001))
        comm_conf       = execution.get("commission", {})
        brokerage_rate  = float(comm_conf.get("brokerage", 0.0003))
        min_brokerage   = float(comm_conf.get("min_brokerage", 5.0))
        stamp_tax_rate  = float(comm_conf.get("stamp_tax", 0.001))

        # 风险参数
        max_positions   = int(risk_ctrl.get("max_positions", 10))
        max_position_pct = float(risk_ctrl.get("max_position_pct", 0.15))
        max_drawdown_pct = float(risk_ctrl.get("max_drawdown_pct", 0.20))

        # ── 加载所有股票数据 ─────────────────────────────────────────────────
        # 批量加载：复用同一个 DB 连接，避免每只股票建连/断连开销
        stock_data_map = {}
        _dl_conn = get_conn()
        try:
            for code in custom_codes:
                sd = load_stock_data(code, start_date, end_date, lookback_period, _conn=_dl_conn)
                if sd:
                    # 补充 MACD 缓存
                    macd_cache = {}
                    closes = sd["closes"]
                    for f, s, sig in [(12, 26, 9)]:
                        dif, dea, hist = macd(closes, f, s, sig)
                        macd_cache[(f, s, sig)] = {"dif": dif, "dea": dea, "hist": hist}
                    sd["_macd_cache"] = macd_cache
                    # 补充 RSI cache
                    rsi_cache = {14: rsi(closes, 14)}
                    sd["_rsi_cache"] = rsi_cache
                    stock_data_map[code] = sd
        finally:
            _dl_conn.close()  # 归还连接池

        if not stock_data_map:
            _save_error(task_id, "没有找到任何股票的K线数据")
            return

        # ── 初始化 ─────────────────────────────────────────────────────────────
        cash          = initial_cash
        positions     = {}   # code -> {qty, cost, buy_date}
        last_buy_date = {}   # code -> 最近买入日期(T+1限制)
        equity_curve  = []  # [{date, equity, benchmark, ohlcv}]
        trades        = []

        # 定位主要标的（用于K线展示，取股票池第一只）
        primary_code  = custom_codes[0] if custom_codes else None
        primary_sd    = stock_data_map.get(primary_code)

        # 取所有股票日期并集作为回测交易日
        all_dates_sets = [set(sd["dates"][sd["start_idx"]:]) for sd in stock_data_map.values()]
        trade_dates = sorted(set().union(*all_dates_sets))

        # 过滤日期范围
        trade_dates = [d for d in trade_dates if start_date <= d <= end_date]

        total_days = len(trade_dates)
        if total_days == 0:
            _save_error(task_id, "没有在指定日期范围内找到交易日")
            return

        # ── 逐日回测 ───────────────────────────────────────────────────────────
        for day_idx, cur_date in enumerate(trade_dates):
            # 取消检查
            if state and state.get('cancelled'):
                _save_error(task_id, "用户手动取消")
                return

            # 每20天更新一次进度
            if day_idx % 20 == 0:
                try:
                    conn = get_conn()
                    cursor = conn.cursor()
                    cursor.execute(
                        "UPDATE backtest_task SET status='running' WHERE task_id=%s",
                        (task_id,),
                    )
                    conn.commit()
                    cursor.close()
                    conn.close()
                except Exception:
                    pass

            # ── 收盘价计算当日组合净值 ──────────────────────────────────────────
            portfolio_value = cash
            for code, pos in positions.items():
                sd = stock_data_map.get(code)
                if sd:
                    dates = sd["dates"]
                    closes = sd["closes"]
                    try:
                        cidx = dates.index(cur_date)
                        portfolio_value += closes[cidx] * pos["qty"]
                    except ValueError:
                        pass

            # 基准（等权指数）：当日所有股票平均涨跌幅
            benchmark_change = 0.0
            bench_count = 0
            for sd in stock_data_map.values():
                dates = sd["dates"]
                closes = sd["closes"]
                try:
                    cidx = dates.index(cur_date)
                    if cidx > 0:
                        chg = (closes[cidx] / closes[cidx - 1]) - 1
                        benchmark_change += chg
                        bench_count += 1
                except (ValueError, IndexError):
                    pass
            if bench_count > 0:
                benchmark_change /= bench_count

            # 主要标的 OHLCV（用于K线展示）
            ohlcv = None
            if primary_sd:
                try:
                    cidx = primary_sd["dates"].index(cur_date)
                    ohlcv = {
                        "open":  round(primary_sd["opens"][cidx], 2) if cidx < len(primary_sd["opens"]) else None,
                        "high":  round(primary_sd["highs"][cidx], 2) if cidx < len(primary_sd["highs"]) else None,
                        "low":   round(primary_sd["lows"][cidx], 2)  if cidx < len(primary_sd["lows"])  else None,
                        "close": round(primary_sd["closes"][cidx], 2),
                        "volume": primary_sd["volumes"][cidx] if cidx < len(primary_sd["volumes"]) else 0,
                    }
                except ValueError:
                    ohlcv = None

            equity_curve.append({
                "date": cur_date,
                "equity": round(portfolio_value, 2),
                "benchmark_change": round(benchmark_change, 6),
                "ohlcv": ohlcv,
            })

            # ── 检查止损（最大回撤）─────────────────────────────────────────────
            if portfolio_value < initial_cash * (1 - max_drawdown_pct):
                # 全部清仓
                for code in list(positions.keys()):
                    new_cash = _do_sell(
                        code, positions, stock_data_map, cur_date, task_id,
                        cash, trades, execution, exit_signal, "stoploss",
                        slippage_rate, brokerage_rate, min_brokerage, stamp_tax_rate,
                        equity_curve, last_buy_date,
                    )
                    if new_cash is not None: cash = new_cash
                continue

            # ── 检查持仓是否触发 exit 信号 ─────────────────────────────────────
            for code in list(positions.keys()):
                new_cash = _do_sell(
                    code, positions, stock_data_map, cur_date, task_id,
                    cash, trades, execution, exit_signal, "exit",
                    slippage_rate, brokerage_rate, min_brokerage, stamp_tax_rate,
                    equity_curve, last_buy_date,
                )
                if new_cash is not None: cash = new_cash

            # ── 如无持仓，检查是否触发 entry 信号 ──────────────────────────────
            if not positions:
                for code in custom_codes:
                    if len(positions) >= max_positions:
                        break
                    new_cash = _do_buy(
                        code, positions, stock_data_map, cur_date, task_id,
                        cash, trades, execution, entry_signal, last_buy_date,
                        initial_cash, max_position_pct,
                        slippage_rate, brokerage_rate, min_brokerage,
                    )
                    if new_cash is not None: cash = new_cash

        # ── 最终清仓 ───────────────────────────────────────────────────────────
        for code in list(positions.keys()):
            new_cash = _do_sell(
                code, positions, stock_data_map, trade_dates[-1], task_id,
                cash, trades, execution, exit_signal, "exit",
                slippage_rate, brokerage_rate, min_brokerage, stamp_tax_rate,
                equity_curve, last_buy_date,
            )
            if new_cash is not None: cash = new_cash

        # ── 计算绩效指标 ─────────────────────────────────────────────────────
        final_result = _compute_metrics(
            equity_curve, trades, initial_cash, start_date, end_date,
            stock_data_map, task_id,
        )

        # ── 保存结果 ──────────────────────────────────────────────────────────
        # trades 已在 _do_sell/_do_buy 中写入 DB
        final_result["equity_curve"] = equity_curve
        _save_result(task_id, final_result)

    except Exception as e:
        import traceback
        traceback.print_exc()
        _save_error(task_id, str(e))


# ─────────────────────────────────────────────────────────────────────────────
# 买卖操作
# ─────────────────────────────────────────────────────────────────────────────

def _do_buy(
    code: str,
    positions: Dict,
    stock_data_map: Dict,
    cur_date: str,
    task_id: str,
    cash: float,
    trades: List,
    execution: Dict,
    entry_signal: Dict,
    last_buy_date: Dict,
    initial_cash: float,
    max_position_pct: float,
    slippage_rate: float,
    brokerage_rate: float,
    min_brokerage: float,
):
    """检查买入信号并执行买入。"""
    if code in positions:
        return  # 已有持仓

    sd = stock_data_map.get(code)
    if not sd:
        return

    dates  = sd["dates"]
    closes = sd["closes"]
    opens  = sd["opens"]

    try:
        cidx = dates.index(cur_date)
    except ValueError:
        return

    # 检查 T+1
    last_buy = last_buy_date.get(code)
    if last_buy is not None and last_buy == cur_date:
        return

    # 计算 entry 信号
    if not evaluate_signal(entry_signal, cidx, sd):
        return

    # 买入执行价（次日开盘价）
    if cidx + 1 >= len(opens):
        return
    exec_price = opens[cidx + 1] * (1 + slippage_rate)

    # 检查涨跌停（次日涨停则无法买入）
    if cidx + 1 < len(closes):
        limit_up = _is_limit_up(code, closes[cidx], closes[cidx + 1])
    else:
        limit_up = False

    # 计算可买入数量（100股整数倍）
    max_pos_value = initial_cash * max_position_pct
    if exec_price <= 0:
        return
    qty = int(max_pos_value / exec_price / 100) * 100
    if qty < 100:
        return

    amount = exec_price * qty
    commission = max(amount * brokerage_rate, min_brokerage)
    total_cost = amount + commission

    if total_cost > cash:
        qty = int(cash / exec_price / 100) * 100
        if qty < 100:
            return
        amount = exec_price * qty
        commission = max(amount * brokerage_rate, min_brokerage)
        total_cost = amount + commission

    cash -= total_cost
    positions[code] = {
        "qty": qty,
        "cost": amount,
        "buy_date": cur_date,
        "buy_price": exec_price,
    }
    last_buy_date[code] = cur_date

    # 写交易记录
    trade = {
        "trade_date": dates[cidx + 1] if cidx + 1 < len(dates) else cur_date,
        "signal_date": cur_date,
        "code": code,
        "stock_name": get_stock_name(_normalize_code(code)),
        "direction": "BUY",
        "signal_type": "entry",
        "price": round(exec_price, 3),
        "quantity": qty,
        "amount": round(amount, 2),
        "slippage": round(amount * slippage_rate, 2),
        "commission": round(commission, 2),
        "stamp_tax": 0,
        "pnl": 0,
        "return_pct": 0,
        "holding_days": 0,
        "limit_up_rejected": 1 if limit_up else 0,
        "limit_down_rejected": 0,
        "limit_up_holded": 0,
    }
    _save_trade(task_id, trade)
    trades.append(trade)
    return cash


def _do_sell(
    code: str,
    positions: Dict,
    stock_data_map: Dict,
    cur_date: str,
    task_id: str,
    cash: float,
    trades: List,
    execution: Dict,
    exit_signal: Dict,
    exit_type: str,
    slippage_rate: float,
    brokerage_rate: float,
    min_brokerage: float,
    stamp_tax_rate: float,
    equity_curve: List,
    last_buy_date: Dict,
):
    """检查卖出信号并执行卖出。"""
    pos = positions.get(code)
    if not pos:
        return

    sd = stock_data_map.get(code)
    if not sd:
        return

    dates  = sd["dates"]
    closes = sd["closes"]
    opens  = sd["opens"]

    try:
        cidx = dates.index(cur_date)
    except ValueError:
        return

    # 检查 T+1
    last_buy = last_buy_date.get(code)
    if last_buy is not None and last_buy == cur_date:
        return

    # 计算 exit 信号（仅 exit_type=="exit" 时检查）
    if exit_type == "exit":
        if not evaluate_signal(exit_signal, cidx, sd):
            return

    # 卖出执行价（次日开盘价）
    if cidx + 1 >= len(opens):
        return
    exec_price = opens[cidx + 1] * (1 - slippage_rate)

    # 检查涨跌停（次日跌停则无法卖出）
    if cidx + 1 < len(closes):
        limit_down = _is_limit_down(code, closes[cidx], closes[cidx + 1])
    else:
        limit_down = False

    # 如果跌停，跳过（不能成交）
    if limit_down:
        return

    qty   = pos["qty"]
    buy_price = pos["buy_price"]

    amount     = exec_price * qty
    commission = max(amount * brokerage_rate, min_brokerage)
    tax        = amount * stamp_tax_rate
    total_proceeds = amount - commission - tax

    # PnL
    buy_cost_total = pos["cost"] + max(pos["cost"] * brokerage_rate, min_brokerage)
    pnl = total_proceeds - buy_cost_total
    return_pct = (exec_price - buy_price) / buy_price

    # 持仓天数
    buy_date_str = pos["buy_date"]
    try:
        buy_dt = datetime.strptime(buy_date_str, "%Y-%m-%d")
        sell_dt = datetime.strptime(dates[cidx + 1] if cidx + 1 < len(dates) else cur_date, "%Y-%m-%d")
        holding_days = (sell_dt - buy_dt).days
    except Exception:
        holding_days = 0

    cash += total_proceeds
    del positions[code]

    trade = {
        "trade_date": dates[cidx + 1] if cidx + 1 < len(dates) else cur_date,
        "signal_date": cur_date,
        "code": code,
        "stock_name": get_stock_name(_normalize_code(code)),
        "direction": "SELL",
        "signal_type": exit_type,
        "price": round(exec_price, 3),
        "quantity": qty,
        "amount": round(amount, 2),
        "slippage": round(amount * slippage_rate, 2),
        "commission": round(commission, 2),
        "stamp_tax": round(tax, 2),
        "pnl": round(pnl, 2),
        "return_pct": round(return_pct * 100, 3),
        "holding_days": holding_days,
        "limit_up_rejected": 0,
        "limit_down_rejected": 1 if limit_down else 0,
        "limit_up_holded": 0,
    }
    _save_trade(task_id, trade)
    trades.append(trade)
    return cash


# ─────────────────────────────────────────────────────────────────────────────
# 绩效计算
# ─────────────────────────────────────────────────────────────────────────────

def _compute_metrics(
    equity_curve: List,
    trades: List,
    initial_cash: float,
    start_date: str,
    end_date: str,
    stock_data_map: Dict,
    task_id: str,
) -> Dict:
    """计算各项绩效指标。"""
    if not equity_curve:
        return {}

    final_equity = equity_curve[-1]["equity"]
    total_return = (final_equity - initial_cash) / initial_cash

    # 交易日天数
    trading_days = len(equity_curve)
    years = trading_days / 252
    annualized_return = total_return / years if years > 0 else 0

    # 最大回撤
    peak = initial_cash
    max_drawdown = 0.0
    for entry in equity_curve:
        e = entry["equity"]
        if e > peak:
            peak = e
        dd = (peak - e) / peak
        if dd > max_drawdown:
            max_drawdown = dd

    # 夏普比率
    returns = []
    for i in range(1, len(equity_curve)):
        prev = equity_curve[i - 1]["equity"]
        curr = equity_curve[i]["equity"]
        if prev > 0:
            returns.append((curr - prev) / prev)

    if len(returns) > 1:
        mean_ret = sum(returns) / len(returns)
        variance = sum((r - mean_ret) ** 2 for r in returns) / (len(returns) - 1)
        std_ret = math.sqrt(variance) * math.sqrt(252)
        sharpe = (annualized_return - 0.03) / std_ret if std_ret > 0 else 0
    else:
        sharpe = 0.0

    # 卡玛比率
    calmar = annualized_return / max_drawdown if max_drawdown > 0 else 0

    # 胜率 & 盈亏比
    sell_trades = [t for t in trades if t["direction"] == "SELL"]
    if sell_trades:
        wins = [t for t in sell_trades if t["pnl"] > 0]
        losses = [t for t in sell_trades if t["pnl"] <= 0]
        win_rate = len(wins) / len(sell_trades)
        avg_win = sum(t["pnl"] for t in wins) / len(wins) if wins else 0
        avg_loss = abs(sum(t["pnl"] for t in losses) / len(losses)) if losses else 1
        profit_loss_ratio = avg_win / avg_loss if avg_loss > 0 else 0
        avg_holding_days = sum(t["holding_days"] for t in sell_trades) / len(sell_trades)
    else:
        win_rate = 0
        profit_loss_ratio = 0
        avg_holding_days = 0

    # 月度收益
    monthly = _compute_monthly(equity_curve, initial_cash)

    return {
        "total_return": round(total_return * 100, 2),
        "annualized_return": round(annualized_return * 100, 2),
        "final_equity": round(final_equity, 2),
        "max_drawdown": round(max_drawdown * 100, 2),
        "sharpe_ratio": round(sharpe, 3),
        "calmar_ratio": round(calmar, 3),
        "win_rate": round(win_rate * 100, 2),
        "profit_loss_ratio": round(profit_loss_ratio, 3),
        "total_trades": len(sell_trades),
        "avg_holding_days": round(avg_holding_days, 1),
        "initial_cash": initial_cash,
        "trading_days": trading_days,
        "monthly": monthly,
    }


def _compute_monthly(equity_curve: List, initial_cash: float) -> List[Dict]:
    """按月聚合收益。"""
    from collections import defaultdict

    if not equity_curve:
        return []

    monthly_data = defaultdict(lambda: {"equity_start": None, "equity_end": None})

    for entry in equity_curve:
        ym = entry["date"][:7]  # "2025-05"
        if monthly_data[ym]["equity_start"] is None:
            monthly_data[ym]["equity_start"] = entry["equity"]
        monthly_data[ym]["equity_end"] = entry["equity"]

    result = []
    prev_equity = initial_cash
    for ym in sorted(monthly_data.keys()):
        data = monthly_data[ym]
        ret = (data["equity_end"] - prev_equity) / prev_equity if prev_equity > 0 else 0
        result.append({
            "month": ym,
            "return_pct": round(ret * 100, 2),
            "equity_end": round(data["equity_end"], 2),
        })
        prev_equity = data["equity_end"]

