"""
腾讯行情 K 线数据获取器
复用 services.sina_kline 的数据格式
"""
import requests
import re
from typing import List, Dict
from .base import StockFetcher


class TencentFetcher(StockFetcher):
    """腾讯行情数据获取器"""

    def _code_to_tencent(self, code: str) -> str:
        """转换股票代码为腾讯格式"""
        c = code.strip()
        if c.startswith(("sh", "sz", "bj")):
            return c
        if c.startswith("6") or c.startswith("5"):
            return f"sh{c[-6:]}"
        if c.startswith(("0", "1", "3")):
            return f"sz{c[-6:]}"
        return f"sh{c}"

    def fetch_kline(self, code: str, limit: int = 300) -> List[Dict]:
        """获取日 K 线数据"""
        try:
            symbol = self._code_to_tencent(code)
            url = (
                f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get"
                f"?_var=kline_dayqfq&param={symbol},day,,,{limit},qfq"
            )
            resp = requests.get(url, timeout=8)
            resp.encoding = "utf-8"
            text = resp.text
            # 腾讯格式: kline_dayqfq={{...}}
            m = re.search(r"=\s*(\{.*\})", text)
            if not m:
                return []
            import json
            data = json.loads(m.group(1))
            day_data = data.get("data", {}).get(symbol, {}).get("day", [])
            klines = [
                {
                    "date": item[0],
                    "open": float(item[1]),
                    "close": float(item[2]),
                    "high": float(item[3]),
                    "low": float(item[4]),
                    "volume": int(float(item[5])),
                }
                for item in day_data
            ]
            return klines
        except Exception:
            return []

    def fetch_realtime(self, codes: List[str]) -> Dict[str, float]:
        """批量获取实时价格"""
        result = {}
        try:
            symbols = [self._code_to_tencent(c) for c in codes]
            url = f"https://qt.gtimg.cn/q=" + ",".join(symbols)
            resp = requests.get(url, timeout=5)
            resp.encoding = "gbk"
            for line in resp.text.strip().split("\n"):
                m = re.search(r'"([^"]+)"', line)
                if not m:
                    continue
                parts = m.group(1).split("~")
                if len(parts) < 3:
                    continue
                # 解析代码
                code_m = re.search(r'="([^"]+)"', line)
                if not code_m:
                    continue
                raw = code_m.group(1)
                code = raw[-6:] if len(raw) >= 6 else raw
                try:
                    result[code] = float(parts[3])
                except (ValueError, IndexError):
                    continue
        except Exception:
            pass
        return result