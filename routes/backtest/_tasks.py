"""
回测历史任务 & 策略池 CRUD 路由

对应原 /routes/backtest.py 的:
  - GET    /api/v1/backtest/history
  - DELETE /api/v1/backtest/history/<task_id>
  - GET    /api/v1/backtest/strategies
  - POST   /api/v1/backtest/strategies
  - GET    /api/v1/backtest/strategies/<strategy_id>
  - PUT    /api/v1/backtest/strategies/<strategy_id>
  - DELETE /api/v1/backtest/strategies/<strategy_id>
  - POST   /api/v1/backtest/strategies/<strategy_id>/default
"""
import json
import datetime
import uuid
import logging

from flask import jsonify, request

from services.db import get_conn

from routes.backtest import backtest_bp

logger = logging.getLogger(__name__)


def _serialize_val(v):
    if v is None:
        return None
    if hasattr(v, "strftime"):
        return v.strftime("%Y-%m-%d %H:%M:%S")
    if hasattr(v, "isoformat"):
        return v.isoformat()
    return v


# ─────────────────────────────────────────────────────────────────────────────
# GET /api/v1/backtest/history
# ─────────────────────────────────────────────────────────────────────────────

@backtest_bp.route("/history")
def history():
    """
    历史任务分页列表。
    参数: page=1, limit=20
    """
    try:
        page = max(1, int(request.args.get("page", 1)))
        page_size = min(100, max(1, int(request.args.get("limit", 20))))
        offset = (page - 1) * page_size

        conn = get_conn()
        cursor = conn.cursor()

        # 总数
        cursor.execute("SELECT COUNT(*) as total FROM backtest_task")
        total = cursor.fetchone()["total"]

        # 分页
        cursor.execute(
            """
            SELECT task_id, strategy_name, universe, start_date, end_date,
                   initial_cash, status, result, error_message,
                   started_at, completed_at, created_at
            FROM backtest_task
            ORDER BY created_at DESC
            LIMIT %s OFFSET %s
            """,
            (page_size, offset),
        )
        rows = cursor.fetchall()
        cursor.close()
        conn.close()

        data = []
        for r in rows:
            # 解析 result，提取指标到顶层（扁平结构，匹配前端 BacktestHistoryItem）
            item = {
                "task_id":       r["task_id"],
                "strategy_name": r["strategy_name"],
                "universe":      r["universe"],
                "start_date":    str(r["start_date"])[:10],
                "end_date":      str(r["end_date"])[:10],
                "initial_cash":  float(r["initial_cash"]),
                "status":        r["status"],
                "error_message": r["error_message"],
                "started_at":    str(r["started_at"])[:19] if r["started_at"] else None,
                "completed_at":  str(r["completed_at"])[:19] if r["completed_at"] else None,
                "created_at":    str(r["created_at"])[:19] if r["created_at"] else None,
                # 以下字段前端直接从 items 取
                "total_return":       0.0,
                "annual_return":      0.0,
                "sharpe_ratio":      0.0,
                "max_drawdown":      0.0,
                "win_rate":          0.0,
                "profit_loss_ratio": 0.0,
                "total_trades":      0,
                "avg_holding_days":   0.0,
            }
            if r["result"]:
                try:
                    res = r["result"]
                    if isinstance(res, str):
                        res = json.loads(res)
                    item["total_return"]       = res.get("total_return", 0) or 0
                    item["annual_return"]       = res.get("annualized_return", 0) or 0
                    item["max_drawdown"]      = res.get("max_drawdown", 0) or 0
                    item["sharpe_ratio"]      = res.get("sharpe_ratio", 0) or 0
                    item["win_rate"]           = res.get("win_rate", 0) or 0
                    item["profit_loss_ratio"]  = res.get("profit_loss_ratio", 0) or 0
                    item["total_trades"]       = res.get("total_trades", 0) or 0
                    item["avg_holding_days"]   = res.get("avg_holding_days", 0) or 0
                except Exception:
                    logger.warning("Failed to process backtest result item")

            data.append(item)

        return jsonify({
            "total": total,
            "page": page,
            "page_size": page_size,
            "items": data,
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500


# ─────────────────────────────────────────────────────────────────────────────
# DELETE /api/v1/backtest/history/<task_id> — 删除单条历史记录
# ─────────────────────────────────────────────────────────────────────────────

@backtest_bp.route("/history/<task_id>", methods=["DELETE"])
def delete_history(task_id):
    """删除指定任务ID的历史记录"""
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute("DELETE FROM backtest_task WHERE task_id = %s", (task_id,))
        affected = cursor.rowcount
        conn.commit()
        cursor.close()
        conn.close()
        return jsonify({"success": True, "deleted": affected})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


# ─────────────────────────────────────────────────────────────────────────────
# STRATEGY POOL — 策略池 CRUD
# ─────────────────────────────────────────────────────────────────────────────

@backtest_bp.route("/strategies", methods=["GET"])
def list_strategies():
    """
    列出所有策略。
    Query: search=名称关键字（可选）
    """
    try:
        search = request.args.get("search", "").strip()
        conn = get_conn()
        cursor = conn.cursor()

        if search:
            cursor.execute(
                """SELECT id, name, description, strategy_json, is_default,
                         created_at, updated_at
                   FROM backtest_strategy
                   WHERE name LIKE %s
                   ORDER BY is_default DESC, updated_at DESC""",
                (f"%{search}%",),
            )
        else:
            cursor.execute(
                """SELECT id, name, description, strategy_json, is_default,
                         created_at, updated_at
                   FROM backtest_strategy
                   ORDER BY is_default DESC, updated_at DESC"""
            )
        rows = cursor.fetchall()
        cursor.close()
        conn.close()

        strategies = []
        for r in rows:
            strategies.append({
                "id": r["id"],
                "name": r["name"],
                "description": r["description"] or "",
                "strategy_json": r["strategy_json"],
                "is_default": bool(r["is_default"]),
                "created_at": _serialize_val(r.get("created_at")),
                "updated_at": _serialize_val(r.get("updated_at")),
            })

        return jsonify({"strategies": strategies})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@backtest_bp.route("/strategies", methods=["POST"])
def create_strategy():
    """
    新建策略。
    Body: { name, description?, strategy_json, is_default? }
    """
    try:
        data = request.get_json()
        if not data:
            return jsonify({"error": "body is required"}), 400
        if not data.get("name"):
            return jsonify({"error": "name is required"}), 400
        if not data.get("strategy_json"):
            return jsonify({"error": "strategy_json is required"}), 400

        # 确保持 strategy_json 是合法 JSON 字符串
        sj = data["strategy_json"]
        if isinstance(sj, dict):
            sj = json.dumps(sj, ensure_ascii=False)
        else:
            json.loads(sj)  # 校验

        sid = data.get("id") or f"strat_{datetime.datetime.now().strftime('%Y%m%d%H%M%S')}_{uuid.uuid4().hex[:6]}"
        is_default = 1 if data.get("is_default") else 0

        conn = get_conn()
        cursor = conn.cursor()

        # 如果设为默认，先取消其他默认
        if is_default:
            cursor.execute("UPDATE backtest_strategy SET is_default=0")

        cursor.execute(
            """INSERT INTO backtest_strategy
               (id, name, description, strategy_json, is_default)
               VALUES (%s, %s, %s, %s, %s)""",
            (sid, data["name"], data.get("description") or "", sj, is_default),
        )
        conn.commit()
        cursor.close()
        conn.close()

        return jsonify({
            "id": sid,
            "name": data["name"],
            "description": data.get("description") or "",
            "strategy_json": sj,
            "is_default": bool(is_default),
            "created_at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "updated_at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        }), 201
    except json.JSONDecodeError as e:
        return jsonify({"error": f"strategy_json invalid: {e}"}), 400
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@backtest_bp.route("/strategies/<strategy_id>", methods=["GET"])
def get_strategy(strategy_id):
    """获取单条策略详情。"""
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute(
            """SELECT id, name, description, strategy_json, is_default,
                     created_at, updated_at
               FROM backtest_strategy WHERE id=%s""",
            (strategy_id,),
        )
        r = cursor.fetchone()
        cursor.close()
        conn.close()

        if not r:
            return jsonify({"error": "strategy not found"}), 404

        return jsonify({
            "id": r["id"],
            "name": r["name"],
            "description": r["description"] or "",
            "strategy_json": r["strategy_json"],
            "is_default": bool(r["is_default"]),
            "created_at": _serialize_val(r.get("created_at")),
            "updated_at": _serialize_val(r.get("updated_at")),
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@backtest_bp.route("/strategies/<strategy_id>", methods=["PUT"])
def update_strategy(strategy_id):
    """
    更新策略。
    Body: { name?, description?, strategy_json?, is_default? }
    """
    try:
        data = request.get_json() or {}
        conn = get_conn()
        cursor = conn.cursor()

        # 检查存在
        cursor.execute("SELECT id FROM backtest_strategy WHERE id=%s", (strategy_id,))
        if not cursor.fetchone():
            cursor.close()
            conn.close()
            return jsonify({"error": "strategy not found"}), 404

        # 如果设为默认，先取消其他默认
        if data.get("is_default"):
            cursor.execute("UPDATE backtest_strategy SET is_default=0")

        fields, params = [], []
        for col, key in [("name", "name"), ("description", "description"),
                                          ("strategy_json", "strategy_json")]:
            if key in data:
                val = data[key]
                if key == "strategy_json":
                    if isinstance(val, dict):
                        val = json.dumps(val, ensure_ascii=False)
                    else:
                        json.loads(val)  # 校验
                fields.append(f"{col}=%s")
                params.append(val)

        if "is_default" in data:
            fields.append("is_default=%s")
            params.append(1 if data["is_default"] else 0)

        if not fields:
            cursor.close()
            conn.close()
            return jsonify({"success": True})

        params.append(strategy_id)
        cursor.execute(
            f"UPDATE backtest_strategy SET {', '.join(fields)} WHERE id=%s",
            params,
        )
        conn.commit()
        cursor.close()
        conn.close()

        return jsonify({"success": True})
    except json.JSONDecodeError as e:
        return jsonify({"error": f"strategy_json invalid: {e}"}), 400
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@backtest_bp.route("/strategies/<strategy_id>", methods=["DELETE"])
def delete_strategy(strategy_id):
    """删除策略。"""
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute(
            "DELETE FROM backtest_strategy WHERE id=%s",
            (strategy_id,),
        )
        conn.commit()
        rows = cursor.rowcount
        cursor.close()
        conn.close()

        if rows == 0:
            return jsonify({"error": "strategy not found"}), 404
        return jsonify({"success": True})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@backtest_bp.route("/strategies/<strategy_id>/default", methods=["POST"])
def set_strategy_default(strategy_id):
    """将某策略设为默认。"""
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute("SELECT id FROM backtest_strategy WHERE id=%s", (strategy_id,))
        if not cursor.fetchone():
            cursor.close()
            conn.close()
            return jsonify({"error": "strategy not found"}), 404

        cursor.execute("UPDATE backtest_strategy SET is_default=0")
        cursor.execute(
            "UPDATE backtest_strategy SET is_default=1 WHERE id=%s",
            (strategy_id,),
        )
        conn.commit()
        cursor.close()
        conn.close()
        return jsonify({"success": True})
    except Exception as e:
        return jsonify({"error": str(e)}), 500