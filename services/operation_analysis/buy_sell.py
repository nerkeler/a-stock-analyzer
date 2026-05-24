"""买卖点分析"""
from typing import List, Dict, Any, Optional, Tuple
import pandas as pd
import numpy as np
from .models import TradeRecord
from .kline_context import (
    _kline_to_df, _find_prev_trading_day, _calc_pct_rank,
    _calc_ma_trend, _calc_avg_volume, _calc_forward_max_rise,
    _calc_drawdown_after_buy, _calc_kline_context,
)

def _gen_buy_advice(ctx: Dict[str, Any], forward5d: float) -> str:
    """根据K线技术上下文生成买入操作评价文字"""
    if not ctx:
        return "K线数据不足"
    parts = []
    trend = ctx.get("trend", "")
    pct_ma20 = ctx.get("pctFromMa20", 0)
    vol_text = ctx.get("volText", "")
    recent5d = ctx.get("recent5d", 0)
    is_up = ctx.get("isUp", True)
    ls = ctx.get("longLowerShadow", False)
    us = ctx.get("longUpperShadow", False)
    ma5gap = ctx.get("ma5Gap", 0)
    macd_hist = ctx.get("macdHistogram", 0)
    macd_turning = ctx.get("macdTurning", "")
    down = ctx.get("consecutiveDown", False)
    up = ctx.get("consecutiveUp", False)

    # 趋势判断
    if trend == "下跌趋势":
        if pct_ma20 < -8:
            parts.append(f"严重偏离MA20({pct_ma20}%)，超跌状态")
            if ls:
                parts.append("出现长下影止跌信号")
            else:
                parts.append("未出现明确止跌信号，不宜抄底")
        elif pct_ma20 < -3:
            parts.append(f"在MA20下方{pct_ma20}%，处于弱势区间")
            if down:
                parts.append("连续阴线下跌中，应等待放量企稳再介入")
            else:
                parts.append("短期有企稳迹象，但MA5<MA10<MA20趋势未扭转")
        else:
            parts.append(f"靠近MA20({pct_ma20}%)，观察能否突破MA20")
    elif trend == "上升趋势":
        if pct_ma20 > 8:
            parts.append(f"已远离MA20(+{pct_ma20}%)，追高风险较大")
            if us:
                parts.append("出现长上影线，上方抛压明显")
        elif pct_ma20 > 3:
            parts.append(f"在MA20上方{pct_ma20}%，上升趋势中运行")
            if is_up and vol_text == "放量":
                parts.append("价涨量增，趋势健康")
            elif not is_up:
                parts.append("短线回调，关注MA20支撑")
        else:
            parts.append(f"回踩MA20附近({pct_ma20}%)，是趋势确认买点")
            if is_up and vol_text == "放量" and macd_hist > 0:
                parts.append("MACD金叉+放量阳线，标准右侧买点信号")
    else:  # 震荡
        if abs(pct_ma20) < 3:
            parts.append(f"在MA20附近({pct_ma20}%)盘整")
            if ls:
                parts.append("下探MA20获支撑，低吸机会")
            elif us:
                parts.append("上攻MA20受阻，等待放量突破")
        else:
            parts.append(f"偏离MA20({pct_ma20}%)，方向不明")

    # 买卖点判断
    if forward5d < -5:
        parts.append(f"⚠ 买入后5日跌{abs(forward5d)}%，此位置并非安全买点，应等待更明确的右侧信号")
    elif forward5d > 5:
        parts.append(f"✓ 买入后5日涨{forward5d}%，操作方向正确")

    return "；".join(parts)


def _gen_sell_advice(ctx: Dict[str, Any], forward_max_rise: float) -> str:
    """根据K线技术上下文生成卖出操作评价文字"""
    if not ctx:
        return "K线数据不足"
    parts = []
    trend = ctx.get("trend", "")
    pct_ma20 = ctx.get("pctFromMa20", 0)
    recent5d = ctx.get("recent5d", 0)
    ls = ctx.get("longLowerShadow", False)
    us = ctx.get("longUpperShadow", False)
    macd_hist = ctx.get("macdHistogram", 0)
    macd_turning = ctx.get("macdTurning", "")

    # 卖出时点的趋势判断
    if trend == "上升趋势":
        if pct_ma20 > 5:
            parts.append(f"处于上升趋势高位(MA20+{pct_ma20}%)，此时卖出属获利了结")
            if us:
                parts.append("出现长上影遇阻信号，卖点合理")
            else:
                parts.append("但MA5>MA10>MA20趋势完好，若未出现顶背离，右侧上涨可能未结束")
        elif pct_ma20 > 0:
            parts.append(f"在上升趋势中但股价离MA20不远(+{pct_ma20}%)，此处卖出可能卖在回调低位")
            parts.append("上升趋势中正常回调不应清仓，减仓即可")
        else:
            parts.append(f"已跌破MA20({pct_ma20}%)卖出，属于趋势破位止损")
            if not ls:
                parts.append("未见止跌信号，卖出合理")
    elif trend == "下跌趋势":
        if recent5d < -5:
            parts.append(f"在下跌趋势中卖出(近5日跌{abs(recent5d)}%)，杀跌卖出")
            parts.append("下跌趋势应尽早止损，不应等到大跌后才卖")
        else:
            parts.append(f"下跌趋势中卖出，操作方向正确")
    else:  # 震荡
        if us:
            parts.append("在震荡高位遇阻卖出，合理")
        elif ls:
            parts.append("在震荡低位卖出可能卖在地板上")
        else:
            parts.append(f"震荡市中卖出，方向选择不明")

    # 卖出后验证
    if forward_max_rise > 5:
        parts.append(f"⚠ 卖出后5日内最高涨{forward_max_rise}%，卖点明显偏早，可用移动止盈代替清仓")
    elif forward_max_rise < 0:
        parts.append(f"✓ 卖出后持续下跌，卖点正确")

    return "；".join(parts)


# ══════════════════════════════════════════════════════════
# 买入分析
# ══════════════════════════════════════════════════════════

def analyze_buy(trade: TradeRecord, df: pd.DataFrame,
                klines_by_date: Dict[str, dict]) -> Dict[str, Any]:
    """分析单笔买入质量（含K线技术分析）"""
    result = {
        "date": trade.date,
        "price": trade.price,
        "volume": trade.volume,
        "amount": trade.amount,
    }

    if df.empty or len(df) < 20:
        result["label"] = "K线数据不足(需20根)"
        result["score"] = 0
        return result

    # 找到买入日期在 df 中的位置
    mask = df["date"] == pd.Timestamp(trade.date)
    idx = int(mask.idxmax()) if mask.any() else -1
    if idx < 0:
        result["label"] = "交易日期不在K线范围内"
        result["score"] = 0
        return result
    if idx < 5:
        result["label"] = "买入前K线不足5根"
        result["score"] = 0
        return result

    # K线技术上下文（核心增强）
    kctx = _calc_kline_context(df, idx)

    # 近 20 日价格百分位
    lookback_start = max(0, idx - 19)
    price_window = df.iloc[lookback_start:idx + 1]["close"]
    pct_rank = _calc_pct_rank(price_window, trade.price)

    # 买入后 5 日/10 日涨幅
    dates_sorted = sorted(klines_by_date.keys())
    date_idx = _find_prev_trading_day(dates_sorted, trade.date)
    if date_idx < 0:
        forward5d, forward10d = 0, 0
    else:
        f5 = dates_sorted[min(date_idx + 5, len(dates_sorted) - 1)]
        f10 = dates_sorted[min(date_idx + 10, len(dates_sorted) - 1)]
        f5_close = klines_by_date[f5]["close"]
        f10_close = klines_by_date[f10]["close"]
        forward5d = round((f5_close / trade.price - 1) * 100, 2)
        forward10d = round((f10_close / trade.price - 1) * 100, 2)

    result["pctRank20d"] = round(pct_rank, 1)
    result["forward5d"] = forward5d
    result["forward10d"] = forward10d

    # K线上下文存入结果
    kctx_export = {k: v for k, v in kctx.items()
                   if not isinstance(v, (pd.Series, pd.DataFrame))}
    result["klineContext"] = kctx_export

    # 生成技术建议文字
    technical_advice = _gen_buy_advice(kctx, forward5d)
    result["technicalAdvice"] = technical_advice

    # 分类标签：以实际结果(forward5d)为主 + K线技术分析
    trend = kctx.get("trendDir", "side")
    pct_ma20 = kctx.get("pctFromMa20", 0)
    vol_text = kctx.get("volText", "")
    is_up = kctx.get("isUp", True)
    ls = kctx.get("longLowerShadow", False)
    macd_hist = kctx.get("macdHistogram", 0)

    if forward5d < -5:
        # 买入后亏损超过5%
        if pct_rank > 80:
            result["isChase"] = True
            result["isGoodTiming"] = False
            result["label"] = "追高被套"
            result["score"] = 10
            result["detail"] = (
                f"追高买入(P{int(pct_rank)})，买入后继续下跌{abs(forward5d)}%。"
                f"【K线分析】{technical_advice}"
            )
        elif pct_rank < 25:
            result["isChase"] = False
            result["isGoodTiming"] = False
            result["label"] = "抄底过早"
            result["score"] = 35
            result["detail"] = (
                f"低位买入(P{int(pct_rank)})但下跌趋势未止，买入后再跌{abs(forward5d)}%。"
                f"【K线分析】{technical_advice}"
            )
        else:
            result["isChase"] = False
            result["isGoodTiming"] = False
            result["label"] = "买后下跌"
            result["score"] = 25
            result["detail"] = (
                f"买入后5日下跌{abs(forward5d)}%，10日累计下跌{abs(forward10d)}%。"
                f"【K线分析】{technical_advice}"
            )
    elif forward5d > 5:
        # 买入后盈利超过5%
        # 用K线技术信号修正"追涨"判断
        is_right_breakout = (trend == "up" and abs(pct_ma20) < 5 and is_up and vol_text == "放量" and macd_hist > 0)
        if pct_rank < 25:
            result["isChase"] = False
            result["isGoodTiming"] = True
            result["label"] = "低吸成功"
            result["score"] = 85
            result["detail"] = (
                f"低位买入(P{int(pct_rank)})+股价上涨{forward5d}%。"
                f"【K线分析】{technical_advice}"
            )
        elif is_right_breakout:
            result["isChase"] = False
            result["isGoodTiming"] = True
            result["label"] = "右侧突破买入"
            result["score"] = 90
            result["detail"] = (
                f"放量突破，MA20附近阳线+MACD金叉。"
                f"【K线分析】{technical_advice}"
            )
        else:
            result["isChase"] = False
            result["isGoodTiming"] = True
            result["label"] = "时机较好"
            result["score"] = 75
            result["detail"] = (
                f"买入后5日上涨{forward5d}%，10日累计涨{forward10d}%。"
                f"【K线分析】{technical_advice}"
            )
    elif forward5d > 3:
        # 小幅盈利
        if pct_rank < 25:
            result["isChase"] = False
            result["isGoodTiming"] = True
            result["label"] = "低吸小盈"
            result["score"] = 75
            result["detail"] = (
                f"低位买入(P{int(pct_rank)})+短线小幅盈利{forward5d}%。"
                f"【K线分析】{technical_advice}"
            )
        elif pct_rank > 80:
            result["isChase"] = True
            result["isGoodTiming"] = True
            result["label"] = "追涨获利"
            result["score"] = 65
            result["detail"] = (
                f"追高买入(P{int(pct_rank)})但短线继续上涨{forward5d}%。"
                f"【K线分析】{technical_advice}"
            )
        else:
            result["isChase"] = False
            result["isGoodTiming"] = True
            result["label"] = "时机不错"
            result["score"] = 65
            result["detail"] = (
                f"买入后5日上涨{forward5d}%，短期方向正确。"
                f"【K线分析】{technical_advice}"
            )
    else:
        # forward5d ∈ [-5, 3]: 小幅震荡或略亏
        # 用K线分析辅助判断
        if pct_rank > 80:
            result["isChase"] = True
            result["isGoodTiming"] = False
            result["label"] = "高位追涨"
            result["score"] = 20
            result["detail"] = (
                f"追高买入(P{int(pct_rank)})，买入后横盘/微跌(forward5d={forward5d}%)。"
                f"【K线分析】{technical_advice}"
            )
        elif pct_rank < 25:
            result["isChase"] = False
            result["isGoodTiming"] = False
            result["label"] = "低位布局"
            result["score"] = 60
            result["detail"] = (
                f"低位买入(P{int(pct_rank)})，买入后未立即反弹(forward5d={forward5d}%)。"
                f"【K线分析】{technical_advice}"
            )
        elif forward5d < -2:
            result["isChase"] = False
            result["isGoodTiming"] = False
            result["label"] = "时机不佳"
            result["score"] = 30
            result["detail"] = (
                f"买入位置一般(P{int(pct_rank)})，短线下跌{abs(forward5d)}%。"
                f"【K线分析】{technical_advice}"
            )
        else:
            result["isChase"] = False
            result["isGoodTiming"] = False
            result["label"] = "时机一般"
            result["score"] = 55
            result["detail"] = (
                f"买入后5日涨跌幅{forward5d}%，方向不明。"
                f"【K线分析】{technical_advice}"
            )

    return result


# ══════════════════════════════════════════════════════════
# 卖出分析
# ══════════════════════════════════════════════════════════

def analyze_sell(trade: TradeRecord, klines_by_date: Dict[str, dict],
                 df: pd.DataFrame) -> Dict[str, Any]:
    """分析单笔卖出质量（含K线技术分析）"""
    result = {
        "date": trade.date,
        "price": trade.price,
        "volume": trade.volume,
        "amount": trade.amount,
    }

    # K线技术上下文
    kctx = None
    kctx_export = {}
    if df is not None and not df.empty:
        mask = df["date"] == pd.Timestamp(trade.date)
        idx = int(mask.idxmax()) if mask.any() else -1
        if idx >= 5:
            kctx = _calc_kline_context(df, idx)
            kctx_export = {k: v for k, v in kctx.items()
                           if not isinstance(v, (pd.Series, pd.DataFrame))}
    result["klineContext"] = kctx_export

    # 卖出后 5 日内最大涨幅 & 大盘对比
    forward_max_rise, market_change_5d = _calc_forward_max_rise(klines_by_date, trade.date, 5)

    result["forward5dMaxRise"] = forward_max_rise
    result["marketCompare5d"] = round(market_change_5d, 2)

    # 生成技术建议文字
    technical_advice = _gen_sell_advice(kctx or {}, forward_max_rise)
    result["technicalAdvice"] = technical_advice

    # 超额收益
    excess_return = forward_max_rise - market_change_5d

    # 分类标签：结合K线技术分析 + 结果
    trend = kctx.get("trendDir", "") if kctx else ""
    us = kctx.get("longUpperShadow", False) if kctx else False
    ls = kctx.get("longLowerShadow", False) if kctx else False
    pct_ma20 = kctx.get("pctFromMa20", 0) if kctx else 0
    recent5d = kctx.get("recent5d", 0) if kctx else 0
    macd_hist = kctx.get("macdHistogram", 0) if kctx else 0

    if forward_max_rise > 5 and excess_return > 2:
        # 卖早了——需要判断是否真的不该卖
        if trend == "up":
            result["label"] = "上升趋势卖早了"
            result["score"] = 15
            result["detail"] = (
                f"卖出后5日内最高涨{forward_max_rise}%，远超大盘({market_change_5d}%)。"
                f"【K线分析】{technical_advice}"
            )
        elif pct_ma20 > 5 and us:
            result["label"] = "卖早了（遇阻回落前卖出）"
            result["score"] = 30
            result["detail"] = (
                f"卖出后5日内最高涨{forward_max_rise}%。"
                f"【K线分析】{technical_advice}"
            )
        else:
            result["label"] = "卖早了"
            result["score"] = 20
            result["detail"] = (
                f"卖出后5日内最高涨{forward_max_rise}%，远超大盘({market_change_5d}%)。"
                f"【K线分析】{technical_advice}"
            )
    elif forward_max_rise > 5 and excess_return <= 2:
        # 个股弱于大盘，卖出合理
        result["label"] = "正确调仓"
        result["score"] = 65
        result["detail"] = (
            f"卖出后个股涨{forward_max_rise}%但弱于大盘。"
            f"【K线分析】{technical_advice}"
        )
    elif forward_max_rise > 3:
        result["label"] = "稍早离场"
        result["score"] = 40
        result["detail"] = (
            f"卖出后5日内最高涨{forward_max_rise}%。"
            f"【K线分析】{technical_advice}"
        )
    elif forward_max_rise > 0:
        if trend == "down":
            result["label"] = "及时止损"
            result["score"] = 80
            result["detail"] = (
                f"卖出后5日内最高仅涨{forward_max_rise}%，且在下跌趋势中卖出。"
                f"【K线分析】{technical_advice}"
            )
        elif ls:
            result["label"] = "卖在低位"
            result["score"] = 50
            result["detail"] = (
                f"卖出后最高涨{forward_max_rise}%但出现长下影止跌信号。"
                f"【K线分析】{technical_advice}"
            )
        else:
            result["label"] = "恰到好处"
            result["score"] = 75
            result["detail"] = (
                f"卖出后5日内最高仅涨{forward_max_rise}%，卖出时点精准。"
                f"【K线分析】{technical_advice}"
            )
    else:
        if trend == "up":
            result["label"] = "割肉在低位"
            result["score"] = 10
            result["detail"] = (
                f"卖出后持续下跌{forward_max_rise}%，但处于上升趋势中。"
                f"【K线分析】{technical_advice}"
            )
        else:
            result["label"] = "及时止损/止盈"
            result["score"] = 85
            result["detail"] = (
                f"卖出后5日内最高涨幅{forward_max_rise}%，成功规避后续下跌风险。"
                f"【K线分析】{technical_advice}"
            )

    return result


# ══════════════════════════════════════════════════════════
# 追涨杀跌检测
# ══════════════════════════════════════════════════════════

def detect_chase_buy(trade: TradeRecord, df: pd.DataFrame) -> bool:
    """检测是否为追涨买入：买入前 5 日累计涨幅 > 8%"""
    if df.empty or "date" not in df.columns:
        return False
    mask = df["date"] == pd.Timestamp(trade.date)
    idx = mask.idxmax() if mask.any() else -1
    if idx < 5:
        return False
    start_price = float(df.iloc[idx - 5]["close"])
    rise = (trade.price / start_price - 1) * 100
    return rise > 8


def detect_panic_sell(trade: TradeRecord, df: pd.DataFrame) -> bool:
    """检测是否为恐慌卖出：卖出前 3 日累计跌幅 > 6%"""
    if df.empty or "date" not in df.columns:
        return False
    mask = df["date"] == pd.Timestamp(trade.date)
    idx = mask.idxmax() if mask.any() else -1
    if idx < 3:
        return False
    start_price = float(df.iloc[idx - 3]["close"])
    drop = (trade.price / start_price - 1) * 100
    return drop < -6
