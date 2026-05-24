/**
 * TradingView Lightweight Charts K线组件 (精简版)
 * 支持：MA叠加、缩放、Crosshair、悬停 OHLCV Tooltip
 */
import { useEffect, useRef, useMemo, forwardRef, useImperativeHandle } from 'react'
import {
  createChart, ColorType, IChartApi, ISeriesApi,
  CandlestickData, LineData, Time, CandlestickSeries, LineSeries,
  CrosshairMode, createSeriesMarkers, ISeriesMarkersPluginApi,
} from 'lightweight-charts'
import { fmtVolume } from '../utils/format'

interface KLineItem {
  date: string
  open: number
  close: number
  high: number
  low: number
  volume?: number
}

interface KLineMarker {
  time: string
  position: 'aboveBar' | 'belowBar'
  color: string
  shape: 'arrowUp' | 'arrowDown'
  text: string
}

interface MAConfig {
  period: number
  color: string
}

interface KLineChartProps {
  data: KLineItem[]
  mas?: MAConfig[]
  height?: number | string
  darkMode?: boolean
  stockCode?: string
  stockName?: string
  onReady?: (chart: IChartApi) => void
  markers?: KLineMarker[]
}

export interface KLineChartHandle {
  chart: IChartApi | null
}

function parseTime(dateStr: string): Time {
  return dateStr as Time
}

const defaultMAs = [
  { period: 5, color: '#e74c3c' },
  { period: 10, color: '#f39c12' },
  { period: 20, color: '#3498db' },
]

// 格式化日期：2023-10-27 (周五)
const formatFullDate = (dateStr: string) => {
  const date = new Date(dateStr)
  if (isNaN(date.getTime())) return dateStr
  const weekday = ['日', '一', '二', '三', '四', '五', '六'][date.getDay()]
  return `${dateStr} (周${weekday})`
}

const KLineChart = forwardRef<KLineChartHandle, KLineChartProps>(function KLineChart(
  { data, mas, height = 400, darkMode = false, stockCode, stockName, onReady, markers },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const maSeriesMap = useRef<Map<number, ISeriesApi<'Line'>>>(new Map())
  const tooltipRef = useRef<HTMLDivElement>(null)
  const dataMapRef = useRef<Map<string, KLineItem>>(new Map())
  const ttRefs = useRef<Record<string, HTMLSpanElement | HTMLDivElement | null>>({})
  const heightRef = useRef(height)
  const markersRef = useRef<KLineMarker[]>(markers ?? [])
  markersRef.current = markers ?? []
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null)

  const dataRef = useRef<KLineItem[]>(data)
  dataRef.current = data
  heightRef.current = height

  // 同步维护 Map，提升 Tooltip 查询效率
  const _dataMap = new Map<string, KLineItem>()
  for (const d of data) _dataMap.set(d.date, d)
  dataMapRef.current = _dataMap

  useImperativeHandle(ref, () => ({ chart: chartRef.current }))

  const isDark = darkMode ?? document.documentElement.getAttribute('data-theme') === 'dark'
  const bgColor = isDark ? '#1a1a2e' : '#ffffff'
  const textColor = isDark ? '#a0a0a0' : '#5f5f5f'
  const gridColor = isDark ? '#2d2d3a' : '#e8e8e8'

  const chartData: CandlestickData[] = useMemo(() =>
    data.map(d => ({ time: parseTime(d.date), open: d.open, high: d.high, low: d.low, close: d.close })),
    [data]
  )

  const maDataMap = useMemo(() => {
    const result = new Map<number, LineData[]>()
    for (const ma of (mas ?? defaultMAs)) {
      const closes = data.map(d => d.close)
      const pts: LineData[] = []
      for (let i = ma.period - 1; i < data.length; i++) {
        const slice = closes.slice(i - ma.period + 1, i + 1)
        pts.push({ time: parseTime(data[i].date), value: slice.reduce((a, b) => a + b, 0) / ma.period })
      }
      result.set(ma.period, pts)
    }
    return result
  }, [data, mas])

  useEffect(() => {
    if (!containerRef.current) return

    const initWidth = containerRef.current.clientWidth
    const initHeight = containerRef.current.clientHeight || (typeof heightRef.current === 'number' ? heightRef.current : 400)

    const chart = createChart(containerRef.current, {
      layout: { background: { type: ColorType.Solid, color: bgColor }, textColor },
      grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#555', labelBackgroundColor: '#222' },
        horzLine: { color: '#555', labelBackgroundColor: '#222' },
      },
      rightPriceScale: { borderColor: gridColor },
      localization: { locale: 'zh-CN', dateFormat: 'yyyy-MM-dd' },
      timeScale: {
        borderColor: gridColor,
        timeVisible: false,
        rightOffset: 5,
        tickMarkFormatter: (time: any) => {
          const date = new Date(time)
          const now = new Date()
          if (date.getFullYear() === now.getFullYear()) {
            return `${date.getMonth() + 1}/${date.getDate()}`
          }
          return `${date.getFullYear()}/${date.getMonth() + 1}`
        },
      },
      handleScale: { mouseWheel: true, pinch: true },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      width: initWidth,
      height: initHeight,
    })

    // A 股配色：红涨绿跌
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#ef5350', downColor: '#26a69a',
      borderUpColor: '#ef5350', borderDownColor: '#26a69a',
      wickUpColor: '#ef5350', wickDownColor: '#26a69a',
    })
    candleSeries.setData(chartData)
    markersPluginRef.current = createSeriesMarkers(candleSeries)

    for (const ma of (mas ?? defaultMAs)) {
      const pts = maDataMap.get(ma.period) ?? []
      const s = chart.addSeries(LineSeries, {
        color: ma.color, lineWidth: 1,
        priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
      })
      s.setData(pts)
      maSeriesMap.current.set(ma.period, s)
    }

    chartRef.current = chart
    candleRef.current = candleSeries

    if (onReady) onReady(chart)

    // 缓存 Tooltip DOM 引用以优化性能
    const el = tooltipRef.current
    if (el) {
      ttRefs.current = {
        'tt-change': el.querySelector('#tt-change'),
        'tt-date': el.querySelector('#tt-date'),
        'tt-open': el.querySelector('#tt-open'),
        'tt-close': el.querySelector('#tt-close'),
        'tt-high': el.querySelector('#tt-high'),
        'tt-low': el.querySelector('#tt-low'),
        'tt-vol': el.querySelector('#tt-vol'),
        'tt-divider-top': el.querySelector('#tt-divider-top'),
        'tt-divider-bot': el.querySelector('#tt-divider-bot'),
      }
    }

    chart.subscribeCrosshairMove(param => {
      const hasPoint = param.time && param.point

      if (hasPoint && tooltipRef.current) {
        const item = dataMapRef.current.get(String(param.time)) ?? null
        const rect = containerRef.current!.getBoundingClientRect()
        let tx = param.point!.x + 16
        let ty = param.point!.y + 16
        if (tx + 200 > rect.width) tx = param.point!.x - 210
        if (ty + 160 > rect.height) ty = param.point!.y - 170

        const el = tooltipRef.current
        el.style.display = 'block'
        el.style.left = `${Math.max(4, tx)}px`
        el.style.top = `${Math.max(4, ty)}px`
        el.style.background = isDark ? 'rgba(30,30,46,0.95)' : 'rgba(255,255,255,0.95)'
        el.style.border = `1px solid ${isDark ? '#444' : '#ddd'}`
        el.style.color = textColor

        if (item) {
          const change = item.close - item.open
          const changePct = (change / item.open) * 100
          const isUp = item.close >= item.open
          const color = isUp ? '#ef5350' : '#26a69a'
          
          ttRefs.current['tt-change']!.textContent = `${isUp ? '+' : ''}${change.toFixed(2)} (${isUp ? '+' : ''}${changePct.toFixed(2)}%)`
          ttRefs.current['tt-change']!.style.color = color
          if (ttRefs.current['tt-name']) ttRefs.current['tt-name'].textContent = stockName ?? stockCode ?? ''
          ttRefs.current['tt-date']!.textContent = formatFullDate(item.date)
          const isMonday = new Date(item.date).getDay() === 1
          ttRefs.current['tt-date']!.style.color = isMonday ? '#f39c12' : textColor
          ttRefs.current['tt-open']!.textContent = item.open.toFixed(2)
          ttRefs.current['tt-close']!.textContent = item.close.toFixed(2)
          ttRefs.current['tt-close']!.style.color = color
          ttRefs.current['tt-high']!.textContent = item.high.toFixed(2)
          ttRefs.current['tt-low']!.textContent = item.low.toFixed(2)
          ttRefs.current['tt-vol']!.textContent = item.volume != null ? fmtVolume(item.volume) : '-'
        }
      } else if (tooltipRef.current) {
        tooltipRef.current.style.display = 'none'
      }
    })

    const ro = new ResizeObserver(entries => {
      if (!entries[0] || !chartRef.current) return
      const { width, height: newHeight } = entries[0].contentRect
      chartRef.current.applyOptions({ width, height: newHeight })
    })
    ro.observe(containerRef.current)

    return () => {
      ro.disconnect()
      chart.remove()
      chartRef.current = null
    }
  }, [bgColor, gridColor, isDark])

  // 数据更新
  useEffect(() => {
    if (!candleRef.current || chartData.length === 0) return
    candleRef.current.setData(chartData)
    for (const ma of (mas ?? defaultMAs)) {
      maSeriesMap.current.get(ma.period)?.setData(maDataMap.get(ma.period) ?? [])
    }
    // 设置标记（B/S 买卖点）
    const mks = markersRef.current
    if (mks.length > 0 && markersPluginRef.current) {
      markersPluginRef.current.setMarkers(
        mks.map(m => ({
          time: m.time as Time,
          position: m.position,
          color: m.color,
          shape: m.shape,
          text: m.text,
        }))
      )
    }
  }, [chartData, maDataMap, mas])

  const containerHeight = typeof height === 'number' ? `${height}px` : (height || '400px')

  return (
    <div ref={containerRef} style={{ width: '100%', height: containerHeight, position: 'relative', borderRadius: 8, overflow: 'hidden', background: bgColor }}>
      {/* Tooltip 容器 */}
      <div
        ref={tooltipRef}
        style={{
          display: 'none', position: 'absolute', zIndex: 20, pointerEvents: 'none',
          padding: '10px 14px', borderRadius: 8, fontSize: 12, lineHeight: 1.6,
          boxShadow: '0 8px 24px rgba(0,0,0,0.15)', minWidth: 160
        }}
      >
        {stockName && (
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, fontWeight: 700, color: '#5b8def' }}>
            <span style={{ color: '#999' }}>股票</span>
            <span id="tt-name" />
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
          <span style={{ color: '#999' }}>涨跌</span>
          <span id="tt-change" style={{ fontWeight: 700 }} />
        </div>
        <div id="tt-divider-top" style={{ borderTop: '1px solid #444', margin: '4px 0', paddingTop: 4, display: 'flex', justifyContent: 'space-between' }}>
          <span style={{ color: '#999' }}>日期</span>
          <span id="tt-date" style={{ fontWeight: 600 }} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span style={{ color: '#999' }}>开/收</span>
          <span><span id="tt-open" /> / <span id="tt-close" /></span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span style={{ color: '#999' }}>高/低</span>
          <span><span id="tt-high" style={{ color: '#ff5252' }} /> / <span id="tt-low" style={{ color: '#26a69a' }} /></span>
        </div>
        <div id="tt-divider-bot" style={{ borderTop: '1px solid #444', margin: '4px 0', paddingTop: 4, display: 'flex', justifyContent: 'space-between' }}>
          <span style={{ color: '#999' }}>成交量</span>
          <span id="tt-vol" style={{ fontWeight: 600 }} />
        </div>
      </div>
    </div>
  )
})

export default KLineChart
