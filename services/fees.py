"""
交易手续费计算
费率标准（A股常规）：
- 佣金：万分之2.5，买卖双向收取，最低5元
- 印花税：万分之5，仅卖出时收取
"""

COMMISSION_RATE = 0.00025  # 万分之2.5
COMMISSION_MIN = 5.0       # 最低佣金5元
STAMP_DUTY_RATE = 0.0005   # 万分之5（卖出时）


def calc_commission(amount: float) -> float:
    """计算佣金，买卖通用"""
    fee = amount * COMMISSION_RATE
    return max(fee, COMMISSION_MIN)


def calc_stamp_duty(amount: float, trade_type: str) -> float:
    """计算印花税，仅卖出时收取"""
    if trade_type == 'SELL':
        return amount * STAMP_DUTY_RATE
    return 0.0


def calc_fees(amount: float, trade_type: str) -> tuple:
    """返回 (commission, stamp_duty)"""
    comm = calc_commission(amount)
    sd = calc_stamp_duty(amount, trade_type)
    return (round(comm, 2), round(sd, 2))


def net_amount(amount: float, trade_type: str) -> float:
    """净到账/净支出金额（含手续费）"""
    comm, sd = calc_fees(amount, trade_type)
    if trade_type == 'BUY':
        # 买入：支出 = 金额 + 佣金（印花税=0）
        return -(amount + comm)
    else:
        # 卖出：收入 = 金额 - 佣金 - 印花税
        return amount - comm - sd