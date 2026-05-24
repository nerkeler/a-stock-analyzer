"""
回测结果查询路由：绩效摘要 / 净值曲线 / 交易明细 / 月度收益

对应原 /routes/backtest.py 的:
  - GET /api/v1/backtest/result/<task_id>/summary
  - GET /api/v1/backtest/result/<task_id>/equity
  - GET /api/v1/backtest/result/<task_id>/trades
  - GET /api/v1/backtest/result/<task_id>/monthly
"""
import json
import logging

from flask import jsonify, request

from services.db import get_conn
from services.backtest import indicators_to_dict

from routes.backtest import backtest_bp

logger = logging.getLogger(__name__)


# ─────────────────────────────────────────────────────────────────────────────
# GET /api/v1/backtest/result/<task_id>/summary
# ─────────────────────────────────────────────────────────────────────────────

@backtest_bp.route("/result/<task_id>/summary")
def summary(task_id):
    """
    返回 BacktestSummary（绩效指标）。
    """
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute(
            "SELECT result FROM backtest_task WHERE task_id=%s",
            (task_id,),
        )
        row = cursor.fetchone()
        cursor.close()
        conn.close()

        if row is None:
            return jsonify({"error": "task not found"}), 404

        if row["result"] is None:
            return jsonify({"error": "result not ready"}), 400

        result = row["result"]
        if isinstance(result, str):
            result = json.loads(result)

        # summary 不返回 equity_curve（用 /equity 接口获取）
        summary_data = {k: v for k, v in result.items() if k != "equity_curve"}
        return jsonify(summary_data)
    except Exception as e:
        return jsonify({"error": str(e)}), 500


# ─────────────────────────────────────────────────────────────────────────────
# GET /api/v1/backtest/result/<task_id>/equity
# ─────────────────────────────────────────────────────────────────────────────

@backtest_bp.route("/result/<task_id>/equity")
def equity(task_id):
    """
    返回 EquityCurveData（净值曲线 + 基准对比）。
    从 equity_curve 数据（存在 result JSON 中）返回，
    或从 backtest_trade 聚合计算。
    """
    try:
        conn = get_conn()
        cursor = conn.cursor()

        # 先从 result JSON 中取 equity_curve
        cursor.execute(
            "SELECT result FROM backtest_task WHERE task_id=%s",
            (task_id,),
        )
        row = cursor.fetchone()
        cursor.close()
        conn.close()

        if row is None:
            return jsonify({"error": "task not found"}), 404

        if row["result"] is None:
            return jsonify({"error": "result not ready"}), 400

        result = row["result"]
        if isinstance(result, str):
            result = json.loads(result)

        equity_curve = result.get("equity_curve", [])

        # 转换为扁平数组（匹配前端 EquityCurveData）
        dates     = [e["date"] for e in equity_curve]
        equity    = [e["equity"] for e in equity_curve]
        ohlcv_list = [e.get("ohlcv") for e in equity_curve]

        # 计算基准净值（从 benchmark_change 累积）
        benchmark = []
        bench_val = 1.0
        for e in equity_curve:
            chg = e.get("benchmark_change", 0) or 0
            bench_val *= (1 + chg)
            benchmark.append(round(bench_val, 4))

        # 计算回撤序列
        drawdown = []
        peak = equity[0] if equity else 0
        for v in equity:
            if v > peak:
                peak = v
            drawdown.append(round((v - peak) / peak, 6) if peak > 0 else 0)

        # 计算指标数据（MACD/RSI/KDJ/布林/CCI/ATR/ADX/OBV/DMI/WR/ROC 等 30+ 指标）
        indicators = indicators_to_dict(ohlcv_list) if ohlcv_list else {}

        return jsonify({
            "task_id": task_id,
            "dates": dates,
            "equity": equity,
            "benchmark": benchmark,
            "drawdown": drawdown,
            "ohlcv": ohlcv_list,
            "indicators": indicators,
            "equity_curve": equity_curve,  # 保留原始明细
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500


# ─────────────────────────────────────────────────────────────────────────────
# GET /api/v1/backtest/result/<task_id>/trades
# ─────────────────────────────────────────────────────────────────────────────

@backtest_bp.route("/result/<task_id>/trades")
def trades(task_id):
    """
    分页交易明细。
    参数: page=1, limit=100
    """
    try:
        page     = max(1, int(request.args.get("page", 1)))
        page_size = min(200, max(1, int(request.args.get("limit", 100))))
        offset   = (page - 1) * page_size

        conn = get_conn()
        cursor = conn.cursor()

        # 总数
        cursor.execute(
            "SELECT COUNT(*) as total FROM backtest_trade WHERE task_id=%s",
            (task_id,),
        )
        total = cursor.fetchone()["total"]

        # 分页数据
        cursor.execute(
            """
            SELECT id, task_id, trade_date, signal_date, code, stock_name,
                   direction, signal_type, price, quantity, amount,
                   slippage, commission, stamp_tax, pnl, return_pct,
                   holding_days, limit_up_rejected, limit_down_rejected,
                   limit_up_holded
            FROM backtest_trade
            WHERE task_id=%s
            ORDER BY trade_date ASC, id ASC
            LIMIT %s OFFSET %s
            """,
            (task_id, page_size, offset),
        )
        rows = cursor.fetchall()
        cursor.close()
        conn.close()

        data = []
        for r in rows:
            data.append({
                "id": r["id"],
                "task_id": r["task_id"],
                "trade_date": str(r["trade_date"])[:10],
                "signal_date": str(r["signal_date"])[:10],
                "code": r["code"],
                "stock_name": r["stock_name"],
                "direction": r["direction"],
                "signal_type": r["signal_type"],
                "price": float(r["price"]),
                "quantity": r["quantity"],
                "amount": float(r["amount"]),
                "slippage": float(r["slippage"]),
                "commission": float(r["commission"]),
                "stamp_tax": float(r["stamp_tax"]),
                "pnl": float(r["pnl"]),
                "return_pct": float(r["return_pct"]),
                "holding_days": r["holding_days"],
                "limit_up_rejected": bool(r["limit_up_rejected"]),
                "limit_down_rejected": bool(r["limit_down_rejected"]),
                "limit_up_holded": bool(r["limit_up_holded"]),
            })

        return jsonify({
            "task_id": task_id,
            "total": total,
            "page": page,
            "page_size": page_size,
            "trades": data,
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500


# ─────────────────────────────────────────────────────────────────────────────
# GET /api/v1/backtest/result/<task_id>/monthly
# ─────────────────────────────────────────────────────────────────────────────

@backtest_bp.route("/result/<task_id>/monthly")
def monthly(task_id):
    """
    返回月度收益。
    从 backtest_task.result JSON 中的 monthly 字段返回。
    """
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute(
            "SELECT result FROM backtest_task WHERE task_id=%s",
            (task_id,),
        )
        row = cursor.fetchone()
        cursor.close()
        conn.close()

        if row is None:
            return jsonify({"error": "task not found"}), 404

        if row["result"] is None:
            return jsonify({"error": "result not ready"}), 400

        result = row["result"]
        if isinstance(result, str):
            result = json.loads(result)

        monthly_data = result.get("monthly", [])

        return jsonify({
            "task_id": task_id,
            "monthly": monthly_data,
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500