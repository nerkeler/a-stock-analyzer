"""
AI 诊断 + AI 组合分析 路由

对应原 /routes/position.py 的 /position/ai-review, /position/ai-providers,
/position/ai-portfolio-review, /position/ai-portfolio-save, /position/ai-portfolio-history。
"""
import logging
from datetime import datetime

from flask import jsonify, request

from services.db import get_conn
from services.operation_analysis import analyze_operations
from services.ai_diagnosis import ai_diagnosis, get_providers, update_providers, _load_providers, _call_llm
from routes.position import position_bp

logger = logging.getLogger(__name__)


# ── AI 操作诊断 ─────────────────────────────────────────


@position_bp.route("/position/ai-review", methods=["POST"])
def ai_review():
    """AI 操作诊断（按股票代码触发）"""
    data = request.get_json() or {}
    code = data.get("code", "").strip()
    if not code:
        return jsonify({"error": "缺少股票代码"}), 400

    try:
        names = {}
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute("SELECT stock_code, stock_name FROM fact_position WHERE stock_code=%s LIMIT 1", (code,))
        r = cursor.fetchone()
        if r:
            names[code] = r["stock_name"]
        cursor.close()
        conn.close()

        stock_name = names.get(code, code)

        result = analyze_operations()
        detail = None
        for d in result.get("details", []):
            if d["code"] == code:
                detail = d
                break

        if not detail:
            return jsonify({"error": f"未找到 {code} 的操作分析数据"}), 404

        ai_result = ai_diagnosis(
            stock_code=code,
            stock_name=stock_name,
            buy_reviews=detail.get("buyReviews", []),
            sell_reviews=detail.get("sellReviews", []),
            holding_stats=detail.get("holdingStats", {}),
            suggestions=detail.get("suggestions", []),
            provider_override=data.get("provider"),
        )
        return jsonify(ai_result)
    except Exception as e:
        return jsonify({"error": str(e)}), 500


# ── AI Provider 配置 ────────────────────────────────────


@position_bp.route("/position/ai-providers")
def list_providers():
    """获取 AI provider 列表（脱敏）"""
    try:
        return jsonify(get_providers())
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@position_bp.route("/position/ai-providers", methods=["POST"])
def save_providers():
    """保存 AI provider 配置"""
    data = request.get_json()
    if not isinstance(data, list) or len(data) == 0:
        return jsonify({"error": "需要至少一个 provider 配置"}), 400
    required = ["name", "base_url", "model", "api_key"]
    for p in data:
        for f in required:
            if f not in p:
                return jsonify({"error": f"provider 缺少字段: {f}"}), 400
    try:
        ok = update_providers(data)
        if ok:
            return jsonify({"msg": "保存成功"})
        return jsonify({"error": "保存失败"}), 500
    except Exception as e:
        return jsonify({"error": str(e)}), 500


# ── AI 组合分析（全量数据代理 + 持久化）─────────────────


@position_bp.route("/position/ai-portfolio-review", methods=["POST"])
def ai_portfolio_review():
    """接收前端拼好的 prompt，代理到已配置的 LLM 并返回结果"""
    try:
        data = request.get_json(force=True) or {}
        prompt = data.get("prompt", "").strip()
        if not prompt:
            return jsonify({"error": "prompt 不能为空"}), 400

        providers = _load_providers()
        provider = providers[0] if providers else {
            "name": "deepseek", "base_url": "https://api.deepseek.com",
            "model": "deepseek-v4-flash", "api_key": ""
        }

        raw_response = _call_llm(provider, prompt)
        if not raw_response:
            return jsonify({"error": "AI 调用失败，请检查 provider 配置"}), 502

        return jsonify({
            "content": raw_response,
            "provider": provider.get("name", "deepseek"),
        })
    except Exception as e:
        logger.error("[ai_portfolio_review] error: %s", e)
        return jsonify({"error": str(e)}), 500


@position_bp.route("/position/ai-portfolio-save", methods=["POST"])
def ai_portfolio_save():
    """保存 AI 组合分析结果到持久化表"""
    try:
        data = request.get_json(force=True) or {}
        provider = data.get("provider", "")
        input_summary = data.get("inputSummary", "")
        result_content = data.get("resultContent", "")
        data_sources = data.get("dataSources", "")
        fmt = data.get("format", "yaml")

        conn = get_conn()
        cur = conn.cursor()
        cur.execute(
            "INSERT INTO fact_portfolio_ai_review "
            "(provider, input_summary, result_content, data_sources, format, created_at) "
            "VALUES (%s, %s, %s, %s, %s, %s)",
            (provider, input_summary, result_content, data_sources, fmt, datetime.now())
        )
        conn.commit()
        new_id = cur.lastrowid
        cur.close()
        conn.close()

        return jsonify({"id": new_id, "success": True}), 201
    except Exception as e:
        logger.error("[ai_portfolio_save] error: %s", e)
        return jsonify({"error": str(e)}), 500


@position_bp.route("/position/ai-portfolio-history", methods=["GET"])
def ai_portfolio_history():
    """获取 AI 组合分析历史记录，按时间降序"""
    try:
        limit = request.args.get("limit", 20, type=int)
        conn = get_conn()
        cur = conn.cursor()
        cur.execute(
            "SELECT id, created_at, provider, data_sources, format, "
            "LEFT(result_content, 200) AS preview "
            "FROM fact_portfolio_ai_review ORDER BY created_at DESC LIMIT %s",
            (limit,)
        )
        rows = cur.fetchall()
        cur.close()
        conn.close()
        return jsonify(rows)
    except Exception as e:
        logger.error("[ai_portfolio_history] error: %s", e)
        return jsonify({"error": str(e)}), 500


@position_bp.route("/position/ai-portfolio-history/<int:review_id>", methods=["GET"])
def ai_portfolio_history_detail(review_id):
    """获取单条历史记录的完整内容"""
    try:
        conn = get_conn()
        cur = conn.cursor()
        cur.execute(
            "SELECT id, created_at, provider, input_summary, result_content, data_sources, format "
            "FROM fact_portfolio_ai_review WHERE id=%s", (review_id,)
        )
        row = cur.fetchone()
        cur.close()
        conn.close()
        if not row:
            return jsonify({"error": "记录不存在"}), 404
        return jsonify(row)
    except Exception as e:
        logger.error("[ai_portfolio_history_detail] error: %s", e)
        return jsonify({"error": str(e)}), 500


@position_bp.route("/position/ai-portfolio-history/<int:review_id>", methods=["DELETE"])
def ai_portfolio_history_delete(review_id):
    """删除单条历史记录"""
    try:
        conn = get_conn()
        cur = conn.cursor()
        cur.execute("DELETE FROM fact_portfolio_ai_review WHERE id=%s", (review_id,))
        conn.commit()
        deleted = cur.rowcount
        cur.close()
        conn.close()
        if deleted == 0:
            return jsonify({"error": "记录不存在"}), 404
        return jsonify({"success": True})
    except Exception as e:
        logger.error("[ai_portfolio_history_delete] error: %s", e)
        return jsonify({"error": str(e)}), 500