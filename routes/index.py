"""
大盘指数 + 指数K线 API 路由
"""
import json
import logging
from datetime import date, timedelta
from flask import Blueprint, jsonify, request
import requests

index_bp = Blueprint("index", __name__, url_prefix="/api")


from services.db import get_conn
from services.kline_utils import convert_period as _convert_period


@index_bp.route("/index")
def overview():
    """大盘概览：上证、深证、创业板、沪深300 + 热点板块"""
    try:
        end_date   = date.today().strftime("%Y-%m-%d")
        start_date = (date.today() - timedelta(days=5)).strftime("%Y-%m-%d")
        conn   = get_conn()
        cursor = conn.cursor()

        indices = [
            {"Name": "上证指数",  "code": "sh000001"},
            {"Name": "深证成指",  "code": "sz399001"},
            {"Name": "创业板指",  "code": "sz399006"},
            {"Name": "沪深300",   "code": "sh000300"},
        ]
        result = []
        for idx in indices:
            price = prev = high = low = amount = 0.0
            # 腾讯 fqkline
            try:
                sym = idx["code"]
                url = (
                    f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get"
                    f"?_var=kline_dayqfq&param={sym},day,,,10,qfq"
                )
                r = requests.get(url, timeout=5)
                text = r.text.strip()
                if text.startswith("kline_dayqfq="):
                    j = json.loads(text[len("kline_dayqfq="):])
                    day_data = j.get("data", {}).get(sym, {}).get("day", []) or []
                    if day_data:
                        item = day_data[-1]
                        price = float(item[2])
                        prev  = float(day_data[-2][2]) if len(day_data) >= 2 else price
                        high  = float(item[3])
                        low   = float(item[4])
                        amount = float(item[5]) if len(item) > 5 else 0
            except Exception as e:
                logging.warning("Tencent kline fetch failed for %s: %s", idx["code"], e)
            # 新浪兜底
            if price == 0:
                try:
                    sym = idx["code"]
                    url = (
                        f"https://money.finance.sina.com.cn/quotes_service/api/json_v2.php"
                        f"/CN_MarketData.getKLineData?symbol={sym}&scale=240&ma=no&datalen=10"
                    )
                    r = requests.get(url, timeout=5)
                    j = r.json()
                    if isinstance(j, list) and j:
                        item = j[-1]
                        price = float(item.get("close", 0))
                        prev  = float(j[-2]["close"]) if len(j) >= 2 else price
                        high  = float(item.get("high", price))
                        low   = float(item.get("low", price))
                        amount = float(item.get("volume", 0))
                except Exception as e:
                    logging.warning("Sina fallback kline fetch failed for %s: %s", idx["code"], e)
            if price > 0:
                chg = price - prev
                chg_pct = (chg / prev * 100) if prev else 0
                result.append({
                    "name":           idx["Name"],
                    "code":           idx["code"],
                    "price":          round(price, 2),
                    "change":         round(chg, 2),
                    "changePercent":  round(chg_pct, 2),
                    "high":           round(high, 2),
                    "low":            round(low, 2),
                    "amount":         amount,
                })

        # 热点板块
        sectors = []
        cursor.execute("""
            SELECT d.sector_name,
                   AVG(d.change_pct) as avg_pct,
                   COUNT(*) as cnt,
                   (SELECT CONCAT_WS('|', d2.leader_stock_code,
                           (SELECT sd.change_pct FROM fact_report_stock_detail sd
                            JOIN dim_stock ds ON ds.stock_name = d2.leader_stock_code
                            WHERE sd.report_id = d2.report_id AND sd.stock_code = ds.stock_code
                            LIMIT 1))
                    FROM fact_report_sector_detail d2
                    JOIN fact_report_master m2 ON m2.report_id = d2.report_id
                    WHERE d2.sector_name = d.sector_name AND m2.report_type = 'CLOSE'
                    AND m2.trade_date = (SELECT MAX(trade_date) FROM fact_report_master WHERE report_type = 'CLOSE')
                    ORDER BY d2.change_pct DESC LIMIT 1) as leader_info
            FROM fact_report_sector_detail d
            JOIN fact_report_master m ON m.report_id = d.report_id
            WHERE m.report_type = 'CLOSE' AND m.trade_date = (
                SELECT MAX(trade_date) FROM fact_report_master WHERE report_type = 'CLOSE'
            )
            GROUP BY d.sector_name
            ORDER BY avg_pct DESC LIMIT 10
        """)
        sec_rows = cursor.fetchall()
        cursor.close()
        conn.close()

        for i, s in enumerate(sec_rows):
            pct = float(s["avg_pct"] or 0)
            leader_info = s.get("leader_info") or ""
            if "|" in leader_info:
                leader_stock, leader_chg_str = leader_info.rsplit("|", 1)
                leader_chg = float(leader_chg_str)
            else:
                leader_stock = leader_info
                leader_chg = pct
            sectors.append({
                "name":              s["sector_name"],
                "changePercent":      round(pct, 2),
                "heat":              min(100, max(10, int((10 - i) * 10))),
                "leadStock":         leader_stock,
                "leadStockChange":   round(leader_chg, 2),
            })

        return jsonify({"indices": result, "sectors": sectors})
    except Exception as e:
        return jsonify({"error": str(e), "indices": [], "sectors": []}), 500


@index_bp.route("/index/<code>/kline")
def kline(code):
    """指数K线：腾讯接口，支持日/周/月"""
    try:
        period = request.args.get("period", "daily")
        limit_map = {"daily": 500, "weekly": 200, "monthly": 120}
        limit = limit_map.get(period, 500)
        name, klines = _tencent_index_kline(code, limit=limit)
        klines = _convert_period(klines, period)
        return jsonify({"name": name, "klines": klines})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


# ── 内部辅助 ─────────────────────────────────────────

def _tencent_index_kline(code, limit=500):
    """腾讯行情指数 K 线，返回 (name, klines)，时间正序。"""
    sym = code  # e.g. 'sh000001'
    url = (
        f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get"
        f"?_var=kline_dayqfq&param={sym},day,,,{limit},qfq"
    )
    try:
        r = requests.get(url, timeout=10)
        text = r.text.strip()
        if not text.startswith("kline_dayqfq="):
            return code, []
        j = json.loads(text[len("kline_dayqfq="):])
        day_data = j.get("data", {}).get(sym, {}).get("day", []) or []
        klines = [
            {
                "date":   item[0],
                "open":   float(item[1]),
                "close":  float(item[2]),
                "high":   float(item[3]),
                "low":    float(item[4]),
                "volume": int(float(item[5])),
            }
            for item in day_data
        ]
        name_map = {
            "sh000001": "上证指数", "sz399001": "深证成指",
            "sz399006": "创业板指", "sh000300": "沪深300",
            "sh000016": "上证50",  "sz399005": "中小板指",
        }
        return name_map.get(sym, sym), klines
    except Exception as e:
        logging.warning("Tencent index kline fetch failed for %s: %s", code, e)
        return code, []

# _convert_period 从 services.kline_utils 导入（convert_period as _convert_period）
