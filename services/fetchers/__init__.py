"""
股票数据获取器自动 fallback 封装
按优先级尝试：腾讯 → 新浪 → 东方财富
"""
from .tencent import TencentFetcher
from .sina import SinaFetcher
from .eastmoney import EastMoneyFetcher

# 按优先级排序
FETCHERS = [TencentFetcher(), SinaFetcher(), EastMoneyFetcher()]


def fetch_stock_kline(code: str, limit: int = 300):
    """
    获取股票 K 线数据，自动 fallback
    :param code: 股票代码，如 '600519'
    :param limit: 最大条数，默认 300
    :return: [{date, open, close, high, low, volume}, ...] 或空列表
    """
    for f in FETCHERS:
        try:
            data = f.fetch_kline(code, limit)
            if data:
                return data
        except Exception:
            continue
    return []


def fetch_realtime_prices(codes: list[str]) -> dict[str, float]:
    """
    批量获取实时价格，自动 fallback
    :param codes: 股票代码列表
    :return: {code: price, ...}
    """
    result = {}
    for f in FETCHERS:
        try:
            partial = f.fetch_realtime(codes)
            result.update(partial)
            if len(result) >= len(codes) * 0.8:  # 获取 80% 以上即可
                break
        except Exception:
            continue
    return result


__all__ = ["FETCHERS", "fetch_stock_kline", "fetch_realtime_prices",
           "TencentFetcher", "SinaFetcher", "EastMoneyFetcher"]