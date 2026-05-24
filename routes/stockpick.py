"""
自选股管理 API 路由
"""
from datetime import date
from flask import Blueprint, jsonify, request
import pymysql.cursors

from services.db import get_conn
from services.sina_kline import make_sina_code, fetch_realtime_detail

stockpick_bp = Blueprint("stockpick", __name__, url_prefix="/api/stockpick")


def _sina_code(code: str) -> str:
    """转新浪格式（委托给 sina_kline 的公用函数）"""
    return make_sina_code(code)


def _fetch_quotes(codes: list) -> dict:
    """批量获取实时行情，返回 {code: {name, price, change, changePct, volume}}"""
    if not codes:
        return {}
    detail = fetch_realtime_detail(codes)
    result = {}
    for bare, v in detail.items():
        change = round(v["price"] - v["yesterday"], 3)
        pct = round(change / v["yesterday"] * 100, 3) if v["yesterday"] else 0
        result[bare] = {
            "name": v["name"],
            "price": v["price"],
            "yesterday": v["yesterday"],
            "change": change,
            "changePct": pct,
            "volume": v["volume"],
        }
    return result


@stockpick_bp.route("/favorites", methods=["GET"])
def list_favorites():
    """获取自选股列表"""
    group = request.args.get("group", None)
    try:
        conn = get_conn()
        cur = conn.cursor(pymysql.cursors.DictCursor)
        if group:
            cur.execute(
                "SELECT id, stock_code AS code, stock_name AS name, "
                "stock_group AS group_name, reason, added_at AS addedAt "
                "FROM stock_favorites WHERE stock_group = %s ORDER BY added_at DESC",
                (group,)
            )
        else:
            cur.execute(
                "SELECT id, stock_code AS code, stock_name AS name, "
                "stock_group AS group_name, reason, added_at AS addedAt "
                "FROM stock_favorites ORDER BY added_at DESC"
            )
        rows = cur.fetchall()
        cur.close()
        # 序列化 date（此时 conn 仍活着）
        for r in rows:
            r["addedAt"] = str(r["addedAt"]) if r.get("addedAt") else ""
            r["reason"] = r.get("reason") or ""
            r["groupName"] = r.get("group_name") or "我的自选"

        # 用独立连接查行情（新浪 API，不需要 DB）
        codes = [r["code"] for r in rows]
        quotes = _fetch_quotes(codes)
        for r in rows:
            code = r["code"]
            q = quotes.get(code, {})
            r["price"] = q.get("price", 0)
            r["change"] = q.get("change", 0)
            r["changePct"] = q.get("changePct", 0)
            r["volume"] = q.get("volume", 0)
        conn.close()
        return jsonify(rows)
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@stockpick_bp.route("/favorites", methods=["POST"])
def add_favorite():
    """添加自选股"""
    body = request.json or {}
    code = (body.get("code") or "").strip()
    name = (body.get("name") or "").strip()
    reason = (body.get("reason") or "").strip()
    added_at = body.get("addedAt") or str(date.today())
    group_name = (body.get("group") or "个股自选").strip()

    if not code:
        return jsonify({"error": "缺少股票代码"}), 400

    try:
        conn = get_conn()
        cur = conn.cursor()
        cur.execute(
            "INSERT INTO stock_favorites (stock_code, stock_name, stock_group, reason, added_at) "
            "VALUES (%s, %s, %s, %s, %s) "
            "ON DUPLICATE KEY UPDATE "
            "stock_name=VALUES(stock_name), stock_group=VALUES(stock_group), "
            "reason=VALUES(reason), added_at=VALUES(added_at)",
            (code, name, group_name, reason, added_at)
        )
        conn.commit()
        cur.close()
        conn.close()
        return jsonify({"success": True})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@stockpick_bp.route("/favorites/<int:fid>", methods=["DELETE"])
def delete_favorite(fid):
    """删除自选"""
    try:
        conn = get_conn()
        cur = conn.cursor()
        cur.execute("DELETE FROM stock_favorites WHERE id = %s", (fid,))
        conn.commit()
        affected = cur.rowcount
        cur.close()
        conn.close()
        return jsonify({"success": True, "deleted": affected})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@stockpick_bp.route("/quotes", methods=["GET"])
def quotes():
    """批量查询实时行情"""
    codes_param = request.args.get("codes", "")
    codes = [c.strip() for c in codes_param.split(",") if c.strip()]
    if not codes:
        return jsonify({})
    result = _fetch_quotes(codes)
    return jsonify(result)


@stockpick_bp.route("/groups", methods=["GET"])
def groups():
    """获取所有分组（含手动创建的空白分组）"""
    try:
        conn = get_conn()
        cur = conn.cursor(pymysql.cursors.DictCursor)
        # 取有股票的动态分组（自动发现的分类，如"个股自选"）
        cur.execute(
            "SELECT stock_group AS name, COUNT(*) AS count "
            "FROM stock_favorites GROUP BY stock_group ORDER BY MAX(id)"
        )
        dyn = {r["name"]: r["count"] for r in cur.fetchall()}
        # 取手动创建的分组（ORDER BY id DESC，新加的排后面）
        cur.execute("SELECT name FROM stock_groups ORDER BY id ASC")
        static_groups = [r["name"] for r in cur.fetchall()]
        # 合并：动态分类排前面，手动创建的空白分类排后面
        result = []
        for name, count in dyn.items():
            if name not in static_groups:
                result.append({"name": name, "count": count})
        for g in static_groups:
            result.append({"name": g, "count": dyn.get(g, 0)})
        cur.close()
        conn.close()
        return jsonify(result)
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@stockpick_bp.route("/groups", methods=["POST"])
def add_group():
    """新建分组"""
    name = (request.json or {}).get("name", "").strip()
    if not name:
        return jsonify({"error": "分组名称不能为空"}), 400
    try:
        conn = get_conn()
        cur = conn.cursor()
        cur.execute(
            "INSERT IGNORE INTO stock_groups (name) VALUES (%s)",
            (name,)
        )
        conn.commit()
        cur.close()
        conn.close()
        return jsonify({"name": name})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@stockpick_bp.route("/groups/<name>", methods=["DELETE"])
def delete_group(name):
    """删除分组（同时删除该分组下的所有自选股）"""
    name = name.strip()
    if not name:
        return jsonify({"error": "分组名称不能为空"}), 400
    try:
        conn = get_conn()
        cur = conn.cursor()
        cur.execute("DELETE FROM stock_favorites WHERE stock_group = %s", (name,))
        cur.execute("DELETE FROM stock_groups WHERE name = %s", (name,))
        conn.commit()
        cur.close()
        conn.close()
        return jsonify({"deleted": name})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@stockpick_bp.route("/search", methods=["GET"])
def search_stocks():
    """搜索股票（名称/代码）"""
    keyword = (request.args.get("q") or "").strip()
    if not keyword:
        return jsonify([])
    try:
        conn = get_conn()
        cur = conn.cursor(pymysql.cursors.DictCursor)
        cur.execute(
            "SELECT stock_code AS code, stock_name AS name FROM dim_stock_all "
            "WHERE stock_code LIKE %s OR stock_name LIKE %s "
            "LIMIT 20",
            (f"%{keyword}%", f"%{keyword}%")
        )
        rows = cur.fetchall()
        cur.close()
        conn.close()
        return jsonify(rows)
    except Exception as e:
        return jsonify({"error": str(e)}), 500
