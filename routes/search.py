"""
股票搜索、强势股、资金历史 API 路由
"""
from datetime import date, timedelta
from flask import Blueprint, jsonify, request
from services.kline_utils import fetch_tag_history
import requests

search_bp = Blueprint("search", __name__, url_prefix="/api")


from services.db import get_conn


@search_bp.route("/search")
def search():
    """股票搜索：6位数字 / 前缀 / 模糊名 → 新浪实时行情"""
    q = request.args.get("q", "").strip()
    if not q:
        return jsonify([])

    candidates = set()

    # 1. 6位数字 → sz/sh 双前缀
    if q.isdigit() and len(q) == 6:
        candidates.add(f"sz{q}")
        candidates.add(f"sh{q}")

    # 2. 带前缀完整代码
    if q.startswith("sz") or q.startswith("sh"):
        candidates.add(q)

    # 3. MySQL 模糊匹配
    conn   = get_conn()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT stock_code, stock_name FROM dim_stock_all
        WHERE stock_code LIKE %s OR stock_name LIKE %s
        LIMIT 10
    """, (f"%{q}%", f"%{q}%"))
    for row in cursor.fetchall():
        candidates.add(row["stock_code"])
    cursor.close()
    conn.close()

    if not candidates:
        return jsonify([])

    # 4. 新浪批量行情
    codes_param = ",".join(list(candidates)[:20])
    sess = requests.Session()
    sess.trust_env = False
    headers = {"Referer": "http://finance.sina.com.cn", "User-Agent": "Mozilla/5.0"}
    try:
        r = sess.get(f"http://hq.sinajs.cn/list={codes_param}", headers=headers, timeout=5)
        r.encoding = "gbk"
        texts = r.text.strip().split("\n")
        results = []
        for line in texts:
            if "=" not in line or line.strip().endswith('=""') or '=""' in line:
                continue
            code_part = line.split("=")[0].strip().split("_")[-1]
            data = line.split("=", 1)[1].strip('";\n').split(",")
            if len(data) < 4 or not data[0] or not data[1] or data[1] in ("0.00", ""):
                continue
            try:
                yesterday = float(data[2]) if data[2] and data[2] != "0.00" else 0
                price     = float(data[3]) if data[3] and data[3] != "0.00" else 0
                if price == 0:
                    price = yesterday
                if yesterday == 0:
                    yesterday = price
                chg = round(price - yesterday, 2)
                pct = round((price - yesterday) / yesterday * 100, 2) if yesterday else 0
                results.append({
                    "code":            code_part,
                    "name":            data[0],
                    "price":           round(price, 2),
                    "change":          chg,
                    "changePercent":   pct,
                })
            except (ValueError, IndexError):
                continue
        results.sort(key=lambda x: 0 if q.lower() in x["code"].lower() else 1)
        return jsonify(results[:10])
    except Exception:
        return jsonify([])


@search_bp.route("/strong")
def strong():
    """强势股（可按 tag 筛选）"""
    try:
        tag  = request.args.get("tag", "STRONG")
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
            WHERE s.tag = %s AND m.report_type = 'CLOSE'
              AND m.trade_date >= %s
            ORDER BY m.trade_date DESC, s.rank_order
            LIMIT 30
        """, (tag, start_date))
        rows = cursor.fetchall()
        cursor.close()
        conn.close()
        return jsonify([{
            "stock_code":  r["stock_code"],
            "name":        r["stock_name"] or r["stock_code"],
            "price":       float(r["price"]),
            "change_pct": float(r["change_pct"]),
            "turnover":    float(r["turnover"]),
            "rank_order":  r["rank_order"],
            "trade_date":  str(r["trade_date"]),
        } for r in rows])
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@search_bp.route("/money/history")
def money_history():
    """资金历史排行：哪些股票多次出现在资金专攻中"""
    return fetch_tag_history("MONEY")


@search_bp.route("/strong/history")
def strong_history():
    """强势股历史频率：哪些股票多次出现在强势股中"""
    return fetch_tag_history("STRONG")
