"""
持仓分析相关路由：单个/批量趋势分析 + 持仓列表 + 操作分析

对应原 /routes/position.py 的 /position/analysis, /position/analysis/batch,
/position/base, /position/operation-analysis 及其辅助函数。
"""
import logging

from flask import jsonify, request
from concurrent.futures import ThreadPoolExecutor, as_completed

from services.db import get_conn
from services.sina_kline import fetch_kline, fetch_realtime_price
from services.kline_cache import get_cached_klines
from services.sector import derive_sector, batch_get_sectors
from services.position_analysis import analyze_position, analyze_positions
from services.operation_analysis import analyze_operations
from services.asset_tracker import get_latest_asset
from routes.position import position_bp

logger = logging.getLogger(__name__)


# ── 辅助函数 ─────────────────────────────────────────────


def _get_available_funds():
    """从 fact_asset_daily 获取最新可用资金"""
    asset = get_latest_asset()
    return float(asset["cash"]) if asset else 0


def _analyze_position_worker(code: str, pos: dict, price_map: dict) -> dict:
    """并行 worker：抓K线+分析，组装持仓 dict（线程安全）"""
    code = code.strip()
    net_vol = int(pos["net_volume"])
    net_cost = float(pos["net_cost"])
    cur_price = price_map.get(code, 0)
    cur_value = cur_price * net_vol
    pnl = cur_value - net_cost
    pnl_pct = (pnl / net_cost * 100) if net_cost else 0

    trend_score, advice, risk_level, top_reasons = 50, "中性等待", "中风险", []
    try:
        _, klines = get_cached_klines(code)
        if klines and len(klines) >= 30:
            result = analyze_position(code, klines)
            trend_score = int(result.get("score", 50))
            advice = result.get("advice", "中性等待")
            risk_level = result.get("riskLevel", "中风险")
            top_reasons = result.get("reasons", [])[:3]
    except Exception:
        logger.warning(f"Failed to analyze position klines for {code}")

    return {
        "code": code,
        "name": pos.get("stock_name", ""),
        "volume": net_vol,
        "avgCost": round(net_cost / net_vol, 3) if net_vol else 0,
        "cost": round(net_cost, 2),
        "price": cur_price,
        "value": round(cur_value, 2),
        "pnl": round(pnl, 2),
        "pnlPct": round(pnl_pct, 2),
        "trendScore": trend_score,
        "advice": advice,
        "riskLevel": risk_level,
        "topReasons": top_reasons,
        "sector": derive_sector(code),
    }


# ── 单个持仓趋势分析 ────────────────────────────────────


@position_bp.route("/position/analysis")
def position_analysis():
    """单个持仓的趋势分析（供懒加载调用）"""
    code = request.args.get("code", "").strip()
    if not code:
        return jsonify({"error": "缺少股票代码"}), 400
    try:
        name, klines = fetch_sina_kline(code, limit=300)
        if not klines:
            return jsonify({"error": f"无法获取 {code} 的 K 线数据"}), 404

        positions = []
        try:
            conn = get_conn()
            cursor = conn.cursor()
            cursor.execute(
                """SELECT stock_code,
                          SUM(CASE WHEN trade_type='BUY' THEN volume ELSE -volume END) AS net_vol,
                          sector
                   FROM fact_position WHERE stock_code=%s
                   GROUP BY stock_code, sector""",
                (code,)
            )
            rows = cursor.fetchall()
            positions = [{"code": r["stock_code"], "sector": r.get("sector", "未知")} for r in rows]
            cursor.close()
            conn.close()
        except Exception:
            logger.warning("Failed to close position DB connection (get_position_index_by_code)")
        result = analyze_position(code, klines, positions)
        result["name"] = name
        return jsonify(result)
    except Exception as e:
        return jsonify({"error": str(e)}), 500


# ── 批量趋势分析 ────────────────────────────────────────


@position_bp.route("/position/analysis/batch")
def position_analysis_batch():
    """批量持仓趋势分析（一次性返回所有结果，减少网络开销）"""
    codes_str = request.args.get("codes", "").strip()
    if not codes_str:
        return jsonify({"error": "缺少股票代码"}), 400
    codes = [c.strip() for c in codes_str.split(",") if c.strip()]
    if not codes or len(codes) > 20:
        return jsonify({"error": "代码数量超出限制(1-20)"}), 400

    # 从 fact_position 查 stock_name
    name_map = {}
    try:
        conn = get_conn()
        cursor = conn.cursor()
        placeholders = ','.join(['%s'] * len(codes))
        cursor.execute(
            f"SELECT stock_code, stock_name FROM fact_position WHERE stock_code IN ({placeholders})",
            codes
        )
        for row in cursor.fetchall():
            name_map[row['stock_code']] = row['stock_name']
        cursor.close()
        conn.close()
    except Exception:
        logger.warning("Failed to query position name_map")

    results = {}
    def _fetch_one(code):
        try:
            name = name_map.get(code, code)
            klines = get_cached_klines(code, prefetched_name=name)[1]
            if not klines:
                return code, {"code": code, "error": "无法获取K线数据"}
            result = analyze_position(code, klines)
            result["name"] = name
            return code, result
        except Exception as e:
            return code, {"code": code, "error": str(e)}

    with ThreadPoolExecutor(max_workers=len(codes)) as pool:
        futures = {pool.submit(_fetch_one, c): c for c in codes}
        for f in as_completed(futures):
            code, result = f.result()
            results[code] = result

    return jsonify(results)


# ── 持仓列表（含汇总）────────────────────────────────────


@position_bp.route("/position/base")
def position_base():
    """持仓列表+行情+汇总（trendScore 在 batch 端点独立计算）"""
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT
                d.stock_code,
                d.stock_name,
                d.net_volume,
                d.net_cost,
                DATEDIFF(CURDATE(), MIN(f.trade_date)) AS holdingDays
            FROM dim_position_current d
            LEFT JOIN fact_position f ON f.stock_code = d.stock_code
            GROUP BY d.stock_code, d.stock_name, d.net_volume, d.net_cost
            """
        )
        rows = cursor.fetchall()
        cursor.close()
        conn.close()

        if not rows:
            return jsonify({"positions": [], "summary": {}})

        codes = [r["stock_code"] for r in rows]
        price_map = fetch_realtime_price(codes)
        sector_map = batch_get_sectors(codes)

        # 查询手续费（调净成本）
        fee_map = {}
        try:
            conn2 = get_conn()
            cur2 = conn2.cursor()
            placeholders = ','.join(['%s'] * len(codes))
            cur2.execute(
                f"""SELECT stock_code,
                           SUM(CASE WHEN trade_type='BUY' THEN COALESCE(commission, 0) ELSE 0 END) AS buy_fees,
                           SUM(CASE WHEN trade_type='SELL' THEN COALESCE(commission, 0) + COALESCE(stamp_duty, 0) ELSE 0 END) AS sell_fees
                    FROM fact_position WHERE stock_code IN ({placeholders})
                    GROUP BY stock_code""",
                codes
            )
            for row in cur2.fetchall():
                code = row['stock_code']
                buy_fees = float(row['buy_fees'] or 0)
                sell_fees = float(row['sell_fees'] or 0)
                fee_map[code] = buy_fees + sell_fees
            cur2.close()
            conn2.close()
        except Exception:
            logger.warning("Failed to query fees from fact_position_summary")

        positions = []
        for r in rows:
            code = r["stock_code"]
            net_vol = int(r["net_volume"])
            net_cost = float(r["net_cost"])
            total_fee = fee_map.get(code, 0.0)
            adjusted_cost = net_cost + total_fee
            px = price_map.get(code, {})
            cur_price = px.get("price", 0)
            yesterday_price = px.get("yesterday", 0)
            cur_value = cur_price * net_vol
            pnl = cur_value - adjusted_cost
            pnl_pct = (pnl / adjusted_cost * 100) if adjusted_cost else 0
            day_pnl = (cur_price - yesterday_price) * net_vol if yesterday_price else 0
            positions.append({
                "code": code,
                "name": r.get("stock_name", ""),
                "volume": net_vol,
                "avgCost": round(adjusted_cost / net_vol, 3) if net_vol else 0,
                "cost": round(adjusted_cost, 2),
                "price": cur_price,
                "yesterdayPrice": yesterday_price,
                "dayPnl": round(day_pnl, 2),
                "value": round(cur_value, 2),
                "pnl": round(pnl, 2),
                "pnlPct": round(pnl_pct, 2),
                "holdingDays": max(0, int(r.get("holdingDays", 0) or 0)),
                "sector": sector_map.get(code, derive_sector(code)),
                "trendScore": None,
                "advice": None,
                "riskLevel": None,
                "topReasons": [],
            })

        total_cost = sum(p["cost"] for p in positions)
        total_value = sum(p["value"] for p in positions)
        sector_values = {}
        for p in positions:
            sec = p.get("sector", "未知")
            sector_values[sec] = sector_values.get(sec, 0) + p["value"]
        sector_concentration = {
            sec: {
                "value": round(val, 2),
                "percentage": round(val / total_value * 100, 1) if total_value else 0,
            }
            for sec, val in sector_values.items()
        }
        total_pnl = total_value - total_cost
        total_daily_pnl = sum(p.get("dayPnl", 0) for p in positions)
        summary = {
            "totalCost": round(total_cost, 2),
            "totalValue": round(total_value, 2),
            "totalPnl": round(total_pnl, 2),
            "totalPnlPct": round(total_pnl / total_cost * 100, 2) if total_cost else 0,
            "count": len(positions),
            "totalDailyPnl": round(total_daily_pnl, 2),
            "totalWeeklyPnl": 0,
            "totalMonthlyPnl": 0,
            "avgTrendScore": None,
            "styleMatch": None,
            "sectorConcentration": sector_concentration,
            "riskSignals": [],
            "availableFunds": _get_available_funds(),
            "totalAssets": round(total_value + _get_available_funds(), 2),
        }
        return jsonify({"positions": positions, "summary": summary})
    except Exception as e:
        return jsonify({"error": str(e), "positions": [], "summary": {}}), 500


# ── 操作分析 ───────────────────────────────────────────


@position_bp.route("/position/operation-analysis")
def operation_analysis():
    """持仓操作分析：分析历史买卖点质量、持仓周期、追涨杀跌等"""
    try:
        result = analyze_operations()
        return jsonify(result)
    except Exception as e:
        return jsonify({"error": str(e)}), 500