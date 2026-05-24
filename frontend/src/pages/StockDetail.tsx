import { useState, useEffect, useRef } from 'react'
import { useParams, useNavigate, useSearchParams } from 'react-router-dom'
import { Card, Row, Col, Button, Segmented, Spin, Tag, InputNumber } from 'antd'
import { ArrowLeftOutlined, FullscreenOutlined, FullscreenExitOutlined, ThunderboltOutlined } from '@ant-design/icons'
import KLineChart, { KLineChartHandle } from '../components/KLineChart'
import VolumeChart from '../components/VolumeChart'
import type { KLineData, Stock } from '../types'
import { stockApi } from '../services/api'
import { setKLineCache } from '../hooks/useKLineCache'
import { fmtVolume } from '../utils/format'
import type { IChartApi } from 'lightweight-charts'

// 策略信号类型
interface Signal {
  name: string
  strategy: string
  category: string
  triggered: boolean
  direction: string | null
  strength: number
  signal: string | null
  detail: string
}
interface SignalsResult {
  signals: Signal[]
  summary: { total: number; triggered: number; bullish: number; bearish: number }
  stockCode?: string
}


const PERIOD_MAP: Record<string, string> = {
  '日线': 'daily', '周线': 'weekly', '月线': 'monthly',
}
const PERIOD_LABELS = ['日线', '周线', '月线']

const MA_COLORS: Record<number, string> = {
  5: '#e74c3c', 10: '#f39c12', 20: '#3498db',
  30: '#9b59b6', 60: '#1abc9c', 120: '#e67e22',
  250: '#ff6b6b',
}

interface MultiTimeframeTrend {
  daily: { trend: string; strength: number }
  weekly: { trend: string; strength: number }
  monthly: { trend: string; strength: number }
  共振: string
}

interface KLineItem {
  date: string
  open: number
  close: number
  high: number
  low: number
  volume?: number
}

export default function StockDetail() {
  const { code } = useParams<{ code: string }>()
  const [searchParams] = useSearchParams()
  const codeName = searchParams.get('name') ?? ''
  const navigate = useNavigate()
  const [period, setPeriod] = useState('日线')
  const [klineData, setKlineData] = useState<KLineData[]>([])
  const [stockInfo, setStockInfo] = useState<Partial<Stock>>({ name: codeName })
  const [loading, setLoading] = useState(true)
  const [signals, setSignals] = useState<SignalsResult | null>(null)
  const [signalsLoading, setSignalsLoading] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [maPeriods, setMaPeriods] = useState<number[]>([5, 10, 20, 250])
  const [multiTimeframeTrend, setMultiTimeframeTrend] = useState<MultiTimeframeTrend | null>(null)
  const [trendDescription, setTrendDescription] = useState<string>('')
  const [mainChart, setMainChart] = useState<IChartApi | null>(null)
  const chartRef = useRef<HTMLDivElement>(null)
  const mainChartRef = useRef<KLineChartHandle>(null)

  // 加载 K 线数据
  useEffect(() => {
    if (!code) return
    setLoading(true)

    const apiPeriod = PERIOD_MAP[period] ?? 'daily'

    stockApi.getKLine(code, apiPeriod).then((klineRes: any) => {
      const apiName = klineRes?.name || code
      const klines: any[] = klineRes?.klines ?? []

      if (!klines || klines.length === 0) {
        setKlineData([])
        setMultiTimeframeTrend(null)
        setTrendDescription('')
        stockApi.getStockInfo(code).then((info: any) => {
          if (info) setStockInfo({ code, name: info.name || apiName })
          else setStockInfo({ code, name: apiName })
        }).catch(() => setStockInfo({ code, name: apiName }))
        setLoading(false)
        setSignalsLoading(false)
        return
      }

      setKlineData(klines)
      setKLineCache(code, apiPeriod, klines)

      // 多周期趋势和描述（从API响应获取）
      if (klineRes?.multi_timeframe_trend) {
        setMultiTimeframeTrend(klineRes.multi_timeframe_trend)
      }
      if (klineRes?.trend_description) {
        setTrendDescription(klineRes.trend_description)
      }

      const lv = klineRes?.latest || {}
      setStockInfo({
        code,
        name: apiName,
        price: lv.price ?? 0,
        change: lv.change ?? 0,
        changePercent: lv.changePercent ?? 0,
        volume: lv.volume ?? 0,
        open: lv.open,
        high: lv.high,
        low: lv.low,
      })
      setLoading(false)
    }).catch(() => {
      setKlineData([])
      setMultiTimeframeTrend(null)
      setTrendDescription('')
      setStockInfo({ code, name: code, price: 0, change: 0, changePercent: 0, volume: 0 })
      setLoading(false)
    })

    setSignalsLoading(true)
    stockApi.getSignals(code, apiPeriod).then((sig: any) => {
      setSignals(sig)
    }).catch(() => {
      setSignals(null)
    }).finally(() => {
      setSignalsLoading(false)
    })
  }, [code, period])

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement)
      setTimeout(() => window.dispatchEvent(new Event('resize')), 50)
      setTimeout(() => window.dispatchEvent(new Event('resize')), 300)
    }
    document.addEventListener('fullscreenchange', onFullscreenChange)
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange)
  }, [])

  const toggleFullscreen = () => {
    if (!chartRef.current) return
    if (!document.fullscreenElement) {
      chartRef.current.requestFullscreen()
    } else {
      document.exitFullscreen()
    }
  }

  const isUp = (stockInfo.change ?? 0) >= 0
  const [windowWidth, setWindowWidth] = useState(window.innerWidth)

  useEffect(() => {
    const handleResize = () => setWindowWidth(window.innerWidth)
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  const isMobile = windowWidth < 768

  // 计算高度
  const CHART_HEADER_H = 90 // 标题 + 均线行 + padding 占用高度
  const normalChartH = isMobile ? 300 : 420
  const volChartH = isMobile ? 80 : 110
  const mainChartH = normalChartH
  // 全屏时精确计算像素高度，避免百分比在 flex 嵌套中失效
  const fullscreenH = window.innerHeight - CHART_HEADER_H
  const fsKlineH = Math.floor(fullscreenH * 0.78)
  const fsVolH = Math.floor(fullscreenH * 0.22)

  // 准备 KLineChart 数据格式
  const chartData: KLineItem[] = klineData.map(d => ({
    date: d.date,
    open: d.open,
    close: d.close,
    high: d.high,
    low: d.low,
    volume: d.volume,
  }))

  // MA 配置
  const maConfigs = maPeriods.map(p => ({
    period: p,
    color: MA_COLORS[p] ?? '#888',
  }))

  // 策略信号标签颜色
  const signalTagColor = (sig: Signal) => {
    if (!sig.triggered) return 'default'
    if (sig.direction === 'bullish') return 'success'
    if (sig.direction === 'bearish') return 'error'
    return 'warning'
  }
  const signalIcon = (sig: Signal) => {
    if (!sig.triggered) return '○'
    if (sig.direction === 'bullish') return '✅'
    if (sig.direction === 'bearish') return '⚠️'
    return '➖'
  }
  const categoryLabel: Record<string, string> = {
    trend: '趋势', reversal: '反转', framework: '框架', pattern: '形态',
    volume_price: '量价',
  }

  // 共振标签颜色
  const resonanceColor = (共振: string) => {
    if (共振.includes('共振向上') || 共振.includes('三周期共振向上')) return 'success'
    if (共振.includes('共振向下') || 共振.includes('三周期共振向下')) return 'error'
    if (共振.includes('分歧') || 共振.includes('不明')) return 'warning'
    return 'default'
  }

  return (
    <div>
      <Button icon={<ArrowLeftOutlined />} onClick={() => navigate(-1)} style={{ marginBottom: 16 }}>
        返回
      </Button>

      <Card style={{ background: 'var(--color-bg-card)', borderRadius: 12, marginBottom: 16 }}>
        <Row gutter={[12, 12]} align="middle" wrap>
          <Col>
            <div style={{ fontSize: 14, color: 'var(--color-text-secondary)' }}>{stockInfo.code}</div>
            <div style={{ fontSize: isMobile ? 22 : 28, fontWeight: 'bold' }}>{stockInfo.name || stockInfo.code}</div>
          </Col>
          <Col>
            {stockInfo.price != null && stockInfo.price !== 0 ? (
              <>
                <div style={{ fontSize: isMobile ? 22 : 28, fontWeight: 'bold', color: isUp ? '#ea4335' : '#34a853' }}>
                  {stockInfo.price!.toFixed(2)}
                </div>
                <div style={{ color: isUp ? '#ea4335' : '#34a853', fontSize: 13 }}>
                  {isUp ? '↑' : '↓'} {Math.abs(stockInfo.change ?? 0).toFixed(2)} ({isUp ? '+' : ''}{(stockInfo.changePercent ?? 0).toFixed(2)}%)
                </div>
                <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 2 }}>
                  开盘 {stockInfo.open?.toFixed(2) ?? '--'} &nbsp; 最高 {stockInfo.high?.toFixed(2) ?? '--'} &nbsp; 最低 {stockInfo.low?.toFixed(2) ?? '--'} &nbsp; 成交量 {fmtVolume(stockInfo.volume)}
                </div>
              </>
            ) : (
              <div style={{ fontSize: isMobile ? 22 : 28, fontWeight: 'bold', color: 'var(--color-text-secondary)' }}>--</div>
            )}
          </Col>
          {(stockInfo.tags || []).map(t => (
            <Tag color={t === 'MONEY_LEADER' ? 'red' : 'green'} key={t}>
              {t === 'MONEY_LEADER' ? '资金龙头' : '强势'}
            </Tag>
          ))}
        </Row>

        {/* 多周期趋势 & 趋势描述 */}
        {multiTimeframeTrend && (
          <div style={{ marginTop: 10, padding: '8px 12px', background: 'var(--color-bg-container)', borderRadius: 8 }}>
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 4 }}>多周期趋势</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {(['daily', 'weekly', 'monthly'] as const).map(p => {
                const label = { daily: '日线', weekly: '周线', monthly: '月线' }[p]
                const t = multiTimeframeTrend[p]
                const color = t.trend === 'up' ? '#52c41a' : t.trend === 'down' ? '#ff4d4f' : '#faad14'
                return (
                  <Tag key={p} style={{ margin: 0, fontSize: 11 }}>
                    {label}: <span style={{ color, fontWeight: 600 }}>{t.trend === 'up' ? '↑' : t.trend === 'down' ? '↓' : '—'}</span>
                    <span style={{ color: 'var(--color-text-secondary)', marginLeft: 2 }}>{t.strength}</span>
                  </Tag>
                )
              })}
              <Tag color={resonanceColor(multiTimeframeTrend.共振)} style={{ margin: 0, fontSize: 11 }}>
                {multiTimeframeTrend.共振}
              </Tag>
            </div>
          </div>
        )}

        {trendDescription && (
          <div style={{ marginTop: 8, fontSize: 12, color: 'var(--color-text-secondary)', lineHeight: 1.6 }}>
            {trendDescription.split(' | ').map((part, i) => {
              const [label, ...rest] = part.replace(/^【|】$/g, '').split('】')
              return (
                <span key={i} style={{ marginRight: 12 }}>
                  <span style={{ color: '#faad14' }}>【{label}】</span>
                  <span>{rest.join('】')}</span>
                </span>
              )
            })}
          </div>
        )}

        {/* 策略信号区 */}
        {!loading && (
          <div style={{ marginTop: 16, borderTop: '1px solid var(--color-border)', paddingTop: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <ThunderboltOutlined style={{ color: '#faad14' }} />
              <span style={{ fontWeight: 600, fontSize: 14 }}>策略信号</span>
              <Spin size="small" spinning={signalsLoading} />
              {signals && (
                <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                  （{signals.summary.triggered}/{signals.summary.total} 个策略触发，"
                  {signals.summary.bullish > 0 ? `📈 看涨${signals.summary.bullish}` : ''}
                  {signals.summary.bearish > 0 ? ` 📉 看跌${signals.summary.bearish}` : ''}"）
                </span>
              )}
            </div>
            {signals && (
              <>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginBottom: 6 }}>
                  {signals.signals.map(sig => (
                    <div key={sig.strategy} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, padding: '4px 0', borderBottom: '1px solid var(--color-border)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontSize: 14 }}>{sig.triggered ? signalIcon(sig) : '⚪'}</span>
                        <Tag color={signalTagColor(sig)} style={{ marginRight: 0, fontSize: 11 }}>
                          {categoryLabel[sig.category] || sig.category}
                        </Tag>
                        <span style={{ color: sig.triggered ? 'var(--color-text)' : 'var(--color-text-secondary)' }}>
                          {sig.name}
                        </span>
                      </div>
                      <div style={{ textAlign: 'right', flex: 1 }}>
                        {sig.triggered ? (
                          <div>
                            <span style={{ color: sig.direction === 'bullish' ? '#52c41a' : sig.direction === 'bearish' ? '#ff4d4f' : '#faad14', fontWeight: 600 }}>
                              {sig.signal || sig.name}
                            </span>
                            <span style={{ color: 'var(--color-text-secondary)', fontSize: 11, marginLeft: 6 }}>强度{sig.strength}</span>
                          </div>
                        ) : (
                          <span style={{ color: 'var(--color-text-secondary)', fontSize: 11 }}>—</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </Card>

      <div
        ref={chartRef}
        style={{
          position: 'relative',
          background: 'var(--color-bg-card)',
          borderRadius: 12,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          ...(isFullscreen ? {
            borderRadius: 0,
          } : {}),
        }}
      >
        <Card
          style={{ background: 'var(--color-bg-card)', borderRadius: 0, border: 'none' }}
          styles={{ body: { padding: '12px 16px 0' } }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <span style={{ fontWeight: 'bold', fontSize: 15 }}>K线走势</span>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <Segmented
                value={period}
                onChange={(v) => setPeriod(v as string)}
                options={PERIOD_LABELS}
                size="small"
              />
              <Button
                type="text"
                icon={isFullscreen ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
                onClick={toggleFullscreen}
                title="全屏"
                size="small"
              />
            </div>
          </div>

          {/* MA toggle row */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ color: '#aaa', fontSize: 11 }}>均线</span>
              {maPeriods.map(p => (
                <Tag
                  key={p}
                  closable
                  onClose={() => setMaPeriods(prev => prev.filter(x => x !== p))}
                  style={{ margin: '2px 2px', fontSize: 11, cursor: 'pointer', background: MA_COLORS[p] ?? '#888', color: '#fff', border: 'none' }}
                >MA{p}</Tag>
              ))}
              <InputNumber
                size="small"
                placeholder="MA"
                min={2} max={250}
                onChange={v => {
                  if (v && !maPeriods.includes(v)) {
                    setMaPeriods(prev => [...prev, v].sort((a, b) => a - b))
                  }
                }}
                style={{ width: 56, fontSize: 11 }}
              />
            </div>
            <Button
              type="text"
              onClick={() => { /* zoom reset removed */ }}
              title="重置缩放"
              size="small"
              style={{ fontSize: 10, padding: '0 4px', height: 20, color: '#aaa' }}
            >
              重置缩放
            </Button>
          </div>

          <Spin spinning={loading}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
              {/* K线主图 */}
              <div style={{ flex: 1, minHeight: 0 }}>
                <KLineChart
                  ref={mainChartRef}
                  data={chartData}
                  mas={maConfigs}
                  height={isFullscreen ? fsKlineH : mainChartH}
                  darkMode={document.documentElement.getAttribute('data-theme') === 'dark'}
                  stockCode={code}
                  stockName={codeName}
                  onReady={setMainChart}
                />
              </div>
              {/* 成交量副图 */}
              <div style={{ height: isFullscreen ? fsVolH : volChartH, flexShrink: 0 }}>
                <VolumeChart
                  data={chartData}
                  height={isFullscreen ? fsVolH : volChartH}
                   darkMode={document.documentElement.getAttribute('data-theme') === 'dark'}
                   mainChart={mainChart}
                />
              </div>
            </div>
          </Spin>
        </Card>
      </div>
    </div>
  )
}