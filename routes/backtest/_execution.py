"""
回测任务执行路由：提交 / 取消 / 状态查询

对应原 /routes/backtest.py 的:
  - POST   /api/v1/backtest/run
  - POST   /api/v1/backtest/stop/<task_id>
  - GET    /api/v1/backtest/status/<task_id>
"""
import threading
import uuid
import json
import atexit
import logging

from flask import jsonify, request

from services.db import get_conn
from services.backtest import run_backtest

from routes.backtest import backtest_bp

logger = logging.getLogger(__name__)

# ─────────────────────────────────────────────────────────────────────────────
# 后台任务状态管理（用于取消）
# ─────────────────────────────────────────────────────────────────────────────
_backtest_state: dict[str, dict] = {}
_running_threads: dict[str, threading.Thread] = {}


def _cancel_backtest(task_id: str):
    """通知指定任务停止（设置标志位）"""
    if task_id in _backtest_state:
        _backtest_state[task_id]['cancelled'] = True
        try:
            conn = get_conn()
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE backtest_task SET status='cancelled', error_message='用户手动取消', completed_at=NOW() WHERE task_id=%s AND status IN ('pending','running')",
                (task_id,)
            )
            conn.commit()
            cursor.close()
            conn.close()
        except Exception:
            logger.warning("Failed to close backtest DB connection")


def _register_backtest(task_id: str, thread: threading.Thread):
    _running_threads[task_id] = thread


@atexit.register
def _cleanup_threads():
    for t in _running_threads.values():
        if t.is_alive():
            t.join(timeout=1)


# ─────────────────────────────────────────────────────────────────────────────
# POST /api/v1/backtest/run
# ─────────────────────────────────────────────────────────────────────────────

@backtest_bp.route("/run", methods=["POST"])
def run():
    """
    提交回测任务。
    请求体: Strategy DSL JSON
    返回:   {"task_id": "...", "celery_task_id": "..."}
    """
    data = request.get_json()
    if not data:
        return jsonify({"error": "empty body"}), 400

    task_id = str(uuid.uuid4())[:8]

    # 保存任务到 DB
    try:
        conn = get_conn()
        cursor = conn.cursor()

        strategy_name = data.get("meta", {}).get("name", "未命名策略")
        universe_str = json.dumps(data.get("universe", {}), ensure_ascii=False)
        start_date = data.get("start_date", "2025-01-01")
        end_date = data.get("end_date", "2026-01-01")
        initial_cash = float(data.get("initial_cash", 1000000.0))
        params_json = json.dumps(data, ensure_ascii=False)

        cursor.execute(
            """
            INSERT INTO backtest_task
              (task_id, strategy_name, universe, start_date, end_date,
               initial_cash, status, params)
            VALUES (%s, %s, %s, %s, %s, %s, 'pending', %s)
            """,
            (task_id, strategy_name, universe_str, start_date, end_date,
             initial_cash, params_json),
        )
        conn.commit()
        cursor.close()
        conn.close()
    except Exception as e:
        return jsonify({"error": str(e)}), 500

    # 初始化任务状态（用于取消）
    _backtest_state[task_id] = {'cancelled': False}

    # 启动后台线程运行回测
    t = threading.Thread(target=run_backtest, args=(task_id, data, _backtest_state.get(task_id)), daemon=True)
    _running_threads[task_id] = t
    t.start()

    return jsonify({"task_id": task_id, "celery_task_id": task_id}), 202


# ─────────────────────────────────────────────────────────────────────────────
# POST /api/v1/backtest/stop/<task_id>  — 取消回测任务
# ─────────────────────────────────────────────────────────────────────────────

@backtest_bp.route("/stop/<task_id>", methods=["POST"])
def stop(task_id):
    """
    取消正在运行或待执行的回测任务。
    """
    try:
        _cancel_backtest(task_id)
        return jsonify({"task_id": task_id, "status": "cancelled", "message": "取消请求已发送"})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


# ─────────────────────────────────────────────────────────────────────────────
# GET /api/v1/backtest/status/<task_id>
# ─────────────────────────────────────────────────────────────────────────────

@backtest_bp.route("/status/<task_id>")
def status(task_id):
    """
    查询任务状态。
    返回: {"status": "pending|running|completed|failed",
           "progress": 0-100,
           "message": "..."}
    """
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute(
            "SELECT status, error_message FROM backtest_task WHERE task_id=%s",
            (task_id,),
        )
        row = cursor.fetchone()
        cursor.close()
        conn.close()

        if row is None:
            return jsonify({"error": "task not found"}), 404

        status_val = row["status"]
        if status_val == "pending":
            progress = 0
            message = "等待调度..."
        elif status_val == "running":
            progress = 50
            message = "回测执行中..."
        elif status_val == "completed":
            progress = 100
            message = "回测完成"
        else:  # failed
            progress = 100
            message = row["error_message"] or "未知错误"

        return jsonify({
            "task_id": task_id,
            "status": status_val,
            "progress": progress,
            "message": message,
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500