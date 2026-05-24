"""
routes 包：所有 Blueprint 汇总导出
"""
from .notes import notes_bp
from .review import review_bp
from .index import index_bp
from .daily import daily_bp
from .stock import stock_bp
from .sector import sector_bp
from .search import search_bp
from .position import position_bp
from .stockpick import stockpick_bp
from .backtest import backtest_bp
from .short_score import short_score_bp

__all__ = [
    "notes_bp",
    "review_bp",
    "index_bp",
    "daily_bp",
    "stock_bp",
    "sector_bp",
    "search_bp",
    "position_bp",
    "stockpick_bp",
    "backtest_bp",
    "short_score_bp",
]
