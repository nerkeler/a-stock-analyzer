"""
资产追踪引擎
按日回放交易 + K线收盘价估值 -> fact_asset_daily
"""
from typing import List, Dict, Tuple, Optional
from datetime import datetime, date
from collections import defaultdict
from services.db import get_conn
from services.sina_kline import fetch_kline
import logging
from services.fees import calc_commission, calc_stamp_duty

logger = logging.getLogger(__name__)
import traceback

DEFAULT_INITIAL_CAPITAL = 1000000.0  # 默认初始资金 100 万


def get_initial_capital() -> float:
    """从 app_config 获取初始资金"""
    try:
        conn = get_conn()
        cur = conn.cursor()
        cur.execute(
            "SELECT config_value FROM app_config WHERE config_key='initial_capital'"
        )
        r = cur.fetchone()
        cur.close()
        conn.close()
        if r:
            return float(r["config_value"] if isinstance(r, dict) else r[0])
    except Exception:
        pass
    return DEFAULT_INITIAL_CAPITAL


def set_initial_capital(amount: float) -> None:
    """设置初始资金并刷新资产表"""
    if amount <= 0:
        raise ValueError("初始资金必须大于 0")
    try:
        conn = get_conn()
        cur = conn.cursor()
        cur.execute(
            "INSERT INTO app_config (config_key, config_value) VALUES (%s, %s) "
            "ON DUPLICATE KEY UPDATE config_value=%s",
            ("initial_capital", str(amount), str(amount)),
        )
        conn.commit()
        cur.close()
        conn.close()
    except Exception as e:
        raise RuntimeError(f"保存初始资金失败: {e}")


def update_cash_only() -> dict:
    """轻量版：只计算现金余额，不拉 K 线。用于 add_trade / delete_trade 后快速更新"""
    initial = get_initial_capital()
    trades = _fetch_all_trades()
    cash_flows = _fetch_all_cash_flows()

    total_deposits = sum(cf.amount for cf in cash_flows if cf.type == "DEPOSIT")
    total_withdrawals = sum(cf.amount for cf in cash_flows if cf.type == "WITHDRAW")
    net_cash_flow = total_deposits - total_withdrawals

    cash = initial + net_cash_flow
    for t in trades:
        if t.type == "BUY":
            cash -= t.amount + t.commission
        else:
            cash += t.amount - t.commission - t.stamp_duty

    today = str(date.today())
    entry = {
        "record_date": today,
        "cash": round(cash, 2),
        "stock_value": 0,
        "total_asset": round(cash, 2),
        "daily_pnl": 0,
        "total_pnl": 0,
        "total_pnl_pct": 0,
    }
    _save_asset([entry])
    return entry


def refresh_assets() -> dict:
    """全量刷新资产日表，返回最新一条资产数据"""
    initial = get_initial_capital()
    trades = _fetch_all_trades()
    cash_flows = _fetch_all_cash_flows()

    total_deposits = sum(cf.amount for cf in cash_flows if cf.type == "DEPOSIT")
    total_withdrawals = sum(cf.amount for cf in cash_flows if cf.type == "WITHDRAW")
    net_cash_flow = total_deposits - total_withdrawals

    if not trades:
        today = str(date.today())
        cash = initial + net_cash_flow
        total = round(cash, 2)
        entry = {
            "record_date": today,
            "cash": total,
            "stock_value": 0,
            "total_asset": total,
            "daily_pnl": 0,
            "total_pnl": 0,
            "total_pnl_pct": 0,
        }
        _save_asset([entry])
        return entry

    stock_codes = set(t.code for t in trades)

    # 一次性批量获取 K 线，用返回的数据同时构建日期列表和价格缓存
    # 避免 _build_date_range 和 _batch_fetch_klines 各拉一遍 K 线
    kline_cache = _batch_fetch_klines(stock_codes)

    # 从 K 线数据构建日期列表
    all_dates = set()
    for code, date_prices in kline_cache.items():
        for d in date_prices:
            if d >= min(t.date for t in trades):
                all_dates.add(d)
    for t in trades:
        all_dates.add(t.date)
    dates = sorted(all_dates)
    today = str(date.today())
    if dates and dates[-1] < today:
        dates.append(today)

    assets = []
    cash = initial
    prev_asset = initial
    prev_date = None
    current_holdings = defaultdict(int)  # 跨日持仓状态
    cumulative_deposits = 0.0
    cumulative_withdrawals = 0.0
    cash_flow_idx = 0

    for d in dates:
        # 应用截至当日（含当日）的资金流水
        while cash_flow_idx < len(cash_flows) and cash_flows[cash_flow_idx].flow_date <= d:
            cf = cash_flows[cash_flow_idx]
            if cf.type == "DEPOSIT":
                cash += cf.amount
                cumulative_deposits += cf.amount
            elif cf.type == "WITHDRAW":
                cash -= cf.amount
                cumulative_withdrawals += cf.amount
            cash_flow_idx += 1

        # 当日交易对现金和持仓的影响
        day_trades = [t for t in trades if t.date == d]
        if day_trades:
            for t in day_trades:
                if t.type == "BUY":
                    cash -= t.amount + t.commission  # 买入支出含佣金
                    current_holdings[t.code] += t.volume
                else:
                    cash += t.amount - t.commission - t.stamp_duty  # 卖出收入扣佣金+印花税
                    current_holdings[t.code] -= min(t.volume, current_holdings[t.code])
                    if current_holdings[t.code] <= 0:
                        del current_holdings[t.code]

        # 当日持仓市值
        stock_value = 0.0
        for code, vol in list(current_holdings.items()):
            if vol <= 0:
                continue
            close_price = _get_close_price(kline_cache, code, d)
            if close_price is None:
                close_price = _get_latest_close(kline_cache, code, d)
            if close_price is not None:
                stock_value += vol * close_price

        total = round(cash + stock_value, 2)
        daily_pnl = round(total - prev_asset, 2) if prev_date else 0
        effective_basis = initial + cumulative_deposits - cumulative_withdrawals
        total_pnl = round(total - effective_basis, 2)
        total_pnl_pct = round(total_pnl / effective_basis * 100, 4) if effective_basis > 0 else 0

        assets.append({
            "record_date": str(d),
            "cash": round(cash, 2),
            "stock_value": round(stock_value, 2),
            "total_asset": total,
            "daily_pnl": daily_pnl,
            "total_pnl": total_pnl,
            "total_pnl_pct": total_pnl_pct,
        })

        prev_asset = total
        prev_date = d

    _save_asset(assets)
    return assets[-1] if assets else {}


def get_asset_history(days: int = 30) -> List[dict]:
    """获取最近 N 天的资产记录"""
    try:
        conn = get_conn()
        cur = conn.cursor()
        cur.execute(
            "SELECT * FROM fact_asset_daily ORDER BY record_date DESC LIMIT %s",
            (days,),
        )
        rows = cur.fetchall()
        cur.close()
        conn.close()
        result = []
        for r in rows:
            result.append({
                "record_date": str(r["record_date"] if isinstance(r, dict) else r[0])[:10],
                "cash": float(r["cash"] if isinstance(r, dict) else r[1]),
                "stock_value": float(r["stock_value"] if isinstance(r, dict) else r[2]),
                "total_asset": float(r["total_asset"] if isinstance(r, dict) else r[3]),
                "daily_pnl": float(r["daily_pnl"] if isinstance(r, dict) else r[4]),
                "total_pnl": float(r["total_pnl"] if isinstance(r, dict) else r[5]),
                "total_pnl_pct": float(r["total_pnl_pct"] if isinstance(r, dict) else r[6]),
            })
        # 正序返回
        result.reverse()
        return result
    except Exception:
        return []


def get_latest_asset() -> Optional[dict]:
    """获取最新一条资产记录"""
    try:
        conn = get_conn()
        cur = conn.cursor()
        cur.execute(
            "SELECT * FROM fact_asset_daily ORDER BY record_date DESC LIMIT 1"
        )
        r = cur.fetchone()
        cur.close()
        conn.close()
        if r:
            return {
                "record_date": str(r["record_date"] if isinstance(r, dict) else r[0])[:10],
                "cash": float(r["cash"] if isinstance(r, dict) else r[1]),
                "stock_value": float(r["stock_value"] if isinstance(r, dict) else r[2]),
                "total_asset": float(r["total_asset"] if isinstance(r, dict) else r[3]),
                "daily_pnl": float(r["daily_pnl"] if isinstance(r, dict) else r[4]),
                "total_pnl": float(r["total_pnl"] if isinstance(r, dict) else r[5]),
                "total_pnl_pct": float(r["total_pnl_pct"] if isinstance(r, dict) else r[6]),
            }
    except Exception:
        pass
    return None


# ── 内部辅助函数 ──────────────────────────────────────────


def _fetch_all_trades():
    """获取所有交易记录"""
    class TradeObj:
        def __init__(self, r):
            self.code = r["stock_code"] if isinstance(r, dict) else r[1]
            self.type = r["trade_type"] if isinstance(r, dict) else r[3]
            self.price = float(r["price"] if isinstance(r, dict) else r[4])
            self.volume = int(r["volume"] if isinstance(r, dict) else r[5])
            self.amount = self.price * self.volume
            self.commission = calc_commission(self.amount)
            self.stamp_duty = calc_stamp_duty(self.amount, self.type)
            self.net_amount = self.amount - self.commission - self.stamp_duty
            self.date = str(r["trade_date"] if isinstance(r, dict) else r[6])[:10]

    try:
        conn = get_conn()
        cur = conn.cursor()
        cur.execute(
            "SELECT * FROM fact_position ORDER BY trade_date ASC, id ASC"
        )
        rows = cur.fetchall()
        cur.close()
        conn.close()
        return [TradeObj(r) for r in rows]
    except Exception:
        return []


def _fetch_all_cash_flows():
    """获取所有资金流水记录，按日期升序"""
    class CashFlowObj:
        def __init__(self, r):
            self.id = r["id"] if isinstance(r, dict) else r[0]
            self.flow_date = str(r["flow_date"] if isinstance(r, dict) else r[1])[:10]
            self.type = r["type"] if isinstance(r, dict) else r[2]
            self.amount = float(r["amount"] if isinstance(r, dict) else r[3])
            self.note = r.get("note", "") if isinstance(r, dict) else (r[4] if len(r) > 4 else "")

    try:
        conn = get_conn()
        cur = conn.cursor()
        cur.execute("SELECT * FROM fact_cash_flow ORDER BY flow_date ASC, id ASC")
        rows = cur.fetchall()
        cur.close()
        conn.close()
        return [CashFlowObj(r) for r in rows]
    except Exception:
        return []


def _build_date_range(trades: list) -> List[str]:
    """构建从首个交易日至今天的完整日期列表"""
    if not trades:
        return []
    first_trade = min(t.date for t in trades)
    today = str(date.today())

    codes = set(t.code for t in trades)
    all_dates = set()
    for code in codes:
        try:
            _, klines = fetch_kline(code, limit=500)
            for k in klines:
                if k["date"] >= first_trade:
                    all_dates.add(k["date"])
        except Exception:
            pass
    # 合并交易日期（部分交易可能在非交易日）
    for t in trades:
        all_dates.add(t.date)

    dates = sorted(all_dates)
    # 确保包含今天
    if dates and dates[-1] < today:
        dates.append(today)
    return dates


def _batch_fetch_klines(codes: set) -> Dict[str, Dict[str, float]]:
    """批量获取 K 线，返回 {code: {date: close}}"""
    cache = {}
    for code in codes:
        try:
            _, klines = fetch_kline(code, limit=500)
            cache[code] = {k["date"]: float(k["close"]) for k in klines}
        except Exception:
            cache[code] = {}
    return cache


def _get_close_price(cache: dict, code: str, date_str: str) -> Optional[float]:
    """获取某股票在某日期的收盘价"""
    if code in cache:
        return cache[code].get(date_str)
    return None


def _get_latest_close(cache: dict, code: str, date_str: str) -> Optional[float]:
    """获取某股票在 date_str 之前的最新收盘价"""
    if code not in cache:
        return None
    dates = sorted(cache[code].keys())
    for d in reversed(dates):
        if d <= date_str:
            return cache[code][d]
    return None


def _save_asset(entries: List[dict]) -> None:
    """批量写入 fact_asset_daily（REPLACE 模式）"""
    if not entries:
        return
    try:
        conn = get_conn()
        cur = conn.cursor()
        sql = (
            "REPLACE INTO fact_asset_daily "
            "(record_date, cash, stock_value, total_asset, daily_pnl, total_pnl, total_pnl_pct) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s)"
        )
        for e in entries:
            cur.execute(sql, (
                e["record_date"],
                e["cash"],
                e["stock_value"],
                e["total_asset"],
                e["daily_pnl"],
                e["total_pnl"],
                e["total_pnl_pct"],
            ))
        conn.commit()
        cur.close()
        conn.close()
    except Exception as ex:
        logger.error("[asset_tracker] save error: %s", ex)
        logger.debug("Traceback:\n%s", traceback.format_exc())


# ── 资金流水 CRUD ──────────────────────────────────────────


def get_cash_flows() -> List[dict]:
    """获取所有资金流水记录，按流日期升序"""
    try:
        conn = get_conn()
        cur = conn.cursor()
        cur.execute(
            "SELECT id, flow_date, type, amount, note "
            "FROM fact_cash_flow ORDER BY flow_date ASC, id ASC"
        )
        rows = cur.fetchall()
        cur.close()
        conn.close()
        result = []
        for r in rows:
            result.append({
                "id": int(r["id"] if isinstance(r, dict) else r[0]),
                "flow_date": str(r["flow_date"] if isinstance(r, dict) else r[1])[:10],
                "type": r["type"] if isinstance(r, dict) else r[2],
                "amount": float(r["amount"] if isinstance(r, dict) else r[3]),
                "note": r.get("note", "") if isinstance(r, dict) else (r[4] if len(r) > 4 else ""),
            })
        return result
    except Exception:
        return []


def add_cash_flow(flow_date: str, flow_type: str, amount: float, note: str = "") -> Optional[int]:
    """添加一条资金流水记录，返回新记录的 id"""
    if amount <= 0:
        raise ValueError("金额必须大于 0")
    if flow_type not in ("DEPOSIT", "WITHDRAW"):
        raise ValueError("type 必须为 DEPOSIT 或 WITHDRAW")
    try:
        conn = get_conn()
        cur = conn.cursor()
        cur.execute(
            "INSERT INTO fact_cash_flow (flow_date, type, amount, note) VALUES (%s, %s, %s, %s)",
            (flow_date, flow_type, amount, note),
        )
        conn.commit()
        new_id = cur.lastrowid
        cur.close()
        conn.close()
        return new_id
    except Exception as e:
        raise RuntimeError(f"添加资金流水失败: {e}")


def delete_cash_flow(cf_id: int) -> bool:
    """删除指定资金流水记录"""
    try:
        conn = get_conn()
        cur = conn.cursor()
        cur.execute("DELETE FROM fact_cash_flow WHERE id = %s", (cf_id,))
        deleted = cur.rowcount > 0
        conn.commit()
        cur.close()
        conn.close()
        return deleted
    except Exception as e:
        raise RuntimeError(f"删除资金流水失败: {e}")


def get_total_cash_in() -> Tuple[float, float, float]:
    """获取当前总入金、总出金、净入金"""
    try:
        conn = get_conn()
        cur = conn.cursor()
        cur.execute(
            "SELECT COALESCE(SUM(amount), 0) FROM fact_cash_flow WHERE type='DEPOSIT'"
        )
        r = cur.fetchone()
        total_deposits = float(r[0] if isinstance(r, (list, tuple)) else list(r.values())[0])

        cur.execute(
            "SELECT COALESCE(SUM(amount), 0) FROM fact_cash_flow WHERE type='WITHDRAW'"
        )
        r = cur.fetchone()
        total_withdrawals = float(r[0] if isinstance(r, (list, tuple)) else list(r.values())[0])

        cur.close()
        conn.close()
        net = total_deposits - total_withdrawals
        return (total_deposits, total_withdrawals, net)
    except Exception:
        return (0.0, 0.0, 0.0)