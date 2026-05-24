"""
板块信息查询
从 dim_stock_all.board_type 查询板块标签，降级到代码前缀推断。
"""
import logging

from services.db import get_conn

logger = logging.getLogger(__name__)

BOARD_LABELS = {
    "main":    "主板/成长",
    "main_sz": "中小",
    "main_kc": "科创板",
    "gem":     "创业板",
    "neeq":    "新三板",
    "smb":     "中小板",
}


def derive_sector(code: str) -> str:
    """根据代码前缀判断板块（降级方案，优先使用 dim_stock_all.board_type）"""
    c = code.strip().lower()
    # 去掉 sh/sz 前缀
    if c.startswith(("sh", "sz")):
        c = c[2:]
    if c.startswith(("6", "9", "5")):
        return "主板/成长"
    if c.startswith("00"):
        return "中小"
    if c.startswith("30"):
        return "创业板"
    if c.startswith("68"):
        return "科创板"
    return "未知"


def batch_get_sectors(codes: list) -> dict:
    """批量从 dim_stock_all 查询 board_type，返回 {code: sector_label}"""
    if not codes:
        return {}
    try:
        conn = get_conn()
        cur = conn.cursor()
        placeholders = ",".join(["%s"] * len(codes))
        cur.execute(
            f"SELECT stock_code, board_type FROM dim_stock_all WHERE stock_code IN ({placeholders})",
            codes,
        )
        result = {}
        for r in cur.fetchall():
            bt = r["board_type"]
            result[r["stock_code"]] = BOARD_LABELS.get(bt, derive_sector(r["stock_code"]))
        cur.close()
        conn.close()
        return result
    except Exception:
        logger.warning("batch_get_sectors failed for %d codes", len(codes))
        return {}