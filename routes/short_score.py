"""
每日评分 API
GET /api/short/score/history?date=2026-05-07&tag=STRONG
GET /api/short/score/latest              -- 最新一期的评分（含近5天历史）
"""
from flask import Blueprint, jsonify, request
from datetime import date, timedelta
from services.db import get_conn
import json

short_score_bp = Blueprint("short_score", __name__, url_prefix="/api")


@short_score_bp.route("/short/score/latest")
def latest():
    """
    返回最新一期的每日评分（含近5天历史趋势）。
    查询逻辑：找出最近一个有评分的交易日，返回该日全部 + 每只股近5日历史。
    支持 tag 过滤（STRONG/SHORT_PICK/MONEY）
    """
    try:
        limit = min(200, int(request.args.get("limit", 50)))
        tag_filter = request.args.get("tag")  # 可选：STRONG / SHORT_PICK / MONEY

        conn = get_conn()
        cursor = conn.cursor()

        # 最新交易日
        cursor.execute("""
            SELECT trade_date
            FROM fact_short_score
            GROUP BY trade_date
            ORDER BY trade_date DESC
            LIMIT 1
        """)
        row = cursor.fetchone()
        if not row:
            cursor.close()
            conn.close()
            return jsonify({"date": None, "stocks": [], "history": {}})

        latest_date = str(row["trade_date"])

        # 最新一期评分（去重：同代码取最高分）+ 排序
        sort_desc = request.args.get("sort", "desc") == "desc"
        order = "DESC" if sort_desc else "ASC"
        tag_clause = "" if not tag_filter else "AND tag = %s"
        sql = f"""
            SELECT * FROM (
                SELECT *, ROW_NUMBER() OVER (
                    PARTITION BY stock_code
                    ORDER BY score DESC, id DESC
                ) AS _rn FROM fact_short_score
                WHERE trade_date = %s {tag_clause}
            ) t WHERE _rn = 1
            ORDER BY score {order}
            LIMIT %s
        """
        params = [latest_date]
        if tag_filter:
            params.append(tag_filter)
        params.append(limit)

        cursor.execute(sql, params)
        rows = cursor.fetchall()
        cursor.close()
        conn.close()

        stocks = []
        for r in rows:
            top_signals = r.get("top_signals")
            if isinstance(top_signals, str):
                top_signals = json.loads(top_signals)

            stocks.append({
                "code":       r["stock_code"],
                "name":       r["stock_name"] or r["stock_code"],
                "tag":        r["tag"],
                "score":      r["score"],
                "advice":     r["score_advice"],
                "risk":       r["score_risk"],
                "scoreDelta": r["score_delta"],
                "topSignals": top_signals or [],
                "rawResult":  None,  # 列表不返回，详情接口单独获取
            })

        # 近10日历史
        date_list = _get_last_n_dates(10)
        history = _get_history(date_list)

        return jsonify({
            "date":    latest_date,
            "stocks":  stocks,
            "history": history,
        })

    except Exception as e:
        return jsonify({"error": str(e)}), 500


@short_score_bp.route("/short/score/history")
def history():
    """
    按日期查询历史评分。
    GET /api/short/score/history?date=2026-05-07&sort=asc
    """
    try:
        trade_date = request.args.get("date")  # 可选，默认返回最新
        tag_filter = request.args.get("tag")    # 可选：STRONG / SHORT_PICK / MONEY
        limit = min(200, int(request.args.get("limit", 100)))

        conn = get_conn()
        cursor = conn.cursor()

        if not trade_date:
            cursor.execute("SELECT MAX(trade_date) as d FROM fact_short_score")
            row = cursor.fetchone()
            trade_date = str(row["d"]) if row and row["d"] else None

        if not trade_date:
            cursor.close()
            conn.close()
            return jsonify({"date": None, "stocks": []})

        sort_desc = request.args.get("sort", "desc") == "desc"
        order = "DESC" if sort_desc else "ASC"
        tag_clause = "" if not tag_filter else "AND tag = %s"
        sql = f"""
            SELECT * FROM (
                SELECT *, ROW_NUMBER() OVER (
                    PARTITION BY stock_code
                    ORDER BY score DESC, id DESC
                ) AS _rn FROM fact_short_score
                WHERE trade_date = %s {tag_clause}
            ) t WHERE _rn = 1
            ORDER BY score {order}
            LIMIT %s
        """
        params = [trade_date]
        if tag_filter:
            params.append(tag_filter)
        params.append(limit)

        cursor.execute(sql, params)
        rows = cursor.fetchall()
        cursor.close()
        conn.close()

        stocks = []
        for r in rows:
            top_signals = r.get("top_signals")
            if isinstance(top_signals, str):
                top_signals = json.loads(top_signals)

            stocks.append({
                "code":       r["stock_code"],
                "name":       r["stock_name"] or r["stock_code"],
                "tag":        r["tag"],
                "score":      r["score"],
                "advice":     r["score_advice"],
                "risk":       r["score_risk"],
                "scoreDelta": r["score_delta"],
                "topSignals": top_signals or [],
                "rawResult":  None,
            })

        return jsonify({"date": trade_date, "stocks": stocks})

    except Exception as e:
        return jsonify({"error": str(e)}), 500


@short_score_bp.route("/short/score/dates")
def dates():
    """返回有评分的交易日列表（最近30个）"""
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute("""
            SELECT DISTINCT trade_date
            FROM fact_short_score
            ORDER BY trade_date DESC
            LIMIT 30
        """)
        rows = cursor.fetchall()
        cursor.close()
        conn.close()
        return jsonify({"dates": [str(r["trade_date"]) for r in rows]})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@short_score_bp.route("/short/score/detail")
def detail():
    """获取单只股票的完整分析结果（详情页用）"""
    try:
        code = request.args.get("code")
        trade_date = request.args.get("date")
        if not code or not trade_date:
            return jsonify({"error": "缺少 code 或 date 参数"}), 400

        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute("""
            SELECT raw_result, top_signals
            FROM fact_short_score
            WHERE stock_code = %s AND trade_date = %s
            LIMIT 1
        """, (code, trade_date))
        row = cursor.fetchone()
        cursor.close()
        conn.close()

        if not row:
            return jsonify({"error": "未找到评分数据"}), 404

        raw_result = row.get("raw_result")
        if isinstance(raw_result, str):
            raw_result = json.loads(raw_result)

        top_signals = row.get("top_signals")
        if isinstance(top_signals, str):
            top_signals = json.loads(top_signals)

        return jsonify({
            "code": code,
            "date": trade_date,
            "rawResult": raw_result,
            "topSignals": top_signals or [],
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500


def _get_history(date_list):
    """返回近5日的评分历史。返回 {(code,date): score}"""
    if not date_list:
        return {}
    try:
        conn = get_conn()
        cursor = conn.cursor()
        placeholders = ",".join(["%s"] * len(date_list))
        cursor.execute(f"""
            SELECT stock_code, trade_date, score
            FROM fact_short_score
            WHERE trade_date IN ({placeholders})
            ORDER BY trade_date ASC
        """, date_list)
        rows = cursor.fetchall()
        cursor.close()
        conn.close()

        result = {}
        for r in rows:
            key = f"{r['stock_code']},{r['trade_date']}"
            result[key] = r["score"]
        return result
    except Exception:
        return {}


def _get_last_n_dates(n=5):
    """返回最近n个交易日的日期列表（排除周末）"""
    dates = []
    d = date.today()
    while len(dates) < n:
        if d.weekday() < 5:  # Mon-Fri
            dates.append(d)
        d -= timedelta(days=1)
    return [str(d) for d in dates]
