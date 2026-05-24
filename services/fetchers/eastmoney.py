"""
东方财富 K 线数据获取器（兜底数据源）
"""
import requests
import re
from typing import List, Dict
from .base import StockFetcher


class EastMoneyFetcher(StockFetcher):
    """东方财富数据获取器"""

    def _code_to_em(self, code: str) -> str:
        """转换股票代码为东方财富格式"""
        c = code.strip()
        if c.startswith("6"):
            return f"1.{c[-6:]}"
        if c.startswith(("0", "3")):
            return f"0.{c[-6:]}"
        if c.startswith(("4", "8", "9")):
            return f"1.{c[-6:]}"
        return f"1.{c}"

    def fetch_kline(self, code: str, limit: int = 300) -> List[Dict]:
        """获取日 K 线数据"""
        secid = self._code_to_em(code)
        try:
            url = (
                f"https://push2his.eastmoney.com/api/qt/stock/kline/get"
                f"?fields1=f1,f2,f3,f4,f5,f6"
                f"&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61"
                f"&ut=bd1d9ddb04089700cf9c27f6f7426281"
                f"&klt=101&fqt=1&secid={secid}&beg=0&end=20500101&lmt={limit}"
            )
            resp = requests.get(url, timeout=8)
            data = resp.json()
            klines = []
            for item in data.get("data", {}).get("klines", []) or []:
                parts = item.split(",")
                if len(parts) < 6:
                    continue
                klines.append({
                    "date": parts[0],
                    "open": float(parts[1]),
                    "close": float(parts[2]),
                    "high": float(parts[3]),
                    "low": float(parts[4]),
                    "volume": int(float(parts[5])),
                })
            return klines
        except Exception:
            return []

    def fetch_realtime(self, codes: List[str]) -> Dict[str, float]:
        """批量获取实时价格"""
        result = {}
        try:
            secids = [self._code_to_em(c) for c in codes]
            url = (
                f"https://push2.eastmoney.com/api/qt/ulist.np/get"
                f"?fltt=2&invt=2&ut=bd1d9ddb04089700cf9c27f6f7426281"
                f"&fields=f12,f14,f3"
                f"&secids={','.join(secids)}"
            )
            resp = requests.get(url, timeout=5)
            data = resp.json()
            for item in data.get("data", {}).get("diff", []) or []:
                code = str(item.get("f12", ""))
                price = item.get("f3", 0)
                if code and price:
                    result[code] = float(price)
        except Exception:
            pass
        return result