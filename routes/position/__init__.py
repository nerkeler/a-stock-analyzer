"""
Position routes package — Blueprint 定义 + 子模块注册

拆分自 routes/position.py (941行)，分为 4 个子模块：
  - _analysis.py: 趋势分析 + 持仓列表 + 操作分析
  - _trades.py:   交易记录 CRUD
  - _ai.py:       AI 诊断 + AI 组合分析
  - _assets.py:   资产追踪 + 资金流水 + 基准对比 + CSV 导出
"""
from flask import Blueprint

position_bp = Blueprint("position", __name__, url_prefix="/api")

# 子模块导入会把自己的路由注册到 position_bp 上
from . import _analysis  # noqa: E402, F401
from . import _trades    # noqa: E402, F401
from . import _ai        # noqa: E402, F401
from . import _assets    # noqa: E402, F401