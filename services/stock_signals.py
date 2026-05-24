# v3 marker
"""
个股策略信号计算模块 v3
无需 LLM，基于 pandas/numpy 计算技术指标

两组策略，共 18 个：

【基础技术组】12 个：
  趋势(5) + 反转(1) + 框架(4) + 形态(1) + 背离(1)
  - 多头趋势、均线金叉、放量突破、龙头策略、缩量回踩
  - 底部放量、箱体震荡、中枢突破、N型走势、情绪周期
  - 一阳三阴、量价背离

【量价口诀组】6 个：
  高位锁仓/派发、低位活水、量增价平/量平价升、
  缺口回踩、黄金坑、极端反弹

改进：
- 动态阈值（ATR / Z-Score 自适应）
- 冷启动保护（数据不足时返回空）
- 信号权重加成（背景 × 买点叠加）
- 向量化口诀策略
- 新增价格百分位（_pos）和年线（_ma250）
"""

import pandas as pd
import numpy as np
from typing import List, Dict, Any
import yaml
import os

# ══════════════════════════════════════════════════════════
# 策略权重配置 — 优先从 YAML 加载，其次硬编码默认值
# ══════════════════════════════════════════════════════════

_CATEGORY_GROUP_MAP = {
    "trend": "基础技术",
    "reversal": "基础技术",
    "framework": "基础技术",
    "pattern": "基础技术",
    "volume_price": "量价口诀",
}

_DEFAULT_WEIGHTS = {
    "bull_trend":        {"group": "基础技术", "background": 1.0},
    "ma_golden_cross":   {"group": "基础技术", "background": 1.0},
    "volume_breakout":   {"group": "基础技术", "background": 1.0},
    "dragon_head":       {"group": "基础技术", "background": 1.0},
    "shrink_pullback":   {"group": "基础技术", "background": 1.0, "qualifier_mult": 1.5},
    "bottom_volume":     {"group": "基础技术", "background": 1.0},
    "neutral_breakout":  {"group": "基础技术", "background": 1.0},
    "n_pattern":         {"group": "基础技术", "background": 1.0},
    "emotion_cycle":     {"group": "基础技术", "background": 1.0},
    "one_yang_three_yin": {"group": "基础技术", "background": 1.0},
    "box_oscillation":   {"group": "基础技术", "background": 0.0},
    "divergence":        {"group": "基础技术", "background": 1.5},
    "high_lock":         {"group": "量价口诀", "background": 1.0},
    "high_distribute":   {"group": "量价口诀", "background": 1.0},
    "bottom_active":     {"group": "量价口诀", "background": 1.0},
    "vol_up_price_flat": {"group": "量价口诀", "background": 1.0},
    "vol_flat_price_up": {"group": "量价口诀", "background": 1.0},
    "gap_pullback":      {"group": "量价口诀", "background": 1.0},
    "yearly_line":       {"group": "量价口诀", "background": 1.0},
    "vol_price_diverge": {"group": "量价口诀", "background": 1.0},
    "panic_rebound":     {"group": "量价口诀", "background": 1.0},
}


def _load_weights() -> dict:
    """从 config/signal_weights.yml 加载权重，失败时回退到默认值。
    加载后与默认值合并，确保 YAML 缺失的条目仍有默认值。
    """
    yml_path = os.path.join(os.path.dirname(__file__), "..", "config", "signal_weights.yml")
    try:
        with open(yml_path, encoding="utf-8") as f:
            cfg = yaml.safe_load(f)
        yml_weights = cfg.get("weights", {})
        if not yml_weights:
            return _DEFAULT_WEIGHTS.copy()

        result = _DEFAULT_WEIGHTS.copy()  # 先拿全部默认值
        for name, w in yml_weights.items():
            group = _CATEGORY_GROUP_MAP.get(w.get("category", ""), "基础技术")
            entry = {"group": group, "background": w.get("background", 1.0)}
            if "qualifier_mult" in w:
                entry["qualifier_mult"] = w["qualifier_mult"]
            result[name] = entry  # YAML 覆盖默认
        return result
    except Exception:
        return _DEFAULT_WEIGHTS.copy()


STRATEGY_WEIGHTS = _load_weights()

def compute_signals(klines: List[Dict[str, Any]]):
    """主入口：输入 K 线数据，返回所有策略命中情况"""
    if not klines or len(klines) < 5:
        return _empty_result()

    df = pd.DataFrame(klines)
    df['date'] = pd.to_datetime(df['date'])
    df = df.sort_values('date').reset_index(drop=True)
    n = len(df)

    # ── 冷启动保护 ──────────────────────────────────────
    if n < 30:
        return _empty_result()

    # ── 基础指标预处理 ──────────────────────────────────
    close = df['close']
    high  = df['high']
    low   = df['low']
    vol   = df['volume']

    df['_ma5']     = close.rolling(5).mean()
    df['_ma10']    = close.rolling(10).mean()
    df['_ma20']    = close.rolling(20).mean()
    df['_ma60']    = close.rolling(min(n, 60)).mean()
    df['_ma250']   = close.rolling(min(n, 250)).mean()   # 年线
    df['_vol_ma5'] = vol.rolling(5).mean()
    df['_vol_ratio'] = vol / df['_vol_ma5']
    df['_pct']     = close.pct_change().abs()

    # ── ATR（平均真实波幅）─────────────────────────────
    tr1 = high - low
    tr2 = (high - close.shift()).abs()
    tr3 = (low  - close.shift()).abs()
    df['_tr']    = pd.concat([tr1, tr2, tr3], axis=1).max(axis=1)
    df['_atr14'] = df['_tr'].rolling(14).mean()
    df['_atr20'] = df['_tr'].rolling(20).mean()

    # ── 波动率 Z-Score ────────────────────────────────
    df['_pct_std20']  = df['_pct'].rolling(20).std()
    df['_close_std20'] = close.rolling(20).std()

    # ── 布林带 ──────────────────────────────────────
    df['_bb_mid']   = close.rolling(20).mean()
    df['_bb_std']   = close.rolling(20).std()
    df['_bb_upper'] = df['_bb_mid'] + 2 * df['_bb_std']
    df['_bb_lower'] = df['_bb_mid'] - 2 * df['_bb_std']

    # ── 20 日高低点 ─────────────────────────────────
    df['_high20'] = high.rolling(20).max()
    df['_low20']  = low.rolling(20).min()

    # ── 成交额（万元）─────────────────────────────────
    df['_amount'] = (close * vol) / 1e4

    # ── 价格百分位：近 250 日内的位置（0=低位，1=高位）───
    # 注意：实际取 min(n, 250) 窗口，避免数据不足时全 NaN
    win250 = min(n, 250)
    rolling_low250  = low.rolling(win250).min()
    rolling_high250 = high.rolling(win250).max()
    df['_pos'] = (close - rolling_low250) / (rolling_high250 - rolling_low250 + 1e-9)

    # ── 僵尸股检测 ────────────────────────────────────
    range20 = (df['_high20'] - df['_low20']) / df['_low20']
    df['_is_zombie'] = range20 < 0.03

    # ══════════════════════════════════════════════════
    # 策略执行（共 18 个）
    # ══════════════════════════════════════════════════

    results = [
        # ── 基础技术组（12 个）───────────────────────
        _bull_trend(df),
        _ma_golden_cross(df),
        _volume_breakout(df),
        _dragon_head(df),
        _shrink_pullback(df),
        _bottom_volume(df),
        _box_oscillation(df),
        _neutral_breakout(df),
        _n_pattern(df),
        _emotion_cycle(df),
        _one_yang_three_yin(df),
        _divergence(df),
        # ── 量价口诀组（6 个）──────────────────────
        _high_low_vol(df),
        _bottom_start(df),
        _vol_price_diverge(df),
        _gap_pullback(df),
        _yearly_line(df),
        _panic_rebound(df),
    ]

    signals = [r for r in results if r["triggered"]]
    total   = len(results)

    # ── 分组统计 + 加权汇总 ──────────────────────────────
    group_stats = {"基础技术": {"total": 0, "triggered": 0, "bullish": 0, "bearish": 0},
                  "量价口诀": {"total": 0, "triggered": 0, "bullish": 0, "bearish": 0}}
    bullish_count    = 0
    bearish_count    = 0
    weighted_strength = 0.0

    # ── 评分核心逻辑：基础分 60 + 信号加减分 ──────────
    # 60 分代表中性基准，信号决定向上/向下偏移
    # 每触发一个看涨信号 +5（固定基础分），strength 决定额外加成（上限 4 分）
    # 每触发一个看跌信号 -5（固定基础分），strength 决定额外减分（上限 4 分）
    BASE_SCORE = 60
    per_bull   = 5   # 每个看涨信号的固定加分
    per_bear   = 5   # 每个看跌信号的固定减分
    str_mult   = 0.05  # strength 系数：strength=75 → 额外 ±3.75 分，单信号最多约 9 分

    for s in signals:
        info = STRATEGY_WEIGHTS.get(s["strategy"], {})
        grp  = info.get("group", "other")
        mult = info.get("qualifier_mult", 1.0)
        if grp in group_stats:
            group_stats[grp]["triggered"] += 1
        if s["direction"] == "bullish":
            bullish_count += 1
            weighted_strength += per_bull + s["strength"] * str_mult * mult
            if grp in group_stats:
                group_stats[grp]["bullish"] += 1
        elif s["direction"] == "bearish":
            bearish_count += 1
            weighted_strength -= per_bear + s["strength"] * str_mult
            if grp in group_stats:
                group_stats[grp]["bearish"] += 1

    for grp, st in group_stats.items():
        st["total"] = sum(1 for r in results
                          if STRATEGY_WEIGHTS.get(r["strategy"], {}).get("group") == grp)

    # 最终分数 = 基础60 + 信号总偏移量，范围 [0, 100]
    score = round(max(0, min(100, BASE_SCORE + weighted_strength)), 1)

    summary = {
        "total":       total,
        "triggered":  len(signals),
        "bullish":    bullish_count,
        "bearish":    bearish_count,
        "score":      score,
        "zombie":     bool(df['_is_zombie'].iloc[-1]),
        "groups":     group_stats,
        "baseScore":  BASE_SCORE,
        "perSignal":  per_bull,
    }
    return {"signals": signals, "summary": summary}


# ══════════════════════════════════════════════════════════
# 基础技术组策略（12 个）
# ══════════════════════════════════════════════════════════

def _bull_trend(df: pd.DataFrame) -> Dict[str, Any]:
    ma5, ma10, ma20 = df['_ma5'], df['_ma10'], df['_ma20']
    arr = (ma5 > ma10) & (ma10 > ma20)
    bull_days = int(arr.tail(3).sum())
    slope5  = int((ma5.diff().tail(5) > 0).sum())
    slope10 = int((ma10.diff().tail(5) > 0).sum())
    triggered = bull_days >= 2 and (slope5 >= 3 or slope10 >= 3)
    strength   = min(100, bull_days * 20 + (slope5 + slope10) * 5)
    return _mk("多头趋势", "bull_trend", triggered, "bullish" if triggered else None,
               strength, "MA5>MA10>MA20 多头排列" if triggered else None,
               f"MA5={_v(ma5.iloc[-1]):.2f} MA10={_v(ma10.iloc[-1]):.2f} MA20={_v(ma20.iloc[-1]):.2f}")


def _ma_golden_cross(df: pd.DataFrame) -> Dict[str, Any]:
    ma5, ma10, ma20 = df['_ma5'], df['_ma10'], df['_ma20']
    vr_col = df['_vol_ratio']
    g5_10  = (ma5.shift(1) <= ma10.shift(1)) & (ma5 > ma10)
    g10_20 = (ma10.shift(1) <= ma20.shift(1)) & (ma10 > ma20)
    recent_g5  = int(g5_10.tail(5).sum())
    recent_g10 = int(g10_20.tail(5).sum())
    vr     = _v(vr_col.tail(5).max())
    vol_ok = vr > 1.2
    triggered = recent_g5 > 0 or recent_g10 > 0
    strength  = min(100, recent_g5 * 30 + recent_g10 * 40 + int(vol_ok) * 30)
    signal = None
    if recent_g5 > 0 and recent_g10 > 0:
        signal = "MA5×MA10 金叉 + MA10×MA20 双金叉"
    elif recent_g5 > 0:
        signal = "MA5 上穿 MA10 金叉"
    elif recent_g10 > 0:
        signal = "MA10 上穿 MA20 金叉"
    return _mk("均线金叉", "ma_golden_cross", triggered, "bullish" if triggered else None,
                strength, signal,
                f"量比={vr:.2f}x")


def _volume_breakout(df: pd.DataFrame) -> Dict[str, Any]:
    vr_col = df['_vol_ratio']
    pct    = df['_pct']
    vr     = _v(vr_col.tail(10).max())
    vr_avg = _v(vr_col.tail(5).mean())
    atr_ok = _v(df['_atr20'].iloc[-1]) > 0
    price_chg = _v(pct.tail(5).mean())
    triggered  = vr > 2.0 or (vr_avg > 1.5 and atr_ok and price_chg > 0.3)
    strength   = min(100, int(vr * 40 + vr_avg * 20))
    max_idx  = int(vr_col.tail(10).idxmax())
    max_date = str(df.loc[max_idx, 'date'])[:10] if not pd.isna(max_idx) else "N/A"
    return _mk("放量突破", "volume_breakout", triggered, "bullish" if triggered else None,
                strength, f"量比{vr:.1f}倍放量" if triggered else None,
                f"放量日：{max_date}，量比={vr:.2f}x，5日均量比={vr_avg:.2f}x")


def _dragon_head(df: pd.DataFrame) -> Dict[str, Any]:
    close   = df['close']
    vr_col  = df['_vol_ratio']
    pct_std = df['_pct_std20']
    chg_pct = _v((close.iloc[-1] - close.iloc[-2]) / close.iloc[-2] * 100) if len(close) > 1 else 0
    vr      = _v(vr_col.iloc[-1])
    chg_zscore = chg_pct / max(_v(pct_std.iloc[-1]), 0.1)
    dyn_thr     = max(3.0, chg_zscore * 1.5)
    triggered   = chg_pct > dyn_thr and vr > 1.5
    strength    = min(100, int(chg_pct * 15 + vr * 20))
    return _mk("龙头策略", "dragon_head", triggered, "bullish" if triggered else None,
                strength,
                f"涨幅 {chg_pct:.2f}%（阈值{dyn_thr:.1f}%）" if triggered else None,
                f"量比={vr:.2f}x，Z={chg_zscore:.1f}σ")


def _shrink_pullback(df: pd.DataFrame) -> Dict[str, Any]:
    close   = df['close']
    ma5     = df['_ma5']
    vr_col  = df['_vol_ratio']
    vr = _v(vr_col.iloc[-1])
    shrunk  = vr < 0.7
    price_dev = abs(_v(close.iloc[-1]) - _v(ma5.iloc[-1])) / max(_v(ma5.iloc[-1]), 0.01)
    price_ok  = price_dev < 0.025
    ma5_up    = _v(ma5.diff().tail(3).sum()) > 0
    triggered   = bool(shrunk and price_ok and ma5_up)
    strength    = min(100, int((0.7 - vr) * 60 + int(ma5_up) * 40)) if shrunk else 0
    return _mk("缩量回踩", "shrink_pullback", triggered, "bullish" if triggered else None,
                strength, f"价格回踩MA5，量缩至{vr*100:.0f}%" if triggered else None,
                f"乖离率={price_dev*100:.1f}%，量比={vr:.2f}x")


def _bottom_volume(df: pd.DataFrame) -> Dict[str, Any]:
    close   = df['close']
    vr_col  = df['_vol_ratio']
    atr20   = df['_atr20']
    vr      = _v(vr_col.iloc[-1])
    max_loss = _v((close.iloc[-1] - close.iloc[-20]) / close.iloc[-20] * 100)
    atr_pct  = _v(atr20.iloc[-1] / close.iloc[-20] * 100)
    dyn_thr   = min(-8, -3 * atr_pct)
    big_vol   = vr > 2.5
    triggered  = big_vol and (max_loss < dyn_thr)
    strength   = min(100, int(vr * 20 + abs(max_loss) * 2))
    return _mk("底部放量", "bottom_volume", triggered, "bullish" if triggered else None,
                strength, f"底部量能放大 {vr:.1f}倍" if triggered else None,
                f"近20日跌幅={max_loss:.1f}%，量比={vr:.2f}x，ATR阈={dyn_thr:.1f}%")


def _box_oscillation(df: pd.DataFrame) -> Dict[str, Any]:
    high20  = _v(df['_high20'].iloc[-1])
    low20   = _v(df['_low20'].iloc[-1])
    current = _v(df['close'].iloc[-1])
    if high20 == 0 or np.isnan(high20) or np.isnan(low20):
        return _EMPTY("箱体震荡", "box_oscillation", "framework")
    vol_range = (high20 - low20) / low20 * 100
    price_pos = (current - low20) / (high20 - low20) * 100
    if vol_range >= 10:
        return _mk("箱体震荡", "box_oscillation", False, None, 0, None,
                   f"振幅={vol_range:.1f}%（宽幅震荡，非箱体）")
    triggered = True
    direction = "bullish" if price_pos < 40 else ("neutral" if price_pos < 70 else "bearish")
    strength  = int((10 - vol_range) * 10)
    return _mk("箱体震荡", "box_oscillation", triggered, direction, strength,
               f"价格处于箱体{price_pos:.0f}%位置",
               f"箱体区间：{low20:.2f}~{high20:.2f}（振幅{vol_range:.1f}%）")


def _neutral_breakout(df: pd.DataFrame) -> Dict[str, Any]:
    """中枢突破（原缠论）：站上10日均线 + 突破20日高点"""
    close   = df['close']
    atr20   = df['_atr20']
    zhongshu = _v(close.rolling(10).mean().iloc[-1])
    high20  = _v(df['_high20'].iloc[-1])
    if np.isnan(zhongshu) or np.isnan(high20):
        return _EMPTY("中枢突破", "neutral_breakout", "framework")
    current    = _v(close.iloc[-1])
    atr_val    = _v(atr20.iloc[-1])
    approved    = (current > zhongshu) and ((current - high20 + atr_val) > 0.5 * atr_val)
    triggered   = current > _v(close.iloc[0]) and current > high20
    strength    = min(100, int((current / zhongshu - 1) * 1000 + 50)) if zhongshu > 0 else 0
    signal      = "中枢突破 + N型确认" if approved else ("价格在中枢上方" if triggered else None)
    return _mk("中枢突破", "neutral_breakout", triggered, "bullish" if triggered else None,
                strength, signal,
                f"中枢={zhongshu:.2f}，价格={current:.2f}，ATR={atr_val:.2f}")


def _n_pattern(df: pd.DataFrame) -> Dict[str, Any]:
    """N型走势（原波浪理论）：低点抬升 + 突破前高"""
    highs  = df['high']
    lows   = df['low']
    close  = df['close']
    atr20  = df['_atr20']
    atr    = _v(atr20.iloc[-1])
    high_val  = _v(highs.iloc[-5:].max())
    low_val   = _v(lows.iloc[-5:].min())
    first_low = _v(lows.iloc[0])
    if np.isnan(high_val) or np.isnan(low_val):
        return _EMPTY("N型走势", "n_pattern", "framework")
    higher_low = low_val > first_low
    break_high = _v(close.iloc[-1]) > high_val
    n_str      = (close.iloc[-1] - low_val) / max(atr, 0.01)
    triggered   = higher_low and break_high
    strength    = min(100, int(n_str * 100)) if triggered else 0
    signal      = f"N型3浪推进中（{n_str:.1f}σ）" if n_str > 3 else "N型走势形成中"
    return _mk("N型走势", "n_pattern", triggered, "bullish" if triggered else None,
                strength, signal if triggered else None,
                f"低点={low_val:.2f} 高点={high_val:.2f} 强势={n_str:.1f}σ")


def _emotion_cycle(df: pd.DataFrame) -> Dict[str, Any]:
    close      = df['close']
    vr_col     = df['_vol_ratio']
    atr20      = _v(df['_atr20'].iloc[-1])
    close_cur  = _v(close.iloc[-1])
    recent_chg = _v(close.pct_change().tail(5).mean() * 100)
    vr         = _v(vr_col.iloc[-1])
    atr_chg    = atr20 / close_cur * 100
    fadian_thr   = max(2.0, atr_chg * 3)
    bingdian_thr  = min(-2.0, -atr_chg * 3)
    fadian  = recent_chg > fadian_thr  and vr > 2
    bingdian = recent_chg < bingdian_thr and vr < 0.5
    triggered = fadian or bingdian
    direction  = "bearish" if fadian else ("bullish" if bingdian else None)
    strength   = int(abs(recent_chg) * 20) if triggered else 0
    signal = None
    if fadian:
        signal = f"情绪过热⚠️（均幅{recent_chg:.1f}%），警惕回调"
    elif bingdian:
        signal = f"情绪冰点，关注低吸机会（均幅{recent_chg:.1f}%）"
    return _mk("情绪周期", "emotion_cycle", triggered, direction, strength, signal,
                f"近5日均幅={recent_chg:.2f}%，量比={vr:.2f}x，ATR阈={fadian_thr:.1f}%")


def _one_yang_three_yin(df: pd.DataFrame) -> Dict[str, Any]:
    """一阳三阴（向量化）：阳线后连续3根阴线，然后放量阳线收复"""
    close   = df['close']
    open_   = df['open']
    vol     = df['volume']
    vr      = df['_vol_ratio']
    n = len(df)
    if n < 8:
        return _EMPTY("一阳三阴", "one_yang_three_yin", "pattern")

    is_yang   = (close > open_).values
    close_arr = close.values
    vr_arr    = vr.values

    cond_yang4 = is_yang[:-4]                              # i-4 是阳
    cond_yin3  = (~is_yang[1:-3]) & (~is_yang[2:-2]) & (~is_yang[3:-1])  # i-3,i-2,i-1 是阴
    cond_close = close_arr[4:] > close_arr[:-4]           # 今日收盘 > 4日前
    cond_vr    = vr_arr[4:] > 1.5                          # 今日量比 > 1.5
    match_mask = cond_yang4 & cond_yin3 & cond_close & cond_vr
    match_count = int(match_mask.sum())
    last_vr   = float(vr_arr[4:][match_mask][-1]) if match_count > 0 else 0.0
    triggered  = match_count > 0
    strength   = min(100, match_count * 30 + int(last_vr * 20)) if triggered else 0
    return _mk("一阳三阴", "one_yang_three_yin", triggered, "bullish" if triggered else None,
                strength, "一阳三阴形态成立" if triggered else None,
                f"近期匹配{match_count}次")


def _divergence(df: pd.DataFrame) -> Dict[str, Any]:
    """量价背离：顶背离（价格新高+量萎缩）| 底背离（价格新低+放量）"""
    close = df['close']
    vol   = df['volume']
    atr20 = df['_atr20']
    high20 = df['_high20']
    low20  = df['_low20']
    n = len(df)
    if n < 20 or _v(atr20.iloc[-1]) == 0:
        return _EMPTY("量价背离", "divergence", "framework")

    cur_close = _v(close.iloc[-1])
    cur_high  = _v(high20.iloc[-1])
    cur_low20 = _v(low20.iloc[-1])
    vol_ma5   = _v(df['_vol_ma5'].iloc[-1])
    vol_today = _v(vol.iloc[-1])

    price_new_high = cur_close >= cur_high * 0.995
    vol_below_avg  = vol_today < vol_ma5 * 0.9
    vol_ma5_avg    = _v(df['_vol_ma5'].tail(5).mean())
    vol_shrinking  = vol_ma5_avg < _v(df['_vol_ma5'].tail(20).mean()) * 0.9

    top_div = price_new_high and (vol_below_avg or vol_shrinking)
    price_new_low = cur_close <= cur_low20 * 1.005
    vol_surge      = vol_today > vol_ma5 * 1.5
    bot_div        = price_new_low and vol_surge

    if top_div:
        return _mk("量价背离", "divergence", True, "bearish",
                    min(100, int((cur_close / cur_high * 0.995) * 50)),
                    "顶背离⚠️ 价格新高但量能萎缩，警惕回调",
                    f"价格={cur_close:.2f} 量比={vol_today/max(vol_ma5,1):.2f}x")
    elif bot_div:
        return _mk("量价背离", "divergence", True, "bullish",
                    min(100, int(vol_today / max(vol_ma5, 1) * 40)),
                    "底背离 价格新低但量能放大，看多信号",
                    f"价格={cur_close:.2f} 量比={vol_today/max(vol_ma5,1):.2f}x")
    return _EMPTY("量价背离", "divergence", "framework")


# ══════════════════════════════════════════════════════════
# 量价口诀组策略（6 个）
# 理念：将"高位/低位"量价口诀量化
# ══════════════════════════════════════════════════════════

def _high_low_vol(df: pd.DataFrame) -> Dict[str, Any]:
    """
    量价口诀：高水位时无量锁仓 vs 高位巨量派发
    _pos > 0.8 → 高位；vr < 0.6 → 锁仓；vr > 2.5 → 派发
    """
    pos = _v(df['_pos'].iloc[-1])
    vr  = _v(df['_vol_ratio'].iloc[-1])
    if pos > 0.8:
        if vr < 0.6:
            return _mk("高位锁仓", "high_lock", True, "bullish", 70,
                       "高位缩量横盘",
                       f"位置{pos*100:.1f}%，量比{vr:.2f}x（主力强锁仓）")
        if vr > 2.5:
            return _mk("巨量派发", "high_distribute", True, "bearish", 90,
                       "高位巨量炸开⚠️",
                       f"量比{vr:.2f}x（警惕主力换手出货）")
    return _EMPTY("高位量化", "high_lock", "volume_price")


def _bottom_start(df: pd.DataFrame) -> Dict[str, Any]:
    """
    量价口诀：低水位突然放量 → 大戏开始
    _pos < 0.2 + vr > 2.0 → 筹码开始归队
    """
    pos = _v(df['_pos'].iloc[-1])
    vr  = _v(df['_vol_ratio'].iloc[-1])
    if pos < 0.2:
        if vr > 2.0:
            return _mk("低位活水", "bottom_active", True, "bullish", 80,
                       "低位突然放量",
                       f"位置{pos*100:.1f}%，量比{vr:.2f}x（筹码开始归队）")
    return _EMPTY("低位量化", "bottom_active", "volume_price")


def _vol_price_diverge(df: pd.DataFrame) -> Dict[str, Any]:
    """
    量价口诀：
    - 量增价平（撤米）：量比大 + 涨跌幅 < 0.5% → 主力撤退
    - 量平价升（加仓）：量比稳定 + 涨幅 > 2%  → 多头号角
    """
    vr  = _v(df['_vol_ratio'].iloc[-1])
    pct = _v(df['_pct'].iloc[-1])     # 已是百分比（×100）
    chg = _v((df['close'].iloc[-1] - df['close'].iloc[-2]) / df['close'].iloc[-2] * 100)

    # 量增价平（价格滞涨）
    if vr > 1.8 and abs(chg) < 0.5:
        return _mk("量增价平", "vol_up_price_flat", True, "bearish", 60,
                   "量增价平警告⚠️",
                   f"量比{vr:.2f}x，价格涨幅仅{chg:.2f}%，警惕主力撤退")

    # 量平价升（量价配合良好）
    if 0.8 < vr < 1.3 and chg > 2.0:
        return _mk("量平价升", "vol_flat_price_up", True, "bullish", 75,
                   "多头号角📈",
                   f"量比{vr:.2f}x，涨幅{chg:.2f}%，加仓信号")

    return _EMPTY("量价对齐", "vol_up_price_flat", "volume_price")


def _gap_pullback(df: pd.DataFrame) -> Dict[str, Any]:
    """
    量价口诀：带缺口上攻，回踩是机会
    近 3 天内出现向上跳空缺口，当前价格回踩但不补缺口
    """
    if len(df) < 4:
        return _EMPTY("缺口策略", "gap_pullback", "pattern")

    low_arr  = df['low'].values
    high_arr = df['high'].values

    for i in range(-1, -4, -1):
        # i=-1（昨日）到 i=-3（前天）寻找向上跳空缺口
        if low_arr[i] > high_arr[i - 1]:
            gap_price = high_arr[i - 1]
            curr_low  = low_arr[-1]
            # 回踩缺口位（跌幅 < 2%）
            if curr_low >= gap_price and (curr_low - gap_price) / gap_price < 0.02:
                strength = min(100, 85 + int((0.02 - (curr_low - gap_price) / gap_price) * 100))
                return _mk("缺口回踩", "gap_pullback", True, "bullish", strength,
                           "突破缺口回踩不补📌",
                           f"缺口位{gap_price:.2f}，当前最低{curr_low:.2f}，强支撑")
    return _EMPTY("缺口策略", "gap_pullback", "pattern")


def _yearly_line(df: pd.DataFrame) -> Dict[str, Any]:
    """
    量价口诀：年线上翘，回踩是机会
    年线（MA250）向上倾斜 + 价格靠近年线 2% 以内 → 黄金坑
    """
    n = len(df)
    if n < 250:
        return _EMPTY("年线策略", "yearly_line", "trend")

    ma250    = df['_ma250']
    curr_ma  = _v(ma250.iloc[-1])
    prev_ma  = _v(ma250.iloc[-10])
    if np.isnan(curr_ma) or np.isnan(prev_ma) or curr_ma == 0:
        return _EMPTY("年线策略", "yearly_line", "trend")

    close_cur = _v(df['close'].iloc[-1])
    is_upward = curr_ma > prev_ma          # 年线上翘
    dist = (close_cur - curr_ma) / curr_ma  # 价格距年线距离

    if is_upward and 0 <= dist < 0.02:
        strength = min(100, 90 + int((0.02 - dist) * 500))
        return _mk("黄金坑", "yearly_line", True, "bullish", strength,
                   "年线上翘回踩不破📌",
                   f"年线={curr_ma:.2f}，偏离={dist*100:.2f}%，强烈看多")
    return _EMPTY("年线策略", "yearly_line", "trend")


def _panic_rebound(df: pd.DataFrame) -> Dict[str, Any]:
    """
    量价口诀：跌得狠，反弹快
    近 3 日跌幅超过 15% → 超跌反弹预警
    """
    if len(df) < 4:
        return _EMPTY("超跌策略", "panic_rebound", "reversal")

    close_cur  = _v(df['close'].iloc[-1])
    close_3d  = _v(df['close'].iloc[-4])
    if close_3d == 0:
        return _EMPTY("超跌策略", "panic_rebound", "reversal")

    recent_drop = (close_cur - close_3d) / close_3d * 100
    if recent_drop < -15:
        strength = min(100, int(abs(recent_drop) * 3))
        return _mk("极端反弹", "panic_rebound", True, "bullish", strength,
                   f"超跌反弹预警⚡（3日-{abs(recent_drop):.1f}%）",
                   f"3日跌幅{recent_drop:.1f}%，寻找错位利润")
    return _EMPTY("超跌策略", "panic_rebound", "reversal")


# ══════════════════════════════════════════════════════════
# 工具函数
# ══════════════════════════════════════════════════════════

def _v(val) -> float:
    if val is None or (isinstance(val, float) and np.isnan(val)):
        return 0.0
    return float(val)


def _mk(name: str, strategy: str, triggered: bool,
        direction: str | None, strength: int,
        signal: str | None, detail: str) -> Dict[str, Any]:
    return {
        "name":      name,
        "strategy":   strategy,
        "category":   _cat(strategy),
        "triggered":  triggered,
        "direction":  direction,
        "strength":  max(0, min(100, strength)),
        "signal":     signal,
        "detail":     detail or "",
    }


def _EMPTY(name: str, strategy: str, category: str) -> Dict[str, Any]:
    return _mk(name, strategy, False, None, 0, None, "")


def _empty_result() -> Dict[str, Any]:
    return {
        "signals": [],
        "summary": {"total": 18, "triggered": 0, "bullish": 0, "bearish": 0,
                     "score": 0.0, "zombie": False,
                     "groups": {"基础技术": {"total": 12, "triggered": 0, "bullish": 0, "bearish": 0},
                                "量价口诀": {"total": 6,  "triggered": 0, "bullish": 0, "bearish": 0}}},
    }


def _cat(strategy: str) -> str:
    m = {
        "bull_trend": "trend",    "ma_golden_cross": "trend",
        "volume_breakout": "trend", "dragon_head": "trend",
        "shrink_pullback": "trend",
        "bottom_volume": "reversal",
        "neutral_breakout": "framework", "n_pattern": "framework",
        "emotion_cycle": "framework", "box_oscillation": "framework",
        "one_yang_three_yin": "pattern",
        "divergence": "framework",
        # 量价口诀
        "high_lock": "volume_price", "high_distribute": "volume_price",
        "bottom_active": "volume_price",
        "vol_up_price_flat": "volume_price", "vol_flat_price_up": "volume_price",
        "gap_pullback": "pattern", "yearly_line": "trend",
        "panic_rebound": "reversal",
        "high_low_vol": "volume_price", "bottom_start": "volume_price",
        "vol_price_diverge": "volume_price",
    }
    return m.get(strategy, "unknown")
