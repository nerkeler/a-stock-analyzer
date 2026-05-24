import { useState, useEffect } from 'react'
import { Card, Spin, Pagination, Button } from 'antd'
import EmptyState from '../components/EmptyState'
import { ReloadOutlined } from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import dayjs from 'dayjs'
import { dailyApi } from '../services/api'

interface RawDailyReport {
  trade_date: string
  report_type: 'MIDDAY' | 'CLOSE'
  report_time: string
  market_sentiment?: number
  avg_change_pct: number
  up_count: number
  down_count: number
  total_stocks?: number
  limit_up: number
  limit_down: number
}

interface DailyReport {
  date: string
  reportType: 'MIDDAY' | 'CLOSE'
  reportTime: string
  marketSentiment: number
  avgChangePct: number
  upCount: number
  downCount: number
  totalStocks: number
  limitUp: number
  limitDown: number
}

function mapReport(r: RawDailyReport): DailyReport {
  return {
    date: r.trade_date,
    reportType: r.report_type,
    reportTime: r.report_time,
    marketSentiment: r.market_sentiment ?? 5,
    avgChangePct: r.avg_change_pct,
    upCount: r.up_count,
    downCount: r.down_count,
    totalStocks: r.total_stocks ?? (r.up_count + r.down_count),
    limitUp: r.limit_up,
    limitDown: r.limit_down,
  }
}

interface DateRow {
  date: string
  midday?: DailyReport
  close?: DailyReport
}

function sentimentLabel(val: number) {
  if (!val) return { text: '--', color: 'var(--color-text-secondary)' }
  if (val >= 9) return { text: '🔥 贪婪', color: '#d93025' }
  if (val >= 7) return { text: '☀️ 偏暖', color: '#e37400' }
  if (val >= 5) return { text: '🌤 中性', color: '#f59e0b' }
  if (val >= 3) return { text: '☁️ 偏冷', color: '#34a853' }
  return { text: '🌧 恐惧', color: '#1a7a3a' }
}

function ReportCard({ report, onClick }: { report: DailyReport; onClick: () => void }) {
  const isMidday = report.reportType === 'MIDDAY'
  const sent = sentimentLabel(report.marketSentiment)
  const upColor = 'var(--color-danger)'
  const downColor = 'var(--color-success)'
  const avgColor = report.avgChangePct > 0 ? upColor : report.avgChangePct < 0 ? downColor : 'var(--color-text-secondary)'
  const middayBorder = isMidday ? 'var(--color-warning)' : 'var(--color-success)'
  const middayBg = isMidday ? 'rgba(251,188,4,0.06)' : 'rgba(52,168,83,0.06)'
  const middayText = isMidday ? 'var(--color-warning)' : 'var(--color-success)'

  return (
    <div
      onClick={onClick}
      style={{
        borderRadius: 8,
        border: `1px solid ${middayBorder}`,
        background: middayBg,
        cursor: 'pointer',
        transition: 'all 0.2s',
        minWidth: 0,
        overflow: 'hidden',
        // 强制高度一致
        minHeight: 120,
        display: 'flex',
        flexDirection: 'column',
      }}
      onMouseEnter={e => { (e.currentTarget as HTMLElement).style.borderColor = isMidday ? '#e67e22' : '#1a8a3e' }}
      onMouseLeave={e => { (e.currentTarget as HTMLElement).style.borderColor = middayBorder }}
    >
      {/* Header */}
      <div style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        padding: '8px 12px 6px',
        borderBottom: `1px solid ${isMidday ? 'rgba(251,188,4,0.2)' : 'rgba(52,168,83,0.2)'}`,
      }}>
        <span style={{ fontWeight: 'bold', fontSize: 13, color: middayText }}>
          {isMidday ? '🌤 午盘' : '🌙 收盘'}
        </span>
        <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{report.reportTime}</span>
      </div>

      {/* Stats: 两行(移动端) / 一行(PC) */}
      <style>{`
        @media (max-width: 480px) {
          .stat-row-mob { flex-wrap: wrap !important; }
          .stat-cell-mob { min-width: 50% !important; flex: none !important; width: 50% !important; }
          .stat-row-mob .stat-cell:nth-child(2) { border-right: none !important; }
          .stat-row-mob .stat-cell:nth-child(3) { border-top: 1px solid var(--color-border); }
          .stat-row-mob .stat-cell:nth-child(4) { border-top: 1px solid var(--color-border); }
        }
      `}</style>
      <div className="stat-row-mob" style={{ display: 'flex', gap: 0, padding: '5px 6px' }}>
        <div className="stat-cell stat-cell-mob" style={{ flex: 1, textAlign: 'center', borderRight: '1px solid var(--color-border)' }}>
          <div style={{ fontSize: 14, fontWeight: 'bold', color: upColor, lineHeight: 1.2 }}>↑{report.upCount ?? 0}</div>
          <div style={{ fontSize: 10, color: 'var(--color-text-secondary)', marginTop: 1 }}>上涨</div>
        </div>
        <div className="stat-cell stat-cell-mob" style={{ flex: 1, textAlign: 'center', borderRight: '1px solid var(--color-border)' }}>
          <div style={{ fontSize: 14, fontWeight: 'bold', color: downColor, lineHeight: 1.2 }}>↓{report.downCount ?? 0}</div>
          <div style={{ fontSize: 10, color: 'var(--color-text-secondary)', marginTop: 1 }}>下跌</div>
        </div>
        <div className="stat-cell stat-cell-mob" style={{ flex: 1, textAlign: 'center', borderRight: '1px solid var(--color-border)' }}>
          <div style={{ fontSize: 14, fontWeight: 'bold', color: upColor, lineHeight: 1.2 }}>{report.limitUp ?? 0}</div>
          <div style={{ fontSize: 10, color: 'var(--color-text-secondary)', marginTop: 1 }}>涨停</div>
        </div>
        <div className="stat-cell stat-cell-mob" style={{ flex: 1, textAlign: 'center' }}>
          <div style={{ fontSize: 14, fontWeight: 'bold', color: downColor, lineHeight: 1.2 }}>{report.limitDown ?? 0}</div>
          <div style={{ fontSize: 10, color: 'var(--color-text-secondary)', marginTop: 1 }}>跌停</div>
        </div>
      </div>

      {/* 均幅 + 情绪 row */}
      <div style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        padding: '6px 12px 8px',
        borderTop: `1px solid ${isMidday ? 'rgba(251,188,4,0.15)' : 'rgba(52,168,83,0.15)'}`,
        whiteSpace: 'nowrap',
      }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 4 }}>
          <span style={{ fontSize: 15, fontWeight: 'bold', color: avgColor }}>
            {report.avgChangePct !== 0 ? (report.avgChangePct > 0 ? '+' : '') + report.avgChangePct.toFixed(2) + '%' : '—'}
          </span>
          <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>均幅</span>
        </div>
        <span style={{ fontSize: 12, fontWeight: 700, color: sent.color }}>{sent.text}</span>
      </div>
    </div>
  )
}

export default function DailyList() {
  const [data, setData] = useState<DailyReport[]>([])
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)
  const [pageSize] = useState(14)
  const [total, setTotal] = useState(0)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const navigate = useNavigate()

  const loadData = (p: number, isRefresh = false) => {
    if (isRefresh) setIsRefreshing(true)
    else setLoading(true)
    dailyApi.getList(p, pageSize).then((res: any) => {
      const list: RawDailyReport[] = Array.isArray(res?.data) ? res.data : []
      setData(list.map(mapReport))
      setTotal(res?.total || 0)
      setLoading(false)
      setIsRefreshing(false)
    }).catch(() => { setLoading(false); setIsRefreshing(false) })
  }

  useEffect(() => {
    loadData(page)
  }, [])

  const handlePageChange = (p: number) => {
    setPage(p)
    loadData(p)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleRefresh = () => {
    loadData(page, true)
  }

  const dateRows: DateRow[] = []
  const map = new Map<string, DateRow>()
  for (const r of data) {
    if (!map.has(r.date)) map.set(r.date, { date: r.date })
    const row = map.get(r.date)!
    if (r.reportType === 'MIDDAY') row.midday = r
    else row.close = r
  }
  map.forEach(row => dateRows.push(row))

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <h2 style={{ fontSize: 20, fontWeight: 'bold', margin: 0 }}>每日简报</h2>
        <Button
          icon={<ReloadOutlined spin={isRefreshing} />}
          onClick={handleRefresh}
          loading={isRefreshing}
          size="small"
        >
          刷新
        </Button>
      </div>
      <Spin spinning={loading && !isRefreshing}>
        {dateRows.map(row => (
          <Card
            key={row.date}
            style={{ background: 'var(--color-bg-card)', borderRadius: 12, marginBottom: 10 }}
            styles={{ body: { padding: '12px 16px' } }}
          >
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              {/* 日期 */}
              <div style={{ minWidth: 35, textAlign: 'center', flexShrink: 0 }}>
                <div style={{ fontWeight: 'bold', fontSize: 12, color: 'var(--color-text)', lineHeight: 1.2 }}>
                  {dayjs(row.date).format('MM/DD')}
                </div>
                <div style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{dayjs(row.date).format('ddd')}</div>
              </div>

              {/* 分割线 */}
              <div style={{ width: 1, background: 'var(--color-border)', alignSelf: 'stretch', minHeight: 90 }} />

              {/* 午盘 */}
              <div style={{ flex: 1, minWidth: 0 }}>
                {row.midday ? (
                  <ReportCard
                    report={row.midday}
                    onClick={() => navigate(`/daily/${row.date}?type=noon`)}
                  />
                ) : (
                  <div style={{ color: 'var(--color-text-secondary)', fontSize: 13, padding: 20, textAlign: 'center' }}>暂无午盘报告</div>
                )}
              </div>

              {/* 收盘 */}
              <div style={{ flex: 1, minWidth: 0 }}>
                {row.close ? (
                  <ReportCard
                    report={row.close}
                    onClick={() => navigate(`/daily/${row.date}?type=close`)}
                  />
                ) : (
                  <div style={{ color: 'var(--color-text-secondary)', fontSize: 13, padding: 20, textAlign: 'center' }}>暂无收盘报告</div>
                )}
              </div>
            </div>
          </Card>
        ))}
        {dateRows.length === 0 && !loading && (
          <EmptyState description="暂无报告数据" onRefresh={handleRefresh} />
        )}
        {total > pageSize && (
          <div style={{ display: 'flex', justifyContent: 'center', marginTop: 20 }}>
            <Pagination
              current={page}
              pageSize={pageSize}
              total={total}
              onChange={handlePageChange}
              showSizeChanger={false}
            />
          </div>
        )}
      </Spin>
    </div>
  )
}
