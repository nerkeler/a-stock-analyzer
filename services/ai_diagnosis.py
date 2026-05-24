"""
AI 操作诊断服务
支持 DeepSeek / OpenAI / 自定义 API 提供商
"""
import json
import hashlib
import requests
from typing import Optional, Dict, Any, List
from datetime import datetime
import logging
from services.db import get_conn

logger = logging.getLogger(__name__)

# ══════════════════════════════════════════════════════════
# AI Provider 配置
# ══════════════════════════════════════════════════════════

DEFAULT_PROVIDER = {
    "name": "deepseek",
    "base_url": "https://api.deepseek.com",
    "model": "deepseek-v4-flash",
    "api_key": "",
}


def _load_providers() -> List[Dict[str, str]]:
    """从 app_config 表加载 AI provider 配置"""
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute(
            "SELECT config_value FROM app_config WHERE config_key='ai_providers'"
        )
        row = cursor.fetchone()
        cursor.close()
        conn.close()
        if row and row.get("config_value"):
            configs = json.loads(row["config_value"])
            return configs if isinstance(configs, list) else [configs]
    except Exception:
        pass
    return [dict(DEFAULT_PROVIDER)]


def _save_providers(providers: List[Dict[str, str]]) -> bool:
    """保存 AI provider 配置到 app_config 表"""
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute(
            "REPLACE INTO app_config (config_key, config_value, updated_at) VALUES (%s, %s, %s)",
            ("ai_providers", json.dumps(providers, ensure_ascii=False), datetime.now())
        )
        conn.commit()
        cursor.close()
        conn.close()
        return True
    except Exception as e:
        logger.warning("[ai_diagnosis] save providers error: %s", e)
        return False


# ══════════════════════════════════════════════════════════
# 缓存
# ══════════════════════════════════════════════════════════

def _make_period_hash(stock_code: str, days: int = 60) -> str:
    """根据股票代码和时间窗口生成哈希"""
    raw = f"{stock_code}_{days}_{datetime.now().strftime('%Y%m%d')}"
    return hashlib.sha256(raw.encode()).hexdigest()[:16]


def _get_cached_review(stock_code: str, period_hash: str, provider: str) -> Optional[Dict]:
    """获取缓存的 AI 诊断结果"""
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute(
            "SELECT raw_response, summary FROM fact_trade_ai_review "
            "WHERE stock_code=%s AND period_hash=%s AND provider=%s "
            "ORDER BY created_at DESC LIMIT 1",
            (stock_code, period_hash, provider)
        )
        row = cursor.fetchone()
        cursor.close()
        conn.close()
        if row:
            return {
                "raw": row["raw_response"],
                "summary": json.loads(row["summary"]) if row["summary"] else None,
            }
    except Exception:
        pass
    return None


def _save_review(stock_code: str, period_hash: str, provider: str,
                 raw_response: str, summary: dict):
    """保存 AI 诊断结果到缓存表"""
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute(
            "INSERT INTO fact_trade_ai_review "
            "(stock_code, period_hash, provider, raw_response, summary, created_at) "
            "VALUES (%s, %s, %s, %s, %s, %s)",
            (stock_code, period_hash, provider, raw_response,
             json.dumps(summary, ensure_ascii=False), datetime.now())
        )
        conn.commit()
        cursor.close()
        conn.close()
    except Exception as e:
        logger.warning("[ai_diagnosis] save review error: %s", e)


# ══════════════════════════════════════════════════════════
# LLM 调用
# ══════════════════════════════════════════════════════════

def _build_prompt(stock_name: str, stock_code: str,
                  buy_reviews: List[Dict], sell_reviews: List[Dict],
                  holding_stats: Dict, suggestions: List[str]) -> str:
    """构建 AI 诊断的 prompt"""
    prompt = f"""你是一位A股交易分析顾问。请对以下交易记录进行诊断分析，输出JSON格式。

股票：{stock_name}（{stock_code}）

买入记录：
{json.dumps(buy_reviews, ensure_ascii=False, indent=2)}

卖出记录：
{json.dumps(sell_reviews, ensure_ascii=False, indent=2)}

持仓统计：
{json.dumps(holding_stats, ensure_ascii=False, indent=2)}

算法建议：
{json.dumps(suggestions, ensure_ascii=False, indent=2)}

请输出以下 JSON 结构（不包含其他文字）：
{{
    "diagnosis": "一段简短的诊断总结（100字内）",
    "strengths": ["优点1", "优点2", ...],
    "weaknesses": ["不足1", "不足2", ...],
    "suggestions": ["改进建议1", "改进建议2", ...],
    "score": 0-100的操作评分
}}
"""
    return prompt


def _call_llm(provider: Dict, prompt: str) -> Optional[str]:
    """调用 LLM API"""
    headers = {
        "Authorization": f"Bearer {provider.get('api_key', '')}",
        "Content-Type": "application/json",
    }

    payload = {
        "model": provider.get("model", "deepseek-chat"),
        "messages": [
            {"role": "system", "content": "你是一位专业的A股交易分析顾问，擅长分析个人交易行为。请严格按用户要求的JSON格式输出。"},
            {"role": "user", "content": prompt},
        ],
        "temperature": 0.3,
        "max_tokens": 1024,
    }

    try:
        base_url = provider.get("base_url", "https://api.deepseek.com").rstrip("/")
        # DeepSeek API 使用 /chat/completions（非 /v1/）
        resp = requests.post(
            f"{base_url}/chat/completions",
            headers=headers,
            json=payload,
            timeout=30,
        )
        resp.raise_for_status()
        data = resp.json()
        content = data["choices"][0]["message"]["content"]
        return content
    except Exception as e:
        logger.error("[ai_diagnosis] LLM call error: %s", e)
        return None


# ══════════════════════════════════════════════════════════
# 主入口
# ══════════════════════════════════════════════════════════

def ai_diagnosis(stock_code: str, stock_name: str,
                 buy_reviews: List[Dict], sell_reviews: List[Dict],
                 holding_stats: Dict, suggestions: List[str],
                 provider_override: Optional[Dict] = None) -> Dict[str, Any]:
    """
    AI 操作诊断入口
    - provider_override: 前端可以选择 AI provider 传过来，不传则用默认配置
    - 自动缓存，同 code+hash+provider 的请求直接返回缓存
    """
    # 确定 provider
    providers = _load_providers()
    if provider_override:
        providers = [provider_override] + providers

    provider = providers[0] if providers else DEFAULT_PROVIDER

    # 生成 period hash
    period_hash = _make_period_hash(stock_code)

    # 检查缓存
    cached = _get_cached_review(stock_code, period_hash, provider.get("name", "deepseek"))
    if cached:
        logger.info("[ai_diagnosis] cache hit: %s", stock_code)
        return {
            "cached": True,
            "raw": cached["raw"],
            "summary": cached["summary"],
            "provider": provider.get("name", "deepseek"),
        }

    # 构建 prompt
    prompt = _build_prompt(stock_name, stock_code, buy_reviews, sell_reviews,
                           holding_stats, suggestions)

    # 调用 LLM
    raw_response = _call_llm(provider, prompt)
    if not raw_response:
        return {"error": "AI 诊断请求失败，请检查 API Key 配置", "cached": False}

    # 解析 JSON 响应
    summary = None
    try:
        # 尝试提取 JSON（可能包含 markdown 包裹）
        raw_clean = raw_response.strip()
        if "```json" in raw_clean:
            raw_clean = raw_clean.split("```json")[1].split("```")[0].strip()
        elif "```" in raw_clean:
            raw_clean = raw_clean.split("```")[1].split("```")[0].strip()
        summary = json.loads(raw_clean)
    except (json.JSONDecodeError, IndexError):
        summary = {"diagnosis": raw_response[:200], "strengths": [], "weaknesses": [], "suggestions": [], "score": 0}

    # 缓存
    _save_review(stock_code, period_hash, provider.get("name", "deepseek"), raw_response, summary)

    return {
        "cached": False,
        "raw": raw_response,
        "summary": summary,
        "provider": provider.get("name", "deepseek"),
    }


def get_providers() -> List[Dict[str, str]]:
    """获取 AI provider 列表（API key 脱敏）"""
    providers = _load_providers()
    safe = []
    for p in providers:
        safe_p = dict(p)
        if safe_p.get("api_key"):
            safe_p["api_key"] = safe_p["api_key"][:8] + "..." + safe_p["api_key"][-4:]
        safe.append(safe_p)
    return safe


def update_providers(providers: List[Dict[str, str]]) -> bool:
    """更新 AI provider 配置"""
    return _save_providers(providers)