#!/usr/bin/env python3
"""
任务进度监控脚本
每5分钟运行一次，更新任务状态并检查异常
"""
import json
import os
import sys
from datetime import datetime
from pathlib import Path

# 状态文件
STATE_FILE = os.path.join(os.path.expanduser("~"), "a-stock-analyzer-public", "notes", "TASK_STATUS.json")

# 任务定义
TASKS = {
    # 测试计划
    "T1-PYTEST-安装":       {"plan": "TEST", "status": "todo", "desc": "安装 pytest pytest-cov pytest-asyncio httpx"},
    "T1-后端指标单元测试":   {"plan": "TEST", "status": "todo", "desc": "OBV/ADX/MACD/RSI/布林带单元测试"},
    "T1-持仓规则测试":      {"plan": "TEST", "status": "todo", "desc": "持仓建议/趋势评分/背离场景测试"},
    "T1-前端组件测试":      {"plan": "TEST", "status": "todo", "desc": "React组件测试(Jest+RTL)"},
    "T1-集成测试":          {"plan": "TEST", "status": "todo", "desc": "API→前端渲染全流程测试"},
    "T1-笔记编辑测试":       {"plan": "TEST", "status": "todo", "desc": "富文本/股票链接/快捷键测试"},

    # Plan 1: 架构基础优化
    "P1-fetcher-目录":      {"plan": "P1", "status": "todo", "desc": "创建 services/fetchers/ 目录结构"},
    "P1-fetcher-base":     {"plan": "P1", "status": "todo", "desc": "base.py 统一 Fetcher 接口"},
    "P1-fetcher-tencent":  {"plan": "P1", "status": "todo", "desc": "腾讯行情 fetcher"},
    "P1-fetcher-sina":     {"plan": "P1", "status": "todo", "desc": "新浪财经 fetcher"},
    "P1-fetcher-eastmoney":{"plan": "P1", "status": "todo", "desc": "东方财富 fetcher (兜底)"},
    "P1-fetcher-init":     {"plan": "P1", "status": "todo", "desc": "fetchers/__init__.py 自动 fallback"},
    "P1-mysql-索引":       {"plan": "P1", "status": "todo", "desc": "MySQL 索引脚本"},
    "P1-日志轮转":         {"plan": "P1", "status": "todo", "desc": "logging_config.py + RotatingFileHandler"},

    # Plan 2: 个股趋势分析
    "P2-指标计算":          {"plan": "P2", "status": "todo", "desc": "OBV/ATR/ADX/MoneyFlow 等指标函数"},
    "P2-API-signals":      {"plan": "P2", "status": "todo", "desc": "GET /api/stock/:code/signals 升级"},
    "P2-多周期共振":       {"plan": "P2", "status": "todo", "desc": "日线+周线+月线共振信号"},
    "P2-TradingView":      {"plan": "P2", "status": "todo", "desc": "TradingView Lightweight Charts 接入"},
    "P2-指标面板":         {"plan": "P2", "status": "todo", "desc": "用户勾选切换指标/多子图"},
    "P2-趋势总结":          {"plan": "P2", "status": "todo", "desc": "规则引擎生成趋势文字"},

    # Plan 3: 持仓决策系统
    "P3-建议引擎":         {"plan": "P3", "status": "todo", "desc": "强势持有/减仓/加仓/止损规则"},
    "P3-分析API":          {"plan": "P3", "status": "todo", "desc": "GET /api/position/analysis"},
    "P3-前端增强":         {"plan": "P3", "status": "todo", "desc": "趋势评分+建议卡片展示"},
    "P3-组合风险":         {"plan": "P3", "status": "todo", "desc": "板块集中度/相关性/风格匹配"},
    "P3-权重配置":         {"plan": "P3", "status": "todo", "desc": "signal_weights.yml 可调整权重"},

    # Plan 4: 笔记编辑体验
    "P4-分屏编辑":         {"plan": "P4", "status": "todo", "desc": "左侧编辑/右侧实时预览分屏"},
    "P4-股票链接":         {"plan": "P4", "status": "todo", "desc": "@股票代码自动渲染可点击链接"},
    "P4-图片拖拽":         {"plan": "P4", "status": "todo", "desc": "拖拽图片上传到编辑器"},
    "P4-命令菜单":         {"plan": "P4", "status": "todo", "desc": "/ Slash 命令菜单"},
    "P4-笔记搜索过滤":     {"plan": "P4", "status": "todo", "desc": "搜索+标签+关联股票过滤"},
    "P4-TipTap精简":       {"plan": "P4", "status": "todo", "desc": "精简 extensions 配置"},
}

METADATA = {
    "last_updated": None,
    "run_count": 0,
    "started_at": None,
    "health": "ok",
}


def load_state():
    if Path(STATE_FILE).exists():
        with open(STATE_FILE) as f:
            data = json.load(f)
            # 合并 metadata（保留历史），新增任务不丢
            saved_tasks = data.get("tasks", {})
            meta = data.get("metadata", METADATA)
            for k, v in TASKS.items():
                if k not in saved_tasks:
                    saved_tasks[k] = v
                else:
                    # 补充缺失字段（plan/desc），保留已有 status
                    for field in ["plan", "desc"]:
                        if field not in saved_tasks[k]:
                            saved_tasks[k][field] = v[field]
            return {"tasks": saved_tasks, "metadata": meta}
    return {"tasks": TASKS, "metadata": METADATA.copy()}


def save_state(state):
    with open(STATE_FILE, "w") as f:
        json.dump(state, f, indent=2, ensure_ascii=False)


def get_completion(state):
    tasks = state["tasks"]
    done = sum(1 for v in tasks.values() if v["status"] == "done")
    total = len(tasks)
    pct = done / total * 100 if total else 0
    return done, total, pct


def print_report(state):
    done, total, pct = get_completion(state)
    print(f"\n{'='*60}")
    print(f"  📋 任务进度监控  {datetime.now().strftime('%m-%d %H:%M:%S')}")
    print(f"  完成: {done}/{total}  ({pct:.1f}%)")
    print(f"{'='*60}")

    # 按 plan 分组显示
    for plan in ["TEST", "P1", "P2", "P3", "P4"]:
        plan_tasks = {k: v for k, v in state["tasks"].items() if v.get("plan") == plan}
        plan_done = sum(1 for v in plan_tasks.values() if v["status"] == "done")
        plan_total = len(plan_tasks)
        plan_pct = plan_done / plan_total * 100 if plan_total else 0
        plan_names = {"TEST": "🧪 测试计划", "P1": "📐 Plan1-架构基础", "P2": "📈 Plan2-个股趋势", "P3": "💼 Plan3-持仓决策", "P4": "📝 Plan4-笔记编辑"}
        print(f"\n{plan_names.get(plan, plan)}  [{plan_done}/{plan_total} {plan_pct:.0f}%]")
        for k, v in plan_tasks.items():
            icon = {"done": "✅", "doing": "⏳", "blocked": "🚫", "todo": "⬜"}.get(v.get("status"), "⬜")
            print(f"  {icon} {k}  -  {v.get('desc', '')}")

    # 健康检查
    meta = state["metadata"]
    if meta["run_count"] > 0 and meta["run_count"] % 2 == 0:
        print(f"\n💓 运行正常 (已运行 {meta['run_count']} 次)")
    print(f"{'='*60}\n")


def mark_doing(task_key, state):
    if task_key in state["tasks"]:
        state["tasks"][task_key]["status"] = "doing"


def mark_done(task_key, state):
    if task_key in state["tasks"]:
        state["tasks"][task_key]["status"] = "done"


def mark_blocked(task_key, state):
    if task_key in state["tasks"]:
        state["tasks"][task_key]["status"] = "blocked"


def auto_check(state):
    """自动检查：统计 todo 数、检测长时间阻塞"""
    blocked = [k for k, v in state["tasks"].items() if v["status"] == "blocked"]
    doing = [k for k, v in state["tasks"].items() if v["status"] == "doing"]
    todo = [k for k, v in state["tasks"].items() if v["status"] == "todo"]

    if blocked:
        print(f"\n⚠️ 阻塞任务: {', '.join(blocked)}", file=sys.stderr)

    return state


def main():
    state = load_state()
    meta = state["metadata"]
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    meta["last_updated"] = now
    meta["run_count"] = meta.get("run_count", 0) + 1
    if not meta.get("started_at"):
        meta["started_at"] = now

    # CLI 交互：--done TASK_KEY / --doing TASK_KEY / --blocked TASK_KEY
    if len(sys.argv) > 1:
        cmd = sys.argv[1]
        key = sys.argv[2] if len(sys.argv) > 2 else None
        if cmd == "--done" and key:
            mark_done(key, state)
            print(f"✅ Done: {key}")
        elif cmd == "--doing" and key:
            mark_doing(key, state)
            print(f"⏳ Doing: {key}")
        elif cmd == "--blocked" and key:
            mark_blocked(key, state)
            print(f"🚫 Blocked: {key}")
        elif cmd == "--report":
            print_report(state)
            return
        else:
            print(f"Usage: {sys.argv[0]} [--done|--doing|--blocked|--report] [TASK_KEY]")
            return

    state = auto_check(state)
    save_state(state)
    print_report(state)


if __name__ == "__main__":
    main()
