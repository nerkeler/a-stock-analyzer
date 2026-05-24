// 回测核心指标接口
export interface BacktestSummary {
  task_id: string;
  strategy_name: string;
  universe: string;
  start_date: string;
  end_date: string;
  initial_cash: number;
  total_return: number;
  annual_return: number;
  sharpe_ratio: number;
  max_drawdown: number;
  max_drawdown_duration: number;
  calmar_ratio: number;
  win_rate: number;
  profit_loss_ratio: number;
  total_trades: number;
  avg_holding_days: number;
  status: 'pending' | 'running' | 'completed' | 'failed';
  error_message?: string;
  started_at?: string;
  completed_at?: string;
}

// 净值曲线数据
export interface EquityCurveData {
  dates: string[];
  equity: number[];
  benchmark: number[];
  drawdown: number[];
  ohlcv?: { open: number; high: number; low: number; close: number; volume: number }[];
  indicators?: {
    // MA 均线
    ma5?: number[]; ma10?: number[]; ma20?: number[]; ma30?: number[]; ma60?: number[];
    // EMA
    ema12?: number[]; ema26?: number[];
    // MACD
    macd_dif?: number[]; macd_dea?: number[]; macd_hist?: number[];
    // RSI / KDJ / WR / CCI / ROC
    rsi?: number[];
    kdj_k?: number[]; kdj_d?: number[]; kdj_j?: number[];
    wr?: number[];
    cci?: number[];
    roc?: number[];
    // 布林带
    boll_upper?: number[]; boll_mid?: number[]; boll_lower?: number[];
    // ATR / ADX / OBV / DMI
    atr?: number[]; adx?: number[];
    obv?: number[];
    dmi_plus?: number[]; dmi_minus?: number[]; dmi_adx?: number[];
    // VolMA
    vol_ma5?: number[]; vol_ma20?: number[];
  };
}

// 单笔成交记录
export interface TradeRecord {
  id: number;
  trade_date: string;
  signal_date: string;
  code: string;
  stock_name: string;
  direction: 'BUY' | 'SELL';
  signal_type: 'entry' | 'exit' | 'stoploss' | 'takeprofit';
  price: number;
  quantity: number;
  amount: number;
  slippage: number;
  commission: number;
  stamp_tax: number;
  pnl: number;
  return_pct: number;
  holding_days: number;
  limit_up_rejected: number;
  limit_down_rejected: number;
  limit_up_holded: number;
}

// 月度收益热力图数据
export interface MonthlyReturnsData {
  task_id: string;
  monthly_returns: {
    year: number;
    month: number;
    return_pct: number;
  }[];
}

// 策略 DSL 基本结构
export interface StrategyDSL {
  meta: {
    name: string;
    version: string;
    author?: string;
    description?: string;
    tags?: string[];
  };
  universe: {
    type: 'preset' | 'custom';
    preset?: string;
    custom_codes?: string[];
  };
  filters?: {
    field: string;
    operator: string;
    value: number | boolean;
  }[];
  signals: {
    lookback_period?: number;
    entry: any;
    exit?: any;
    exit_stoploss?: any;
    exit_takeprofit?: any;
  };
  execution?: {
    entry_execute?: string;
    exit_execute?: string;
    slippage?: number;
    commission?: {
      stamp_tax?: number;
      brokerage?: number;
      min_brokerage?: number;
    };
    price_limit_mode?: string;
  };
  risk_control?: {
    max_positions?: number;
    max_position_pct?: number;
    max_drawdown_pct?: number;
    initial_cash?: number;
  };
  start_date?: string;
  end_date?: string;
}

// API 函数
const API_BASE = '/api/v1/backtest';

export async function submitBacktest(strategy: StrategyDSL): Promise<{ task_id: string; celery_task_id: string }> {
  const res = await fetch(`${API_BASE}/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(strategy),
  });
  if (!res.ok) throw new Error('提交回测任务失败');
  return res.json();
}

export async function getBacktestStatus(taskId: string) {
  const res = await fetch(`${API_BASE}/status/${taskId}`);
  if (!res.ok) throw new Error('查询状态失败');
  return res.json();
}

export async function stopBacktest(taskId: string) {
  const res = await fetch(`${API_BASE}/stop/${taskId}`, { method: 'POST' });
  if (!res.ok) throw new Error('取消回测失败');
  return res.json();
}

export async function getBacktestSummary(taskId: string): Promise<BacktestSummary> {
  const res = await fetch(`${API_BASE}/result/${taskId}/summary`);
  if (!res.ok) throw new Error('获取回测结果失败');
  return res.json();
}

export async function getEquityCurve(taskId: string): Promise<EquityCurveData> {
  const res = await fetch(`${API_BASE}/result/${taskId}/equity`);
  if (!res.ok) throw new Error('获取净值曲线失败');
  return res.json();
}

export async function getTrades(taskId: string, page = 1, limit = 100) {
  const res = await fetch(`${API_BASE}/result/${taskId}/trades?page=${page}&limit=${limit}`);
  if (!res.ok) throw new Error('获取交易明细失败');
  return res.json();
}

export async function getMonthlyReturns(taskId: string): Promise<MonthlyReturnsData> {
  const res = await fetch(`${API_BASE}/result/${taskId}/monthly`);
  if (!res.ok) throw new Error('获取月度收益失败');
  return res.json();
}

// 历史回测列表
// Response: { total, page, limit, items: BacktestHistoryItem[] }
export interface BacktestHistoryItem {
  task_id: string;
  strategy_name: string;
  universe: string;
  start_date: string;
  end_date: string;
  initial_cash: number;
  total_return: number;
  annual_return: number;
  sharpe_ratio: number;
  max_drawdown: number;
  win_rate: number;
  profit_loss_ratio: number;
  total_trades: number;
  avg_holding_days: number;
  status: 'pending' | 'running' | 'completed' | 'failed';
  started_at: string;
  completed_at?: string;
  error_message?: string;
}

export async function getBacktestHistory(page = 1, limit = 20, status?: string) {
  const params = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (status) params.set('status', status);
  const res = await fetch(`${API_BASE}/history?${params}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** 删除历史记录 */
export async function deleteBacktestHistory(taskId: string): Promise<{success: boolean; deleted: number}> {
  const res = await fetch(`${API_BASE}/history/${taskId}`, { method: 'DELETE' });
  return res.json();
}

// ─────────────────────────────────────────────────────────────────────────────
// Strategy Pool — 策略池 CRUD
// ─────────────────────────────────────────────────────────────────────────────

export interface StrategyPoolItem {
  id: string;
  name: string;
  description: string;
  strategy_json: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export async function getStrategies(search = ''): Promise<StrategyPoolItem[]> {
  const params = search ? `?search=${encodeURIComponent(search)}` : '';
  const res = await fetch(`${API_BASE}/strategies${params}`);
  if (!res.ok) throw new Error('获取策略列表失败');
  const data = await res.json();
  return data.strategies ?? [];
}

export async function createStrategy(payload: {
  name: string;
  description?: string;
  strategy_json: string;
  is_default?: boolean;
}): Promise<StrategyPoolItem> {
  const res = await fetch(`${API_BASE}/strategies`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error('创建策略失败');
  return res.json();
}

export async function updateStrategy(
  id: string,
  payload: Partial<{ name: string; description: string; strategy_json: string; is_default: boolean }>
): Promise<{ success: boolean }> {
  const res = await fetch(`${API_BASE}/strategies/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error('更新策略失败');
  return res.json();
}

export async function deleteStrategy(id: string): Promise<{ success: boolean }> {
  const res = await fetch(`${API_BASE}/strategies/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('删除策略失败');
  return res.json();
}

export async function setDefaultStrategy(id: string): Promise<{ success: boolean }> {
  const res = await fetch(`${API_BASE}/strategies/${id}/default`, { method: 'POST' });
  if (!res.ok) throw new Error('设为默认策略失败');
  return res.json();
}
// ─────────────────────────────────────────────────────────────────────────────
// Stock Search (used by Quick Backtest)
// ─────────────────────────────────────────────────────────────────────────────

export interface StockSearchResult {
  code: string;
  name: string;
  market: string;
}

export async function searchStock(query: string): Promise<StockSearchResult[]> {
  const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
  if (!res.ok) throw new Error('股票搜索失败');
  return res.json();
}

/** 同步K线数据，返回 {success, count, total} */
export async function syncBacktestData(code: string): Promise<{success: boolean; code?: string; count?: number; total?: number; error?: string}> {
  const res = await fetch(`/api/v1/backtest/sync_data`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || '同步失败');
  return json;
}