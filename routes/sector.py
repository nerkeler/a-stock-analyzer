"""
板块，资金排行 API 路由
"""
from datetime import date, timedelta
from urllib.parse import unquote
from flask import Blueprint, jsonify, request
from services.kline_utils import fetch_tag_history
import requests

sector_bp = Blueprint("sector", __name__, url_prefix="/api")

from services.db import get_conn
from config import EM_TOKEN


def _convert_code(c: str) -> str:
    c = str(c)
    if c.startswith("6"):
        return "sh" + c
    elif c.startswith(("000", "001", "002", "003", "300")):
        return "sz" + c
    elif c.startswith(("4", "8", "9")):
        return "bj" + c
    return c


@sector_bp.route("/money")
def money():
    """成交额排行榜"""
    try:
        conn   = get_conn()
        cursor = conn.cursor()
        cursor.execute("""
            SELECT s.stock_code, d.stock_name, s.price, s.change_pct,
                   s.turnover, m.trade_date
            FROM fact_report_stock_detail s
            JOIN fact_report_master m ON m.report_id = s.report_id
            LEFT JOIN dim_stock d ON d.stock_code = s.stock_code
            WHERE m.report_type = 'CLOSE'
              AND m.trade_date = (
                  SELECT MAX(trade_date) FROM fact_report_master WHERE report_type = 'CLOSE'
              )
            ORDER BY ABS(s.turnover) DESC LIMIT 20
        """)
        rows = cursor.fetchall()
        cursor.close()
        conn.close()
        result = []
        for r in rows:
            pct    = float(r["change_pct"])
            price  = float(r["price"])
            amount = float(r["turnover"]) * 1e8
            vol    = int(amount / price) if price else 0
            result.append({
                "code":       r["stock_code"],
                "name":       r["stock_name"] or r["stock_code"],
                "price":      price,
                "change":     round(pct, 2),
                "changePercent": round(pct, 2),
                "volume":     vol,
                "amount":     amount,
                "turnover":   round(float(r["turnover"]), 2),
                "netInflow":  0,
                "netInflowPercent": 0,
            })
        return jsonify(result)
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@sector_bp.route("/short")
def short():
    """短线精选股（近N日）"""
    try:
        days = int(request.args.get("days", 5))
        start_date = (date.today() - timedelta(days=days)).isoformat()
        conn   = get_conn()
        cursor = conn.cursor()
        cursor.execute("""
            SELECT s.stock_code, d.stock_name, s.price, s.change_pct,
                   s.turnover, s.rank_order, m.trade_date
            FROM fact_report_stock_detail s
            JOIN fact_report_master m ON m.report_id = s.report_id
            LEFT JOIN dim_stock d ON d.stock_code = s.stock_code
            WHERE s.tag = 'SHORT_PICK' AND m.report_type = 'CLOSE'
              AND m.trade_date >= %s
            ORDER BY m.trade_date DESC, s.rank_order
            LIMIT 30
        """, (start_date,))
        rows = cursor.fetchall()
        cursor.close()
        conn.close()
        return jsonify([{
            "stock_code":  r["stock_code"],
            "name":        r["stock_name"] or r["stock_code"],
            "price":       float(r["price"]),
            "change_pct": float(r["change_pct"]),
            "turnover":   float(r["turnover"]),
            "rank_order":  r["rank_order"],
            "trade_date":  str(r["trade_date"]),
        } for r in rows])
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@sector_bp.route("/short/history")
def short_history():
    """短线精选历史频率：哪些股票多次出现在短线精选中"""
    return fetch_tag_history("SHORT_PICK")


@sector_bp.route("/sector/<path:sector_name>")
def sector_stocks(sector_name):
    """板块成分股"""
    try:
        sector_name = unquote(sector_name)
        conn   = get_conn()
        cursor = conn.cursor()
        cursor.execute("""
            SELECT stock_code, stock_name
            FROM dim_stock
            WHERE sector_name = %s
            LIMIT 200
        """, (sector_name,))
        local_rows = {r["stock_code"]: r["stock_name"] for r in cursor.fetchall()}
        cursor.close()
        conn.close()

        if local_rows:
            result = [
                {"code": code, "name": name or code, "sector": sector_name}
                for code, name in local_rows.items()
            ]
            return jsonify({"sector": sector_name, "stocks": result, "total": len(result)})

        search_url = (
            "https://searchapi.eastmoney.com/api/suggest/get"
            f"?input={sector_name}&type=14&token={EM_TOKEN}&count=5"
        )
        search_resp = requests.get(search_url, timeout=5)
        search_data  = search_resp.json()
        bk_code = None
        for item in search_data.get("QuotationCodeTable", {}).get("Data", []):
            if item.get("Classify") == "BK":
                bk_code = item.get("Code")
                break

        if not bk_code:
            return jsonify({"sector": sector_name, "stocks": [], "total": 0, "error": "板块代码未找到"})

        em_url = (
            "http://push2delay.eastmoney.com/api/qt/clist/get"
            f"?pn=1&pz=100&po=1&np=1&ut=bd1d9ddb04089700cf9c27f6f7426281"
            f"&fltt=2&invt=2&fid=f3&fs=b:{bk_code}&fields=f2,f3,f12,f14"
        )
        em_resp = requests.get(em_url, timeout=5)
        em_data = em_resp.json()
        items   = em_data.get("data", {}).get("diff", [])
        result  = [
            {
                "code":        _convert_code(item["f12"]),
                "name":        item["f14"],
                "price":       item.get("f2"),
                "changePct":  item.get("f3"),
                "sector":     sector_name,
            }
            for item in items
        ]
        return jsonify({"sector": sector_name, "stocks": result, "total": len(result), "fromEm": True})
    except Exception as e:
        return jsonify({"sector": sector_name, "stocks": [], "total": 0, "error": str(e)}), 500
