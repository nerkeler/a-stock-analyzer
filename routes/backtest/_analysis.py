"""
回测数据准备路由：K线数据校验 / 同步

对应原 /routes/backtest.py 的:
  - GET  /api/v1/backtest/check_data
  - POST /api/v1/backtest/sync_data

以及辅助函数 _row_to_dict
"""
import logging

from flask import jsonify, request

from services.db import get_conn

from routes.backtest import backtest_bp

logger = logging.getLogger(__name__)


# ─────────────────────────────────────────────────────────────────────────────
# 辅助
# ─────────────────────────────────────────────────────────────────────────────

def _row_to_dict(row):
    """将 DB 行（dict）中的 date/datetime 转字符串。"""
    if row is None:
        return None
    result = dict(row)
    for k, v in result.items():
        if hasattr(v, "strftime"):
            result[k] = v.strftime("%Y-%m-%d %H:%M:%S")
        elif hasattr(v, "isoformat"):
            result[k] = v.isoformat()
    return result


# ─────────────────────────────────────────────────────────────────────────────
# GET /api/v1/backtest/check_data  — 校验哪些股票有K线数据
# ─────────────────────────────────────────────────────────────────────────────

@backtest_bp.route("/check_data", methods=["GET"])
def check_data():
    """校验股票是否有K线数据。返回 {code: true/false}。"""
    codes_param = request.args.get("codes", "")
    if not codes_param:
        return jsonify({})

    codes = [c.strip() for c in codes_param.split(",") if c.strip()]
    if not codes:
        return jsonify({})

    try:
        from services.backtest import _normalize_code
        normalized = {_normalize_code(c): c for c in codes}
        conn = get_conn()
        cursor = conn.cursor()
        placeholders = ",".join(["%s"] * len(normalized))
        cursor.execute(
            f"SELECT stock_code FROM fact_stock_daily_history WHERE stock_code IN ({placeholders}) GROUP BY stock_code",
            list(normalized.keys())
        )
        found = {row["stock_code"] for row in cursor.fetchall()}
        cursor.close()
        conn.close()

        result = {}
        for db_code, orig_code in normalized.items():
            result[orig_code] = db_code in found

        return jsonify(result)
    except Exception as e:
        return jsonify({"error": str(e)}), 500


# ─────────────────────────────────────────────────────────────────────────────
# POST /api/v1/backtest/sync_data  — 同步K线数据（无数据时从腾讯API拉取）
# ─────────────────────────────────────────────────────────────────────────────

@backtest_bp.route("/sync_data", methods=["POST"])
def sync_data():
    """接收 {code: \"sz000001\"}，从腾讯API拉K线写入本地库。"""
    data = request.get_json()
    if not data:
        return jsonify({"error": "empty body"}), 400

    code = (data.get("code") or "").strip()
    if not code:
        return jsonify({"error": "code is required"}), 400

    try:
        from services.backtest import sync_stock_klines, _normalize_code
        # 标准化代码（用于check_data结果匹配）
        normalized = _normalize_code(code)
        result = sync_stock_klines(code)
        if result.get("success"):
            return jsonify({"success": True, "code": normalized, "count": result.get("count"), "total": result.get("total")})
        else:
            return jsonify({"success": False, "error": result.get("error")}), 400
    except Exception as e:
        return jsonify({"error": str(e)}), 500