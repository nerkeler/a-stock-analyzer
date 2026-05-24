import { useState, useEffect, useRef } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { Card, Button, Segmented, Spin, Tag, InputNumber } from 'antd'
import { ArrowLeftOutlined, FullscreenOutlined, FullscreenExitOutlined } from '@ant-design/icons'
import KLineChart, { KLineChartHandle } from '../components/KLineChart'
import type { IChartApi } from 'lightweight-charts'
import VolumeChart from '../components/VolumeChart'
import type { IndexData } from '../types'
import { indexApi } from '../services/api'
import type { KLineData } from '../types'

const PERIOD_LABELS = ['日线', '周线', '月线']
const PERIOD_MAP: Record<string, string> = { '日线': 'daily', '周线': 'weekly', '月线': 'monthly' }

const MA_COLORS: Record<number, string> = {
  5: '#e74c3c', 10: '#f39c12', 20: '#3498db',
  30: '#9b59b6', 60: '#1abc9c', 120: '#e67e22',
  250: '#ff6b6b',
}

export default function IndexDetail() {
  const { code } = useParams<{ code: string }>()
  const navigate = useNavigate()
  const [period, setPeriod] = useState('日线')
  const [klineData, setKlineData] = useState<KLineData[]>([])
  const [maPeriods, setMaPeriods] = useState<number[]>([5, 10, 20, 250])
  const [indexInfo, setIndexInfo] = useState<IndexData | null>(null)
  const [loading, setLoading] = useState(true)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [mainChart, setMainChart] = useState<IChartApi | null>(null)
  const chartRef = useRef<HTMLDivElement>(null)
  const mainChartRef = useRef<KLineChartHandle>(null)

  const isMobile = window.innerWidth < 768
  const normalChartH = isMobile ? 300 : 420
  const volChartH = isMobile ? 80 : 110
  const mainChartH = normalChartH

  useEffect(() => {
    indexApi.getIndices().then((indices: any[]) => {
      const info = indices.find((i: any) => i.code === code)
      if (info) setIndexInfo(info)
    })
  }, [code])

  useEffect(() => {
    const apiPeriod = PERIOD_MAP[period] ?? 'daily'
    setLoading(true)
    indexApi.getIndexKLine(code || 'sh000001', apiPeriod).then((res: any[]) => {
      if (!res || res.length === 0) {
        setKlineData([])
      } else {
        setKlineData(res)
      }
      setLoading(false)
    }).catch(() => {
      setKlineData([])
      setLoading(false)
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
      chartRef.current.requestFullscreen().catch(() => {
        setIsFullscreen(true)
        setTimeout(() => window.dispatchEvent(new Event('resize')), 60)
      })
    } else {
      document.exitFullscreen()
    }
  }

  const chartData: KLineData[] = klineData.map(d => ({
    date: d.date,
    open: d.open,
    close: d.close,
    high: d.high,
    low: d.low,
    volume: d.volume ?? 0,
  }))

  const maConfigs = maPeriods.map(p => ({
    period: p,
    color: MA_COLORS[p] ?? '#888',
  }))

  const isUp = (indexInfo?.change ?? 0) >= 0

  return (
    <div>
      <Button icon={<ArrowLeftOutlined />} onClick={() => navigate('/')} style={{ marginBottom: 16 }}>
        返回
      </Button>

      {indexInfo && (
        <Card style={{ background: 'var(--color-bg-card)', borderRadius: 12, marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 16 }}>
            <span style={{ fontSize: 14, color: 'var(--color-text-secondary)' }}>{indexInfo.name}</span>
            <span style={{ fontSize: 32, fontWeight: 'bold', color: isUp ? '#ea4335' : '#34a853' }}>
              {indexInfo.price.toFixed(2)}
            </span>
            <span style={{ fontSize: 16, color: isUp ? '#ea4335' : '#34a853', fontWeight: 500 }}>
              {isUp ? '↑' : '↓'} {Math.abs(indexInfo.change).toFixed(2)} ({isUp ? '+' : ''}{indexInfo.changePercent.toFixed(2)}%)
            </span>
          </div>
        </Card>
      )}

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
            <span style={{ fontWeight: 'bold', fontSize: 15 }}>指数走势</span>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <Segmented
                value={period}
                onChange={(v) => setPeriod(v as string)}
                options={PERIOD_LABELS}
                size="small"
              />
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
              <Button
                type="text"
                icon={isFullscreen ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
                onClick={toggleFullscreen}
                title="全屏"
                size="small"
              />
            </div>
          </div>

          <Spin spinning={loading}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
              {/* K线主图 */}
              <div style={{ flex: 1, minHeight: 0 }}>
                <KLineChart
                  ref={mainChartRef}
                  data={chartData}
                  mas={maConfigs}
                  height={isFullscreen ? Math.floor((window.innerHeight - 90) * 0.78) : mainChartH}
                  darkMode={document.documentElement.getAttribute('data-theme') === 'dark'}
                  onReady={setMainChart}
                />
              </div>
              {/* 成交量副图 */}
              {mainChart && (
              <div style={{ height: isFullscreen ? Math.floor((window.innerHeight - 90) * 0.22) : volChartH, flexShrink: 0 }}>
                <VolumeChart
                  data={chartData}
                  height={isFullscreen ? Math.floor((window.innerHeight - 90) * 0.22) : volChartH}
                  darkMode={document.documentElement.getAttribute('data-theme') === 'dark'}
                  mainChart={mainChart}
                />
              </div>
              )}
            </div>
          </Spin>
        </Card>
      </div>
    </div>
  )
}
