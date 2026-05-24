"""
股票 K 线数据获取 + 实时行情查询（统一入口）
优先使用 fetchers 链（腾讯 → 新浪 → 东方财富），降级到本地 MySQL。
返回 (name, klines)，klines 为时间正序。
"""
import logging

import requests

from .fetchers import fetch_stock_kline as _fetch_kline
from .db import get_stock_name, fetch_db_klines

logger = logging.getLogger(__name__)

SINA_HQ_URL = "http://hq.sinajs.cn/list="


def fetch_kline(stock_code: str, limit: int = 500, prefetched_name: str = None):
    """
    获取股票日K线。返回 (name, klines)。
    优先使用 fetchers 链（腾讯 → 新浪 → 东方财富），降级到本地 MySQL。

    :param prefetched_name: 若已知道股票名称，传入以跳过 DB 预查询。
    """
    name = prefetched_name or get_stock_name(stock_code)

    # 1. fetchers 链
    try:
        klines = _fetch_kline(stock_code, limit=limit)
        if klines:
            return (name, klines)
    except Exception:
        logger.warning("fetch_kline fallback to db for %s", stock_code)

    # 2. 降级到 MySQL
    return fetch_db_klines(stock_code, limit)


# 向后兼容别名（逐步迁移到 fetch_kline）
fetch_sina_kline = fetch_kline


def make_sina_code(code: str) -> str:
    """将股票代码转换为新浪格式（自动加 sh/sz 前缀）。"""
    code = code.strip().lower()
    if code.startswith("sz") or code.startswith("sh"):
        return code
    if len(code) == 6 and code.isdigit():
        if code.startswith(("6", "9", "5")):
            return "sh" + code
        else:
            return "sz" + code
    return code


def _parse_sina_hq_response(text: str) -> dict:
    """
    解析新浪行情 API 返回文本，返回 {bare_code: {name, price, yesterday, volume}}。
    统一的核心解析函数，消除多实现重复。
    """
    result = {}
    for line in text.strip().split("\n"):
        if "=" not in line:
            continue
        sina_code = line.split("=")[0].strip().split("_")[-1]
        # 提取 hq_xxxx="..." 中的内容
        raw = line.split("=", 1)[1].strip()
        raw = raw.strip('"\'; ')
        data = raw.split(",")
        if len(data) < 32:
            continue
        try:
            name = data[0]
            yesterday = float(data[2]) if data[2] and data[2] not in ("0.00", "0") else 0
            price = float(data[3]) if data[3] and data[3] not in ("0.00", "0") else 0
            volume = int(float(data[8])) if data[8] and data[8] not in ("0", "") else 0
            if price == 0:
                price = yesterday
            # 保留 sh/sz 前缀作为 key，与 DB 存储格式一致
            bare = sina_code
            result[bare] = {
                "name": name,
                "price": round(price, 3),
                "yesterday": round(yesterday, 3),
                "volume": volume,
            }
        except (ValueError, IndexError):
            continue
    return result


def _do_sina_hq_request(sina_codes: list) -> str:
    """执行新浪行情 HTTP 请求，返回原始文本。"""
    sess = requests.Session()
    sess.trust_env = False
    headers = {"Referer": "http://finance.sina.com.cn", "User-Agent": "Mozilla/5.0"}
    codes_param = ",".join(sina_codes)
    r = sess.get(f"{SINA_HQ_URL}{codes_param}", headers=headers, timeout=5)
    r.encoding = "gbk"
    return r.text


def fetch_realtime_detail(codes: list) -> dict:
    """
    批量获取新浪实时行情（完整字段）。
    返回 {bare_code: {name, price, yesterday, volume}}。
    替代 stockpick._fetch_quotes 和旧 fetch_realtime_price 各自的独立实现。
    """
    if not codes:
        return {}
    sina_codes = [make_sina_code(c) for c in codes]
    try:
        text = _do_sina_hq_request(sina_codes)
        return _parse_sina_hq_response(text)
    except Exception:
        logger.warning("fetch_realtime_detail failed for %d codes", len(codes))
        return {}


def fetch_realtime_price(codes: list) -> dict:
    """
    批量获取新浪实时行情，返回 {bare_code: {price, yesterday}}。
    保持向后兼容，委托给 fetch_realtime_detail。
    """
    detail = fetch_realtime_detail(codes)
    return {k: {"price": v["price"], "yesterday": v["yesterday"]}
            for k, v in detail.items()}