"""
Backtest routes package — Blueprint 定义 + 子模块注册

拆分自 routes/backtest.py (893 lines)，分为 4 个子模块：
  - _execution.py: 回测任务提交/取消/状态查询
  - _tasks.py:     历史任务列表/删除 + 策略池 CRUD
  - _results.py:   回测绩效摘要/净值曲线/交易明细/月度收益
  - _analysis.py:  K线数据校验/同步
"""
from flask import Blueprint

backtest_bp = Blueprint("backtest", __name__, url_prefix="/api/v1/backtest")

# 子模块导入会把自己的路由注册到 backtest_bp 上
from . import _execution  # noqa: E402, F401
from . import _tasks      # noqa: E402, F401
from . import _results    # noqa: E402, F401
from . import _analysis   # noqa: E402, F401