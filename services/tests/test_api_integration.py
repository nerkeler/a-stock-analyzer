"""
API 集成测试 - 结构验证
直接调用 compute_signals 验证 API 返回结构，不依赖网络
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pytest
import pandas as pd
import numpy as np
from services.stock_signals import compute_signals


def _make_klines(days=80, trend="sideways", seed=42):
    np.random.seed(seed)
    dates = pd.date_range(end=pd.Timestamp.today(), periods=days, freq="D")
    prices = [100]
    for i in range(1, days):
        if trend == "strong_up":
            prices.append(prices[-1] * (1 + np.random.uniform(0.005, 0.022)))
        elif trend == "down":
            prices.append(prices[-1] * (1 + np.random.uniform(-0.025, -0.003)))
        else:
            prices.append(prices[-1] * (1 + np.random.uniform(-0.015, 0.018)))
    klines = []
    for d, c in zip(dates, prices):
        o = c * (1 + np.random.uniform(-0.008, 0.008))
        h = max(o, c) * (1 + np.random.uniform(0, 0.018))
        l = min(o, c) * (1 - np.random.uniform(0, 0.018))
        vol = 1_000_000 * (1 + np.random.uniform(-0.3, 0.5))
        klines.append({
            "date": d.strftime("%Y-%m-%d"),
            "open": round(o, 2), "close": round(c, 2),
            "high": round(h, 2), "low": round(l, 2),
            "volume": int(vol),
        })
    return klines


class TestSignalAPI:
    """验证 signals API 返回结构"""

    def test_signals_response_structure(self):
        """验证 /api/stock/:code/signals 的返回结构"""
        klines = _make_klines(80, trend="strong_up", seed=7)
        result = compute_signals(klines)

        # API 应返回 signals + summary
        assert "signals" in result
        assert "summary" in result

        # signals 是列表
        assert isinstance(result["signals"], list)

        # 每个信号字段完整
        for s in result["signals"]:
            assert "name" in s
            assert "strategy" in s
            assert "category" in s
            assert "triggered" in s
            assert "direction" in s
            assert "strength" in s
            assert "signal" in s
            assert "detail" in s

    def test_summary_fields(self):
        """验证 summary 包含必要字段"""
        klines = _make_klines(100, trend="sideways", seed=11)
        result = compute_signals(klines)
        summary = result["summary"]

        required = {"total", "triggered", "bullish", "bearish", "score", "zombie", "groups"}
        assert required.issubset(summary.keys())

        # groups 结构
        assert "基础技术" in summary["groups"]
        assert "量价口诀" in summary["groups"]

    def test_empty_data_protection(self):
        """空数据返回正确错误结构"""
        result = compute_signals([])
        assert result["signals"] == []
        assert result["summary"]["triggered"] == 0

    def test_min_data_protection(self):
        """数据不足时返回空信号（冷启动保护）"""
        klines = _make_klines(10, trend="strong_up", seed=5)
        result = compute_signals(klines)
        assert result["summary"]["triggered"] == 0

    def test_score_bounds(self):
        """评分范围 -100 ~ 100"""
        for seed in [1, 2, 3, 4, 5]:
            klines = _make_klines(80, trend="strong_up" if seed % 2 == 0 else "down", seed=seed)
            result = compute_signals(klines)
            assert -100 <= result["summary"]["score"] <= 100, \
                f"score {result['summary']['score']} out of bounds"


if __name__ == "__main__":
    pytest.main([__file__, "-v"])