"""
股票数据获取器基类
定义统一接口，子类实现不同数据源
"""
from abc import ABC, abstractmethod
from typing import List, Dict


class StockFetcher(ABC):
    """股票数据获取器抽象基类"""

    @abstractmethod
    def fetch_kline(self, code: str, limit: int = 300) -> List[Dict]:
        """
        获取 K 线数据
        :param code: 股票代码，如 '600519' 或 '000001'
        :param limit: 最大返回条数
        :return: [{date, open, close, high, low, volume}, ...]
        """
        ...

    @abstractmethod
    def fetch_realtime(self, codes: List[str]) -> Dict[str, float]:
        """
        批量获取实时价格
        :param codes: 股票代码列表
        :return: {code: price, ...}
        """
        ...