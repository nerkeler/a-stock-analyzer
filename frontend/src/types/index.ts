// 大盘指数
export interface IndexData {
  name: string
  code: string
  price: number
  change: number
  changePercent: number
  volume: number
  amount: number
  high?: number
}

// 板块热点
export interface SectorHot {
  name: string
  changePercent: number
  leadStock: string
  leadStockChange: number
  heat: number
}

// 个股
export interface Stock {
  code: string
  name: string
  price: number
  change: number
  changePercent: number
  volume: number
  amount: number
  turnover: number
  sector?: string
  tags?: string[]
  open?: number
  high?: number
  low?: number
}

// K线数据
export interface KLineData {
  date: string
  open: number
  high: number
  low: number
  close: number
  volume: number
  pctChg?: number
}

// 每日简报
export interface DailyReport {
  date: string
  marketSentiment: number
  indexChange: number
  hotSectors: string[]
  topStocks: Stock[]
  summary: string
}

// 短线精选
export interface ShortPickStock extends Stock {
  signal: 'BUY' | 'STRONG' | 'WATCH'
  signalReason: string
}

// 资金排行
export interface MoneyFlowStock extends Stock {
  netInflow: number
  netInflowPercent: number
}

// ══════════════════════════════════════════════════════════
// 核心业务类型 — 持仓 & 交易
// ══════════════════════════════════════════════════════════

export interface Position {
  code: string
  name: string
  volume: number
  avgCost: number
  cost: number
  price: number
  value: number
  pnl: number
  pnlPct: number
  holdingDays?: number
  sector?: string
  trendScore?: number
  scoreDelta?: number
  supportLevels?: { support: number; resistance: number; ma20: number; ma60: number }
  holdingAdvice?: string
  advice?: string
  riskLevel?: string
  topReasons?: string[]
  yesterdayPrice?: number
  dayPnl?: number
}

export interface Trade {
  id: number
  code: string
  name: string
  type: 'BUY' | 'SELL'
  price: number
  volume: number
  amount: number
  tradeDate: string
  note: string
  commission?: number
  stampDuty?: number
  fee?: number
}

export interface TradePair {
  code: string
  name: string
  buyTrades: Trade[]
  sellTrades: Trade[]
  buyTotalAmount: number
  sellTotalAmount: number
  buyTotalVolume: number
  sellTotalVolume: number
  pnl: number
  pnlPct: number
}

export interface Summary {
  totalCost: number
  totalValue: number
  totalPnl: number
  totalPnlPct: number
  count: number
  totalDailyPnl: number
  totalWeeklyPnl: number
  totalMonthlyPnl: number
  avgTrendScore?: number
  styleMatch?: string
  sectorConcentration?: Record<string, { count: number; percentage: number }>
  riskSignals?: string[]
  availableFunds?: number
  totalAssets?: number
}

export interface AssetRecord {
  record_date: string
  cash: number
  stock_value: number
  total_asset: number
  daily_pnl: number
  total_pnl: number
  total_pnl_pct: number
}

// 别名：KLineItem = KLineData（兼容旧名）
export type KLineItem = KLineData
