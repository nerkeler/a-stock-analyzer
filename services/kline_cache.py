"""
K线数据缓存（线程安全，LRU + TTL 双限）
进程内缓存，多进程部署需换用 Redis。
"""
import time
import threading
from collections import OrderedDict
import logging

from services.sina_kline import fetch_kline

logger = logging.getLogger(__name__)

# ── 全局缓存 ─────────────────────────────────────────────────
KLINE_CACHE_TTL = 300    # 5分钟过期
KLINE_CACHE_MAX  = 100   # 最多缓存 100 只股票的 K 线
_position_cache = OrderedDict()   # key: code, value: (name, klines, timestamp)
_cache_lock     = threading.Lock()


def get_cached_klines(code: str, prefetched_name: str = None) -> tuple:  # type: ignore
    """获取K线数据（线程安全，LRU + TTL 双限）
    
    Returns:
        (name, klines) — 缓存未命中或异常时返回 (None, [])
    """
    key = code.strip()
    now = time.time()

    with _cache_lock:
        if key in _position_cache:
            name, klines, ts = _position_cache[key]
            if now - ts < KLINE_CACHE_TTL:
                # 命中：移到末尾（LRU）
                _position_cache.move_to_end(key)
                return name, klines
            else:
                # TTL 过期，删除
                del _position_cache[key]

    # 缓存未命中，重新获取
    try:
        name, klines = fetch_kline(code, limit=300, prefetched_name=prefetched_name)
        with _cache_lock:
            # 达到上限，淘汰最老的
            while len(_position_cache) >= KLINE_CACHE_MAX:
                _position_cache.popitem(last=False)
            _position_cache[key] = (name, klines, now)
        return name, klines
    except Exception:
        logger.warning("get_cached_klines failed for %s", code, exc_info=True)
        return None, []


def clear_cache(code: str = None):
    """清除缓存。code=None 时清空全部。"""
    with _cache_lock:
        if code:
            _position_cache.pop(code.strip(), None)
        else:
            _position_cache.clear()