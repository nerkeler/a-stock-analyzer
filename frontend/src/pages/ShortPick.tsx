import { useState, useEffect, useCallback } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Tabs, Card, Spin, Table, Tag } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import ReactECharts from 'echarts-for-react'
import KLineChart from '../components/KLineChart'
import VolumeChart from '../components/VolumeChart'
import { stockApi } from '../services/api'
import type { IChartApi } from 'lightweight-charts'

// ──────────────────────────────────────────────────────────
// 现有类型（保持不变）
// ──────────────────────────────────────────────────────────

interface StockItem {
  code: string
  name: string
  appearCount: number
  avgChg: number
  latestPrice: number
  lastDate: string
  trend: Record<string, number>
}

interface HistoryData {
  start: string
  end: string
  stocks: StockItem[]
}

// ──────────────────────────────────────────────────────────
// 评分数据类型
// ──────────────────────────────────────────────────────────

interface ScoreStock {
  code: string
  name: string
  tag: 'STRONG' | 'SHORT_PICK' | 'MONEY'
  score: number
  advice: string
  risk: string
  scoreDelta: number
  topSignals: { name: string; triggered: boolean; group: string; signal?: string; direction?: string; strength?: number }[]
}

interface ScoreData {
  date: string
  stocks: ScoreStock[]
  history: Record<string, number>  // key: "code,date", value: score
}

// K线数据类型（与 KLineChart 保持一致）
interface KLineItem {
  date: string
  open: number
  close: number
  high: number
  low: number
  volume?: number
}

// ──────────────────────────────────────────────────────────
// 工具函数
// ──────────────────────────────────────────────────────────

/** 根据 topSignals 前端计算评分：60 + Σ(±5 ± strength×0.05)，只算 triggered=true */
function calcScore(topSignals: ScoreStock['topSignals']): number {
  if (!topSignals || topSignals.length === 0) return 60
  const triggered = topSignals.filter((s: any) => s.triggered)
  if (triggered.length === 0) return 60
  const total = triggered.reduce((sum: number, s: any) => {
    const base = s.direction === 'bullish' ? 5 : -5
    const bonus = s.direction === 'bullish'
      ? (s.strength || 0) * 0.05
      : -(s.strength || 0) * 0.05
    return sum + base + bonus
  }, 60)
  return Math.round(total * 10) / 10
}


// 评分颜色：<60 红色，60-75 黄→绿，75-90 绿→深绿，90+ 墨绿（连续渐变）
function scoreColor(score: number): string {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
  if (score < 60) {
    // 60以下：深红 → 浅红，随分数递减渐暗
    const t = clamp(score, 30, 60)
    const lightness = 42 + (t - 30) / 30 * 8  // 30→60: 42%→50%
    const hue = 4 + (t - 30) / 30 * 12         // 30→60: 4(红)→16(橙红)
    return `hsl(${hue}, 80%, ${lightness}%)`
  }
  // 色相：60→75 黄(43)→绿(88)，75→90 绿(88)→深绿(122)
  const hue = score <= 75
    ? 43 + (clamp(score, 60, 75) - 60) / 15 * (88 - 43)
    : 88 + (clamp(score, 75, 90) - 75) / 15 * (122 - 88)
  // 亮度：60(59%)→75(50%)→90(42%) 递减，颜色越深越"强势"
  const lightness = score <= 75
    ? 59 - (clamp(score, 60, 75) - 60) / 15 * 9
    : 50 - (clamp(score, 75, 90) - 75) / 15 * 8
  return `hsl(${hue}, 72%, ${lightness}%)`
}

// ──────────────────────────────────────────────────────────
// 评分详情组件
// ──────────────────────────────────────────────────────────

function AdviceBadge({ advice }: { advice: string }) {
  const map: Record<string, { color: string; bg: string }> = {
    '强势持有': { color: '#34a853', bg: '#e8f5e9' },
    '加仓机会': { color: '#27ae60', bg: '#e8f5e9' },
    '减仓观察': { color: '#faad14', bg: '#fff8e1' },
    '中性等待': { color: '#f39c12', bg: '#fff8e1' },
    '止损离场': { color: '#ea4335', bg: '#fce8e6' },
  }
  const style = map[advice] || { color: '#888', bg: '#f5f5f5' }
  return (
    <Tag color={style.bg} style={{ color: style.color, fontWeight: 700, border: 'none' }}>
      {advice}
    </Tag>
  )
}

function RiskBadge({ risk }: { risk: string }) {
  const map: Record<string, string> = { '高': '#ea4335', '中': '#faad14', '低': '#34a853' }
  const color = map[risk] || '#888'
  return <span style={{ color, fontWeight: 600, fontSize: 13 }}>{risk}</span>
}

function MiniTrend({ code, history, dates }: { code: string; history: Record<string, number>; dates: string[] }) {
  const scores = dates.map(d => history[`${code},${d}`] ?? null)
  const validScores = scores.filter(s => s !== null) as number[]
  const max = Math.max(100, ...validScores)
  const min = Math.min(0, ...validScores)
  const range = max - min || 1

  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 32 }}>
      {scores.map((s, i) => {
        if (s === null) return <div key={i} style={{ width: 6, height: 32, background: '#f0f0f0', borderRadius: 3 }} />
        const h = Math.max(4, ((s - min) / range) * 28 + 4)
        return (
          <div key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
            <div style={{ width: 6, height: h, background: scoreColor(s), borderRadius: 3 }} />
          </div>
        )
      })}
    </div>
  )
}

// ──────────────────────────────────────────────────────────
// 评分详情面板（右侧/下方）
// ──────────────────────────────────────────────────────────

function ScoreDetail({ stock, history, dates, tradeDate }: { stock: ScoreStock; history: Record<string, number>; dates: string[]; tradeDate: string }) {
  const [fullDetail, setFullDetail] = useState<any>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [klineData, setKlineData] = useState<KLineItem[]>([])
  const [klineLoading, setKlineLoading] = useState(false)
  const [mainChart, setMainChart] = useState<IChartApi | null>(null)
  const navigate = useNavigate()

  useEffect(() => {
    if (!stock.code || !tradeDate) return
    setLoadingDetail(true)
    setFullDetail(null)
    fetch(`/api/short/score/detail?code=${stock.code}&date=${tradeDate}`)
      .then(r => r.json())
      .then(d => { setFullDetail(d.rawResult || null); setLoadingDetail(false) })
      .catch(() => setLoadingDetail(false))
  }, [stock.code, tradeDate])

  // 选中股票时获取日K线
  useEffect(() => {
    if (!stock.code) return
    setKlineLoading(true)
    stockApi.getKLine(stock.code, 'daily')
      .then((res: any) => {
        const klines: any[] = res?.klines ?? []
        setKlineData(klines.map((d: any) => ({
          date: d.date, open: d.open, close: d.close,
          high: d.high, low: d.low, volume: d.volume,
        })))
        setKlineLoading(false)
      })
      .catch(() => setKlineLoading(false))
  }, [stock.code])

  const trendScores = dates.map(d => history[`${stock.code},${d}`] ?? null)
  const validScores = trendScores.filter(s => s !== null) as number[]

  const getTrendOption = () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark'
    const textColor = isDark ? '#a0a0a0' : '#5f6368'
    const gridColor = isDark ? '#2d3748' : '#e0e0e0'
    const barColors = validScores.map(s => scoreColor(s))

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: isDark ? '#1e1e1e' : '#fff',
        textStyle: { color: textColor },
      },
      grid: { left: 40, right: 20, top: 10, bottom: 30 },
      xAxis: {
        type: 'category' as const,
        data: dates,
        axisLabel: { color: textColor, fontSize: 11 },
        axisLine: { lineStyle: { color: gridColor } },
        axisTick: { show: false },
      },
      yAxis: {
        type: 'value' as const, min: 0, max: 120,
        axisLabel: { color: textColor, fontSize: 10 },
        axisLine: { show: false },
        splitLine: { lineStyle: { color: gridColor } },
      },
      series: [{
        type: 'bar' as const,
        data: trendScores.map((s, i) => ({
          value: s ?? 0,
          itemStyle: { color: s !== null ? barColors[i] : 'transparent' },
        })),
        barMaxWidth: 40,
        itemStyle: { borderRadius: [4, 4, 0, 0] },
        label: {
          show: true, position: 'top',
          color: textColor, fontSize: 10,
          formatter: (p: any) => p.value > 0 ? p.value : '',
        },
      }],
    }
  }

  const suggestions = (fullDetail as any)?.suggestions || []
  const reasons = (fullDetail as any)?.reasons || []

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* 头部 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div
          onClick={() => navigate(`/stock/${stock.code}`)}
          style={{ cursor: 'pointer' }}
        >
          <div style={{ fontWeight: 800, fontSize: 17, color: '#1a73e8' }}>{stock.name}</div>
          <div style={{ color: '#888', fontSize: 12 }}>{stock.code}</div>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
          <div style={{ fontSize: 28, fontWeight: 900, color: scoreColor(calcScore(stock.topSignals)), lineHeight: 1 }}>{calcScore(stock.topSignals)}</div>
          <div style={{ fontSize: 11, color: '#aaa' }}>评分</div>
        </div>
      </div>

      {/* 建议 + 风险 */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <AdviceBadge advice={stock.advice} />
        <span style={{ fontSize: 12, color: '#888' }}>风险 <RiskBadge risk={stock.risk} /></span>
        {stock.scoreDelta !== 0 && (
          <span style={{ fontSize: 12, color: stock.scoreDelta > 0 ? '#34a853' : '#ea4335' }}>
            {stock.scoreDelta > 0 ? '↑' : '↓'}{Math.abs(stock.scoreDelta).toFixed(1)} 近10日变化
          </span>
        )}
      </div>

      {/* K线图 + 成交量 */}
      {klineData.length > 0 && (
        <Card size="small" style={{ background: 'var(--color-bg-card)', borderRadius: 10, overflow: 'hidden' }}
          styles={{ body: { padding: 0 } }}>
          <Spin spinning={klineLoading}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
              {/* K线主图 */}
              <div style={{ height: 250 }}>
                <KLineChart
                  data={klineData}
                  height={250}
                  darkMode={document.documentElement.getAttribute('data-theme') === 'dark'}
                  stockCode={stock.code}
                  stockName={stock.name}
                  onReady={setMainChart}
                />
              </div>
              {/* 成交量副图 */}
              <div style={{ height: 70 }}>
                <VolumeChart
                  data={klineData}
                  height={70}
                  darkMode={document.documentElement.getAttribute('data-theme') === 'dark'}
                  mainChart={mainChart}
                />
              </div>
            </div>
          </Spin>
        </Card>
      )}

      {/* 近5日趋势柱状图 */}
      {validScores.length > 0 && (
        <Card size="small" style={{ background: 'var(--color-bg-card)', borderRadius: 10 }}
          styles={{ body: { padding: '12px 16px 8px' } }}>
          <div style={{ fontSize: 12, color: '#888', marginBottom: 8 }}>📊 近10日评分走势</div>
          <ReactECharts option={getTrendOption()} style={{ height: 180 }}
            opts={{ devicePixelRatio: window.devicePixelRatio }} />
        </Card>
      )}

      {/* 信号统计 + 信号贡献（整合在一个卡片内） */}
      {(fullDetail as any)?.signalsSummary && (() => {
        const ss = (fullDetail as any).signalsSummary
        const groups = ss.groups || {}
        const bullSignals = (fullDetail as any)?.topSignals?.filter((s: any) => s.triggered && s.direction === 'bullish') || []
        const bearSignals = (fullDetail as any)?.topSignals?.filter((s: any) => s.triggered && s.direction === 'bearish') || []

        return (
          <Card size="small" style={{ background: 'var(--color-bg-card)', borderRadius: 10 }}
            styles={{ body: { padding: '10px 14px' } }}>
            <div style={{ fontSize: 12, color: '#888', marginBottom: 6 }}>📊 信号统计</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
              <span style={{ fontSize: 12, background: '#e8f5e9', color: '#34a853', padding: '2px 8px', borderRadius: 8 }}>
                看涨 {ss.bullish} 个
              </span>
              <span style={{ fontSize: 12, background: '#fce8e6', color: '#ea4335', padding: '2px 8px', borderRadius: 8 }}>
                看跌 {ss.bearish} 个
              </span>
            </div>
            {Object.entries(groups).map(([g, info]: [string, any]) => (
              <div key={g} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#666', padding: '1px 0' }}>
                <span>{g}</span>
                <span style={{ color: info.triggered > 0 ? '#34a853' : '#aaa' }}>
                  {info.triggered}/{info.total}
                </span>
              </div>
            ))}

            {/* 信号贡献图（展示在统计卡片内，含detail） */}
            {/* 计分公式：基础分60 + 每信号(±5固定 + strength×0.05浮动) */}
            {bullSignals.length > 0 && (
              <div style={{ marginTop: 10 }}>
                {/* 基础评分 — 显眼展示 */}
                <div style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  background: 'linear-gradient(135deg, #e8f5e9 0%, #c8e6c9 100%)',
                  borderRadius: 8, padding: '6px 12px', marginBottom: 8,
                  border: '1px solid #a5d6a7'
                }}>
                  <div>
                    <div style={{ fontSize: 11, color: '#2e7d32', fontWeight: 600 }}>📌 基础评分</div>
                    <div style={{ fontSize: 10, color: '#66bb6a', marginTop: 1 }}>起始安全分</div>
                  </div>
                  <div style={{ fontSize: 22, fontWeight: 800, color: '#2e7d32', lineHeight: 1 }}>60</div>
                </div>

                {/* 每项加分 */}
                <div style={{ fontSize: 11, color: '#888', marginBottom: 4 }}>信号加分（每项 +5 + strength×0.05）</div>
                {bullSignals.map((s: any, i: number) => {
                  // 贡献 = 5（固定）+ strength × 0.05（浮动），不取整保证精度
                  const fixed = 5
                  const strengthBonus = (s.strength || 0) * 0.05
                  const contrib = fixed + strengthBonus
                  return (
                    <div key={i} style={{ marginBottom: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 2 }}>
                        <div>
                          <span style={{ color: '#2d7a2d', fontWeight: 600, fontSize: 11 }}>{s.signal || s.name}</span>
                          {s.detail && <div style={{ color: '#888', fontSize: 10, marginTop: 1 }}>{s.detail}</div>}
                        </div>
                        <span style={{ color: '#34a853', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', marginLeft: 8 }}>
                          +{contrib}
                        </span>
                      </div>
                      <div style={{ background: '#f0f0f0', borderRadius: 3, height: 5, overflow: 'hidden' }}>
                        <div style={{ width: `${Math.min(100, (contrib / 10) * 100)}%`, background: 'linear-gradient(90deg, #81c784, #4caf50)', height: '100%', borderRadius: 3 }} />
                      </div>
                    </div>
                  )
                })}
                {/* 信号减分 */}
                {bearSignals.length > 0 && (
                  <>
                    <div style={{ fontSize: 11, color: '#888', marginBottom: 4, marginTop: 10 }}>信号减分（每项 -5 - strength×0.05）</div>
                    {bearSignals.map((s: any, i: number) => {
                      const fixed = 5
                      const strengthBonus = (s.strength || 0) * 0.05
                      const contrib = -(fixed + strengthBonus)
                      return (
                        <div key={i} style={{ marginBottom: 6 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 2 }}>
                            <div>
                              <span style={{ color: '#c94a4a', fontWeight: 600, fontSize: 11 }}>{s.signal || s.name}</span>
                              {s.detail && <div style={{ color: '#888', fontSize: 10, marginTop: 1 }}>{s.detail}</div>}
                            </div>
                            <span style={{ color: '#e53935', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', marginLeft: 8 }}>
                              {contrib}
                            </span>
                          </div>
                          <div style={{ background: '#f0f0f0', borderRadius: 3, height: 5, overflow: 'hidden' }}>
                            <div style={{ width: `${Math.min(100, (Math.abs(contrib) / 10) * 100)}%`, background: 'linear-gradient(90deg, #ef9a9a, #e53935)', height: '100%', borderRadius: 3 }} />
                          </div>
                        </div>
                      )
                    })}
                  </>
                )}

                {/* 合计 */}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#555', marginTop: 6, borderTop: '1px solid #ddd', paddingTop: 6, fontWeight: 600 }}>
                  <span>合计</span>
                  <span style={{ color: '#1a73e8' }}>
                    {(() => {
                      const bull = bullSignals.reduce((sum: number, s: any) => sum + 5 + (s.strength || 0) * 0.05, 0)
                      const bear = bearSignals.reduce((sum: number, s: any) => sum - 5 - (s.strength || 0) * 0.05, 0)
                      return Math.round((60 + bull + bear) * 10) / 10
                    })()}
                  </span>
                </div>
              </div>
            )}
          </Card>
        )
      })()}

      {/* 完整分析（懒加载） */}
      {loadingDetail && <div style={{ textAlign: 'center', color: '#aaa', fontSize: 12, padding: 8 }}>⏳ 加载分析详情...</div>}
      {!loadingDetail && fullDetail && (
        <>
          {reasons.length > 0 && (
            <div style={{ fontSize: 12, color: '#5f6368', lineHeight: 1.8 }}>
              {reasons.map((r: string, i: number) => <div key={i}>• {r}</div>)}
            </div>
          )}
          {suggestions.length > 0 && (
            <div style={{ marginTop: 4 }}>
              {suggestions.map((s: string, i: number) => (
                <div key={i} style={{ fontSize: 12, color: '#1a73e8', padding: '2px 0' }}>▸ {s}</div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}

// ──────────────────────────────────────────────────────────
// 每日评分列表组件
// ──────────────────────────────────────────────────────────

function DailyScorePanel() {
  const [searchParams, setSearchParams] = useSearchParams()
  const selectedDate = searchParams.get('date') || ''
  // 直接从 URL 读取，消除状态竞态
  const sortOrder = searchParams.get('sort') === 'asc' ? 'asc' : 'desc'
  // 从 URL 恢复上次选中的股票代码
  const urlSelectedCode = searchParams.get('code') || ''

  const [scoreData, setScoreData] = useState<ScoreData | null>(null)
  const [dates, setDates] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<ScoreStock | null>(null)
  const [tagFilter, setTagFilter] = useState<string>('')

  const fetchData = useCallback(async (date?: string, _tag?: string) => {
    setLoading(true)
    try {
      const sort = sortOrder === 'asc' ? '&sort=asc' : ''
      const tagParam = tagFilter ? `&tag=${tagFilter}` : ''
      const url = date
        ? `/api/short/score/history?date=${date}${sort}${tagParam}`
        : `/api/short/score/latest?limit=200${sort}${tagParam}`
      const res = await fetch(url)
      const data = await res.json()
      setScoreData(data)
      if (data.history) {
        const dateSet = new Set<string>()
        Object.keys(data.history).forEach(k => {
          const parts = k.split(',')
          if (parts.length === 2) dateSet.add(parts[1])
        })
        setDates([...dateSet].sort())
      }
    } catch (e) {
      console.error(e)
    } finally {
      setLoading(false)
    }
  }, [sortOrder, tagFilter])

  useEffect(() => {
    fetch('/api/short/score/dates').then(r => r.json()).then(d => {
      if (d.dates?.length > 0) setDates(d.dates)
    }).catch(() => {})
  }, [])

  useEffect(() => {
    setSelected(null)
    fetchData(selectedDate || undefined, tagFilter)
  }, [fetchData, selectedDate, tagFilter])

  // 数据加载后：优先从 URL 恢复选中股票，否则自动选中评分最高的
  useEffect(() => {
    const stocks = scoreData?.stocks
    if (!stocks || stocks.length === 0) return
    if (urlSelectedCode) {
      const found = stocks.find(s => s.code === urlSelectedCode)
      if (found) setSelected(found)
      else setSelected(stocks[0])
    } else if (!selected) {
      const sorted = [...stocks].sort((a, b) =>
        sortOrder === 'desc'
          ? calcScore(b.topSignals) - calcScore(a.topSignals)
          : calcScore(a.topSignals) - calcScore(b.topSignals)
      )
      setSelected(sorted[0])
    }
  }, [scoreData, urlSelectedCode, sortOrder])

  // 选中股票时同步到 URL
  useEffect(() => {
    const params = new URLSearchParams(searchParams)
    if (selected) {
      if (params.get('code') !== selected.code) {
        params.set('code', selected.code)
        setSearchParams(params, { replace: true })
      }
    }
  }, [selected])

  const handleDateChange = (date: string) => {
    setSelected(null)
    const params: Record<string, string> = { tab: searchParams.get('tab') || 'strong' }
    if (date) params.date = date
    setSearchParams(params)
  }

  const handleSortChange = (sort: string) => {
    setSelected(null)
    const params: Record<string, string> = { sort, tab: searchParams.get('tab') || 'strong' }
    if (selectedDate) params.date = selectedDate
    setSearchParams(params)
  }

  const handleTagChange = (tag: string) => {
    setTagFilter(tag)
    setSelected(null)
  }

  const allStocks = scoreData?.stocks || []
  const sortedStocks = [...allStocks].sort((a, b) =>
    sortOrder === 'desc'
      ? calcScore(b.topSignals) - calcScore(a.topSignals)
      : calcScore(a.topSignals) - calcScore(b.topSignals)
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* 顶部：日期选择 + 排序 */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <select
          value={selectedDate}
          onChange={e => handleDateChange(e.target.value)}
          style={{ border: '1px solid #ddd', borderRadius: 8, padding: '5px 10px', fontSize: 13, outline: 'none' }}
        >
          <option value="">最新日期</option>
          {dates.map(d => <option key={d} value={d}>{d}</option>)}
        </select>

        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          <button
            onClick={() => handleTagChange('')}
            style={{
              padding: '4px 10px', borderRadius: 8, fontSize: 12, cursor: 'pointer',
              border: tagFilter === '' ? '2px solid #1a73e8' : '1px solid #ddd',
              background: tagFilter === '' ? '#e8f0fe' : '#fff',
              color: tagFilter === '' ? '#1a73e8' : '#5f6368',
              fontWeight: tagFilter === '' ? 700 : 400,
            }}
          >全部</button>
          <button
            onClick={() => handleTagChange('STRONG')}
            style={{
              padding: '4px 10px', borderRadius: 8, fontSize: 12, cursor: 'pointer',
              border: tagFilter === 'STRONG' ? '2px solid #34a853' : '1px solid #ddd',
              background: tagFilter === 'STRONG' ? '#e8f5e9' : '#fff',
              color: tagFilter === 'STRONG' ? '#34a853' : '#5f6368',
              fontWeight: tagFilter === 'STRONG' ? 700 : 400,
            }}
          >🚀 强势</button>
          <button
            onClick={() => handleTagChange('SHORT_PICK')}
            style={{
              padding: '4px 10px', borderRadius: 8, fontSize: 12, cursor: 'pointer',
              border: tagFilter === 'SHORT_PICK' ? '2px solid #f39c12' : '1px solid #ddd',
              background: tagFilter === 'SHORT_PICK' ? '#fff8e1' : '#fff',
              color: tagFilter === 'SHORT_PICK' ? '#f39c12' : '#5f6368',
              fontWeight: tagFilter === 'SHORT_PICK' ? 700 : 400,
            }}
          >🎯 短线</button>
          <button
            onClick={() => handleTagChange('MONEY')}
            style={{
              padding: '4px 10px', borderRadius: 8, fontSize: 12, cursor: 'pointer',
              border: tagFilter === 'MONEY' ? '2px solid #e74c3c' : '1px solid #ddd',
              background: tagFilter === 'MONEY' ? '#fce8e6' : '#fff',
              color: tagFilter === 'MONEY' ? '#e74c3c' : '#5f6368',
              fontWeight: tagFilter === 'MONEY' ? 700 : 400,
            }}
          >💰 资金</button>
        </div>

        <div style={{ display: 'flex', gap: 4 }}>
          <button
            onClick={() => handleSortChange('desc')}
            style={{
              padding: '4px 10px', borderRadius: 8, fontSize: 12, cursor: 'pointer',
              border: sortOrder === 'desc' ? '2px solid #1a73e8' : '1px solid #ddd',
              background: sortOrder === 'desc' ? '#e8f0fe' : '#fff',
              color: sortOrder === 'desc' ? '#1a73e8' : '#5f6368',
              fontWeight: sortOrder === 'desc' ? 700 : 400,
            }}
          >⬇ 高分在前</button>
          <button
            onClick={() => handleSortChange('asc')}
            style={{
              padding: '4px 10px', borderRadius: 8, fontSize: 12, cursor: 'pointer',
              border: sortOrder === 'asc' ? '2px solid #1a73e8' : '1px solid #ddd',
              background: sortOrder === 'asc' ? '#e8f0fe' : '#fff',
              color: sortOrder === 'asc' ? '#1a73e8' : '#5f6368',
              fontWeight: sortOrder === 'asc' ? 700 : 400,
            }}
          >⬆ 低分在前</button>
        </div>

        {scoreData?.date && (
          <span style={{ marginLeft: 'auto', color: '#888', fontSize: 12 }}>
            {sortedStocks.length} 只股票 | {scoreData.date}
          </span>
        )}
      </div>

      {/* 主体：列表 + 详情 */}
      {sortedStocks.length === 0 && !loading && (
        <div style={{ textAlign: 'center', color: '#aaa', padding: '40px 0', fontSize: 14 }}>
          暂无评分数据
        </div>
      )}

      <div style={{ display: 'flex', gap: 12, minHeight: 400 }}>
        {/* 左侧股票列表 */}
        <div style={{ width: 360, flexShrink: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {sortedStocks.map((s, idx) => (
            <div
              key={s.code}
              onClick={() => setSelected(s)}
              style={{
                padding: '10px 14px', borderRadius: 10, cursor: 'pointer', border: '2px solid',
                borderColor: selected?.code === s.code ? '#1a73e8' : '#f0f0f0',
                background: selected?.code === s.code ? '#e8f0fe' : 'var(--color-bg-card)',
                display: 'flex', alignItems: 'center', gap: 10,
              }}
            >
              {/* 排名序号 */}
              <div style={{ fontSize: 11, color: '#aaa', minWidth: 20, textAlign: 'center' }}>
                {sortOrder === 'desc' ? idx + 1 : sortedStocks.length - idx}
              </div>

              {/* 评分（前端计算） */}
              <div style={{ fontSize: 22, fontWeight: 900, color: scoreColor(calcScore(s.topSignals)), minWidth: 36, textAlign: 'center' }}>
                {calcScore(s.topSignals) || '--'}
              </div>

              {/* 名称+代码 */}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {s.name}
                </div>
                <div style={{ fontSize: 11, color: '#888', marginTop: 2 }}>{s.code}</div>
              </div>

              {/* 近10日迷你柱 */}
              <MiniTrend code={s.code} history={scoreData?.history || {}} dates={dates} />
            </div>
          ))}
        </div>

        {/* 右侧详情 */}
        <div style={{ flex: 1, minWidth: 0 }}>
          {selected ? (
            <Card size="small" style={{ background: 'var(--color-bg-card)', borderRadius: 12, position: 'sticky', top: 0 }}
              styles={{ body: { padding: 16 } }}>
              <ScoreDetail stock={selected} history={scoreData?.history || {}} dates={dates} tradeDate={scoreData?.date || ''} />
            </Card>
          ) : (
            <div style={{ textAlign: 'center', color: '#ccc', padding: '60px 0', fontSize: 14 }}>
              点击左侧股票查看详情
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// ──────────────────────────────────────────────────────────
// 现有图表组件（保持不变）
// ──────────────────────────────────────────────────────────

function FrequencyChart({ data }: { data: HistoryData }) {
  const getOption = () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark'
    const textColor = isDark ? '#a0a0a0' : '#5f6368'
    const gridColor = isDark ? '#2d3748' : '#e0e0e0'
    const upColor = '#ea4335'
    const downColor = '#34a853'
    const sorted = [...data.stocks].sort((a, b) => b.appearCount - a.appearCount)

    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' },
        backgroundColor: isDark ? '#1e1e1e' : '#fff', textStyle: { color: textColor } },
      grid: { left: 60, right: 20, top: 10, bottom: 30, containLabel: false },
      xAxis: {
        type: 'category',
        data: sorted.map(s => s.name || s.code),
        axisLabel: { color: textColor, fontSize: 11, rotate: 30, interval: 0,
          formatter: (v: string) => v.length > 4 ? v.slice(0, 3) + '..' : v },
        axisLine: { lineStyle: { color: gridColor } },
        axisTick: { show: false },
      },
      yAxis: {
        type: 'value', name: '出现次数',
        nameTextStyle: { color: textColor, fontSize: 11 },
        axisLabel: { color: textColor },
        axisLine: { show: false },
        splitLine: { lineStyle: { color: gridColor } },
        max: (val: any) => Math.ceil(val.max * 1.15),
      },
      series: [{
        type: 'bar',
        data: sorted.map(s => ({ value: s.appearCount, itemStyle: { color: s.avgChg > 0 ? upColor : downColor, borderRadius: [4, 4, 0, 0] } })),
        barMaxWidth: 32,
        label: { show: true, position: 'top', color: textColor, fontSize: 11, formatter: '{c}' },
      }],
    }
  }

  const getTrendOption = () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark'
    const textColor = isDark ? '#a0a0a0' : '#5f6368'
    const gridColor = isDark ? '#2d3748' : '#e0e0e0'
    const colors = ['#ea4335', '#f39c12', '#27ae60', '#3498db', '#9b59b6']
    const top5 = [...data.stocks].sort((a, b) => b.appearCount - a.appearCount).slice(0, 5)
    const allDates = Array.from(new Set(top5.flatMap((s: StockItem) => Object.keys(s.trend)))).sort().slice(-30)
    const series = top5.map((s: StockItem, i: number) => ({
      name: s.name || s.code, type: 'line' as const,
      data: allDates.map((d: string) => s.trend[d] ?? null),
      smooth: true, symbol: 'circle', symbolSize: 4,
      lineStyle: { color: colors[i], width: 2 }, itemStyle: { color: colors[i] }, connectNulls: true,
    }))
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis' as const, backgroundColor: isDark ? '#1e1e1e' : '#fff', textStyle: { color: textColor } },
      legend: { data: top5.map((s: StockItem) => s.name || s.code), top: 0, textStyle: { color: textColor, fontSize: 11 } },
      grid: { left: 50, right: 10, top: 36, bottom: 40 },
      xAxis: { type: 'category' as const, data: allDates, axisLabel: { color: textColor, fontSize: 10, rotate: 30 }, axisLine: { lineStyle: { color: gridColor } }, axisTick: { show: false }, splitLine: { show: false } },
      yAxis: { type: 'value' as const, name: '涨幅%', nameTextStyle: { color: textColor, fontSize: 10 }, axisLabel: { color: textColor, fontSize: 10 }, axisLine: { show: false }, splitLine: { lineStyle: { color: gridColor } } },
      series,
    }
  }

  return (
    <div>
      <Card size="small" style={{ background: 'var(--color-bg-card)', borderRadius: 12, marginBottom: 12 }}
        styles={{ body: { padding: '12px 16px 8px' } }}>
        <div style={{ fontSize: 13, fontWeight: 'bold', color: 'var(--color-text)', marginBottom: 8 }}>
          📊 近30天出现频率 TOP20（{data.start} ~ {data.end}）
        </div>
        <ReactECharts option={getOption()} style={{ height: 280 }} opts={{ devicePixelRatio: window.devicePixelRatio }} />
      </Card>
      <Card size="small" style={{ background: 'var(--color-bg-card)', borderRadius: 12 }}
        styles={{ body: { padding: '12px 16px 8px' } }}>
        <div style={{ fontSize: 13, fontWeight: 'bold', color: 'var(--color-text)', marginBottom: 8 }}>
          📈 TOP5 每日涨幅趋势
        </div>
        <ReactECharts option={getTrendOption()} style={{ height: 200 }} opts={{ devicePixelRatio: window.devicePixelRatio }} />
      </Card>
    </div>
  )
}

function StockTable({ data }: { data: StockItem[] }) {
  const navigate = useNavigate()
  const upColor = '#ea4335'
  const downColor = '#34a853'
  const columns: ColumnsType<StockItem> = [
    {
      title: '股票', dataIndex: 'name', key: 'name',
      render: (name: string, record: StockItem) => (
        <span onClick={() => navigate(`/stock/${record.code}`)} style={{ cursor: 'pointer', color: '#1a73e8' }}>
          <span style={{ fontWeight: 'bold', fontSize: 13 }}>{name || record.code}</span>
          <span style={{ color: '#999', fontSize: 11, marginLeft: 6 }}>{record.code}</span>
        </span>
      ),
    },
    {
      title: '出现次数', dataIndex: 'appearCount', key: 'appearCount',
      sorter: (a, b) => a.appearCount - b.appearCount, defaultSortOrder: 'descend' as const,
      render: (v: number) => <span style={{ fontWeight: 'bold', color: '#e74c3c', fontSize: 14 }}>{v}次</span>,
    },
    {
      title: '均幅', dataIndex: 'avgChg', key: 'avgChg',
      sorter: (a, b) => a.avgChg - b.avgChg,
      render: (v: number) => (
        <span style={{ color: v > 0 ? upColor : downColor, fontWeight: 600 }}>
          {v > 0 ? '+' : ''}{v.toFixed(2)}%
        </span>
      ),
    },
    {
      title: '最新价', dataIndex: 'latestPrice', key: 'latestPrice',
      render: (v: number) => <span style={{ fontWeight: 500 }}>{v > 0 ? v.toFixed(2) : '-'}</span>,
    },
    {
      title: '最后出现', dataIndex: 'lastDate', key: 'lastDate',
      render: (d: string) => <span style={{ color: '#888', fontSize: 12 }}>{d}</span>,
    },
  ]

  return (
    <Card size="small" style={{ background: 'var(--color-bg-card)', borderRadius: 12, marginTop: 12 }}
      styles={{ body: { padding: '12px 16px' } }}>
      <Table columns={columns} dataSource={data} rowKey="code" size="small" pagination={{ pageSize: 20, showSizeChanger: false }} />
    </Card>
  )
}

// ──────────────────────────────────────────────────────────
// 主页面
// ──────────────────────────────────────────────────────────

export default function ShortPick() {
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = searchParams.get('tab') || 'strong'

  const [strongData, setStrongData] = useState<HistoryData | null>(null)
  const [shortData, setShortData] = useState<HistoryData | null>(null)
  const [moneyData, setMoneyData] = useState<HistoryData | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (activeTab === 'score') { setLoading(false); return }
    Promise.all([
      fetch('/api/strong/history').then(r => r.json()).then(d => setStrongData(d)).catch(() => {}),
      fetch('/api/short/history').then(r => r.json()).then(d => setShortData(d)).catch(() => {}),
      fetch('/api/money/history').then(r => r.json()).then(d => setMoneyData(d)).catch(() => {}),
    ]).finally(() => setLoading(false))
  }, [activeTab])

  const items = [
    {
      key: 'strong',
      label: <span style={{ fontSize: 14 }}>🚀 强势股</span>,
      children: strongData ? (
        <>
          <FrequencyChart data={strongData} />
          <StockTable data={strongData.stocks} />
        </>
      ) : null,
    },
    {
      key: 'short',
      label: <span style={{ fontSize: 14 }}>🎯 短线精选</span>,
      children: shortData ? (
        <>
          <FrequencyChart data={shortData} />
          <StockTable data={shortData.stocks} />
        </>
      ) : null,
    },
    {
      key: 'money',
      label: <span style={{ fontSize: 14 }}>💰 资金专攻</span>,
      children: moneyData ? (
        <>
          <FrequencyChart data={moneyData} />
          <StockTable data={moneyData.stocks} />
        </>
      ) : null,
    },
    {
      key: 'score',
      label: <span style={{ fontSize: 14 }}>📈 每日评分</span>,
      children: <DailyScorePanel />,
    },
  ]

  const handleTabChange = (key: string) => {
    setSearchParams({ tab: key })
  }

  return (
    <div>
      <h2 style={{ fontSize: 20, fontWeight: 'bold', marginBottom: 16 }}>强势股 / 短线精选</h2>
      <Spin spinning={loading}>
        <Tabs items={items} activeKey={activeTab} onChange={handleTabChange} size="large" />
      </Spin>
    </div>
  )
}
