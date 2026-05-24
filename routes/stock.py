"""
个股 K线 / 信息 / 信号 API 路由
"""
from datetime import date, timedelta
import logging
from flask import Blueprint, jsonify, request
from services.sina_kline import fetch_kline
from services.stock_signals import compute_signals
from services.db import get_conn
from services.kline_utils import convert_period
import pandas as pd
import numpy as np

stock_bp = Blueprint("stock", __name__, url_prefix="/api/stock")

from services.trend_analysis import _compute_trend, _calc_ma, _prepare_kline_data, _compute_multi_timeframe_trend, _calc_macd, generate_trend_description


# ─────────────────────────────────────────────────────────────────
# API 路由
# ─────────────────────────────────────────────────────────────────

@stock_bp.route("/<stock_code>")
def kline(stock_code):
    """个股 K 线：新浪 → MySQL，返回含 pctChg 和 latest 摘要"""
    period = request.args.get("period", "daily")
    name, klines = fetch_kline(stock_code, limit=500)

    # 保留原始日线用于多周期计算
    daily_klines = klines

    klines = convert_period(klines, period)

    for i, bar in enumerate(klines):
        prev_close = klines[i - 1]["close"] if i > 0 else bar["close"]
        pct = (bar["close"] - prev_close) / prev_close * 100 if prev_close != 0 else 0
        bar["pctChg"] = round(pct, 2)

    if not klines:
        return jsonify({
            "name": name, "code": stock_code, "klines": [],
            "latest": None, "multi_timeframe_trend": None, "trend_description": "数据不足",
        })

    latest = klines[-1]
    prev = klines[-2] if len(klines) >= 2 else latest
    change = round(latest["close"] - prev["close"], 2)
    change_pct = round(change / prev["close"] * 100, 2) if prev["close"] != 0 else 0

    # 共享预处理（一次 DataFrame 创建 + MA 计算，供多周期趋势和趋势描述复用）
    kdata = _prepare_kline_data(daily_klines)

    # 计算多周期趋势
    multi_timeframe_trend = _compute_multi_timeframe_trend(kdata)

    # 生成信号结果（用于趋势描述）
    try:
        signals_result = compute_signals(daily_klines)
    except Exception as e:
        logging.warning("Signal computation failed for %s: %s", stock_code, e)
        signals_result = None

    # 生成趋势描述（复用预处理数据）
    trend_description = generate_trend_description(kdata, signals_result)

    return jsonify({
        "name": name, "code": stock_code,
        "klines": klines,
        "latest": {
            "price": latest["close"],
            "open": latest["open"],
            "high": latest["high"],
            "low": latest["low"],
            "volume": latest["volume"],
            "change": change,
            "changePercent": change_pct,
            "date": latest["date"],
        },
        "multi_timeframe_trend": multi_timeframe_trend,
        "trend_description": trend_description,
    })


@stock_bp.route("/<stock_code>/info")
def info(stock_code):
    """个股信息（名称）"""
    from services.db import get_stock_name
    name = get_stock_name(stock_code)
    return jsonify({"name": name})


@stock_bp.route("/<stock_code>/signals")
def signals(stock_code):
    """18 策略信号"""
    name, klines = fetch_kline(stock_code, limit=500)
    if not klines:
        return jsonify({
            "signals": [],
            "summary": {
                "total": 18, "triggered": 0,
                "bullish": 0, "bearish": 0, "score": 0.0,
                "groups": {
                    "基础技术": {"total": 12, "triggered": 0, "bullish": 0, "bearish": 0},
                    "量价口诀": {"total": 6, "triggered": 0, "bullish": 0, "bearish": 0},
                },
            },
        })
    result = compute_signals(klines)
    result["stockCode"] = stock_code
    return jsonify(result)