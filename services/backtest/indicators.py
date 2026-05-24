"""指标计算 — MACD, RSI, MA, 全指标矩阵"""
from typing import List, Dict, Any, Optional, Tuple
from datetime import datetime
import numpy as np

def macd(closes: List[float], fast: int = 12, slow: int = 26, signal: int = 9
         ) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """
    计算 MACD (MACD线, Signal线, Histogram柱).
    returns (dif_arr, dea_arr, macd_hist_arr) 与 closes 等长，前 slow-1 个为 0.
    numpy 向量化版本，代替 Python EMA 循环。
    """
    arr = np.array(closes, dtype=np.float64)
    n = len(arr)
    result_dif = np.zeros(n, dtype=np.float64)
    result_dea = np.zeros(n, dtype=np.float64)
    result_hist = np.zeros(n, dtype=np.float64)

    if n < slow:
        return result_dif, result_dea, result_hist

    k_fast = 2.0 / (fast + 1)
    k_slow = 2.0 / (slow + 1)
    k_signal = 2.0 / (signal + 1)

    # 向量化 EMA 计算
    ema_fast = np.zeros(n, dtype=np.float64)
    ema_slow = np.zeros(n, dtype=np.float64)
    ema_fast[0] = arr[0]
    ema_slow[0] = arr[0]
    for i in range(1, n):
        ema_fast[i] = arr[i] * k_fast + ema_fast[i - 1] * (1 - k_fast)
        ema_slow[i] = arr[i] * k_slow + ema_slow[i - 1] * (1 - k_slow)

    dif = ema_fast - ema_slow
    dea = np.zeros(n, dtype=np.float64)
    dea[0] = dif[0]
    for i in range(1, n):
        dea[i] = dif[i] * k_signal + dea[i - 1] * (1 - k_signal)

    result_dif = dif
    result_dea = dea
    result_hist = (dif - dea) * 2

    return result_dif, result_dea, result_hist


def _py_macd(closes: List[float], fast: int = 12, slow: int = 26, signal: int = 9
             ) -> Tuple[List[float], List[float], List[float]]:
    """Python 原生版（保留兼容，外部不调用则可删除）。"""
    n = len(closes)
    if n < slow:
        return [0.0] * n, [0.0] * n, [0.0] * n

    def ema(vals, period):
        result = []
        k = 2.0 / (period + 1)
        for i, v in enumerate(vals):
            if i == 0:
                result.append(v)
            else:
                result.append(v * k + result[-1] * (1 - k))
        return result

    ema_fast = ema(closes, fast)
    ema_slow = ema(closes, slow)
    dif = [ef - es for ef, es in zip(ema_fast, ema_slow)]
    dea = ema(dif, signal)
    macd_hist = [(d - s) * 2 for d, s in zip(dif, dea)]
    return dif, dea, macd_hist


def rsi(closes: List[float], period: int = 14) -> np.ndarray:
    """计算 RSI(0-100). period 默认 14. numpy 向量化版本."""
    arr = np.array(closes, dtype=np.float64)
    n = len(arr)
    result = np.zeros(n, dtype=np.float64) + 50.0

    if n <= period:
        return result

    deltas = np.diff(arr, prepend=arr[0])
    gains = np.where(deltas > 0, deltas, 0.0)
    losses = np.where(deltas < 0, -deltas, 0.0)

    avg_gain = np.mean(gains[1:period + 1])
    avg_loss = np.mean(losses[1:period + 1])

    for i in range(period, n):
        avg_gain = (avg_gain * (period - 1) + gains[i]) / period
        avg_loss = (avg_loss * (period - 1) + losses[i]) / period
        rs = avg_gain / (avg_loss + 1e-10)
        result[i] = 100.0 - 100.0 / (1.0 + rs)

    return result


def ma(vals: List[float], period: int) -> np.ndarray:
    """计算简单移动平均线 MA. numpy 向量化版本."""
    arr = np.array(vals, dtype=np.float64)
    n = len(arr)
    result = np.zeros(n, dtype=np.float64)
    if n < period:
        return result
    # 卷积法计算 SMA
    result[period - 1:] = np.convolve(arr, np.ones(period) / period, mode='valid')
    return result


def volume_ma(volumes: List[int], period: int) -> np.ndarray:
    """计算成交量 MA. numpy 向量化版本."""
    arr = np.array(volumes, dtype=np.float64)

# ══════════════════════════════════════════════
# 全指标矩阵计算
# ══════════════════════════════════════════════

# =============================================================================

def _ema(closes: np.ndarray, n: int) -> np.ndarray:
    """指数移动平均"""
    k = 2 / (n + 1)
    ema = np.zeros_like(closes)
    ema[0] = closes[0]
    for i in range(1, len(closes)):
        ema[i] = closes[i] * k + ema[i - 1] * (1 - k)
    return ema


def _sma(closes: np.ndarray, n: int) -> np.ndarray:
    """简单移动平均"""
    sma = np.zeros_like(closes, dtype=float)
    for i in range(n - 1, len(closes)):
        sma[i] = np.mean(closes[i - n + 1:i + 1])
    return sma


def _std(closes: np.ndarray, n: int) -> np.ndarray:
    """N日标准差"""
    std = np.zeros_like(closes, dtype=float)
    for i in range(n - 1, len(closes)):
        std[i] = np.std(closes[i - n + 1:i + 1], ddof=0)
    return std


def calc_all_indicators(ohlcv_list: list) -> dict:
    """
    计算所有常用指标，返回 dict，前 26 根 K 线数据因 window 不足返回 NaN。
    仅保留有数据的区间（开头 NaN 不发往前端）。
    """
    if not ohlcv_list:
        return {}

    o = np.array([x.get('open', 0) for x in ohlcv_list], dtype=float)
    h = np.array([x.get('high', 0) for x in ohlcv_list], dtype=float)
    l = np.array([x.get('low', 0) for x in ohlcv_list], dtype=float)
    c = np.array([x.get('close', 0) for x in ohlcv_list], dtype=float)
    v = np.array([x.get('volume', 0) for x in ohlcv_list], dtype=float)

    n = len(c)
    # 全部初始化为 NaN，最后裁掉
    result: dict = {}

    def pad(arr):
        return arr

    # ── 均线 MA ──────────────────────────────────────────────────────────────
    for period in [5, 10, 20, 30, 60]:
        key = f'ma{period}'
        result[key] = _sma(c, period)

    # ── EMA ───────────────────────────────────────────────────────────────────
    for period in [12, 26]:
        key = f'ema{period}'
        result[key] = _ema(c, period)

    # ── MACD (12,26,9) ───────────────────────────────────────────────────────
    ema12 = _ema(c, 12)
    ema26 = _ema(c, 26)
    dif = ema12 - ema26
    dea = _ema(dif, 9)
    hist = (dif - dea) * 2
    result['macd_dif'] = dif
    result['macd_dea'] = dea
    result['macd_hist'] = hist

    # ── RSI (14) ─────────────────────────────────────────────────────────────
    delta = np.diff(np.concatenate([[c[0]], c]))
    gain = np.where(delta > 0, delta, 0.0)
    loss = np.where(delta < 0, -delta, 0.0)
    avg_gain = np.zeros(n, dtype=float)
    avg_loss = np.zeros(n, dtype=float)
    # 前 14 根用简单均值
    if n > 14:
        avg_gain[14] = np.mean(gain[1:15])
        avg_loss[14] = np.mean(loss[1:15])
        for i in range(15, n):
            avg_gain[i] = (avg_gain[i - 1] * 13 + gain[i]) / 14
            avg_loss[i] = (avg_loss[i - 1] * 13 + loss[i]) / 14
    rsi = np.full(n, np.nan)
    mask = avg_loss > 0
    rsi[mask] = 100 - (100 / (1 + avg_gain[mask] / avg_loss[mask]))
    rsi[~mask] = 100
    result['rsi'] = rsi

    # ── KDJ (9,3,3) ──────────────────────────────────────────────────────────
    RSV = np.full(n, np.nan)
    for i in range(8, n):
        window = c[max(0, i - 8):i + 1]
        low_min = np.min(l[max(0, i - 8):i + 1])
        high_max = np.max(h[max(0, i - 8):i + 1])
        if high_max != low_min:
            RSV[i] = (c[i] - low_min) / (high_max - low_min) * 100
        else:
            RSV[i] = 50
    k = np.full(n, 50.0)
    d = np.full(n, 50.0)
    k[0] = 50
    d[0] = 50
    for i in range(1, n):
        k[i] = (2 / 3) * k[i - 1] + (1 / 3) * RSV[i] if not np.isnan(RSV[i]) else k[i - 1]
        d[i] = (2 / 3) * d[i - 1] + (1 / 3) * k[i] if not np.isnan(k[i]) else d[i - 1]
    j = 3 * k - 2 * d
    result['kdj_k'] = k
    result['kdj_d'] = d
    result['kdj_j'] = j

    # ── 布林带 (20, 2) ───────────────────────────────────────────────────────
    mid = _sma(c, 20)
    std20 = _std(c, 20)
    result['boll_upper'] = mid + 2 * std20
    result['boll_mid'] = mid
    result['boll_lower'] = mid - 2 * std20

    # ── WR 威廉指标 (14) ──────────────────────────────────────────────────────
    wr = np.full(n, np.nan)
    for i in range(13, n):
        high14 = np.max(h[max(0, i - 13):i + 1])
        low14 = np.min(l[max(0, i - 13):i + 1])
        if high14 != low14:
            wr[i] = (high14 - c[i]) / (high14 - low14) * -100 + 100  # 0~100
        else:
            wr[i] = 50
    result['wr'] = wr

    # ── CCI (14) ─────────────────────────────────────────────────────────────
    cci = np.full(n, np.nan)
    for i in range(13, n):
        typical = (h[i] + l[i] + c[i]) / 3
        sma_tp = np.mean((h[max(0, i - 13):i + 1] + l[max(0, i - 13):i + 1] + c[max(0, i - 13):i + 1]) / 3)
        mean_dev = np.mean(np.abs((h[max(0, i - 13):i + 1] + l[max(0, i - 13):i + 1] + c[max(0, i - 13):i + 1]) / 3 - sma_tp))
        if mean_dev != 0:
            cci[i] = (typical - sma_tp) / (0.015 * mean_dev)
        else:
            cci[i] = 0
    result['cci'] = cci

    # ── ATR (14) ─────────────────────────────────────────────────────────────
    tr = np.zeros(n - 1, dtype=float)
    tr[0] = h[0] - l[0]
    for i in range(1, n - 1):
        tr[i] = max(h[i] - l[i], abs(h[i] - c[i - 1]), abs(l[i] - c[i - 1]))
    atr = np.full(n, np.nan)
    if n > 14:
        atr[14] = np.mean(tr[1:15])
        for i in range(15, n):
            atr[i] = (atr[i - 1] * 13 + tr[i - 13]) / 14
    result['atr'] = atr

    # ── ADX (14) ─────────────────────────────────────────────────────────────
    plus_dm = np.zeros(n - 1, dtype=float)
    minus_dm = np.zeros(n - 1, dtype=float)
    for i in range(1, n):
        hp = h[i] - h[i - 1]
        hm = l[i - 1] - l[i]
        plus_dm[i - 1] = hp if hp > hm and hp > 0 else 0
        minus_dm[i - 1] = hm if hm > hp and hm > 0 else 0
    atr_s = np.zeros(n - 1, dtype=float)
    atr_s[0] = tr[0]
    for i in range(1, n - 1):
        atr_s[i] = (atr_s[i - 1] * 13 + tr[i]) / 14
    plus_di = np.zeros(n, dtype=float)
    minus_di = np.zeros(n, dtype=float)
    for i in range(14, n - 1):
        if atr_s[i] != 0:
            plus_di[i + 1] = 100 * np.mean(plus_dm[max(0, i - 13):i + 1]) / atr_s[i]
            minus_di[i + 1] = 100 * np.mean(minus_dm[max(0, i - 13):i + 1]) / atr_s[i]
    dx = np.zeros(n, dtype=float)
    for i in range(14, n):
        di_sum = plus_di[i] + minus_di[i]
        if di_sum != 0:
            dx[i] = 100 * abs(plus_di[i] - minus_di[i]) / di_sum
    adx = np.full(n, np.nan)
    if n > 27:
        adx[27] = _sma(dx[14:28], 14)[-1] if not np.isnan(np.sum(dx[14:28])) else np.nan
        for i in range(28, n):
            adx[i] = (adx[i - 1] * 13 + dx[i]) / 14
    result['adx'] = adx

    # ── OBV ───────────────────────────────────────────────────────────────────
    obv = np.zeros(n, dtype=float)
    obv[0] = v[0]
    for i in range(1, n):
        obv[i] = obv[i - 1] + v[i] if c[i] > c[i - 1] else obv[i - 1] - v[i]
    result['obv'] = obv

    # ── DMI ───────────────────────────────────────────────────────────────────
    result['dmi_plus'] = plus_di
    result['dmi_minus'] = minus_di
    result['dmi_adx'] = adx

    # ── ROC (12) ─────────────────────────────────────────────────────────────
    roc = np.full(n, np.nan)
    for i in range(12, n):
        roc[i] = (c[i] - c[i - 12]) / c[i - 12] * 100 if c[i - 12] != 0 else 0
    result['roc'] = roc

    # ── 成交量均线 VolMA ─────────────────────────────────────────────────────
    for period in [5, 20]:
        result[f'vol_ma{period}'] = _sma(v, period)

    return result


def indicators_to_dict(ohlcv_list: list) -> dict:
    """
    将所有指标打包成前端需要的扁平结构，每个指标为 number[]（已裁剪 NaN 头部）。
    """
    if not ohlcv_list:
        return {}

    raw = calc_all_indicators(ohlcv_list)

    def trim(arr):
        """去掉前方 NaN，返回普通 list"""
        arr = np.array(arr, dtype=float)
        first_valid = np.where(~np.isnan(arr))[0]
        if len(first_valid) == 0:
            return []
        return arr[first_valid[0]:].tolist()

    result: dict = {}
    for key, arr in raw.items():
        vals = trim(arr)
        if len(vals) > 0:
            # macd_dif → macd.dif（前端用 nested 结构）
            result[key] = [round(float(v), 6) for v in vals]

    return result
