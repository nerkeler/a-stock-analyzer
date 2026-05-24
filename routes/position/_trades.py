"""
交易记录 CRUD 路由：列表 / 添加 / 删除

对应原 /routes/position.py 的 /position/trades, /position/trade POST/DELETE。
"""
import logging
import re

from flask import jsonify, request

from services.db import get_conn
from services.fees import calc_fees
from services.sina_kline import make_sina_code
from services.asset_tracker import update_cash_only
from routes.position import position_bp

logger = logging.getLogger(__name__)


@position_bp.route("/position/trades")
def trade_list():
    """历史交易记录"""
    try:
        stock_code = request.args.get("stock_code", "")
        limit = int(request.args.get("limit", 50))
        conn = get_conn()
        cursor = conn.cursor()
        if stock_code:
            cursor.execute(
                "SELECT * FROM fact_position WHERE stock_code=%s ORDER BY trade_date DESC, id DESC LIMIT %s",
                (stock_code, limit)
            )
        else:
            cursor.execute(
                "SELECT * FROM fact_position ORDER BY trade_date DESC, id DESC LIMIT %s",
                (limit,)
            )
        rows = cursor.fetchall()
        cursor.close()
        conn.close()
        trades = [{
            "id":         r["id"],
            "code":       r["stock_code"],
            "name":       r["stock_name"],
            "type":       r["trade_type"],
            "price":      float(r["price"]),
            "volume":     r["volume"],
            "amount":     round(float(r["price"]) * r["volume"], 2),
            "tradeDate":  str(r["trade_date"]),
            "note":       r["note"] or "",
            "createdAt":  str(r["created_at"]),
            "commission": float(r.get("commission") or 0),
            "stampDuty":  float(r.get("stamp_duty") or 0),
            "fee":        float(r.get("commission") or 0) + float(r.get("stamp_duty") or 0),
        } for r in rows]
        return jsonify(trades)
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@position_bp.route("/position/trade", methods=["POST"])
def add_trade():
    """记录一笔交易（含严格字段校验 + 手续费计算 + 资金刷新）"""
    data = request.get_json()
    required = ["stock_code", "stock_name", "trade_type", "price", "volume", "trade_date"]
    for f in required:
        if f not in data:
            return jsonify({"error": f"缺少字段: {f}"}), 400

    if data["trade_type"] not in ("BUY", "SELL"):
        return jsonify({"error": "trade_type 必须是 BUY 或 SELL"}), 400

    try:
        price = float(data["price"])
        volume = int(data["volume"])
    except (TypeError, ValueError):
        return jsonify({"error": "price 须为数字，volume 须为整数"}), 400

    if price <= 0:
        return jsonify({"error": "price 必须大于 0"}), 400
    if volume <= 0:
        return jsonify({"error": "volume 必须大于 0"}), 400
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(data["trade_date"])):
        return jsonify({"error": "trade_date 须为 YYYY-MM-DD 格式"}), 400

    try:
        conn = get_conn()
        cursor = conn.cursor()
        code = str(data["stock_code"])[:10]
        if not code.startswith(("sh", "sz")):
            code = make_sina_code(code)
        amount = price * volume
        commission, stamp_duty = calc_fees(amount, data["trade_type"])
        cursor.execute(
            """INSERT INTO fact_position
               (stock_code, stock_name, trade_type, price, volume, trade_date, note, commission, stamp_duty)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
            (
                code,
                str(data["stock_name"])[:40],
                data["trade_type"],
                price,
                volume,
                data["trade_date"],
                str(data.get("note", ""))[:200],
                commission,
                stamp_duty,
            )
        )
        conn.commit()
        trade_id = cursor.lastrowid
        cursor.close()
        conn.close()
        update_cash_only()
        return jsonify({"id": trade_id, "msg": "记录成功"})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@position_bp.route("/position/trade/<int:trade_id>", methods=["DELETE"])
def delete_trade(trade_id):
    """删除交易记录 + 刷新可用资金"""
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute("DELETE FROM fact_position WHERE id=%s", (trade_id,))
        conn.commit()
        affected = cursor.rowcount
        cursor.close()
        conn.close()
        if affected:
            update_cash_only()
            return jsonify({"msg": "已删除"})
        return jsonify({"error": "记录不存在"}), 404
    except Exception as e:
        return jsonify({"error": str(e)}), 500