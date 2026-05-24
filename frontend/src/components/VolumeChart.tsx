/**
 * 成交量副图组件（使用 lightweight-charts 直方图）
 * 缩放被禁用，自动同步主图（KLineChart）的 visibleLogicalRange
 */
import { useEffect, useRef } from 'react'
import {
  createChart, ColorType, IChartApi, ISeriesApi,
  HistogramData, Time, HistogramSeries,
} from 'lightweight-charts'

interface KLineItem {
  date: string
  open: number
  close: number
  high: number
  low: number
  volume?: number
}

interface VolumeChartProps {
  data: KLineItem[]
  height: number | string
  darkMode?: boolean
  mainChart: IChartApi | null
}

function parseTime(dateStr: string): Time {
  return dateStr as Time
}

export default function VolumeChart({ data, height, darkMode = false, mainChart }: VolumeChartProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const seriesRef = useRef<ISeriesApi<'Histogram'> | null>(null)

  const isDark = darkMode ?? document.documentElement.getAttribute('data-theme') === 'dark'
  const bgColor = isDark ? '#1a1a2e' : '#ffffff'
  const textColor = isDark ? '#a0a0a0' : '#5f5f5f'
  const gridColor = isDark ? '#2d2d3a' : '#e8e8e8'

  const volumeData: HistogramData[] = data.map(d => {
    const isUp = d.close >= d.open
    return {
      time: parseTime(d.date),
      value: d.volume ?? 0,
      color: isUp ? 'rgba(52, 168, 83, 0.6)' : 'rgba(234, 67, 53, 0.6)',
    }
  })

  useEffect(() => {
    if (!containerRef.current) return

    // 动态计算高度
    const getHeight = () => {
      if (typeof height === 'number') return height
      if (typeof height === 'string' && height.endsWith('%')) {
        const parent = containerRef.current!.parentElement
        if (parent && parent.clientHeight > 0) {
          return parent.clientHeight
        }
        const percent = parseFloat(height) / 100
        return Math.floor(window.innerHeight * percent)
      }
      return containerRef.current!.clientHeight || 80
    }

    const chart = createChart(containerRef.current, {
      layout: { background: { type: ColorType.Solid, color: bgColor }, textColor },
      grid: {
        vertLines: { visible: false },
        horzLines: { color: gridColor },
      },
      rightPriceScale: { borderColor: gridColor },
      timeScale: {
        borderColor: gridColor,
        timeVisible: false,
        visible: false,
        lockVisibleTimeRangeOnResize: false,
      },
      // 成交量禁止独立缩放/滚动
      handleScroll: {
        mouseWheel: false,
        pressedMouseMove: false,
        horzTouchDrag: false,
        vertTouchDrag: false,
      },
      handleScale: {
        axisPressedMouseMove: false,
        mouseWheel: false,
        pinch: false,
      },
      height: getHeight(),
      width: containerRef.current!.clientWidth || 800,
      crosshair: {
        mode: 1,
        vertLine: { color: '#555', labelBackgroundColor: '#222' },
        horzLine: { color: '#555', labelBackgroundColor: '#222' },
      },
    })

    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'right',
    })
    volSeries.setData(volumeData)

    chartRef.current = chart
    seriesRef.current = volSeries

    const observer = new ResizeObserver(entries => {
      if (entries[0]) {
        const { width } = entries[0].contentRect
        chart.applyOptions({ width })
        if (containerRef.current && containerRef.current.clientHeight > 0) {
          chart.applyOptions({ height: containerRef.current.clientHeight })
        }
      }
    })
    observer.observe(containerRef.current)

    // 订阅主图缩放/滚动，同步副图视角
    if (mainChart) {
      const handler = (range: any) => {
        if (range && chartRef.current) {
          chartRef.current.timeScale().setVisibleLogicalRange(range)
        }
      }
      mainChart.timeScale().subscribeVisibleLogicalRangeChange(handler)
      return () => {
        observer.disconnect()
        mainChart.timeScale().unsubscribeVisibleLogicalRangeChange(handler)
        chart.remove()
        chartRef.current = null
      }
    }

    return () => {
      observer.disconnect()
      chart.remove()
      chartRef.current = null
    }
  }, [bgColor, textColor, gridColor, height, mainChart]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!seriesRef.current || volumeData.length === 0) return
    seriesRef.current.setData(volumeData)
    chartRef.current?.timeScale().fitContent()
  }, [volumeData])

  return <div ref={containerRef} style={{ width: '100%', height }} />
}
