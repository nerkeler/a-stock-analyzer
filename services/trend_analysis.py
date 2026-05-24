"""
多周期趋势计算与分析工具
"""
import logging
import pandas as pd
import numpy as np


# ─────────────────────────────────────────────────────────────────
# 多周期趋势计算
# ─────────────────────────────────────────────────────────────────


def _compute_trend(closes: np.ndarray, ma5: np.ndarray, ma10: np.ndarray,
                   ma20: np.ndarray, volumes: np.ndarray) -> dict:
    """根据价格、均线、成交量计算单周期趋势"""
    n = len(closes)
    if n < 5:
        return {"trend": "neutral", "strength": 0}

    cur_close = closes[-1]
    cur_ma20 = ma20[-1] if not np.isnan(ma20[-1]) else cur_close
    price_vs_ma20 = (cur_close - cur_ma20) / cur_ma20 * 100 if cur_ma20 != 0 else 0

    ma_bull = (ma5[-1] > ma10[-1] > ma20[-1])
    ma_bear = (ma5[-1] < ma10[-1] < ma20[-1])

    recent_momentum = 0
    if n >= 5:
        momentum = (closes[-1] - closes[-5]) / closes[-5] * 100 if closes[-5] != 0 else 0
        recent_momentum = momentum

    score = 0
    if price_vs_ma20 > 2:
        score += 30
    elif price_vs_ma20 > 0:
        score += 15
    elif price_vs_ma20 < -2:
        score -= 30
    elif price_vs_ma20 < 0:
        score -= 15

    if ma_bull:
        score += 30
    elif ma_bear:
        score -= 30

    if recent_momentum > 3:
        score += 20
    elif recent_momentum > 1:
        score += 10
    elif recent_momentum < -3:
        score -= 20
    elif recent_momentum < -1:
        score -= 10

    strength = max(0, min(100, 50 + score))
    if strength >= 60:
        trend = "up"
    elif strength <= 40:
        trend = "down"
    else:
        trend = "neutral"
    return {"trend": trend, "strength": int(strength)}


def _calc_ma(closes: np.ndarray, period: int) -> np.ndarray:
    """计算移动平均线"""
    result = np.full_like(closes, np.nan, dtype=float)
    for i in range(period - 1, len(closes)):
        result[i] = np.mean(closes[i - period + 1:i + 1])
    return result


# ─────────────────────────────────────────────────────────────────
# 共享K线预处理（消除重复的 DataFrame 创建 + MA 计算）
# ─────────────────────────────────────────────────────────────────


def _prepare_kline_data(klines: list) -> dict | None:
    """共享预处理：返回 DataFrame + numpy 数组 + MA 值"""
    if not klines or len(klines) < 5:
        return None
    df = pd.DataFrame(klines)
    df["date"] = pd.to_datetime(df["date"])
    df = df.sort_values("date").reset_index(drop=True)
    closes = df["close"].values
    volumes = df["volume"].values.astype(float)
    highs = df["high"].values
    lows = df["low"].values
    n = len(closes)
    ma5 = _calc_ma(closes, 5)
    ma10 = _calc_ma(closes, 10)
    ma20 = _calc_ma(closes, 20)
    ma30 = _calc_ma(closes, 30) if n >= 30 else np.full(n, np.nan, dtype=float)
    ma60 = _calc_ma(closes, 60) if n >= 60 else np.full(n, np.nan, dtype=float)
    return {
        "df": df, "closes": closes, "volumes": volumes,
        "highs": highs, "lows": lows,
        "ma5": ma5, "ma10": ma10, "ma20": ma20, "ma30": ma30, "ma60": ma60,
    }


# ─────────────────────────────────────────────────────────────────
# 多周期趋势（接收预处理数据，不再重新创建 DataFrame）
# ─────────────────────────────────────────────────────────────────


def _compute_multi_timeframe_trend(kdata: dict) -> dict:
    """计算日/周/月三个周期的趋势及共振状态（接收 _prepare_kline_data 返回值）"""
    if kdata is None:
        return {"daily": {"trend": "neutral", "strength": 0},
                "weekly": {"trend": "neutral", "strength": 0},
                "monthly": {"trend": "neutral", "strength": 0},
                "共振": "数据不足"}

    df = kdata["df"]
    closes_all = kdata["closes"]
    volumes_all = kdata["volumes"]
    ma5_all = kdata["ma5"]
    ma10_all = kdata["ma10"]
    ma20_all = kdata["ma20"]

    def trend_for_period(period_closes, period_volumes, period_ma5, period_ma10, period_ma20):
        if len(period_closes) < 5:
            return {"trend": "neutral", "strength": 0}
        return _compute_trend(period_closes, period_ma5, period_ma10, period_ma20, period_volumes)

    # 日线：直接取最后120条
    daily_df = df.tail(120)
    daily_trend = trend_for_period(
        daily_df["close"].values,
        daily_df["volume"].values.astype(float),
        _calc_ma(daily_df["close"].values, 5),
        _calc_ma(daily_df["close"].values, 10),
        _calc_ma(daily_df["close"].values, 20),
    )

    # 周线聚合
    weekly_df = df.set_index("date").resample("W-FRI", label="right", closed="right").agg(
        {"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"}
    ).dropna()
    weekly_trend = trend_for_period(
        weekly_df["close"].values,
        weekly_df["volume"].values,
        _calc_ma(weekly_df["close"].values, 5),
        _calc_ma(weekly_df["close"].values, 10),
        _calc_ma(weekly_df["close"].values, 20),
    )

    # 月线聚合
    monthly_df = df.set_index("date").resample("ME", label="right", closed="right").agg(
        {"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"}
    ).dropna()
    monthly_trend = trend_for_period(
        monthly_df["close"].values,
        monthly_df["volume"].values,
        _calc_ma(monthly_df["close"].values, 5),
        _calc_ma(monthly_df["close"].values, 10),
        _calc_ma(monthly_df["close"].values, 20),
    )

    # 共振判断
    trends = [daily_trend["trend"], weekly_trend["trend"], monthly_trend["trend"]]
    if all(t == "up" for t in trends):
        resonance = "日周月三周期共振向上"
    elif all(t == "down" for t in trends):
        resonance = "日周月三周期共振向下"
    elif trends.count("up") >= 2:
        resonance = "日周月两周期共振向上"
    elif trends.count("down") >= 2:
        resonance = "日周月两周期共振向下"
    elif trends.count("neutral") >= 2:
        resonance = "多周期方向不明"
    else:
        up_periods = [name for name, t in zip(["日线", "周线", "月线"], trends) if t == "up"]
        dn_periods = [name for name, t in zip(["日线", "周线", "月线"], trends) if t == "down"]
        parts = []
        if up_periods:
            parts.append("".join(up_periods) + "向上")
        if dn_periods:
            parts.append("".join(dn_periods) + "向下")
        resonance = "、".join(parts) if parts else "多周期震荡"

    return {
        "daily": daily_trend,
        "weekly": weekly_trend,
        "monthly": monthly_trend,
        "共振": resonance,
    }


# ─────────────────────────────────────────────────────────────────
# 自然语言趋势描述（接收预处理数据，不再重新创建 DataFrame）
# ─────────────────────────────────────────────────────────────────


def _calc_macd(closes: np.ndarray, fast: int = 12, slow: int = 26, signal: int = 9):
    """计算MACD柱（DIF - DEA）"""
    if len(closes) < slow + signal:
        return np.array([0.0])
    ema_fast = pd.Series(closes).ewm(span=fast, adjust=False).mean().values
    ema_slow = pd.Series(closes).ewm(span=slow, adjust=False).mean().values
    dif = ema_fast - ema_slow
    signal_line = pd.Series(dif).ewm(span=signal, adjust=False).mean().values
    histogram = dif - signal_line
    return histogram


def generate_trend_description(kdata: dict, signals_result: dict | None) -> str:
    """基于预处理K线数据和信号结果生成中文趋势描述"""
    if kdata is None:
        return "数据不足，无法生成趋势描述"

    closes = kdata["closes"]
    volumes = kdata["volumes"]
    highs = kdata["highs"]
    lows = kdata["lows"]
    ma5 = kdata["ma5"]
    ma10 = kdata["ma10"]
    ma20 = kdata["ma20"]
    ma30 = kdata["ma30"]
    ma60 = kdata["ma60"]
    df = kdata["df"]

    # ── 1. 资金流向（量价关系）──────────────────────────
    vol_trend = (volumes[-1] - volumes[-5]) / max(volumes[-5], 1) * 100 if volumes[-5] != 0 else 0
    price_trend = (closes[-1] - closes[-5]) / closes[-5] * 100 if closes[-5] != 0 else 0

    if vol_trend > 20 and price_trend > 3:
        money_flow = "资金大幅流入"
    elif vol_trend > 10 and price_trend > 1:
        money_flow = "资金温和流入"
    elif vol_trend > 20 and abs(price_trend) < 1:
        money_flow = "资金流入但价格滞涨"
    elif vol_trend < -20 and price_trend < -3:
        money_flow = "资金大幅流出"
    elif vol_trend < -10 and price_trend < -1:
        money_flow = "资金温和流出"
    elif vol_trend < -20 and price_trend > 1:
        money_flow = "资金流出但价格上涨"
    elif vol_trend > 10 and price_trend < -1:
        money_flow = "资金流入但价格下跌"
    elif abs(vol_trend) < 10 and abs(price_trend) < 2:
        money_flow = "资金进出僵持"
    else:
        money_flow = "资金动向不明"

    # ── 2. MACD状态 ─────────────────────────────────────
    macd_hist = _calc_macd(closes)
    macd_latest = macd_hist[-1] if len(macd_hist) > 0 else 0
    macd_prev = macd_hist[-2] if len(macd_hist) > 1 else macd_hist[-1]
    macd_amplifying = abs(macd_latest) > abs(macd_prev)

    if macd_latest > 0 and macd_amplifying:
        macd_state = "MACD红柱放大（多头动能增强）"
    elif macd_latest > 0 and not macd_amplifying:
        macd_state = "MACD红柱收缩（多头动能减弱）"
    elif macd_latest < 0 and macd_amplifying:
        macd_state = "MACD绿柱放大（空头动能增强）"
    elif macd_latest < 0 and not macd_amplifying:
        macd_state = "MACD绿柱收缩（空头动能减弱）"
    else:
        macd_state = "MACD零轴附近徘徊"

    # ── 3. 均线排列 ─────────────────────────────────────
    last_idx = -1
    valid_ma5 = ma5[last_idx] if not np.isnan(ma5[last_idx]) else closes[last_idx]
    valid_ma10 = ma10[last_idx] if not np.isnan(ma10[last_idx]) else closes[last_idx]
    valid_ma20 = ma20[last_idx] if not np.isnan(ma20[last_idx]) else closes[last_idx]
    valid_ma30 = ma30[last_idx] if not np.isnan(ma30[last_idx]) else closes[last_idx]
    valid_ma60 = ma60[last_idx] if len(ma60) > 0 and not np.isnan(ma60[last_idx]) else closes[last_idx]

    cur_close = closes[last_idx]

    short_bull = valid_ma5 > valid_ma10 > valid_ma20
    short_bear = valid_ma5 < valid_ma10 < valid_ma20
    medium_bull = valid_ma10 > valid_ma20 > valid_ma30
    medium_bear = valid_ma10 < valid_ma20 < valid_ma30

    price_above_ma20 = cur_close > valid_ma20
    price_above_ma60 = cur_close > valid_ma60 if len(closes) >= 60 else True

    if short_bull and medium_bull and price_above_ma20:
        ma_arrangement = "均线多头排列（强势上涨格局）"
    elif short_bear and medium_bear and not price_above_ma20:
        ma_arrangement = "均线空头排列（弱势下跌格局）"
    elif short_bull and not medium_bull:
        ma_arrangement = "均线短期多头但中期混乱（震荡整理）"
    elif short_bear and not medium_bear:
        ma_arrangement = "均线短期空头但中期混乱（反弹受阻）"
    elif price_above_ma20 and price_above_ma60:
        ma_arrangement = "价格站上中短期均线（偏多格局）"
    elif not price_above_ma20:
        ma_arrangement = "价格跌破均线系统（偏空格局）"
    else:
        ma_arrangement = "均线纠结（方向待确认）"

    # ── 4. 多周期共振状态 ───────────────────────────────
    try:
        mtf = _compute_multi_timeframe_trend(kdata)
        resonance = mtf.get("共振", "多周期方向不明")
    except Exception as e:
        logging.warning("Multi-timeframe trend computation failed: %s", e)
        resonance = "多周期信号获取失败"

    # ── 5. 综合判断 ─────────────────────────────────────
    score = 0
    if short_bull:
        score += 2
    elif short_bear:
        score -= 2
    if price_above_ma20:
        score += 1
    else:
        score -= 1
    if macd_latest > 0:
        score += 1
    else:
        score -= 1
    if "流入" in money_flow:
        score += 1
    elif "流出" in money_flow:
        score -= 1

    if signals_result and signals_result.get("signals"):
        sig_summary = signals_result.get("summary", {})
        bullish = sig_summary.get("bullish", 0)
        bearish = sig_summary.get("bearish", 0)
        score += (bullish - bearish) * 0.5

    if score >= 4:
        verdict = "强势拉升"
    elif score >= 2:
        verdict = "震荡偏强"
    elif score >= 0:
        verdict = "震荡整理"
    elif score >= -2:
        verdict = "震荡偏弱"
    else:
        verdict = "弱势回调"

    parts = [
        f"【资金】{money_flow}",
        f"【MACD】{macd_state}",
        f"【均线】{ma_arrangement}",
        f"【共振】{resonance}",
        f"【综合】{verdict}",
    ]
    return " | ".join(parts)