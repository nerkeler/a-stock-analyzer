"""
每日简报 API 路由
"""
from datetime import date, timedelta
from flask import Blueprint, jsonify, request

daily_bp = Blueprint("daily", __name__, url_prefix="/api")


from services.db import get_conn


@daily_bp.route("/daily")
def list():
    """每日简报列表（支持分页）"""
    try:
        page     = max(1, int(request.args.get("page", 1)))
        page_size = min(100, max(5, int(request.args.get("page_size", 20))))
        offset   = (page - 1) * page_size

        conn   = get_conn()
        cursor = conn.cursor()

        cursor.execute("SELECT COUNT(*) as total FROM fact_report_master")
        total = cursor.fetchone()["total"]

        cursor.execute("""
            SELECT report_id, trade_date, report_type, report_time,
                   up_count, down_count, limit_up, limit_down, avg_change_pct
            FROM fact_report_master
            ORDER BY trade_date DESC, report_type DESC
            LIMIT %s OFFSET %s
        """, (page_size, offset))
        rows = cursor.fetchall()
        cursor.close()
        conn.close()
        return jsonify({
            "total": total,
            "page": page,
            "page_size": page_size,
            "data": [{
                "report_id":       r["report_id"],
                "trade_date":      str(r["trade_date"]),
                "report_type":     r["report_type"],
                "report_time":     str(r["report_time"]) if r["report_time"] else "",
                "up_count":        r["up_count"],
                "down_count":      r["down_count"],
                "limit_up":        r["limit_up"],
                "limit_down":      r["limit_down"],
                "avg_change_pct": float(r["avg_change_pct"] or 0),
            } for r in rows]
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@daily_bp.route("/daily/<identifier>")
def detail(identifier):
    """每日简报详情：强势股、短线精选、热点板块"""
    try:
        report_type_filter = request.args.get("type", "CLOSE").upper()
        if report_type_filter == "NOON":
            report_type_filter = "MIDDAY"

        conn   = get_conn()
        cursor = conn.cursor()

        cursor.execute(
            "SELECT * FROM fact_report_master WHERE report_id = %s",
            (identifier,),
        )
        report = cursor.fetchone()
        if not report:
            cursor.execute("""
                SELECT * FROM fact_report_master
                WHERE trade_date = %s AND report_type = %s
                ORDER BY report_time DESC LIMIT 1
            """, (identifier, report_type_filter))
            report = cursor.fetchone()
            if not report:
                alt_type = "MIDDAY" if report_type_filter == "CLOSE" else "CLOSE"
                cursor.execute("""
                    SELECT * FROM fact_report_master
                    WHERE trade_date = %s AND report_type = %s
                    ORDER BY report_time DESC LIMIT 1
                """, (identifier, alt_type))
                report = cursor.fetchone()

        if not report:
            cursor.close()
            conn.close()
            return jsonify({"error": "报告不存在"}), 404

        cursor.execute("""
            SELECT s.*, d.stock_name, d.sector_name
            FROM fact_report_stock_detail s
            LEFT JOIN dim_stock d ON d.stock_code = s.stock_code
            WHERE s.report_id = %s
            ORDER BY s.tag, s.rank_order
        """, (report["report_id"],))
        stocks = cursor.fetchall()

        cursor.execute("""
            SELECT sg.sector_name, sg.change_pct, sg.leader_stock_code,
                   sg.turnover, sg.rank_order,
                   sd.change_pct as leader_change_pct
            FROM fact_report_sector_detail sg
            LEFT JOIN dim_stock d ON d.stock_name = sg.leader_stock_code
            LEFT JOIN fact_report_stock_detail sd
                ON sd.report_id = sg.report_id AND sd.stock_code = d.stock_code
            WHERE sg.report_id = %s
            ORDER BY sg.rank_order
        """, (report["report_id"],))
        sectors = cursor.fetchall()
        cursor.close()
        conn.close()

        up        = int(report["up_count"] or 0)
        down      = int(report["down_count"] or 0)
        total     = int(report["total_stocks"] or 1)
        avg_pct   = float(report["avg_change_pct"] or 0)
        limit_up  = int(report["limit_up"] or 0)
        limit_down = int(report["limit_down"] or 0)

        # 市场情绪评分
        ratio = up / total if total > 0 else 0
        sentiment_map = {
            0.9: 10, 0.8: 9, 0.7: 8, 0.6: 7,
            0.5: 6, 0.4: 5, 0.3: 4, 0.2: 3, 0.1: 2,
        }
        sentiment = next((v for k, v in sorted(sentiment_map.items(), reverse=True)
                           if ratio >= k), 1)

        top_stocks   = []
        short_stocks = []
        for s in stocks:
            item = {
                "rank": s["rank_order"],
                "code": s["stock_code"],
                "name": s.get("stock_name") or s["stock_code"],
                "price":      float(s["price"] or 0),
                "changePct":  float(s["change_pct"] or 0),
                "turnover":   float(s["turnover"] or 0),
            }
            if s.get("tag") == "STRONG":
                top_stocks.append(item)
            elif s.get("tag") == "SHORT_PICK":
                short_stocks.append(item)

        sector_rows = [
            {
                "rank":          sg["rank_order"],
                "name":          sg["sector_name"],
                "changePct":     float(sg["change_pct"] or 0),
                "leader":        sg.get("leader_stock_code") or "",
                "leaderChange":  float(sg.get("leader_change_pct") or sg["change_pct"] or 0),
                "turnover":      float(sg["turnover"] or 0),
            }
            for sg in sectors
        ]

        # 简要总结 — 贪婪恐惧指数风格
        mood = "🔥 市场过热" if sentiment >= 9 else \
               "☀️ 市场偏暖" if sentiment >= 7 else \
               "🌤 市场中性" if sentiment >= 5 else \
               "☁️ 市场偏冷" if sentiment >= 3 else "🌧 市场恐惧"
        summary = (
            f"上涨 {up} 家，下跌 {down} 家，"
            f"涨停 {limit_up} 家，跌停 {limit_down} 家。"
            f"估算均幅 {avg_pct:+.2f}%，{mood}。"
        )

        return jsonify({
            "date":           str(report["trade_date"]),
            "reportType":     report["report_type"],
            "marketSentiment": sentiment,
            "indexChange":    round(avg_pct, 2),
            "upCount":        up,
            "downCount":      down,
            "limitUp":        limit_up,
            "limitDown":      limit_down,
            "avgChangePct":   round(avg_pct, 2),
            "totalStocks":    total,
            "hotSectors":     [sg["sector_name"] for sg in sectors[:5]],
            "topStocks":      top_stocks,
            "shortStocks":    short_stocks,
            "sectors":         sector_rows,
            "summary":         summary,
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@daily_bp.route("/report/chart_data")
def chart_data():
    """市场报告全局统计（大盘图表用）"""
    try:
        days      = int(request.args.get("days", 60))
        end_date  = date.today().isoformat()
        start_date = (date.today() - timedelta(days=days)).isoformat()
        conn   = get_conn()
        cursor = conn.cursor()
        cursor.execute("""
            SELECT trade_date, report_type, up_count, down_count,
                   limit_up, limit_down, avg_change_pct
            FROM fact_report_master
            WHERE trade_date BETWEEN %s AND %s
            ORDER BY trade_date
        """, (start_date, end_date))
        rows = cursor.fetchall()
        cursor.close()
        conn.close()
        return jsonify([{
            "trade_date":     str(r["trade_date"]),
            "report_type":    r["report_type"],
            "up_count":       r["up_count"],
            "down_count":     r["down_count"],
            "limit_up":       r["limit_up"],
            "limit_down":     r["limit_down"],
            "avg_change_pct": float(r["avg_change_pct"] or 0),
        } for r in rows])
    except Exception as e:
        return jsonify({"error": str(e)}), 500
