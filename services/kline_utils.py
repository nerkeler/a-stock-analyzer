"""
K 线工具函数：周期转换、频率历史查询等共享逻辑
"""
import logging
from datetime import date, timedelta

import pandas as pd
from flask import jsonify, request

from services.db import get_conn

logger = logging.getLogger(__name__)


def convert_period(klines: list, period: str) -> list:
    """将日K线列表按周期转换。日线直接返回；周/月线从日线聚合。"""
    if period == "daily" or not klines:
        return klines
    if period not in ("weekly", "monthly"):
        return []
    df = pd.DataFrame(klines)
    df["date"] = pd.to_datetime(df["date"])
    df = df.sort_values("date").reset_index(drop=True)
    max_date = df["date"].max()

    rule = "W-FRI" if period == "weekly" else "ME"
    agg = (
        df.set_index("date")
        .resample(rule, label="right", closed="right")
        .agg({"open": "first", "high": "max", "low": "min",
              "close": "last", "volume": "sum"})
    )
    return [
        {
            "date":   str(idx.date()),
            "open":   float(r.open),
            "close":  float(r.close),
            "high":   float(r.high),
            "low":    float(r.low),
            "volume": int(r.volume),
        }
        for idx, r in agg.iterrows()
        if pd.notna(r.open) and pd.Timestamp(idx) <= max_date
    ]


def fetch_tag_history(tag: str):
    """通用频率历史查询：给定 tag (MONEY/STRONG/SHORT_PICK) 查询股票出现频率+趋势。"""
    try:
        days = int(request.args.get("days", 30))
        start_date = (date.today() - timedelta(days=days)).isoformat()
        end_date = date.today().isoformat()
        conn = get_conn()
        cursor = conn.cursor()

        SQL1 = (
            "SELECT s.stock_code, d.stock_name,"
            "       COUNT(*) AS appear_count,"
            "       AVG(s.change_pct) AS avg_chg,"
            "       MAX(s.price) AS latest_price,"
            "       MAX(m.trade_date) AS last_date "
            "FROM fact_report_stock_detail s "
            "JOIN fact_report_master m ON m.report_id = s.report_id "
            "LEFT JOIN dim_stock d ON d.stock_code = s.stock_code "
            f"WHERE s.tag = '{tag}' "
            "  AND m.report_type = 'CLOSE' "
            "  AND m.trade_date BETWEEN %s AND %s "
            "GROUP BY s.stock_code, d.stock_name "
            "ORDER BY appear_count DESC LIMIT 30"
        )
        cursor.execute(SQL1, (start_date, end_date))
        freq_rows = cursor.fetchall()

        top_codes = [r["stock_code"] for r in freq_rows[:10]]
        trend_map = {}
        if top_codes:
            ph = ",".join(["%s"] * len(top_codes))
            SQL2 = (
                "SELECT s.stock_code, s.change_pct, m.trade_date "
                "FROM fact_report_stock_detail s "
                "JOIN fact_report_master m ON m.report_id = s.report_id "
                f"WHERE s.stock_code IN ({ph}) "
                "  AND m.report_type = 'CLOSE' "
                "  AND m.trade_date BETWEEN %s AND %s "
                "ORDER BY m.trade_date"
            )
            cursor.execute(SQL2, (*top_codes, start_date, end_date))
            for row in cursor.fetchall():
                code = row["stock_code"]
                if code not in trend_map:
                    trend_map[code] = []
                trend_map[code].append(float(row["change_pct"] or 0))

        cursor.close()
        conn.close()

        result = []
        for r in freq_rows:
            code = r["stock_code"]
            avg_chg = float(r["avg_chg"] or 0)
            trend = trend_map.get(code, [])
            result.append({
                "code":        code,
                "name":        r["stock_name"] or code,
                "appearCount": r["appear_count"],
                "avgChg":      round(avg_chg, 2),
                "latestPrice": float(r["latest_price"] or 0),
                "lastDate":    str(r["last_date"]) if r["last_date"] else "",
                "trend":       [round(c, 2) for c in trend],
            })
        return jsonify({"start": start_date, "end": end_date, "stocks": result})
    except Exception as e:
        return jsonify({"error": str(e), "stocks": []}), 500