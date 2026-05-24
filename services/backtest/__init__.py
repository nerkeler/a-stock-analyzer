"""回测引擎 — 包入口"""
from .engine import run_backtest, evaluate_condition, evaluate_signal
from .indicators import macd, rsi, ma, volume_ma, calc_all_indicators, indicators_to_dict
from .persistence import sync_stock_klines, load_stock_data
from .engine import calc_commission, calc_stamp_tax, calc_slippage, calc_buy_cost, calc_sell_cost

# Backward-compat alias for routes/backtest.py
from .persistence import _normalize_code
