#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
每日收盘个股评分脚本
每天 19:30 执行，读取当日 CLOSE 报告中的强势股/短线精选/资金专攻，
对其调用趋势评分引擎，结果存入 fact_short_score 表，
最后清理超出近5个交易日的历史数据。

定时任务（与 run_report.sh 保持一致风格）：
  30 19 * * 1-5 root /path/to/a-stock-analyzer-public/venv/bin/python /path/to/a-stock-analyzer-public/scripts/daily_score.py >> /var/log/daily_score.log 2>&1
"""

import sys
import os
import subprocess

# ── 加载 /etc/environment（与 run_report.sh 保持一致）────────
try:
    with open('/etc/environment', 'r') as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith('#'):
                continue
            if '=' in line:
                key, _, val = line.partition('=')
                if key and val and key not in os.environ:
                    val = val.strip()
                    # 去掉外层的单引号或双引号
                    if len(val) >= 2 and val[0] == val[-1] and val[0] in ('"', "'"):
                        val = val[1:-1]
                    os.environ[key] = val
except Exception:
    pass
import json
import logging
import time
import argparse
from datetime import date, timedelta
from concurrent.futures import ThreadPoolExecutor, as_completed

# ── 路径设置 ────────────────────────────────────────────
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)

from services.db import get_conn
from services.sina_kline import fetch_kline
from services.position_analysis import analyze_position

# ── 日志 ────────────────────────────────────────────────
LOG_DIR = os.path.join(BASE_DIR, "logs")
os.makedirs(LOG_DIR, exist_ok=True)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    handlers=[
        logging.FileHandler(os.path.join(LOG_DIR, "daily_score.log"), encoding="utf-8"),
        logging.StreamHandler(),
    ],
)
log = logging.getLogger("daily_score")


# ════════════════════════════════════════════════════════
# 休市判断（与 stock_daily_report.py 保持一致）
# ════════════════════════════════════════════════════════

SSE_HOLIDAYS_2026 = [
    ("2026-01-01", "2026-01-03"),
    ("2026-02-15", "2026-02-23"),
    ("2026-04-04", "2026-04-06"),
    ("2026-05-01", "2026-05-05"),
    ("2026-06-19", "2026-06-21"),
    ("2026-09-25", "2026-09-27"),
    ("2026-10-01", "2026-10-07"),
]


def is_trading_day(check_date=None):
    d = check_date or date.today()
    if d.weekday() >= 5:
        return False
    for start, end in SSE_HOLIDAYS_2026:
        if date.fromisoformat(start) <= d <= date.fromisoformat(end):
            return False
    return True


# ════════════════════════════════════════════════════════
# 核心逻辑
# ════════════════════════════════════════════════════════

KEEP_DAYS = 10       # 保留近10个交易日
MAX_WORKERS = 10     # 并行数量
BATCH_SIZE = 20      # 每批入库条数


def get_today_date_str():
    return str(date.today())


def get_last_n_trading_dates(n=5):
    """获取最近n个交易日的日期字符串列表（降序）"""
    dates = []
    d = date.today()
    while len(dates) < n:
        if d.weekday() < 5:
            dates.append(d)
        d -= timedelta(days=1)
    return [str(d) for d in dates]


def fetch_report_stocks(trade_date: str):
    """
    从 CLOSE 报告中读取强势股/短线精选/资金专攻的个股列表。
    返回: [(stock_code, stock_name, tag), ...]
    """
    for attempt in range(3):
        try:
            conn = get_conn()
            cursor = conn.cursor()
            break
        except Exception as e:
            if attempt < 2:
                log.warning(f"  数据库连接失败(第{attempt+1}次): {e}，重试...")
                time.sleep(3)
            else:
                raise
    try:
        cursor.execute("""
            SELECT s.stock_code, d.stock_name, s.tag
            FROM fact_report_stock_detail s
            LEFT JOIN dim_stock d ON d.stock_code = s.stock_code
            JOIN fact_report_master m ON m.report_id = s.report_id
            WHERE m.trade_date = %s
              AND m.report_type = 'CLOSE'
              AND s.tag IN ('STRONG', 'SHORT_PICK', 'MONEY')
        """, (trade_date,))
        rows = cursor.fetchall()
        return [(r["stock_code"], r.get("stock_name") or r["stock_code"], r["tag"]) for r in rows]
    finally:
        cursor.close()
        conn.close()


def analyze_stock(code: str, name: str, tag: str):
    """
    获取 K线并分析单只股票。
    返回 dict 或 None（失败时）。
    """
    try:
        # 尝试多次获取 K线（网络不稳定）
        klines = None
        for attempt in range(3):
            try:
                _, klines = fetch_kline(code, limit=300)
                if klines and len(klines) >= 30:
                    break
            except Exception:
                time.sleep(1)

        if not klines or len(klines) < 30:
            log.warning(f"[{code}] K线数据不足，跳过")
            return None

        result = analyze_position(code, klines, positions=None)
        return {
            "stock_code":  code,
            "stock_name":  name,
            "tag":         tag,
            "score":       result.get("score"),
            "score_advice": result.get("advice"),
            "score_risk":  result.get("riskLevel"),
            "score_delta": result.get("scoreDelta"),
            "top_signals": json.dumps(result.get("topSignals", []), ensure_ascii=False),
            "raw_result":  json.dumps(result, ensure_ascii=False),
        }
    except Exception as e:
        log.error(f"[{code}] 分析失败: {e}")
        return None


def upsert_scores(records):
    """
    批量 UPSERT 评分记录到 fact_short_score。
    """
    if not records:
        return 0

    conn = get_conn()
    cursor = conn.cursor()
    try:
        inserted = 0
        for rec in records:
            cursor.execute("""
                INSERT INTO fact_short_score
                    (trade_date, stock_code, stock_name, tag, score, score_advice,
                     score_risk, score_delta, top_signals, raw_result)
                VALUES
                    (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON DUPLICATE KEY UPDATE
                    stock_name   = VALUES(stock_name),
                    score        = VALUES(score),
                    score_advice = VALUES(score_advice),
                    score_risk   = VALUES(score_risk),
                    score_delta  = VALUES(score_delta),
                    top_signals  = VALUES(top_signals),
                    raw_result   = VALUES(raw_result),
                    analyzed_at  = CURRENT_TIMESTAMP
            """, (
                rec["trade_date"], rec["stock_code"], rec["stock_name"], rec["tag"],
                rec["score"], rec["score_advice"], rec["score_risk"],
                rec["score_delta"], rec["top_signals"], rec["raw_result"],
            ))
            inserted += 1
        conn.commit()
        return inserted
    except Exception as e:
        log.error(f"UPSERT 失败: {e}")
        conn.rollback()
        return 0
    finally:
        cursor.close()
        conn.close()


def cleanup_old_records(keep_dates):
    """
    删除不在保留列表中的历史记录。
    """
    if not keep_dates:
        return
    conn = get_conn()
    cursor = conn.cursor()
    try:
        placeholders = ",".join(["%s"] * len(keep_dates))
        cursor.execute(f"""
            DELETE FROM fact_short_score
            WHERE trade_date NOT IN ({placeholders})
        """, keep_dates)
        deleted = cursor.rowcount
        conn.commit()
        log.info(f"清理旧记录: 删除了 {deleted} 条（保留近 {len(keep_dates)} 天）")
    except Exception as e:
        log.error(f"清理失败: {e}")
        conn.rollback()
    finally:
        cursor.close()
        conn.close()


# ════════════════════════════════════════════════════════
# 主流程
# ════════════════════════════════════════════════════════

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--date', help='指定交易日期，如 2026-05-07')
    args = parser.parse_args()

    today = date.fromisoformat(args.date) if args.date else date.today()
    today_str = str(today)

    log.info(f"=" * 50)
    log.info(f"每日评分脚本启动 | 日期: {today_str} | 保留: 近{KEEP_DAYS}个交易日")
    log.info(f"=" * 50)

    # 1. 检查是否为交易日
    if not is_trading_day(today):
        log.info(f"今日（{today_str}）非交易日，跳过")
        return

    # 2. 获取近5个交易日（用于清理）
    keep_dates = get_last_n_trading_dates(KEEP_DAYS)
    log.info(f"近 {KEEP_DAYS} 个交易日: {keep_dates}")

    # 3. 读取今日 CLOSE 报告的强势股/短线精选/资金专攻
    stocks = fetch_report_stocks(today_str)
    if not stocks:
        log.warning(f"今日（{today_str}）CLOSE 报告无强势股/短线精选/资金专攻数据，跳过")
        return

    log.info(f"待评分个股数: {len(stocks)}")
    for code, name, tag in stocks[:5]:
        log.info(f"  [{tag}] {code} {name}")
    if len(stocks) > 5:
        log.info(f"  ... 还有 {len(stocks) - 5} 只")

    # 4. 并行分析
    results = []
    failed = []
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
        futures = {
            executor.submit(analyze_stock, code, name, tag): (code, tag)
            for code, name, tag in stocks
        }
        for future in as_completed(futures):
            code, tag = futures[future]
            try:
                result = future.result()
                if result:
                    result["trade_date"] = today_str
                    results.append(result)
                else:
                    failed.append(code)
            except Exception as e:
                log.error(f"  [{code}] 线程异常: {e}")
                failed.append(code)

    log.info(f"分析完成: 成功 {len(results)}, 失败 {len(failed)}")

    # 5. 批量入库（每 BATCH_SIZE 条提交一次）
    inserted = 0
    for i in range(0, len(results), BATCH_SIZE):
        batch = results[i:i + BATCH_SIZE]
        n = upsert_scores(batch)
        inserted += n
        log.info(f"  入库批次 {i//BATCH_SIZE + 1}: +{n} 条")

    # 6. 清理旧数据
    cleanup_old_records(keep_dates)

    log.info(f"✅ 完成 | 入库 {inserted} 条 | 失败 {len(failed)} 只")
    if failed:
        log.warning(f"  失败股票: {', '.join(failed[:20])}")


if __name__ == "__main__":
    main()
