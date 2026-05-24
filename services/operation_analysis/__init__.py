"""持仓操作分析引擎 — 包入口"""
from typing import List, Dict, Any
from collections import defaultdict
import traceback
import logging
from concurrent.futures import ThreadPoolExecutor, as_completed

logger = logging.getLogger(__name__)

from .models import TradeRecord, PositionBlock
from .kline_context import (
    _kline_to_df, _find_prev_trading_day, _calc_pct_rank,
    _calc_ma_trend, _calc_avg_volume, _calc_forward_max_rise,
    _calc_drawdown_after_buy, _calc_kline_context,
)
from .buy_sell import (
    analyze_buy, analyze_sell, _gen_buy_advice, _gen_sell_advice,
    detect_chase_buy, detect_panic_sell,
)
from .stock_analyzer import (
    _analyze_stock, _calc_holding_stats, _calc_stop_loss_stats,
    _calc_operation_score, _generate_suggestions,
    _build_summary, _empty_summary, split_blocks,
)
from services.db import get_conn

def analyze_operations() -> Dict[str, Any]:
    """
    全量持仓操作分析入口
    返回结构化的分析结果
    """
    # 1. 获取所有交易记录
    trades = _fetch_all_trades()
    if not trades:
        return {"summary": _empty_summary(), "details": []}

    # 2. 按股票分组
    stock_trades = defaultdict(list)
    for t in trades:
        stock_trades[t.code].append(t)

    # 3. 逐股分析（并行加速，每只股票独立抓K线+计算）
    details = []
    stock_items = list(stock_trades.items())
    max_workers = min(8, len(stock_items))
    with ThreadPoolExecutor(max_workers=max_workers) as executor:
        fut_map = {executor.submit(_analyze_stock, code, tlist): code
                   for code, tlist in stock_items}
        for future in as_completed(fut_map):
            code = fut_map[future]
            try:
                detail = future.result()
                details.append(detail)
            except Exception as e:
                traceback.print_exc()
                tlist = stock_trades[code]
                details.append({
                    "code": code,
                    "name": tlist[0].name,
                    "score": 0,
                    "error": str(e),
                    "buyReviews": [],
                    "sellReviews": [],
                    "holdingStats": {},
                    "suggestions": [f"分析出错: {e}"],
                    "kline": [],
                })

    # 4. 全局统计
    summary = _build_summary(details)

    return {"summary": summary, "details": details}


def _fetch_all_trades() -> List[TradeRecord]:
    """从 fact_position 获取所有交易记录"""
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute(
            "SELECT * FROM fact_position ORDER BY trade_date ASC, id ASC"
        )
        rows = cursor.fetchall()
        cursor.close()
        conn.close()
        return [TradeRecord(r) for r in rows]
    except Exception as e:
        logger.warning("[operation_analysis] fetch trades error: %s", e)
        return []
