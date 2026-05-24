"""单股分析引擎"""
from typing import List, Dict, Any, Optional, Tuple
from datetime import datetime, timedelta
from collections import defaultdict
import traceback
import pandas as pd
import numpy as np
from .models import TradeRecord, PositionBlock
from .kline_context import (
    _kline_to_df, _find_prev_trading_day, _calc_pct_rank,
    _calc_ma_trend, _calc_avg_volume, _calc_forward_max_rise,
    _calc_drawdown_after_buy, _calc_kline_context,
)
from .buy_sell import analyze_buy, analyze_sell, detect_chase_buy, detect_panic_sell
from services.sina_kline import fetch_kline

def split_blocks(trades: List[TradeRecord]) -> List[PositionBlock]:
    """将交易记录按持仓波段切割"""
    trades_sorted = sorted(trades, key=lambda t: t.date)
    blocks = []
    current = None
    net_vol = 0

    for t in trades_sorted:
        if t.type == "BUY":
            if current is None:
                current = PositionBlock()
                current.block_id = f"{t.code}_{t.date}_{t.id}"
            current.buys.append(t)
            net_vol += t.volume
        elif t.type == "SELL":
            if current is None:
                # 孤立卖出（可能之前的数据缺失），创建虚拟波段
                current = PositionBlock()
                current.block_id = f"{t.code}_{t.date}_orphan"
            current.sells.append(t)
            net_vol -= t.volume

            if net_vol <= 0:
                blocks.append(current)
                current = None
                net_vol = 0

    if current is not None and net_vol > 0:
        # 未平仓波段
        current.block_id += "_open"
        blocks.append(current)

    return blocks

def _analyze_stock(code: str, trades: List[TradeRecord]) -> Dict[str, Any]:
    """分析单只股票的所有操作"""
    name = trades[0].name

    # 获取 K 线数据（本地数据库优先）
    _, klines = fetch_kline(code, limit=500)
    df = _kline_to_df(klines)
    klines_by_date = {k["date"]: k for k in klines}

    # 波段切割
    blocks = split_blocks(trades)

    # 买入分析
    buy_reviews = []
    chase_buys = []
    total_chase_amount = 0.0

    for t in trades:
        if t.type != "BUY":
            continue
        review = analyze_buy(t, df, klines_by_date)
        buy_reviews.append(review)

        # 追涨检测
        is_chase = detect_chase_buy(t, df) or review.get("isChase", False)
        if is_chase:
            chase_buys.append(review)
            total_chase_amount += review["amount"]

    # 卖出分析
    sell_reviews = []
    panic_sells = []
    total_panic_amount = 0.0

    for t in trades:
        if t.type != "SELL":
            continue
        review = analyze_sell(t, klines_by_date, df)
        sell_reviews.append(review)

        is_panic = detect_panic_sell(t, df) or (
            review.get("forward5dMaxRise", 0) <= 0 and review["score"] < 30
        )
        if is_panic:
            panic_sells.append(review)
            total_panic_amount += review["amount"]

    # 持仓周期分析
    holding_stats = _calc_holding_stats(blocks, df)

    # 止损纪律分析
    stop_loss_stats = _calc_stop_loss_stats(trades, klines_by_date)

    # 操作评分
    score = _calc_operation_score(buy_reviews, sell_reviews, chase_buys, panic_sells)

    # 改进建议
    suggestions = _generate_suggestions(buy_reviews, sell_reviews, chase_buys,
                                         panic_sells, holding_stats, stop_loss_stats)

    # 总盈亏：按波段（blocks）分别计算，已清仓用实际盈亏，持仓中浮动盈亏
    total_pnl = 0.0
    total_investment = 0.0  # 所有买入总成本

    for block in blocks:
        block_buy_amt = sum(t.amount for t in block.buys)
        block_buy_vol = sum(t.volume for t in block.buys)
        total_investment += block_buy_amt

        if block.sells:
            # 已平仓或部分平仓波段
            block_sell_amt = sum(t.amount for t in block.sells)
            block_sell_vol = sum(t.volume for t in block.sells)
            closed_ratio = block_sell_vol / block_buy_vol if block_buy_vol > 0 else 0
            closed_cost = block_buy_amt * min(closed_ratio, 1.0)
            total_pnl += block_sell_amt - closed_cost
        else:
            # 未平仓：用最新收盘价算浮动盈亏
            if not df.empty:
                current_price = float(df.iloc[-1]["close"])
                avg_cost = block_buy_amt / block_buy_vol if block_buy_vol > 0 else 0
                total_pnl += (current_price - avg_cost) * block_buy_vol

    total_pnl_pct = round(total_pnl / total_investment * 100, 2) if total_investment > 0 else 0

    return {
        "code": code,
        "name": name,
        "score": score,
        "totalPnl": round(total_pnl, 2),
        "totalPnlPct": total_pnl_pct,
        "buyReviews": buy_reviews,
        "sellReviews": sell_reviews,
        "chaseBuyCount": len(chase_buys),
        "chaseBuyLoss": round(sum(r["amount"] for r in chase_buys) * 0.05, 2),  # 追涨平均亏损5%估算
        "panicSellCount": len(panic_sells),
        "panicSellLoss": round(sum(r["amount"] for r in panic_sells) * 0.08, 2),  # 杀跌平均亏损8%估算
        "holdingStats": holding_stats,
        "stopLossStats": stop_loss_stats,
        "suggestions": suggestions,
        "kline": klines[-200:],  # 最近 200 根 K 线供前端渲染
    }


def _calc_holding_stats(blocks: List[PositionBlock],
                         df: pd.DataFrame) -> Dict[str, Any]:
    """计算持仓周期分布"""
    if not blocks:
        return {"avgDays": 0, "distribution": {}, "maxDrawdownDepth": 0}

    hold_days_list = []
    for block in blocks:
        if not block.buys or not block.sells:
            continue
        first_buy = min(t.date for t in block.buys)
        last_sell = max(t.date for t in block.sells)
        days = (datetime.strptime(last_sell, "%Y-%m-%d") -
                datetime.strptime(first_buy, "%Y-%m-%d")).days
        if days > 0:
            hold_days_list.append(days)

    if not hold_days_list:
        return {"avgDays": 0, "distribution": {}, "maxDrawdownDepth": 0}

    avg_days = round(sum(hold_days_list) / len(hold_days_list), 1)

    # 分布
    dist = {"1-3天": 0, "4-10天": 0, "11-30天": 0, "30+天": 0}
    for d in hold_days_list:
        if d <= 3:
            dist["1-3天"] += 1
        elif d <= 10:
            dist["4-10天"] += 1
        elif d <= 30:
            dist["11-30天"] += 1
        else:
            dist["30+天"] += 1

    total = len(hold_days_list)
    dist_pct = {k: round(v / total * 100, 1) for k, v in dist.items()}

    return {
        "avgDays": avg_days,
        "distribution": dist_pct,
        "maxDrawdownDepth": 0,
    }


def _calc_stop_loss_stats(trades: List[TradeRecord],
                           klines_by_date: Dict[str, dict]) -> Dict[str, Any]:
    """计算止损纪律统计"""
    # 分析所有买入后的最大浮亏
    buy_trades = [t for t in trades if t.type == "BUY"]
    drawdowns = []
    for t in buy_trades:
        dd = _calc_drawdown_after_buy(klines_by_date, t.date, 60)
        if dd < 0:
            drawdowns.append(dd)

    if not drawdowns:
        return {
            "maxDrawdown": 0,
            "avgDrawdown": 0,
            "over5pctCount": 0,
            "over10pctCount": 0,
            "over15pctCount": 0,
        }

    max_dd = min(drawdowns)
    avg_dd = round(sum(drawdowns) / len(drawdowns), 2)

    return {
        "maxDrawdown": round(max_dd, 1),
        "avgDrawdown": avg_dd,
        "over5pctCount": sum(1 for d in drawdowns if d < -5),
        "over10pctCount": sum(1 for d in drawdowns if d < -10),
        "over15pctCount": sum(1 for d in drawdowns if d < -15),
    }


def _calc_operation_score(buy_reviews: List[Dict],
                           sell_reviews: List[Dict],
                           chase_buys: List[Dict],
                           panic_sells: List[Dict]) -> int:
    """计算单股操作评分 (0~100)"""
    if not buy_reviews and not sell_reviews:
        return 0

    base = 70  # 基础分

    # 买入评分
    buy_scores = [r.get("score", 50) for r in buy_reviews]
    avg_buy = sum(buy_scores) / len(buy_scores) if buy_scores else 50

    # 卖出评分
    sell_scores = [r.get("score", 50) for r in sell_reviews]
    avg_sell = sum(sell_scores) / len(sell_scores) if sell_scores else 50

    # 追涨扣分
    chase_penalty = len(chase_buys) * 5

    # 杀跌扣分
    panic_penalty = len(panic_sells) * 5

    score = base + (avg_buy - 50) * 0.4 + (avg_sell - 50) * 0.4 - chase_penalty - panic_penalty
    return max(0, min(100, round(score)))


def _generate_suggestions(buy_reviews, sell_reviews, chase_buys,
                           panic_sells, holding_stats, stop_loss_stats) -> List[str]:
    """生成改进建议（含K线技术分析引用）"""
    suggestions = []

    # 从K线上下文中提取共性技术问题
    buy_trends = [b.get("klineContext", {}).get("trend", "") for b in buy_reviews if "klineContext" in b]
    sell_trends = [s.get("klineContext", {}).get("trend", "") for s in sell_reviews if "klineContext" in s]
    all_trends = buy_trends + sell_trends

    # 追高提示
    if len(chase_buys) >= 2:
        suggestions.append(
            f"追高买入 {len(chase_buys)} 次，建议等待缩量回调至 MA20 附近再介入"
        )
    elif len(chase_buys) == 1:
        # 单次追高也给出具体K线建议
        chase = chase_buys[0]
        kctx = chase.get("klineContext", {})
        trend = kctx.get("trend", "")
        pct_ma20 = kctx.get("pctFromMa20", 0)
        if trend == "上升趋势":
            suggestions.append(
                f"买入时股价已远离MA20(+{pct_ma20}%)追高，建议在回踩MA20时买入而非追涨"
            )
        else:
            suggestions.append("追高买入风险大，建议在缩量回调至支撑位时买入")

    # 卖早提示（扩大匹配范围）
    early_keywords = ["卖早了", "稍早离场", "上升趋势卖早了"]
    early_sells = [s for s in sell_reviews
                   if any(k in (s.get("label") or "") for k in early_keywords)]
    if len(early_sells) >= 2:
        suggestions.append(
            f"出现 {len(early_sells)} 次卖早离场，建议设置移动止盈线，上升趋势中不宜过早清仓"
        )
    elif len(early_sells) == 1:
        es = early_sells[0]
        kctx = es.get("klineContext", {})
        trend = kctx.get("trend", "")
        if trend == "上升趋势":
            suggestions.append(
                "1次上升趋势中过早卖出，建议上升趋势中使用移动止盈（如跌破MA20再卖）替代主观判断"
            )

    # 在下跌趋势中买入的提示
    bad_buys = [b for b in buy_reviews
                if b.get("klineContext", {}).get("trendDir") == "down"
                and b.get("score", 50) < 40]
    if len(bad_buys) >= 2:
        suggestions.append(
            f"有 {len(bad_buys)} 次在下跌趋势中买入，建议等待MA5上穿MA10形成金叉后再考虑建仓"
        )

    # 持仓周期建议
    dist = holding_stats.get("distribution", {})
    max_cat = max(dist, key=dist.get) if dist else ""
    if max_cat == "1-3天" and dist.get("1-3天", 0) > 50:
        suggestions.append(
            "超短线交易占比过高，建议适当延长持仓至中线（11-30天）以提高胜率"
        )

    # 止损纪律
    sl = stop_loss_stats
    if sl.get("over10pctCount", 0) >= 2:
        suggestions.append(
            f"有 {sl['over10pctCount']} 次浮亏超过 -10% 仍持有，建议严格执行 -8% 止损线"
        )

    if not suggestions:
        suggestions.append("操作纪律良好，建议继续保持")

    return suggestions[:5]


def _build_summary(details: List[Dict]) -> Dict[str, Any]:
    """构建全局统计摘要"""
    if not details:
        return _empty_summary()

    total_stocks = len(details)
    total_trades = sum(len(d.get("buyReviews", [])) + len(d.get("sellReviews", [])) for d in details)
    valid_scores = [d["score"] for d in details if d.get("score", 0) > 0]
    avg_score = round(sum(valid_scores) / len(valid_scores)) if valid_scores else 0

    total_chase = sum(d.get("chaseBuyCount", 0) for d in details)
    total_chase_loss = round(sum(d.get("chaseBuyLoss", 0) for d in details), 2)
    total_panic = sum(d.get("panicSellCount", 0) for d in details)
    total_panic_loss = round(sum(d.get("panicSellLoss", 0) for d in details), 2)

    # 最优持仓周期
    all_dist = defaultdict(float)
    for d in details:
        dist = d.get("holdingStats", {}).get("distribution", {})
        for k, v in dist.items():
            all_dist[k] += v
    best_period = max(all_dist, key=all_dist.get) if all_dist else "未知"

    return {
        "totalStocks": total_stocks,
        "totalTrades": total_trades,
        "avgOperationScore": avg_score,
        "chaseBuyCount": total_chase,
        "chaseBuyLoss": total_chase_loss,
        "panicSellCount": total_panic,
        "panicSellLoss": total_panic_loss,
        "bestHoldingPeriod": best_period,
        "suggestedStopLoss": 8,  # 建议止损线
    }


def _empty_summary() -> Dict[str, Any]:
    return {
        "totalStocks": 0,
        "totalTrades": 0,
        "avgOperationScore": 0,
        "chaseBuyCount": 0,
        "chaseBuyLoss": 0,
        "panicSellCount": 0,
        "panicSellLoss": 0,
        "bestHoldingPeriod": "未知",
        "suggestedStopLoss": 8,
    }