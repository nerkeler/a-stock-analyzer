"""K线辅助函数"""
from typing import List, Dict, Any, Optional, Tuple
import pandas as pd
import numpy as np
from scipy import stats
from services.sina_kline import fetch_kline

def _kline_to_df(klines: List[dict]) -> pd.DataFrame:
    df = pd.DataFrame(klines)
    if df.empty:
        return df
    df["date"] = pd.to_datetime(df["date"])
    df = df.sort_values("date").reset_index(drop=True)
    return df


def _find_prev_trading_day(dates: List[str], target_date: str) -> int:
    """找到离 target_date 最近的前一个（含当天）交易日索引。处理周末/假日录入。"""
    if target_date in dates:
        return dates.index(target_date)
    # 二分查找最近的前一个
    lo, hi = 0, len(dates) - 1
    while lo <= hi:
        mid = (lo + hi) // 2
        if dates[mid] <= target_date:
            lo = mid + 1
        else:
            hi = mid - 1
    return hi  # hi 是最后一个 <= target_date 的索引, -1 表示没有


def _calc_pct_rank(series: pd.Series, value: float) -> float:
    """计算 value 在 series 中的百分位 (0~100)"""
    return float(stats.percentileofscore(series, value))


def _calc_ma_trend(df: pd.DataFrame, ma_period: int = 20) -> Optional[float]:
    """计算 MA 方向：正值=向上，负值=向下"""
    if len(df) < ma_period + 5:
        return None
    ma_series = df["close"].rolling(ma_period).mean()
    recent = ma_series.tail(5).values
    if len(recent) < 2:
        return None
    return float(recent[-1] - recent[0])


def _calc_avg_volume(df: pd.DataFrame, period: int = 20) -> float:
    """计算 period 日均量"""
    return float(df["volume"].tail(period).mean()) if len(df) >= period else float(df["volume"].mean())


def _calc_forward_max_rise(klines_by_date: Dict[str, dict], sell_date: str,
                           forward_days: int = 5) -> Tuple[float, float]:
    """计算卖出后 forward_days 内的最高涨幅 和 同期大盘涨幅"""
    dates = sorted(klines_by_date.keys())
    idx = _find_prev_trading_day(dates, sell_date)
    if idx < 0:
        return 0.0, 0.0

    end_idx = min(idx + forward_days, len(dates) - 1)
    if end_idx <= idx:
        return 0.0, 0.0

    base_date = dates[idx]
    sell_close = klines_by_date[base_date]["close"]
    max_close = max(klines_by_date[d]["close"] for d in dates[idx + 1:end_idx + 1])
    max_rise = (max_close / sell_close - 1) * 100

    # 计算同期大盘（sh000001）涨幅
    market_rise = 0.0
    try:
        _, idx_klines = fetch_kline("sh000001", 500)
        idx_map = {k["date"]: k["close"] for k in idx_klines}
        idx_dates = sorted(idx_map.keys())
        base_idx = _find_prev_trading_day(idx_dates, base_date)
        end_idx_mkt = _find_prev_trading_day(idx_dates, dates[end_idx])
        if base_idx >= 0 and end_idx_mkt >= 0 and end_idx_mkt > base_idx:
            market_rise = (idx_map[idx_dates[end_idx_mkt]] / idx_map[idx_dates[base_idx]] - 1) * 100
    except Exception:
        pass

    return round(max_rise, 2), round(market_rise, 2)


def _calc_drawdown_after_buy(klines_by_date: Dict[str, dict], buy_date: str,
                              max_lookback: int = 60) -> float:
    """计算买入后的最大回撤深度（百分比，负值）"""
    dates = sorted(klines_by_date.keys())
    idx = _find_prev_trading_day(dates, buy_date)
    if idx < 0:
        return 0.0

    end_idx = min(idx + max_lookback, len(dates))
    if end_idx <= idx:
        return 0.0

    buy_close = klines_by_date[buy_date]["close"]
    min_close = min(klines_by_date[d]["low"] for d in dates[idx:end_idx])
    return round((min_close / buy_close - 1) * 100, 2)


# ══════════════════════════════════════════════════════════
# K线技术上下文（用于买卖点分析）
# ══════════════════════════════════════════════════════════

def _calc_kline_context(df: pd.DataFrame, idx: int) -> Dict[str, Any]:
    """计算买入/卖出点的K线技术上下文：MA排列、MACD、量价、K线形态"""
    ctx = {}
    if idx < 5 or idx >= len(df):
        return ctx

    prices = df["close"]
    high = df["high"]
    low = df["low"]
    opens = df["open"]

    # 均线
    ctx["ma5"] = round(float(prices.iloc[max(0, idx - 4):idx + 1].mean()), 3)
    ctx["ma10"] = round(float(prices.iloc[max(0, idx - 9):idx + 1].mean()), 3)
    ctx["ma20"] = round(float(prices.iloc[max(0, idx - 19):idx + 1].mean()), 3)
    if idx >= 59:
        ctx["ma60"] = round(float(prices.iloc[max(0, idx - 59):idx + 1].mean()), 3)

    # MA排列 → 趋势判断
    ma5, ma10, ma20 = ctx["ma5"], ctx["ma10"], ctx["ma20"]
    if ma5 > ma10 > ma20:
        ctx["trend"] = "上升趋势"
        ctx["trendDir"] = "up"
    elif ma5 < ma10 < ma20:
        ctx["trend"] = "下跌趋势"
        ctx["trendDir"] = "down"
    else:
        ctx["trend"] = "震荡盘整"
        ctx["trendDir"] = "side"

    # 价格相对MA20
    cur_price = float(prices.iloc[idx])
    cur_high = float(high.iloc[idx])
    cur_low = float(low.iloc[idx])
    ctx["price"] = round(cur_price, 3)
    ctx["pctFromMa20"] = round((cur_price / ma20 - 1) * 100, 2) if ma20 > 0 else 0
    ctx["ma5Gap"] = round((cur_price / ma5 - 1) * 100, 2)  # 偏离MA5幅度

    # MACD简化
    ema12 = prices.ewm(span=12).mean()
    ema26 = prices.ewm(span=26).mean()
    macd_line = ema12 - ema26
    signal_line = macd_line.ewm(span=9).mean()
    ctx["macd"] = round(float(macd_line.iloc[idx]), 4)
    ctx["macdSignal"] = round(float(signal_line.iloc[idx]), 4)
    macd_hist = macd_line - signal_line
    ctx["macdHistogram"] = round(float(macd_hist.iloc[idx]), 4)
    if idx > 0:
        prev_hist = float(macd_hist.iloc[idx - 1])
        ctx["macdTurning"] = "红柱缩短" if ctx["macdHistogram"] < prev_hist else "红柱扩大" if ctx["macdHistogram"] > prev_hist else "不变"

    # 成交量
    avg_vol_20 = float(df["volume"].iloc[max(0, idx - 19):idx + 1].mean())
    cur_vol = float(df.iloc[idx]["volume"])
    ctx["volRatio"] = round(cur_vol / avg_vol_20, 2) if avg_vol_20 > 0 else 0
    ctx["volText"] = "放量" if ctx["volRatio"] > 1.5 else "缩量" if ctx["volRatio"] < 0.6 else "正常"

    # 近期涨跌
    ctx["recent5d"] = round((cur_price / float(prices.iloc[max(0, idx - 5)]) - 1) * 100, 2)
    ctx["recent10d"] = round((cur_price / float(prices.iloc[max(0, idx - 10)]) - 1) * 100, 2) if idx >= 10 else 0

    # K线形态
    open_p = float(opens.iloc[idx])
    close_p = float(prices.iloc[idx])
    ctx["isUp"] = close_p > open_p
    ctx["candleType"] = "阳线" if close_p > open_p else "阴线"
    body = abs(close_p - open_p)
    upper_shadow = cur_high - max(open_p, close_p)
    lower_shadow = min(open_p, close_p) - cur_low
    ctx["longLowerShadow"] = lower_shadow > body * 1.5  # 长下影=止跌信号
    ctx["longUpperShadow"] = upper_shadow > body * 1.5  # 长上影=遇阻信号

    # 近期连续走势
    if idx >= 4:
        recent_closes = [float(prices.iloc[idx - i]) for i in range(5)]
        ctx["consecutiveDown"] = all(recent_closes[i] >= recent_closes[i + 1] for i in range(4))
        ctx["consecutiveUp"] = all(recent_closes[i] <= recent_closes[i + 1] for i in range(4))

    return ctx
