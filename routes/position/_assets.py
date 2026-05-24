"""
资产追踪 + 资金流水 + 基准对比 + CSV 导出 路由

对应原 /routes/position.py 的 /position/assets, /position/assets/refresh,
/position/assets/init, /position/assets/summary, /position/assets/benchmark,
/position/assets/export, /position/cash-flows, /position/cash-flow POST/DELETE。
"""
import csv
import io
import logging
import re

from flask import jsonify, request, Response

from services.db import get_conn
from services.asset_tracker import (
    refresh_assets, update_cash_only, get_asset_history,
    get_latest_asset, get_initial_capital, set_initial_capital,
    get_cash_flows, add_cash_flow, delete_cash_flow,
)
from routes.position import position_bp

logger = logging.getLogger(__name__)


# ── 资产历史 ───────────────────────────────────────────


@position_bp.route("/position/assets")
def list_assets():
    """获取资产历史"""
    days = request.args.get("days", 30, type=int)
    history = get_asset_history(days)
    latest = get_latest_asset()
    initial = get_initial_capital()
    return jsonify({
        "initialCapital": initial,
        "latest": latest,
        "history": history,
    })


@position_bp.route("/position/assets/refresh", methods=["POST"])
def trigger_refresh():
    """触发全量资产刷新"""
    try:
        latest = refresh_assets()
        return jsonify({"msg": "刷新成功", "latest": latest})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@position_bp.route("/position/assets/init", methods=["POST"])
def set_initial():
    """设置初始资金并刷新"""
    data = request.get_json() or {}
    amount = data.get("amount", 0)
    try:
        amount = float(amount)
    except (TypeError, ValueError):
        return jsonify({"error": "amount 必须为数字"}), 400
    if amount <= 0:
        return jsonify({"error": "初始资金必须大于 0"}), 400
    try:
        set_initial_capital(amount)
        latest = refresh_assets()
        return jsonify({"msg": "设置成功", "initialCapital": amount, "latest": latest})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


# ── 资金流水 CRUD ─────────────────────────────────────


@position_bp.route("/position/cash-flows")
def list_cash_flows():
    """获取所有资金流水记录（按日期降序）"""
    try:
        flows = get_cash_flows()
        flows.reverse()
        return jsonify(flows)
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@position_bp.route("/position/cash-flow", methods=["POST"])
def add_cash_flow_route():
    """添加一笔资金流水"""
    data = request.get_json()
    if not data:
        return jsonify({"error": "请求体不能为空"}), 400

    flow_date = data.get("flow_date", "").strip()
    flow_type = data.get("type", "").strip()
    amount = data.get("amount")
    note = str(data.get("note", ""))[:200]

    if not flow_date:
        return jsonify({"error": "缺少字段: flow_date"}), 400
    if flow_type not in ("DEPOSIT", "WITHDRAW"):
        return jsonify({"error": "type 必须是 DEPOSIT 或 WITHDRAW"}), 400
    try:
        amount = float(amount)
    except (TypeError, ValueError):
        return jsonify({"error": "amount 必须为数字"}), 400
    if amount <= 0:
        return jsonify({"error": "amount 必须大于 0"}), 400
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", flow_date):
        return jsonify({"error": "flow_date 须为 YYYY-MM-DD 格式"}), 400

    try:
        new_id = add_cash_flow(flow_date, flow_type, amount, note)
        refresh_assets()
        return jsonify({"id": new_id, "msg": "添加成功"})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@position_bp.route("/position/cash-flow/<int:flow_id>", methods=["DELETE"])
def delete_cash_flow_route(flow_id):
    """删除指定资金流水"""
    try:
        deleted = delete_cash_flow(flow_id)
        if deleted:
            refresh_assets()
            return jsonify({"msg": "已删除"})
        return jsonify({"error": "记录不存在"}), 404
    except Exception as e:
        return jsonify({"error": str(e)}), 500


# ── 资产汇总（月/季度）─────────────────────────────────


@position_bp.route("/position/assets/summary")
def asset_summary():
    """按月度或季度汇总资产数据"""
    period = request.args.get("period", "monthly").strip().lower()
    if period not in ("monthly", "quarterly"):
        return jsonify({"error": "period 必须是 monthly 或 quarterly"}), 400

    try:
        conn = get_conn()
        cur = conn.cursor()

        if period == "monthly":
            date_format = "DATE_FORMAT(record_date, '%Y-%m')"
        else:
            date_format = "CONCAT(YEAR(record_date), '-Q', QUARTER(record_date))"

        sql = f"""
            SELECT
                {date_format} AS period,
                MIN(record_date) AS start_date,
                MAX(record_date) AS end_date,
                MAX(total_asset) AS max_value,
                MIN(total_asset) AS min_value
            FROM fact_asset_daily
            GROUP BY {date_format}
            ORDER BY MIN(record_date) ASC
        """
        cur.execute(sql)
        rows = cur.fetchall()

        result = []
        # 批量获取所有起止日期的资产值，消除 N+1
        all_dates = set()
        date_map = {}  # period_str -> {start_date, end_date}
        for r in rows:
            period_str = r["period"] if isinstance(r, dict) else r[0]
            start_date = str(r["start_date"] if isinstance(r, dict) else r[1])[:10]
            end_date = str(r["end_date"] if isinstance(r, dict) else r[2])[:10]
            max_val = float(r["max_value"] if isinstance(r, dict) else r[3])
            min_val = float(r["min_value"] if isinstance(r, dict) else r[4])
            all_dates.add(start_date)
            all_dates.add(end_date)
            date_map[period_str] = {"start_date": start_date, "end_date": end_date,
                                     "max_val": max_val, "min_val": min_val}

        if all_dates:
            placeholders = ",".join(["%s"] * len(all_dates))
            cur.execute(
                f"SELECT record_date, total_asset FROM fact_asset_daily WHERE record_date IN ({placeholders})",
                sorted(all_dates)
            )
            asset_lookup = {}
            for row in cur.fetchall():
                rd = str(row["record_date"] if isinstance(row, dict) else row[0])[:10]
                asset_val = float(row["total_asset"] if isinstance(row, dict) else row[1])
                asset_lookup[rd] = asset_val
        else:
            asset_lookup = {}

        cur.close()
        conn.close()

        for period_str, info in date_map.items():
            start_asset = asset_lookup.get(info["start_date"], 0)
            end_asset = asset_lookup.get(info["end_date"], 0)
            pnl = round(end_asset - start_asset, 2)
            pnl_pct = round(pnl / start_asset * 100, 2) if start_asset else 0
            result.append({
                "period": period_str,
                "start_date": info["start_date"],
                "end_date": info["end_date"],
                "start_asset": start_asset,
                "end_asset": end_asset,
                "pnl": pnl,
                "pnl_pct": pnl_pct,
                "max_value": info["max_val"],
                "min_value": info["min_val"],
            })

        return jsonify(result)
    except Exception as e:
        return jsonify({"error": str(e)}), 500


# ── 基准对比（CSI300）──────────────────────────────────


@position_bp.route("/position/assets/benchmark")
def asset_benchmark():
    """获取资产历史与 CSI300 基准对比数据"""
    days = request.args.get("days", 90, type=int)
    if days < 1 or days > 365:
        return jsonify({"error": "days 必须在 1-365 之间"}), 400

    try:
        history = get_asset_history(days)
        if not history:
            return jsonify({"dates": [], "values": [], "error": "暂无资产历史数据"})

        dates = [h["record_date"] for h in history]

        csi300_code = None
        conn = get_conn()
        cur = conn.cursor()
        for code in ("sh000300", "sz399300"):
            cur.execute(
                "SELECT COUNT(*) AS cnt FROM fact_stock_daily_history WHERE stock_code = %s",
                (code,)
            )
            r = cur.fetchone()
            cnt = int(r["cnt"] if isinstance(r, dict) else r[0])
            if cnt > 0:
                csi300_code = code
                break
        cur.close()
        conn.close()

        if not csi300_code:
            return jsonify({
                "dates": dates,
                "values": [None] * len(dates),
                "note": "数据库中暂无 CSI300 K 线数据",
            })

        conn = get_conn()
        cur = conn.cursor()
        cur.execute(
            "SELECT trade_date, close_price FROM fact_stock_daily_history "
            "WHERE stock_code = %s ORDER BY trade_date ASC",
            (csi300_code,)
        )
        csi300_map = {}
        for r in cur.fetchall():
            d = str(r["trade_date"] if isinstance(r, dict) else r[0])[:10]
            cp = float(r["close_price"] if isinstance(r, dict) else r[1])
            csi300_map[d] = cp
        cur.close()
        conn.close()

        values = []
        for d in dates:
            if d in csi300_map:
                values.append(csi300_map[d])
            else:
                prev = None
                for k in sorted(csi300_map.keys()):
                    if k <= d:
                        prev = csi300_map[k]
                    else:
                        break
                values.append(prev)

        return jsonify({
            "dates": dates,
            "values": values,
            "code": csi300_code,
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500


# ── CSV 导出 ────────────────────────────────────────────


@position_bp.route("/position/assets/export")
def export_assets_csv():
    """导出资产历史为 CSV 文件"""
    try:
        conn = get_conn()
        cur = conn.cursor()
        cur.execute(
            "SELECT record_date, cash, stock_value, total_asset, daily_pnl, total_pnl, total_pnl_pct "
            "FROM fact_asset_daily ORDER BY record_date ASC"
        )
        rows = cur.fetchall()
        cur.close()
        conn.close()

        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow(["date", "cash", "stock_value", "total_asset", "daily_pnl", "total_pnl", "total_pnl_pct"])

        for r in rows:
            writer.writerow([
                str(r["record_date"] if isinstance(r, dict) else r[0])[:10],
                float(r["cash"] if isinstance(r, dict) else r[1]),
                float(r["stock_value"] if isinstance(r, dict) else r[2]),
                float(r["total_asset"] if isinstance(r, dict) else r[3]),
                float(r["daily_pnl"] if isinstance(r, dict) else r[4]),
                float(r["total_pnl"] if isinstance(r, dict) else r[5]),
                float(r["total_pnl_pct"] if isinstance(r, dict) else r[6]),
            ])

        output.seek(0)
        return Response(
            output.getvalue(),
            mimetype="text/csv",
            headers={"Content-Disposition": "attachment; filename=asset_history.csv"},
        )
    except Exception as e:
        return jsonify({"error": str(e)}), 500