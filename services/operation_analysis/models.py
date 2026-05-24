"""操作分析数据模型"""
from typing import List

class TradeRecord:
    def __init__(self, row: dict):
        self.id = row["id"]
        self.code = row["stock_code"]
        self.name = row["stock_name"]
        self.type = row["trade_type"]
        self.price = float(row["price"])
        self.volume = int(row["volume"])
        self.amount = self.price * self.volume
        self.date = str(row["trade_date"])[:10]
        self.note = row.get("note", "") or ""


class PositionBlock:
    """一个完整的持仓波段：从净买入到净卖出"""
    def __init__(self):
        self.buys: List[TradeRecord] = []
        self.sells: List[TradeRecord] = []
        self.block_id = ""
