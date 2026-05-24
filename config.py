"""
全局配置：数据库、路径、App 配置、股票报告配置
所有敏感信息从环境变量读取，禁止硬编码。
"""
import os

def _env(key, default=""):
    return os.environ.get(key, default)

def _require(key, fallback=""):
    """环境变量必须存在，若缺失则报错（生产环境不应有 fallback）"""
    val = os.environ.get(key)
    if val is None:
        if fallback:
            return fallback
        raise RuntimeError(f"缺少必需的环境变量: {key}")
    return val

# ── 数据库 ──────────────────────────────────────────────
DB_CONF = {
    "host":     _env("DB_HOST", "127.0.0.1"),
    "user":     _env("DB_USER", "root"),
    "password": _require("DB_PASSWORD"),          # 禁止硬编码 fallback
    "database": _env("DB_NAME", "a_stock_analyzer"),
    "charset":  "utf8mb4",
}

# ── 股票报告 SMTP 配置 ───────────────────────────────────
SMTP_CONF = {
    "server":   _env("SMTP_SERVER", "smtp.163.com"),
    "port":     int(_env("SMTP_PORT", "465")),
    "user":     _env("SMTP_USER", ""),
    "password": _require("SMTP_PASSWORD"),        # 禁止硬编码 fallback
}
STOCK_REPORT_RECIPIENT = _env("STOCK_REPORT_RECIPIENT", "")

# ── 东方财富 API Token ─────────────────────────────────
EM_TOKEN = _env("EM_TOKEN", "YOUR_EM_TOKEN_HERE")

# ── 代理控制 ─────────────────────────────────────────────
PROXY_ON  = ""
PROXY_OFF = ""
PROXY_URL = _env("PROXY_URL", "http://127.0.0.1:7890")
MAX_RETRIES = 3

# ── 股票报告模式配置 ─────────────────────────────────────
MODE_CONFIG = {
    "noon": {
        "title": "📈 A股午盘参考",
        "strong_threshold": 5,
        "strong_count": 50,
        "sector_count": 15,
        "amount_count": 15,
        "short_pick": False,
        "color": "#e67e22",
        "sina_pages": 20,
    },
    "close": {
        "title": "📈 A股收盘报告",
        "strong_threshold": 7,
        "strong_count": 50,
        "sector_count": 30,
        "amount_count": 30,
        "short_pick": True,
        "short_count": 50,
        "color": "#e74c3c",
        "sina_pages": 40,
    },
}

# ── 路径 ──────────────────────────────────────────────
BASE_DIR   = os.path.dirname(os.path.abspath(__file__))
NOTES_DIR  = os.path.join(BASE_DIR, "notes")
REVIEW_DIR = os.path.join(BASE_DIR, "review")
LOG_DIR    = os.path.join(os.path.expanduser("~"), ".openclaw", "workspace", "logs")
REACT_DIST = os.path.join(BASE_DIR, "frontend", "dist")