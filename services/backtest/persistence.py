"""数据加载 + 任务持久化"""
from typing import List, Dict, Any, Optional
from datetime import datetime, date
import logging

logger = logging.getLogger(__name__)

from services.db import get_conn
from .indicators import rsi, volume_ma

# ─────────────────────────────────────────────────────────────────────────────

def _normalize_code(code: str) -> str:
    """将股票代码标准化为 DB 格式（sh600519）。"""
    c = code.strip().lower()
    if c.startswith(("sh", "sz")):
        return c
    # 根据代码规律加前缀
    if code.startswith(("000", "001", "002", "300")):
        return "sz" + code
    return "sh" + code


def sync_stock_klines(code: str) -> dict:
    """
    从腾讯API获取股票K线数据并写入 fact_stock_daily_history。
    返回 {"success": True, "count": N} 或 {"success": False, "error": "..."}。
    """
    import requests
    import re

    # 转换代码格式
    c = code.strip()
    if c.startswith(("sh", "sz", "bj")):
        symbol = c
    elif c.startswith(("6", "5")):
        symbol = f"sh{c[-6:]}"
    elif c.startswith(("0", "1", "3")):
        symbol = f"sz{c[-6:]}"
    else:
        return {"success": False, "error": f"无法识别的代码格式: {code}"}

    try:
        url = (
            f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get"
            f"?_var=kline_dayqfq&param={symbol},day,,,500,qfq"
        )
        resp = requests.get(url, timeout=10)
        resp.encoding = "utf-8"
        m = re.search(r"=\s*(\{.*\})", resp.text)
        if not m:
            return {"success": False, "error": "腾讯API返回数据解析失败"}

        import json
        data = json.loads(m.group(1))
        stock_data = data.get("data", {}).get(symbol, {})
        # 优先 qfqday（前复权），降级 day
        day_data = stock_data.get("qfqday") or stock_data.get("day") or []
        if not day_data:
            return {"success": False, "error": "腾讯API未返回K线数据"}

        conn = get_conn()
        cursor = conn.cursor()

        # 先查已有数据的最新日期
        cursor.execute(
            "SELECT MAX(trade_date) FROM fact_stock_daily_history WHERE stock_code = %s",
            (symbol,)
        )
        row = cursor.fetchone()
        latest_date_in_db = row["MAX(trade_date)"] if row and row.get("MAX(trade_date)") else None

        # 过滤只需最新数据
        new_rows = []
        for item in day_data:
            trade_date = item[0]  # "2024-01-02"
            if latest_date_in_db and trade_date <= str(latest_date_in_db):
                continue  # 跳过已有的旧数据
            new_rows.append((
                trade_date, symbol,
                float(item[1]), float(item[3]), float(item[4]), float(item[2]),
                int(float(item[5])),
            ))

        if new_rows:
            cursor.executemany(
                """INSERT IGNORE INTO fact_stock_daily_history
                   (trade_date, stock_code, open_price, high, low, close_price, volume)
                   VALUES (%s, %s, %s, %s, %s, %s, %s)""",
                new_rows
            )
            conn.commit()

        cursor.close()
        conn.close()

        return {"success": True, "count": len(new_rows), "total": len(day_data)}

    except Exception as e:
        return {"success": False, "error": str(e)}

# ══════════════════════════════════════════════
# 任务持久化
# ══════════════════════════════════════════════

def _update_task_status(task_id: str, status: str, progress: int = 0,
                       message: str = ""):
    """更新任务进度（写入 DB）。"""
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute(
            "UPDATE backtest_task SET status=%s WHERE task_id=%s",
            (status, task_id),
        )
        conn.commit()
        cursor.close()
        conn.close()
    except Exception as e:
        logger.error("[backtest_engine] _update_task_status error: %s", e)


def _save_result(task_id: str, result: Dict):
    """保存回测结果到 DB。"""
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute(
            """
            UPDATE backtest_task
            SET status='completed', result=%s, completed_at=NOW()
            WHERE task_id=%s
            """,
            (json.dumps(result, ensure_ascii=False), task_id),
        )
        conn.commit()
        cursor.close()
        conn.close()
    except Exception as e:
        logger.error("[backtest_engine] _save_result error: %s", e)


def _save_error(task_id: str, error_message: str):
    """保存错误信息到 DB。"""
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute(
            """
            UPDATE backtest_task
            SET status='failed', error_message=%s, completed_at=NOW()
            WHERE task_id=%s
            """,
            (error_message, task_id),
        )
        conn.commit()
        cursor.close()
        conn.close()
    except Exception as e:
        logger.error("[backtest_engine] _save_error error: %s", e)


def _save_trade(task_id: str, trade: Dict):
    """保存单条交易记录到 DB。"""
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute(
            """
            INSERT INTO backtest_trade (
                task_id, trade_date, signal_date, code, stock_name,
                direction, signal_type, price, quantity, amount,
                slippage, commission, stamp_tax, pnl, return_pct,
                holding_days, limit_up_rejected, limit_down_rejected, limit_up_holded
            ) VALUES (
                %s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s
            )
            """,
            (
                task_id,
                trade["trade_date"],
                trade["signal_date"],
                trade["code"],
                trade["stock_name"],
                trade["direction"],
                trade["signal_type"],
                trade["price"],
                trade["quantity"],
                trade["amount"],
                trade["slippage"],
                trade["commission"],
                trade["stamp_tax"],
                trade["pnl"],
                trade["return_pct"],
                trade["holding_days"],
                trade["limit_up_rejected"],
                trade["limit_down_rejected"],
                trade["limit_up_holded"],
            ),
        )
        conn.commit()
        cursor.close()
        conn.close()
    except Exception as e:
        logger.error("[backtest_engine] _save_trade error: %s", e)


# ─────────────────────────────────────────────────────────────
# 数据加载
# ─────────────────────────────────────────────────────────────

def load_stock_data(
    code: str,
    start_date: str,
    end_date: str,
    lookback: int = 60,
    _conn=None,
) -> Optional[Dict[str, List]]:
    """
    从 fact_stock_daily_history 加载 K 线数据（向前多取 lookback 根用于指标计算）。
    返回 dict（含 closes, opens, highs, lows, volumes, dates）
    或 None（数据不足）。

    _conn: 可选外部连接，传入则复用（批量加载时避免频繁建连）。
           传入时函数内部不会 close，由调用方管理。
    """
    _close_conn = _conn is None
    try:
        db_code = _normalize_code(code)
        conn = _conn if _conn else get_conn()
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT trade_date, open_price, high, low, close_price, volume
            FROM fact_stock_daily_history
            WHERE stock_code = %s
              AND trade_date <= %s
            ORDER BY trade_date ASC
            LIMIT %s
            """,
            (db_code, end_date, 2000),  # 限制2000条足够
        )
        rows = cursor.fetchall()
        cursor.close()
        if _close_conn:
            conn.close()

        if not rows:
            return None

        dates   = [str(r["trade_date"])[:10] for r in rows]
        opens   = [float(r["open_price"]) for r in rows]
        highs   = [float(r["high"]) for r in rows]
        lows    = [float(r["low"]) for r in rows]
        closes  = [float(r["close_price"]) for r in rows]
        volumes = [int(r["volume"]) for r in rows]

        # 找到 start_date 位置
        try:
            start_idx = next(i for i, d in enumerate(dates) if d >= start_date)
        except StopIteration:
            return None

        # 截取 lookback 前的数据用于预热指标
        warmup_start = max(0, start_idx - lookback)
        warmup_dates = dates[warmup_start:]
        warmup_closes = closes[warmup_start:]
        warmup_volumes = volumes[warmup_start:]

        # 预计算所有指标（从 warmup 起始）
        lookback_period = lookback

        # MACD cache 预置默认参数，实际计算在运行时动态调用
        macd_cache = {}

        # RSI cache
        rsi_cache = {14: rsi(warmup_closes, 14)}
        # Vol MA cache
        vol_ma_cache = {5: volume_ma(warmup_volumes, 5)}

        return {
            "dates": warmup_dates,
            "opens": opens[warmup_start:],
            "highs": highs[warmup_start:],
            "lows": lows[warmup_start:],
            "closes": warmup_closes,
            "volumes": warmup_volumes,
            "start_idx": start_idx - warmup_start,  # 实际回测开始位置
            "_rsi_cache": rsi_cache,
            "_vol_ma_cache": vol_ma_cache,
        }
    except Exception as e:
        logger.error("[backtest_engine] load_stock_data error %s: %s", code, e)
        return None

