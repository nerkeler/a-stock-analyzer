# 交易策略目录 / Trading Strategies

本目录存放 **自然语言策略文件**（YAML 格式），后续接入 AI 分析引擎时自动加载。

## 策略分类

| 类别 | 说明 |
|------|------|
| `trend` | 趋势跟踪类 |
| `reversal` | 反转类 |
| `framework` | 框架/结构类 |
| `pattern` | K线形态类 |

## 核心交易理念

| 编号 | 理念 |
|------|------|
| 1 | 严进策略：乖离率 < 5% 才考虑入场 |
| 2 | 趋势交易：MA5 > MA10 > MA20 多头排列 |
| 3 | 效率优先：量能确认趋势有效性 |
| 4 | 买点偏好：优先回踩均线支撑 |
| 5 | 风险排查：利空新闻一票否决 |
| 6 | 量价配合：成交量验证价格运动 |
| 7 | 强势趋势股放宽：龙头股可适当放宽标准 |

## 当前策略列表

| 策略名 | 显示名 | 类别 | 说明 |
|--------|--------|------|------|
| `bull_trend` | 多头趋势 | trend | 默认多头趋势策略，MA多头排列+回踩低吸 |
| `ma_golden_cross` | 均线金叉 | trend | MA5上穿MA10/MA20+量能确认 |
| `volume_breakout` | 放量突破 | trend | 放量突破阻力位，量比>2倍 |
| `dragon_head` | 龙头策略 | trend | 板块轮动中识别龙头股 |
| `shrink_pullback` | 缩量回踩 | trend | 缩量回踩MA5/MA10支撑 |
| `bottom_volume` | 底部放量 | reversal | 长期下跌后放量企稳，潜在反转 |
| `box_oscillation` | 箱体震荡 | framework | 箱体区间高抛低吸 |
| `chan_theory` | 缠论 | framework | 缠论笔线段中枢，背驰判断买卖点 |
| `wave_theory` | 波浪理论 | framework | 艾略特5浪推进+3浪调整 |
| `emotion_cycle` | 情绪周期 | framework | 情绪周期逆向布局 |
| `one_yang_three_yin` | 一阳三阴 | pattern | K线形态整理后突破 |

## 接入方式

策略以 YAML + 自然语言描述，适配 AI 大模型（LiteLLM 兼容），
后续在 `stock_analyzer.py` 中实现策略引擎，读取 `strategies/` 目录下所有 `.yaml` 文件，
注入 AI prompt，引导模型输出结构化分析结果。
