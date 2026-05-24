import { useState, useEffect, useRef } from 'react'
import { useParams, useNavigate, useSearchParams } from 'react-router-dom'
import { Spin, Button } from 'antd'
import { ArrowLeftOutlined, CloseOutlined } from '@ant-design/icons'
import { createChart, ColorType, IChartApi, Time, CandlestickSeries, LineSeries, LineData } from 'lightweight-charts'

interface StockRow {
  rank: number
  code: string
  name: string
  price: number
  changePct: number
  turnover: number
}

interface KLineItem {
  date: string
  open: number
  high: number
  low: number
  close: number
  volume?: number
}

interface SectorRow {
  rank: number
  name: string
  changePct: number
  leader: string
  leaderChange: number
  turnover: number
}

interface DailyReport {
  date: string
  reportType: string
  marketSentiment: number
  upCount: number
  downCount: number
  limitUp: number
  limitDown: number
  avgChangePct: number
  totalStocks: number
  topStocks: StockRow[]
  shortStocks: StockRow[]
  sectors: SectorRow[]
  summary: string
}

const fmtPct = (v: number) => {
  if (!v && v !== 0) return '-'
  return `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`
}


function sentimentDetail(val: number) {
  if (!val) return { text: '--', color: 'var(--color-text-secondary)' }
  if (val >= 9) return { text: '🔥 贪婪', color: '#d93025' }
  if (val >= 7) return { text: '☀️ 偏暖', color: '#e37400' }
  if (val >= 5) return { text: '🌤 中性', color: '#f59e0b' }
  if (val >= 3) return { text: '☁️ 偏冷', color: '#34a853' }
  return { text: '🌧 恐惧', color: '#1a7a3a' }
}


// ── 市场概况 ──────────────────────────────────────────────
function MarketOverview({ report }: { report: DailyReport }) {
  const upCount = report.upCount
  const downCount = report.downCount
  const total = upCount + downCount
  const upPct = total > 0 ? (upCount / total * 100) : 50
  const avgPct = report.avgChangePct
  const isBullish = avgPct >= 0
  const sent = sentimentDetail(report.marketSentiment)
  return (
    <div style={{
      background: 'var(--color-bg-card)',
      borderRadius: 12,
      padding: '18px 20px',
      marginBottom: 12,
      border: '1px solid var(--color-border)',
    }}>
      {/* 头部 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <span style={{
          fontSize: 11, padding: '3px 10px', borderRadius: 20, fontWeight: 700,
          background: isBullish ? 'rgba(234,67,53,0.12)' : 'rgba(52,168,83,0.12)',
          color: isBullish ? '#ea4335' : '#34a853',
          border: `1px solid ${isBullish ? 'rgba(234,67,53,0.3)' : 'rgba(52,168,83,0.3)'}`,
        }}>
          {isBullish ? '📈 多头' : '📉 空头'}
        </span>
        <span style={{
          fontSize: 11, padding: '3px 10px', borderRadius: 20, fontWeight: 700,
          background: `${sent.color}18`,
          color: sent.color,
          border: `1px solid ${sent.color}44`,
        }}>
          {sent.text}
        </span>
        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>
          {report.date} {report.reportType === 'CLOSE' ? '收盘' : '午盘'} 市场概况
        </span>
      </div>

      {/* 涨跌进度条 */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6 }}>
          <span style={{ color: '#ea4335', fontWeight: 600 }}>▲ {upCount} 上涨</span>
          <span style={{ color: '#34a853', fontWeight: 600 }}>▼ {downCount} 下跌</span>
        </div>
        <div style={{ height: 14, borderRadius: 7, overflow: 'hidden', background: 'rgba(234,67,53,0.12)', display: 'flex' }}>
          <div style={{
            width: `${upPct}%`, borderRadius: 7,
            background: 'linear-gradient(90deg, #ea4335, #ff6b6b)',
            display: 'flex', alignItems: 'center', justifyContent: 'flex-end',
            paddingRight: 8, fontSize: 10, fontWeight: 700, color: '#fff',
            minWidth: 44,
          }}>
            {upPct.toFixed(1)}%
          </div>
          <div style={{ flex: 1 }} />
        </div>
      </div>

      {/* 四个核心指标 */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: 12 }}>
        {[
          { label: '上涨', val: upCount, color: '#ea4335' },
          { label: '下跌', val: downCount, color: '#34a853' },
          { label: '涨停', val: report.limitUp, color: report.limitUp > 0 ? '#ea4335' : 'var(--text-secondary)' },
          { label: '跌停', val: report.limitDown, color: report.limitDown > 0 ? '#34a853' : 'var(--text-secondary)' },
        ].map(item => (
          <div key={item.label} style={{
            background: 'var(--color-bg)', border: '1px solid var(--color-border)',
            borderRadius: 10, padding: '10px 8px', textAlign: 'center',
          }}>
            <div style={{ fontSize: 22, fontWeight: 800, color: item.color, lineHeight: 1, marginBottom: 4 }}>
              {item.val}
            </div>
            <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{item.label}</div>
          </div>
        ))}
      </div>

      {/* 副指标行 */}
      <div style={{ display: 'flex', gap: 10 }}>
        <div style={{
          flex: 1, background: 'var(--color-bg)', border: '1px solid var(--color-border)',
          borderRadius: 10, padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 10,
        }}>
          <span style={{ fontSize: 18 }}>{isBullish ? '📈' : '📉'}</span>
          <div>
            <div style={{ fontSize: 16, fontWeight: 800, color: isBullish ? '#ea4335' : '#34a853' }}>
              {fmtPct(avgPct)}
            </div>
            <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>估算均幅</div>
          </div>
        </div>
        <div style={{
          flex: 1, background: 'var(--color-bg)', border: '1px solid var(--color-border)',
          borderRadius: 10, padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 10,
        }}>
          <span style={{ fontSize: 18 }}>🏆</span>
          <div>
            <div style={{ fontSize: 15, fontWeight: 800 }}>
              <span style={{ color: '#ea4335' }}>{report.limitUp}</span>
              <span style={{ color: 'var(--color-text-secondary)', fontSize: 13 }}> vs </span>
              <span style={{ color: '#34a853' }}>{report.limitDown}</span>
            </div>
            <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>涨停 vs 跌停</div>
          </div>
        </div>
        <div style={{
          flex: 1, background: 'var(--color-bg)', border: '1px solid var(--color-border)',
          borderRadius: 10, padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 10,
        }}>
          <span style={{ fontSize: 18 }}>📊</span>
          <div>
            <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--color-text-primary)' }}>
              {report.totalStocks}
            </div>
            <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>总股票数</div>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── 股票网格 ──────────────────────────────────────────────
function StockGrid({ stocks, title, tag, tagClass, selectedStock, onSelect }: {
  stocks: StockRow[], title: string, tag: string, tagClass: string,
  selectedStock: StockRow | null,
  onSelect: (s: StockRow | null) => void,
}) {
  if (!stocks || stocks.length === 0) {
    return (
      <div style={{
        background: 'var(--color-bg-card)', borderRadius: 12,
        padding: '14px 16px', marginBottom: 12,
        border: '1px solid var(--color-border)',
      }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 10 }}>{title}</div>
        <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--color-text-secondary)', fontSize: 13 }}>
          暂无数据
        </div>
      </div>
    )
  }

  return (
    <div style={{
      background: 'var(--color-bg-card)', borderRadius: 12,
      padding: '14px 16px', marginBottom: 12,
      border: '1px solid var(--color-border)',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <span style={{ fontSize: 14, fontWeight: 700 }}>{title}</span>
        <span style={{
          fontSize: 11, padding: '2px 8px', borderRadius: 10, fontWeight: 600,
          background: tagClass === 'up' ? 'rgba(52,168,83,0.12)' : 'rgba(255,152,0,0.12)',
          color: tagClass === 'up' ? '#ea4335' : '#e68a00',
          border: `1px solid ${tagClass === 'up' ? 'rgba(52,168,83,0.25)' : 'rgba(255,152,0,0.25)'}`,
        }}>{tag}</span>
        <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--color-text-secondary)' }}>
          {stocks.length} 只
        </span>
      </div>
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(145px, 1fr))',
        gap: 10,
      }}>
        {stocks.map(s => {
          const isUp = s.changePct >= 0
          return (
            <div
              key={s.rank}
              onClick={() => onSelect(selectedStock?.code === s.code ? null : s)}
              style={{
                background: 'var(--color-bg)',
                border: `1px solid ${selectedStock?.code === s.code ? 'var(--accent)' : 'var(--color-border)'}`,
                borderRadius: 10,
                padding: '12px 14px',
                cursor: 'pointer',
                transition: 'border-color 0.15s, box-shadow 0.15s, transform 0.1s',
                boxShadow: selectedStock?.code === s.code ? '0 0 0 1px var(--accent)' : '',
              }}
              onMouseEnter={e => {
                (e.currentTarget as HTMLDivElement).style.borderColor = 'var(--accent)'
                ;(e.currentTarget as HTMLDivElement).style.boxShadow = '0 2px 8px rgba(0,0,0,0.1)'
                ;(e.currentTarget as HTMLDivElement).style.transform = 'translateY(-1px)'
              }}
              onMouseLeave={e => {
                (e.currentTarget as HTMLDivElement).style.borderColor = 'var(--color-border)'
                ;(e.currentTarget as HTMLDivElement).style.boxShadow = ''
                ;(e.currentTarget as HTMLDivElement).style.transform = ''
              }}
            >
              <div style={{
                fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)',
                marginBottom: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
              }}>
                {s.name || s.code}
              </div>
              <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', fontFamily: 'monospace', marginBottom: 8 }}>
                {s.code}
              </div>
              <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                  {s.price > 0 ? s.price.toFixed(2) : '-'}
                </span>
                <span style={{
                  fontSize: 14, fontWeight: 800, padding: '2px 7px', borderRadius: 6,
                  background: isUp ? 'rgba(234,67,53,0.12)' : 'rgba(52,168,83,0.12)',
                  color: isUp ? '#ea4335' : '#34a853',
                }}>
                  {fmtPct(s.changePct)}
                </span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 4 }}>
                成交 {s.turnover} 亿
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ── 热点板块 ──────────────────────────────────────────────
function SectorList({ sectors }: { sectors: SectorRow[] }) {
  if (!sectors || sectors.length === 0) return null

  const maxAbs = Math.max(...sectors.map(s => Math.abs(s.changePct)), 1)

  return (
    <div style={{
      background: 'var(--color-bg-card)', borderRadius: 12,
      padding: '14px 16px', marginBottom: 12,
      border: '1px solid var(--color-border)',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <span style={{ fontSize: 14, fontWeight: 700 }}>🔥 热点板块</span>
        <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--color-text-secondary)' }}>
          {sectors.length} 个
        </span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {sectors.map((s, i) => {
          const isUp = s.changePct >= 0
          const barW = Math.round(Math.abs(s.changePct) / maxAbs * 100)
          const rankTop3 = i < 3
          return (
            <div key={s.rank}
              onClick={() => window.location.href = `/sector/${encodeURIComponent(s.name)}`}
              style={{
                display: 'flex', alignItems: 'center', gap: 10,
                padding: '9px 12px',
                background: 'var(--color-bg)',
                border: '1px solid var(--color-border)',
                borderRadius: 10,
                cursor: 'pointer',
                transition: 'border-color 0.15s',
              }}
              onMouseEnter={e => { (e.currentTarget as HTMLDivElement).style.borderColor = 'var(--accent)' }}
              onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.borderColor = 'var(--color-border)' }}
            >
              {/* 排名 */}
              <div style={{
                width: 20, height: 20, borderRadius: '50%',
                background: rankTop3 ? 'rgba(255,180,0,0.15)' : 'var(--color-border)',
                color: rankTop3 ? '#e69500' : 'var(--color-text-secondary)',
                border: rankTop3 ? '1px solid rgba(255,180,0,0.3)' : 'none',
                fontSize: 11, fontWeight: 700,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                flexShrink: 0,
              }}>
                {s.rank}
              </div>
              {/* 板块名 */}
              <div style={{ flex: 1, fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {s.name}
              </div>
              {/* 柱状图 */}
              <div style={{ flex: 2, display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{ flex: 1, height: 8, borderRadius: 4, background: 'rgba(150,150,150,0.12)', overflow: 'hidden', maxWidth: 110 }}>
                  <div style={{
                    width: `${barW}%`, height: '100%', borderRadius: 4,
                    background: isUp ? 'linear-gradient(90deg, #ea4335, #ff6b6b)' : 'linear-gradient(90deg, #34a853, #5dca7d)',
                    minWidth: 4,
                  }} />
                </div>
                <div style={{
                  fontSize: 13, fontWeight: 700, minWidth: 56, textAlign: 'right',
                  color: isUp ? '#ea4335' : '#34a853',
                }}>
                  {isUp ? '▲' : '▼'} {fmtPct(s.changePct)}
                </div>
              </div>
              {/* 龙头 */}
              <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', minWidth: 68, textAlign: 'right' }}>
                <span
                  onClick={() => window.location.href = `/stock/${s.leader}`}
                  style={{ color: 'var(--link-color)', cursor: 'pointer', textDecoration: 'none' }}
                >
                  {s.leader}
                </span>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ── 主组件 ──────────────────────────────────────────────
export default function DailyDetail() {
  const { date } = useParams<{ date: string }>()
  const navigate = useNavigate()
  const [report, setReport] = useState<DailyReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [searchParams] = useSearchParams()
  const [selectedStock, setSelectedStock] = useState<StockRow | null>(null)
  const [klineData, setKlineData] = useState<KLineItem[]>([])
  const [klineLoading, setKlineLoading] = useState(false)
  const klineRef = useRef<IChartApi | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  // 加载选中股的 K 线
  useEffect(() => {
    if (!selectedStock) { setKlineData([]); return }
    setKlineLoading(true)
    fetch(`/api/stock/${selectedStock.code}?period=daily`)
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        const klines: KLineItem[] = data?.klines || []
        setKlineData(klines)
        // K 线加载完后，等 chart 渲染完再 setData
      })
      .catch(() => setKlineData([]))
      .finally(() => setKlineLoading(false))
  }, [selectedStock?.code])

  // 建立或更新 K 线图
  useEffect(() => {
    if (!containerRef.current) return

    // 数据未加载完或无数据时，销毁旧 chart
    if (klineLoading || klineData.length === 0) {
      if (klineRef.current) {
        klineRef.current.remove()
        klineRef.current = null
      }
      return
    }

    const isDark = document.documentElement.getAttribute('data-theme') === 'dark'
    const bgColor = isDark ? '#1a1a2e' : '#ffffff'
    const textColor = isDark ? '#a0a0a0' : '#5f5f5f'
    const gridColor = isDark ? '#2d2d3a' : '#e8e8e8'

    // 重建 chart（销毁旧的）
    if (klineRef.current) { klineRef.current.remove(); klineRef.current = null }

    const chart = createChart(containerRef.current, {
      layout: { background: { type: ColorType.Solid, color: bgColor }, textColor },
      grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
      width: containerRef.current.clientWidth || 340,
      height: 300,
      timeScale: { visible: true, timeVisible: true },
      rightPriceScale: { borderColor: gridColor },
    })
    klineRef.current = chart

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#ef4444', downColor: '#22c55e',
      borderUpColor: '#ef4444', borderDownColor: '#22c55e',
      wickUpColor: '#ef4444', wickDownColor: '#22c55e',
    })
    const ma5Series = chart.addSeries(LineSeries, { color: '#f59e0b', lineWidth: 1, priceLineVisible: false })
    const ma10Series = chart.addSeries(LineSeries, { color: '#3b82f6', lineWidth: 1, priceLineVisible: false })

    const parseTime = (d: string) => d as Time
    const candles = klineData.map(d => ({ time: parseTime(d.date), open: d.open, high: d.high, low: d.low, close: d.close }))
    candleSeries.setData(candles)

    // MA5
    const closes = klineData.map(d => d.close)
    const ma5: LineData[] = klineData.map((d, i) => {
      const slice = closes.slice(Math.max(0, i - 4), i + 1)
      const avg = slice.reduce((a, b) => a + b, 0) / slice.length
      return { time: parseTime(d.date), value: avg }
    })
    ma5Series.setData(ma5)

    // MA10
    const ma10: LineData[] = klineData.map((d, i) => {
      const slice = closes.slice(Math.max(0, i - 9), i + 1)
      const avg = slice.reduce((a, b) => a + b, 0) / slice.length
      return { time: parseTime(d.date), value: avg }
    })
    ma10Series.setData(ma10)

    chart.timeScale().fitContent()
  }, [klineData, klineLoading])

  useEffect(() => {
    if (!date) { setError('No date provided'); setLoading(false); return }

    const reportType = searchParams.get('type') || 'close'
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 10000)

    fetch(`/api/daily/${date}?type=${reportType}`, { signal: controller.signal })
      .then(res => { clearTimeout(timeout); if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.json() })
      .then(data => { setReport(data as DailyReport); setLoading(false) })
      .catch(err => {
        clearTimeout(timeout)
        if (err.name !== 'AbortError') setError(err.message)
        setLoading(false)
      })

    return () => { clearTimeout(timeout); controller.abort() }
  }, [date])

  if (loading) return (
    <div style={{ padding: 20, textAlign: 'center', marginTop: 60 }}>
      <Spin size="large" />
      <div style={{ marginTop: 12, color: 'var(--color-text-secondary)', fontSize: 13 }}>加载中...</div>
    </div>
  )

  if (error || !report) return (
    <div style={{ padding: 20, maxWidth: 750, margin: '0 auto' }}>
      <Button icon={<ArrowLeftOutlined />} onClick={() => navigate('/daily')} style={{ marginBottom: 16 }}>
        返回列表
      </Button>
      <div style={{ textAlign: 'center', padding: 40, color: '#34a853' }}>
        {error || '未找到该日简报'}
      </div>
    </div>
  )

  return (
    <div style={{ display: 'flex', gap: 12, padding: '12px 10px', alignItems: 'flex-start' }}>
      {/* 左侧主内容区 */}
      <div style={{ flex: 1, minWidth: 0 }}>
      {/* 返回按钮 */}
      <Button icon={<ArrowLeftOutlined />} onClick={() => navigate('/daily')} size="small" style={{ marginBottom: 12 }}>
        返回列表
      </Button>

      {/* 报告头部 */}
      <div style={{
        background: 'var(--color-bg-card)', borderRadius: 12,
        padding: '14px 16px', marginBottom: 12,
        border: '1px solid var(--color-border)',
      }}>
        <div style={{ fontSize: 16, fontWeight: 'bold', marginBottom: 6 }}>
          📊 {report.date} {report.reportType === 'CLOSE' ? '收盘' : '午盘'}报告
        </div>
        {report.summary && (
          <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', lineHeight: 1.6, marginBottom: 8 }}>
            {report.summary}
          </div>
        )}
      </div>

      <MarketOverview report={report} />
      <StockGrid
        stocks={report.topStocks || []} title="🚀 强势股" tag="涨幅 > 7%" tagClass="up"
        selectedStock={selectedStock} onSelect={setSelectedStock}
      />
      <StockGrid
        stocks={report.shortStocks || []} title="🎯 短线精选" tag="成交额 > 3亿 且 涨幅 > 2%" tagClass="up"
        selectedStock={selectedStock} onSelect={setSelectedStock}
      />
      <SectorList sectors={report.sectors || []} />
      </div>

      {/* 右侧 K 线面板 */}
      {selectedStock && (
        <div style={{
          width: 360, flexShrink: 0,
          background: 'var(--color-bg-card)', borderRadius: 12,
          border: '1px solid var(--color-border)',
          overflow: 'hidden',
          position: 'sticky',
          top: 12,
        }}>
          {/* 头部 */}
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: '12px 14px', borderBottom: '1px solid var(--color-border)',
          }}>
            <div>
              <div style={{ fontSize: 14, fontWeight: 700 }}>{selectedStock.name}</div>
              <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{selectedStock.code}</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{
                fontSize: 13, fontWeight: 800,
                color: selectedStock.changePct >= 0 ? '#ef4444' : '#22c55e',
              }}>
                {selectedStock.price > 0 ? selectedStock.price.toFixed(2) : '-'}
              </span>
              <span style={{
                fontSize: 12, fontWeight: 700, padding: '2px 7px', borderRadius: 6,
                background: selectedStock.changePct >= 0 ? 'rgba(239,68,68,0.12)' : 'rgba(34,197,94,0.12)',
                color: selectedStock.changePct >= 0 ? '#ef4444' : '#22c55e',
              }}>
                {fmtPct(selectedStock.changePct)}
              </span>
              <Button
                type="text" size="small" icon={<CloseOutlined />}
                onClick={() => setSelectedStock(null)}
              />
            </div>
          </div>
          {/* K 线图 */}
          <div style={{ padding: '8px 8px 4px' }}>
            {klineLoading ? (
              <div style={{ height: 300, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Spin size="small" />
              </div>
            ) : klineData.length === 0 ? (
              <div style={{ height: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--color-text-secondary)', fontSize: 13 }}>
                暂无 K 线数据
              </div>
            ) : (
              <>
                <div ref={containerRef} style={{ width: '100%', height: 300 }} />
                <div style={{ display: 'flex', gap: 12, padding: '6px 4px 8px', fontSize: 11 }}>
                  <span style={{ color: '#f59e0b' }}>● MA5</span>
                  <span style={{ color: '#3b82f6' }}>● MA10</span>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
