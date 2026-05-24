"""
新浪财经 K 线数据获取器
直接从 services.sina_kline 导入，复用现有逻辑
"""
import requests
import re
from typing import List, Dict
from .base import StockFetcher


class SinaFetcher(StockFetcher):
    """新浪财经数据获取器"""

    def _code_to_sina(self, code: str) -> str:
        """转换股票代码为新浪格式"""
        c = code.strip()
        if "." in c:
            c = c.split(".")[0]
        if c.startswith("sh") or c.startswith("sz"):
            return c
        if c.startswith("6") or c.startswith("5"):
            return f"sh{c[-6:]}"
        if c.startswith(("0", "1", "3")):
            return f"sz{c[-6:]}"
        return f"sh{c}"

    def fetch_kline(self, code: str, limit: int = 300) -> List[Dict]:
        """获取日 K 线数据"""
        sina_symbol = self._code_to_sina(code)
        try:
            url = (
                f"http://money.finance.sina.com.cn/quotes_service/api/json_v2.php"
                f"/CN_MarketData.getKLineData"
                f"?symbol={sina_symbol}&scale=240&ma=no&datalen={limit}"
            )
            resp = requests.get(
                url,
                headers={"Referer": "http://finance.sina.com.cn", "User-Agent": "Mozilla/5.0"},
                timeout=10,
            )
            sina_data = resp.json()
            if isinstance(sina_data, list) and sina_data:
                return [
                    {
                        "date": item["day"],
                        "open": float(item["open"]),
                        "close": float(item["close"]),
                        "high": float(item["high"]),
                        "low": float(item["low"]),
                        "volume": int(float(item["volume"])),
                    }
                    for item in sina_data
                ]
        except Exception:
            pass
        return []

    def fetch_realtime(self, codes: List[str]) -> Dict[str, float]:
        """批量获取实时价格"""
        result = {}
        try:
            symbols = [self._code_to_sina(c) for c in codes]
            url = f"http://hq.sinajs.cn/list={','.join(symbols)}"
            resp = requests.get(
                url,
                headers={"Referer": "http://finance.sina.com.cn", "User-Agent": "Mozilla/5.0"},
                timeout=5,
            )
            resp.encoding = "gbk"
            for chunk in resp.text.split(","):
                # 格式: var hq_str_sh600519="茅台,178.50,..."
                pass
            # 直接解析 hq_str_xxx
            import re as _re
            for code in codes:
                sym = self._code_to_sina(code)
                m = _re.search(rf'hq_str_{sym}="([^"]+)"', resp.text)
                if m:
                    parts = m.group(1).split(",")
                    if len(parts) > 3:
                        try:
                            result[code] = float(parts[3])
                        except ValueError:
                            pass
        except Exception:
            pass
        return result