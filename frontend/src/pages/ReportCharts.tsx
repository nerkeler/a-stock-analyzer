import { useState, useEffect, useRef } from 'react'
import { Spin } from 'antd'
import ReactECharts from 'echarts-for-react'
import KLineChart from '../components/KLineChart'
import { reportApi, indexApi } from '../services/api'
import type { KLineData } from '../types'

interface ChartRecord {
  trade_date: string
  report_type: 'MIDDAY' | 'CLOSE'
  up_count: number
  down_count: number
  limit_up: number
  limit_down: number
  avg_change_pct: number
}

const Card = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div style={{
    background: 'var(--color-bg-card)',
    borderRadius: 12,
    padding: '14px 16px',
    border: '1px solid var(--color-border)',
  }}>
    <h3 style={{
      fontSize: 13,
      fontWeight: 600,
      color: 'var(--color-text)',
      marginBottom: 12,
      paddingLeft: 8,
      borderLeft: '3px solid var(--color-primary)',
    }}>
      {title}
    </h3>
    {children}
  </div>
)

function makeOption(
  dates: string[],
  series: { name: string; data: number[]; color: string; isArea?: boolean }[],
  yAxisName: string,
  isDark: boolean,
  tooltipFormatter?: (params: any) => string,
) {
  const textColor = isDark ? '#cccccc' : '#333333'
  const gridColor = isDark ? '#2d3748' : '#e0e0e0'
  const zeroLineColor = isDark ? '#555' : '#ccc'

  const tooltip: any = {
    trigger: 'axis',
    axisPointer: { type: 'cross' },
    backgroundColor: isDark ? '#1e1e1e' : '#fff',
    textStyle: { color: textColor },
  }
  if (tooltipFormatter) tooltip.formatter = tooltipFormatter

  return {
    backgroundColor: 'transparent',
    tooltip,
    legend: {
      data: series.map(s => s.name),
      top: 0,
      textStyle: { color: textColor, fontSize: 11 },
    },
    grid: { left: 50, right: 16, top: 36, bottom: 40, containLabel: false },
    xAxis: {
      type: 'category',
      data: dates,
      axisLabel: { color: textColor, fontSize: 11, rotate: 30 },
      axisLine: { lineStyle: { color: gridColor } },
      axisTick: { show: false },
      splitLine: { show: false },
    },
    yAxis: {
      type: 'value',
      name: yAxisName,
      nameTextStyle: { color: textColor, fontSize: 10 },
      axisLabel: { color: textColor },
      axisLine: { show: false },
      splitLine: { lineStyle: { color: gridColor } },
    },
    series: series.map(s => ({
      name: s.name,
      type: 'line',
      data: s.data,
      lineStyle: { color: s.color, width: 2 },
      itemStyle: { color: s.color },
      symbol: 'circle',
      symbolSize: 5,
      areaStyle: s.isArea ? { color: s.color, opacity: 0.1 } : undefined,
      markLine: {
        silent: true,
        symbol: 'none',
        data: [{ yAxis: 0, lineStyle: { color: zeroLineColor, type: 'dashed', width: 1 } }],
      },
    })),
  }
}

export default function ReportCharts() {
  const [data, setData] = useState<ChartRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [klineData, setKlineData] = useState<KLineData[]>([])
  const [klineLoading, setKlineLoading] = useState(true)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    reportApi.getChartData()
      .then((res: ChartRecord[]) => setData(res || []))
      .catch(() => setData([]))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    indexApi.getIndexKLine('sh000001', 'daily')
      .then((res: KLineData[]) => setKlineData(res || []))
      .catch(() => setKlineData([]))
      .finally(() => setKlineLoading(false))
  }, [])

  const isDark = document.documentElement.getAttribute('data-theme') === 'dark'
  const upColor = '#ea4335'
  const downColorLight = '#81c784'    // 午盘下跌
  const downColorDark = '#2e7d32'     // 收盘下跌
  const middayColor = '#f39c12'
  const closeColor = '#1a73e8'
  const middayColorLU = '#e67e22'      // 午盘涨停（深橙）
  const closeColorLU = '#c0392b'       // 收盘涨停（深红）

  // 日期去重，保持插入顺序，限制最近30条
  const allDates = [...new Set(data.map(d => d.trade_date))].sort()
  const dates = allDates.slice(-30)

  // Layer 1: 大盘走势 — 午盘 + 收盘均幅
  const middayAvg = dates.map(d => {
    const r = data.find(x => x.trade_date === d && x.report_type === 'MIDDAY')
    return r ? r.avg_change_pct : null
  })
  const closeAvg = dates.map(d => {
    const r = data.find(x => x.trade_date === d && x.report_type === 'CLOSE')
    return r ? r.avg_change_pct : null
  })

  const layer1Option = makeOption(
    dates,
    [
      { name: '午盘均幅', data: middayAvg as number[], color: middayColor, isArea: false },
      { name: '收盘均幅', data: closeAvg as number[], color: closeColor, isArea: false },
    ],
    '均幅%',
    isDark,
    (params: any) => {
      let res = `${params[0].axisValue}<br/>`
      params.forEach((p: any) => {
        if (p.value === null) return
        res += `${p.marker} ${p.seriesName}: <b>${p.value > 0 ? '+' : ''}${p.value.toFixed(2)}%</b><br/>`
      })
      return res
    },
  )

  // Layer 2A: 上涨/下跌家数
  const middayUp = dates.map(d => { const r = data.find(x => x.trade_date === d && x.report_type === 'MIDDAY'); return r ? r.up_count : null })
  const middayDn = dates.map(d => { const r = data.find(x => x.trade_date === d && x.report_type === 'MIDDAY'); return r ? r.down_count : null })
  const closeUp = dates.map(d => { const r = data.find(x => x.trade_date === d && x.report_type === 'CLOSE'); return r ? r.up_count : null })
  const closeDn = dates.map(d => { const r = data.find(x => x.trade_date === d && x.report_type === 'CLOSE'); return r ? r.down_count : null })

  const layer2aOption = makeOption(
    dates,
    [
      { name: '午盘上涨', data: middayUp as number[], color: middayColor },
      { name: '午盘下跌', data: middayDn as number[], color: downColorLight },
      { name: '收盘上涨', data: closeUp as number[], color: upColor },
      { name: '收盘下跌', data: closeDn as number[], color: downColorDark },
    ],
    '家数',
    isDark,
  )

  // Layer 2B: 涨停/跌停
  const middayLU = dates.map(d => { const r = data.find(x => x.trade_date === d && x.report_type === 'MIDDAY'); return r ? r.limit_up : null })
  const middayLD = dates.map(d => { const r = data.find(x => x.trade_date === d && x.report_type === 'MIDDAY'); return r ? r.limit_down : null })
  const closeLU = dates.map(d => { const r = data.find(x => x.trade_date === d && x.report_type === 'CLOSE'); return r ? r.limit_up : null })
  const closeLD = dates.map(d => { const r = data.find(x => x.trade_date === d && x.report_type === 'CLOSE'); return r ? r.limit_down : null })

  const layer2bOption = makeOption(
    dates,
    [
      { name: '午盘涨停', data: middayLU as number[], color: middayColorLU },
      { name: '午盘跌停', data: middayLD as number[], color: downColorLight },
      { name: '收盘涨停', data: closeLU as number[], color: closeColorLU },
      { name: '收盘跌停', data: closeLD as number[], color: downColorDark },
    ],
    '家数',
    isDark,
  )

  return (
    <div ref={containerRef} style={{ padding: 16 }}>
      <h2 style={{ fontSize: 20, fontWeight: 'bold', marginBottom: 16 }}>📊 市场情绪图表</h2>

      {/* ========== 上证指数 K线 ========== */}
      <div style={{
        background: 'var(--color-bg-card)',
        borderRadius: 12,
        padding: '14px 16px',
        border: '1px solid var(--color-border)',
        marginBottom: 14,
      }}>
        <h3 style={{
          fontSize: 13,
          fontWeight: 600,
          color: 'var(--color-text)',
          marginBottom: 12,
          paddingLeft: 8,
          borderLeft: '3px solid var(--color-primary)',
        }}>
          📈 上证指数 K线
        </h3>
        <Spin spinning={klineLoading}>
          {klineData.length > 0 ? (
            <KLineChart data={klineData} height={320} stockName="上证指数" stockCode="sh000001" />
          ) : !klineLoading ? (
            <div style={{ textAlign: 'center', color: 'var(--color-text-secondary)', padding: 40 }}>
              暂无K线数据
            </div>
          ) : null}
        </Spin>
      </div>

      <Spin spinning={loading}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* ========== 第一层 ========== */}
          <Card title="📈 大盘走势（均幅%）">
            <ReactECharts
              option={layer1Option}
              style={{ height: 240 }}
              opts={{ devicePixelRatio: window.devicePixelRatio }}
            />
          </Card>

          {/* ========== 第二层 ========== */}
          <Card title="📊 上涨 / 下跌家数">
            <ReactECharts
              option={layer2aOption}
              style={{ height: 220 }}
              opts={{ devicePixelRatio: window.devicePixelRatio }}
            />
          </Card>

          {/* ========== 第三层 ========== */}
          <Card title="💥 涨停 / 跌停家数">
            <ReactECharts
              option={layer2bOption}
              style={{ height: 220 }}
              opts={{ devicePixelRatio: window.devicePixelRatio }}
            />
          </Card>

          {data.length === 0 && !loading && (
            <div style={{ textAlign: 'center', color: 'var(--color-text-secondary)', padding: 40 }}>
              暂无数据
            </div>
          )}
        </div>
      </Spin>
    </div>
  )
}
