"""
交易心理画像脚本
按周/月生成交易行为分析报告：行为模式、情绪判断、改进建议
运行方式：python3 scripts/psych_profile.py [weekly|monthly]
"""
import sys
import os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import json
from datetime import datetime, timedelta
from collections import defaultdict
from services.db import get_conn
from services.operation_analysis import _fetch_all_trades, split_blocks, TradeRecord, PositionBlock
from services.ai_diagnosis import ai_diagnosis, _load_providers


def _get_date_range(mode: str) -> tuple:
    """获取时间范围 (start_date_str, end_date_str)"""
    today = datetime.now()
    if mode == "weekly":
        # 上周一到上周日
        end = today - timedelta(days=today.weekday() + 1)  # 上周日
        start = end - timedelta(days=6)  # 上周一
    elif mode == "monthly":
        # 上个月
        first_of_this = today.replace(day=1)
        end = first_of_this - timedelta(days=1)
        start = end.replace(day=1)
    else:
        # 最近 7 天
        end = today
        start = today - timedelta(days=7)

    return start.strftime("%Y-%m-%d"), end.strftime("%Y-%m-%d")


def _calc_behavior_patterns(trades_in_window: list, mode: str) -> dict:
    """统计交易行为模式"""
    if not trades_in_window:
        return {
            "totalTrades": 0,
            "buyCount": 0,
            "sellCount": 0,
            "stockCount": 0,
            "behaviorScore": 0,
            "patterns": [],
        }

    buys = [t for t in trades_in_window if t.type == "BUY"]
    sells = [t for t in trades_in_window if t.type == "SELL"]
    stocks = set(t.code for t in trades_in_window)

    total_amount = sum(t.amount for t in trades_in_window)

    # 行为分类
    patterns = []
    total_buy_amt = sum(t.amount for t in buys)

    # 1. 分散度
    if len(stocks) >= 3:
        avg_per_stock = total_buy_amt / len(stocks) if len(stocks) > 0 else 0
        max_per_stock = max(sum(t.amount for t in buys if t.code == c) for c in stocks) if stocks else 0
        concentration = max_per_stock / total_buy_amt if total_buy_amt > 0 else 1
        if concentration > 0.7:
            patterns.append({"name": "集中押注", "desc": f"单只股票仓位占比 {round(concentration*100)}%", "isBad": True})
        elif concentration < 0.3 and len(stocks) >= 4:
            patterns.append({"name": "分散投资", "desc": f"持仓分散于 {len(stocks)} 只股票", "isBad": False})

    # 2. 交易频率
    if len(trades_in_window) >= 10:
        patterns.append({"name": "高频交易", "desc": f"期间交易 {len(trades_in_window)} 笔", "isBad": True})
    elif len(trades_in_window) <= 3:
        patterns.append({"name": "低频稳健", "desc": f"期间交易 {len(trades_in_window)} 笔", "isBad": False})

    # 3. 买卖比
    if len(buys) > 0 and len(sells) > 0:
        ratio = len(buys) / len(sells)
        if ratio > 2:
            patterns.append({"name": "越跌越买", "desc": f"买入 {len(buys)} / 卖出 {len(sells)}", "isBad": None})
        elif ratio < 0.5:
            patterns.append({"name": "恐慌出逃", "desc": f"卖出 {len(sells)} / 买入 {len(buys)}", "isBad": True})

    # 行为评分
    base_score = 70
    bad_patterns = [p for p in patterns if p.get("isBad") is True]
    good_patterns = [p for p in patterns if p.get("isBad") is False]
    score = base_score - len(bad_patterns) * 10 + len(good_patterns) * 5
    score = max(0, min(100, score))

    return {
        "totalTrades": len(trades_in_window),
        "buyCount": len(buys),
        "sellCount": len(sells),
        "stockCount": len(stocks),
        "totalAmount": round(total_amount, 2),
        "behaviorScore": score,
        "patterns": patterns,
    }


def _build_summary_text(stock_patterns: dict, all_trades: list, mode: str) -> str:
    """生成文本摘要"""
    mode_label = "周度" if mode == "weekly" else "月度" if mode == "monthly" else "近7天"
    start, end = _get_date_range(mode)

    lines = [
        f"📊 {mode_label}交易心理画像",
        f"期间：{start} 至 {end}",
        f"",
        f"📈 总体数据",
        f"  交易笔数：{stock_patterns['totalTrades']} 笔",
        f"  涉及股票：{stock_patterns['stockCount']} 只",
        f"  交易金额：¥{stock_patterns['totalAmount']:,.2f}",
        f"  行为评分：{stock_patterns['behaviorScore']} 分",
        f"",
    ]

    if stock_patterns["patterns"]:
        lines.append("🔍 行为模式识别")
        for p in stock_patterns["patterns"]:
            icon = "⚠️" if p.get("isBad") else "✅" if p.get("isBad") is False else "ℹ️"
            lines.append(f"  {icon} {p['name']}：{p['desc']}")
        lines.append("")

    # 逐股分析
    code_trades = defaultdict(list)
    for t in all_trades:
        code_trades[t.code].append(t)

    lines.append("📋 个股明细")
    for code, tlist in sorted(code_trades.items()):
        name = tlist[0].name
        t_buys = [t for t in tlist if t.type == "BUY"]
        t_sells = [t for t in tlist if t.type == "SELL"]
        buy_amt = sum(t.amount for t in t_buys)
        sell_amt = sum(t.amount for t in t_sells)
        pnl = sell_amt - buy_amt
        lines.append(f"  {name} ({code})：买卖 {len(t_buys)}/{len(t_sells)} PnL {pnl:+.0f}")

    lines.append("")
    lines.append("💡 建议：")
    patterns = stock_patterns.get("patterns", [])
    bads = [p for p in patterns if p.get("isBad")]
    if bads:
        for p in bads:
            lines.append(f"  - {p['name']}：需要关注")
    else:
        lines.append("  保持良好的交易纪律，继续坚持")

    return "\n".join(lines)


def generate_profile(mode: str = "weekly") -> dict:
    """生成交易心理画像"""
    start, end = _get_date_range(mode)
    print(f"[psych_profile] 生成 {mode} 画像：{start} ~ {end}", flush=True)

    # 获取窗口内交易
    all_trades = _fetch_all_trades()
    window_trades = [t for t in all_trades if start <= t.date <= end]

    if not window_trades:
        print(f"[psych_profile] {mode} 期间无交易", flush=True)
        return {"mode": mode, "start": start, "end": end, "trades": 0, "summary": f"{mode}期间无交易记录"}

    # 行为模式分析
    patterns = _calc_behavior_patterns(window_trades, mode)

    # 生成文本摘要
    summary = _build_summary_text(patterns, window_trades, mode)

    return {
        "mode": mode,
        "start": start,
        "end": end,
        "trades": len(window_trades),
        "behaviorScore": patterns["behaviorScore"],
        "patterns": patterns["patterns"],
        "summary": summary,
    }


def save_to_db(profile: dict):
    """保存画像到数据库（留给 AI review 表复用）"""
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute(
            "REPLACE INTO app_config (config_key, config_value, updated_at) VALUES (%s, %s, %s)",
            (f"psych_profile_{profile['mode']}_{profile['end']}",
             json.dumps(profile, ensure_ascii=False),
             datetime.now())
        )
        conn.commit()
        cursor.close()
        conn.close()
    except Exception as e:
        print(f"[psych_profile] save error: {e}", flush=True)


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "weekly"
    profile = generate_profile(mode)
    print("\n" + profile.get("summary", ""))
    save_to_db(profile)
    print(f"\n[psych_profile] saved to app_config")