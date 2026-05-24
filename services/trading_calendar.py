"""
交易日历工具函数
"""
from datetime import date

# 2026年上交所休市安排（fallback）
SSE_HOLIDAYS_2026 = [
    ("2026-01-01", "2026-01-03"),  # 元旦
    ("2026-02-15", "2026-02-23"),  # 春节
    ("2026-04-04", "2026-04-06"),  # 清明
    ("2026-05-01", "2026-05-05"),  # 劳动节
    ("2026-06-19", "2026-06-21"),  # 端午节
    ("2026-09-25", "2026-09-27"),  # 中秋节
    ("2026-10-01", "2026-10-07"),  # 国庆节
]


def is_trading_day(today: date = None) -> bool:
    """检查指定日期是否为A股交易日（工作日且非休市日）"""
    if today is None:
        from datetime import date as _d
        today = _d.today()
    if today.weekday() >= 5:
        return False
    for start, end in SSE_HOLIDAYS_2026:
        start_d = date.fromisoformat(start)
        end_d = date.fromisoformat(end)
        if start_d <= today <= end_d:
            return False
    return True