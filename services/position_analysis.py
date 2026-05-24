"""
持仓决策分析引擎
基于个股信号提供四类建议：强势持有/减仓观察/加仓机会/止损离场
"""
from typing import List, Dict, Any, Optional, Tuple
import pandas as pd
from services.stock_signals import compute_signals


# ══════════════════════════════════════════════════════════
# 建议类型定义
# ══════════════════════════════════════════════════════════

ADVICE_HOLD   = "强势持有"    # score >= 60，看多做
ADVICE_WATCH  = "减仓观察"    # 40 <= score < 60，或出现顶背离
ADVICE_ADD    = "加仓机会"    # score 30~60 + 特定信号组合
ADVICE_STOP   = "止损离场"    # score <= -40，或熊市信号强烈
ADVICE_NEUTRAL = "中性等待"   # 信号不足，score 0~30


# ══════════════════════════════════════════════════════════
# 可配置阈值 — 模块级别，外部可覆盖
# ══════════════════════════════════════════════════════════

# 止损离场阈值
SCORE_STOP_THRESHOLD       = 25    # score <= 此值 → 止损
SCORE_STOP_BEARISH_MAX     = 35    # score <= 此值 且 bearish >= 一定数 → 止损
SCORE_STOP_BEARISH_COUNT   = 3     # 空头信号数量门槛

# 强势持有阈值
SCORE_HOLD_THRESHOLD       = 75    # score >= 此值 → 持有
SCORE_HOLD_MIN_THRESHOLD   = 60    # score >= 此值 且 bullish >= 一定数 → 持有
SCORE_HOLD_BULLISH_COUNT   = 4     # 多头信号数量门槛

# 加仓机会阈值
SCORE_ADD_THRESHOLD        = 50    # score >= 此值
SCORE_ADD_BULLISH_COUNT    = 2     # 任意看涨信号数量门槛

# 减仓观察阈值
SCORE_WATCH_THRESHOLD      = 55    # score < 此值 → 减仓

# 板块集中度警告阈值
SECTOR_CONCENTRATION_WARN  = 0.5   # 集中度 > 此值 → 警告

# 风险等级阈值
RISK_HIGH_THRESHOLD        = 25    # score <= 此值 → 高风险
RISK_LOW_THRESHOLD         = 75    # score >= 此值 → 低风险
RISK_BEARISH_HIGH_COUNT    = 5     # bearish >= 此值 → 中高风险
RISK_BULLISH_LOW_COUNT     = 5     # bullish >= 此值 → 中低风险

# 评分历史对比（用于 scoreDelta）
SCORE_DELTA_HISTORY_BARS   = 60    # 取前 N 根 K 线估算历史评分
SCORE_DELTA_MIN_BARS       = 40    # 至少需要这么多根 K 线才计算 delta

# 支撑/阻力计算
SUPPORT_LOOKBACK           = 20    # 近期高低点回溯周期
MA_PERIODS                 = (20, 60)  # 均线周期


# ══════════════════════════════════════════════════════════
# 四类建议规则引擎
# ══════════════════════════════════════════════════════════

def analyze_position(code: str, klines: List[Dict], positions: List[Dict] = None) -> Dict[str, Any]:
    """
    持仓分析主函数
    :param code: 股票代码
    :param klines: K 线数据
    :param positions: 持仓列表（可选，用于组合风险计算）
    :return: 趋势评分 + 建议类型 + 风险数据
    """
    if not klines or len(klines) < 30:
        return _empty_analysis(code)

    signals_result = compute_signals(klines)
    summary = signals_result["summary"]
    signals = signals_result["signals"]

    score = summary["score"]
    bullish = summary["bullish"]
    bearish = summary["bearish"]
    triggered = summary["triggered"]

    # ── 评分历史对比 ───────────────────────────────────
    score_delta = _calc_score_delta(klines)

    # ── 支撑/阻力位 ─────────────────────────────────────
    support_levels = _calc_support_levels(klines)

    # ── 建议判断核心规则 ───────────────────────────────
    advice = _decide_advice(score, bullish, bearish, signals)
    risk_level = _calc_risk_level(score, bullish, bearish, signals)

    # ── 持仓仓位建议 ────────────────────────────────────
    holding_advice = _calc_holding_advice(advice, score, score_delta, support_levels)

    # ── 板块集中度风险（如果有持仓数据）──────────────
    sector_risk = {}
    if positions:
        sector_risk = _calc_sector_risk(positions, code)

    # ── 建议理由 ─────────────────────────────────────
    reasons = _build_reasons(score, bullish, bearish, signals)

    return {
        "code": code,
        "score": score,
        "advice": advice,
        "riskLevel": risk_level,
        "signalsSummary": {
            "total": summary["total"],
            "triggered": triggered,
            "bullish": bullish,
            "bearish": bearish,
            "groups": summary.get("groups", {}),
            "baseScore": summary.get("baseScore", 60),
            "perSignal": summary.get("perSignal", 5),
        },
        "topSignals": [s for s in signals if s["triggered"]][:5],
        "reasons": reasons,
        "sectorRisk": sector_risk,
        "suggestions": _action_suggestions(advice, score, signals),
        # ── 新增字段（向后兼容）─────────────────────────
        "scoreDelta": score_delta,
        "supportLevels": support_levels,
        "holdingAdvice": holding_advice,
    }


def _calc_score_delta(klines: List[Dict]) -> float:
    """
    估算当前评分相对于 N 天前的变化量。
    取前 min(SCORE_DELTA_HISTORY_BARS, len(klines)-10) 根 K 线计算历史评分，
    用 (当前评分 - 历史评分) 作为 delta。
    数据不足时返回 0。
    """
    n = len(klines)
    if n < SCORE_DELTA_MIN_BARS:
        return 0.0

    # 历史窗口：取前面的 K 线子集，留出最近至少 10 根作为"当前"区隔
    history_bars = min(SCORE_DELTA_HISTORY_BARS, n - 10)
    if history_bars < 30:
        return 0.0

    history_klines = klines[:history_bars]
    try:
        hist_result = compute_signals(history_klines)
        hist_score = hist_result["summary"]["score"]
    except Exception:
        return 0.0

    # 当前评分用全量数据
    full_result = compute_signals(klines)
    current_score = full_result["summary"]["score"]

    return round(current_score - hist_score, 1)


def _calc_support_levels(klines: List[Dict]) -> Dict[str, Any]:
    """
    从 K 线数据计算支撑/阻力位。
    返回 { support, resistance, ma20, ma60 }，
    以 Number 表示价格，无法计算时返回 null。
    """
    result = {
        "support": None,
        "resistance": None,
        "ma20": None,
        "ma60": None,
    }

    if not klines or len(klines) < 5:
        return result

    df = pd.DataFrame(klines)
    close = df["close"]

    # 近期高低点
    lookback = min(SUPPORT_LOOKBACK, len(df))
    recent = df.tail(lookback)
    result["support"] = round(float(recent["low"].min()), 2)
    result["resistance"] = round(float(recent["high"].max()), 2)

    # 均线
    if len(klines) >= 20:
        result["ma20"] = round(float(close.tail(20).mean()), 2)
    if len(klines) >= 60:
        result["ma60"] = round(float(close.tail(60).mean()), 2)

    return result


def _calc_holding_advice(advice: str, score: float, score_delta: float,
                         support_levels: Dict[str, Any]) -> str:
    """
    生成具体的持仓仓位建议文本。
    基于建议类型、评分趋势和支撑阻力给出仓位管理指引。
    """
    # 止损离场：建议清仓或极轻仓
    if advice == ADVICE_STOP:
        return "清仓或保留极轻仓位（<10%）"

    # 加仓机会：根据趋势和支撑给出具体建议
    if advice == ADVICE_ADD:
        if score_delta > 10:
            return "可加仓至 60-80%，趋势向好"
        elif score_delta > 0:
            return "可加仓至 40-60%，关注支撑位"
        else:
            return "轻仓试探（20-40%），等待趋势确认"

    # 强势持有
    if advice == ADVICE_HOLD:
        if score_delta > 5:
            return "维持 80-100% 仓位，趋势强劲"
        elif score_delta < -10:
            return "维持 50-70% 仓位，关注高位风险"
        else:
            return "维持 60-80% 仓位，持有为主"

    # 减仓观察
    if advice == ADVICE_WATCH:
        if score_delta < -10:
            return "减仓至 20-40%，趋势走弱明显"
        else:
            return "减仓至 30-50%，观望为主"

    # 中性等待
    return "保持 20-30% 低仓位，等待方向明确"


def _decide_advice(score: float, bullish: int, bearish: int, signals: List[Dict]) -> str:
    """根据评分和信号决定建议类型（新评分：0=极弱，60=中性，100=极强）"""
    # 止损离场：分数极低或空头信号密集
    if score <= SCORE_STOP_THRESHOLD:
        return ADVICE_STOP
    if score <= SCORE_STOP_BEARISH_MAX and bearish >= SCORE_STOP_BEARISH_COUNT:
        return ADVICE_STOP

    # 强势持有：分数较高或多头信号充足
    if score >= SCORE_HOLD_THRESHOLD:
        return ADVICE_HOLD
    if score >= SCORE_HOLD_MIN_THRESHOLD and bullish >= SCORE_HOLD_BULLISH_COUNT:
        return ADVICE_HOLD

    # 加仓机会：score >= 阈值 + 任意 2 个看涨信号
    bullish_signals = [s for s in signals if s["triggered"] and s["direction"] == "bullish"]
    if score >= SCORE_ADD_THRESHOLD and len(bullish_signals) >= SCORE_ADD_BULLISH_COUNT:
        return ADVICE_ADD

    # 减仓观察：分数低于中性，或出现顶背离 / 高位派发
    if score < SCORE_WATCH_THRESHOLD:
        return ADVICE_WATCH
    has_top_div = any(s["strategy"] == "divergence" and s["direction"] == "bearish" for s in signals)
    if has_top_div and score < 70:
        return ADVICE_WATCH
    has_distribute = any(s["strategy"] == "high_distribute" and s["triggered"] for s in signals)
    if has_distribute:
        return ADVICE_WATCH

    # 中性等待
    return ADVICE_NEUTRAL


def _calc_risk_level(score: float, bullish: int, bearish: int, signals: List[Dict]) -> str:
    """计算风险等级（新评分 0-100，60=中性）"""
    if score <= RISK_HIGH_THRESHOLD:
        return "高风险"
    if score >= RISK_LOW_THRESHOLD:
        return "低风险"
    if bearish >= RISK_BEARISH_HIGH_COUNT:
        return "中高风险"
    if bullish >= RISK_BULLISH_LOW_COUNT:
        return "中低风险"
    return "中风险"


def _build_reasons(score: float, bullish: int, bearish: int, signals: List[Dict]) -> List[str]:
    """生成建议理由列表"""
    reasons = []
    if score >= 60:
        reasons.append(f"趋势评分 {score}，多头信号强（{bullish}个看涨信号）")
    elif score >= 50:
        reasons.append(f"趋势评分 {score}，偏多头（{bullish}个看涨 vs {bearish}个看跌）")
    elif score < 40:
        reasons.append(f"趋势评分 {score}，空头信号占优（{bearish}个看跌）")

    # 特殊信号原因
    signal_reasons = {
        "high_lock": "高位主力锁仓",
        "high_distribute": "高位派发风险",
        "bottom_active": "低位放量启动",
        "bottom_volume": "底部放量信号",
        "shrink_pullback": "缩量回踩支撑",
        "gap_pullback": "缺口回踩不补",
        "divergence": "量价背离预警",
    }
    for s in signals:
        if s["triggered"] and s["strategy"] in signal_reasons:
            reasons.append(signal_reasons[s["strategy"]])

    if not reasons:
        reasons.append("信号不足，等待明确方向")
    return reasons[:5]  # 最多5条


def _action_suggestions(advice: str, score: float, signals: List[Dict]) -> List[str]:
    """根据建议类型返回操作建议"""
    if advice == ADVICE_HOLD:
        return [
            "持有为主，不轻易减仓",
            f"趋势评分 {score}，多头信号强",
            "注意高位锁仓信号，防止主力撤退",
        ]
    if advice == ADVICE_ADD:
        return [
            "逢低加仓，注意控制总仓位",
            "重点关注缩量回踩机会",
            "设置动态止损位（-5%~-8%）",
        ]
    if advice == ADVICE_WATCH:
        return [
            "持仓观望，不盲目加仓",
            "关注顶背离等预警信号",
            "可考虑分批高抛降低仓位",
        ]
    if advice == ADVICE_STOP:
        return [
            "建议止损离场，控制回撤",
            "空头信号强烈，避免逆势加仓",
            "耐心等待趋势转好再入场",
        ]
    return ["耐心等待方向明确"]


def _calc_sector_risk(positions: List[Dict], code: str) -> Dict[str, Any]:
    """
    计算板块集中度风险（按持仓市值计算比例，而非按数量）。

    positions 中每个元素应包含：
        - sector (str): 板块名称
        - value (float, optional): 该持仓的市值，缺省时回退为计数
    """
    sector_map = {}       # sector -> total value (or count as fallback)
    total_value = 0.0
    has_value = False

    for pos in positions:
        sec = pos.get("sector", "未知")
        val = pos.get("value") or pos.get("marketValue") or pos.get("amount")
        if val is not None:
            try:
                val = float(val)
                has_value = True
            except (ValueError, TypeError):
                val = 1  # fallback
        else:
            val = 1  # count-based fallback
        sector_map[sec] = sector_map.get(sec, 0) + val
        total_value += val

    if not sector_map or total_value == 0:
        return {
            "concentration": 0.0,
            "topSector": "无",
            "topSectorValue": 0,
            "totalSectors": 0,
            "warning": None,
        }

    max_sector = max(sector_map.items(), key=lambda x: x[1], default=("无", 0))
    concentration = max_sector[1] / total_value if total_value > 0 else 0

    return {
        "concentration": round(concentration * 100, 1),
        "topSector": max_sector[0],
        "topSectorValue": round(max_sector[1], 2) if has_value else round(max_sector[1]),
        "totalSectors": len(sector_map),
        "sectorValues": {
            sec: round(val, 2) if has_value else int(val)
            for sec, val in sorted(sector_map.items(), key=lambda x: x[1], reverse=True)
        },
        "warning": "板块过于集中" if concentration > SECTOR_CONCENTRATION_WARN else None,
    }


def analyze_positions(codes_with_klines: List[Tuple[str, List[Dict]]],
                      positions: List[Dict] = None) -> Dict[str, Dict[str, Any]]:
    """
    批量分析多个持仓股票。

    :param codes_with_klines: list of (code, klines) tuples
    :param positions: 全局持仓列表（可选，用于板块集中度计算）
    :return: dict mapping code -> analysis result
    """
    results = {}
    for code, klines in codes_with_klines:
        try:
            # 如果传入了全局 positions，筛选该股票的板块同行作为 context
            pos_ctx = None
            if positions:
                same_sector = _filter_same_sector_positions(positions, code)
                if same_sector:
                    pos_ctx = same_sector
            result = analyze_position(code, klines, pos_ctx)
            results[code] = result
        except Exception as e:
            results[code] = {
                **(_empty_analysis(code)),
                "error": str(e),
            }
    return results


def _filter_same_sector_positions(positions: List[Dict], code: str) -> Optional[List[Dict]]:
    """
    从全局持仓列表中筛选出与指定股票同板块的持仓。
    用于批量分析时提供板块集中度上下文。
    """
    # 先找到目标股票的板块
    target_sector = None
    for pos in positions:
        if pos.get("code") == code:
            target_sector = pos.get("sector", "未知")
            break
    if target_sector is None:
        return None

    # 返回同板块的持仓
    same = [pos for pos in positions if pos.get("sector") == target_sector]
    return same if same else None


def _empty_analysis(code: str) -> Dict[str, Any]:
    return {
        "code": code,
        "score": 0,
        "advice": ADVICE_NEUTRAL,
        "riskLevel": "未知",
        "signalsSummary": {"total": 18, "triggered": 0, "bullish": 0, "bearish": 0, "groups": {}},
        "topSignals": [],
        "reasons": ["数据不足，无法分析"],
        "sectorRisk": {},
        "suggestions": ["等待 K 线数据"],
        # ── 新增字段（空值默认）────────────────────────
        "scoreDelta": 0.0,
        "supportLevels": {"support": None, "resistance": None, "ma20": None, "ma60": None},
        "holdingAdvice": "数据不足，无法给出仓位建议",
    }
