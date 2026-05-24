// =============================================================================
// Backtest — Helper utilities & constants
// =============================================================================

import type { StrategyDSL } from '../../services/backtest';

export function fmtPct(v: number | undefined | null, decimals = 2) {
  if (v === undefined || v === null) return '—';
  return `${(v).toFixed(decimals)}%`;
}

export const DEFAULT_STRATEGY: StrategyDSL = {
  meta: { name: 'MACD金叉 × 贵州茅台', version: '1.0.0', author: 'a-stock-analyzer', tags: ['趋势', '日线', 'MACD', '贵州茅台'] },
  universe: { type: 'custom', 'custom_codes': ['600519'] },
  signals: {
    lookback_period: 60,
    entry: { signal_type: 'composite', logic: 'AND', conditions: [
      { type: 'indicator', indicator: 'macd', params: { fast: 12, slow: 26, signal: 9 }, rule: 'golden_cross' },
      { type: 'indicator', indicator: 'volume', params: { period: 20 }, rule: 'cross_up_ma', ma_period: 5 },
    ] },
    exit: { signal_type: 'composite', logic: 'OR', conditions: [
      { type: 'indicator', indicator: 'macd', params: { fast: 12, slow: 26, signal: 9 }, rule: 'dead_cross' },
      { type: 'indicator', indicator: 'rsi', params: { period: 14 }, rule: 'cross_below', level: 70 },
    ] }
  },
  execution: {
    entry_execute: 'next_open', exit_execute: 'next_open', slippage: 0.001,
    commission: { stamp_tax: 0.001, brokerage: 0.0003, min_brokerage: 5 },
    price_limit_mode: 'strict',
  },
  risk_control: { max_positions: 10, max_position_pct: 0.15, max_drawdown_pct: 0.20 },
  start_date: '2025-05-01',
  end_date: '2026-04-30',
};