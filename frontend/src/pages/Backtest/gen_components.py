#!/usr/bin/env python3
"""Generate components.tsx from original index.tsx"""
import os

orig_path = os.path.join(os.path.dirname(__file__), 'index.tsx.orig')
out_path = os.path.join(os.path.dirname(__file__), 'components.tsx')

with open(orig_path) as f:
    lines = f.readlines()

IMPORTS = """// =============================================================================
// Backtest — Sub-components
// =============================================================================

import { useState, useEffect, useCallback, useRef } from 'react';
import ReactECharts from 'echarts-for-react';
import type { EChartsOption } from 'echarts';
import CodeMirror from '@uiw/react-codemirror';
import { json } from '@codemirror/lang-json';
import { EditorView, lineNumbers } from '@codemirror/view';
import { Modal } from 'antd';
import { oneDark } from '@codemirror/theme-one-dark';
import {
  submitBacktest, getBacktestHistory, deleteBacktestHistory,
  getStrategies, createStrategy, updateStrategy, deleteStrategy, setDefaultStrategy, searchStock, syncBacktestData,
  type TradeRecord, type StrategyDSL, type BacktestHistoryItem, type StrategyPoolItem, type StockSearchResult,
} from '../../services/backtest';
import { fmtPct } from './utils';
"""

# Span definitions: (name, start_1idx, end_1idx_inclusive)
spans = [
    ('EquityChart', 34, 499),
    ('TradesTable', 501, 575),
    ('MonthlyHeatmap', 577, 599),
    ('HistoryPanel', 601, 730),
    ('StrategyPoolPanel', 732, 1140),
    ('QuickBacktestPanel', 1141, 1342),
    ('MetricCard', 1369, 1377),
]

parts = [IMPORTS, '\n\n']
for name, start, end in spans:
    if name == 'MetricCard':
        # Comment preceding MetricCard
        parts.append(lines[start-2])  # comment line
        first = 'export ' + lines[start - 1]  # function line
    else:
        first = 'export ' + lines[start - 1]
    rest = ''.join(lines[start:end])  # lines[start:end-1] in 0-indexed, exclusive
    parts.append(first + rest)
    parts.append('\n\n')

content = ''.join(parts)
with open(out_path, 'w') as f:
    f.write(content)

print(f"Wrote {len(content):,} chars, {content.count(chr(10))} lines")