import { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { Card, Row, Col, Spin, Tag } from 'antd'
import EmptyState from '../components/EmptyState'
import { ArrowLeftOutlined } from '@ant-design/icons'
import { stockApi } from '../services/api'

interface SectorStock {
  code: string
  name: string
  sector: string
  price?: number
  changePct?: number
}

export default function SectorDetail() {
  const { sector } = useParams<{ sector: string }>()
  const navigate = useNavigate()
  const [stocks, setStocks] = useState<SectorStock[]>([])
  const [loading, setLoading] = useState(true)
  const [quotes, setQuotes] = useState<Record<string, SectorStock>>({})

  useEffect(() => {
    if (!sector) return
    setLoading(true)
    const decoded = decodeURIComponent(sector)
    fetch(`/api/sector/${encodeURIComponent(decoded)}`)
      .then(r => r.json())
      .then(data => {
        const stockList = data.stocks || []
        setStocks(stockList)

        // If Eastmoney data has price/changePct, use those directly
        if (data.fromEm) {
          const qMap: Record<string, SectorStock> = {}
          stockList.forEach((s: SectorStock) => { qMap[s.code] = s })
          setQuotes(qMap)
          setLoading(false)
          return
        }

        // Otherwise fetch quotes for first 30 stocks
        const codes = stockList.slice(0, 30).map((s: SectorStock) => s.code)
        Promise.allSettled(
          codes.map((code: string) =>
            stockApi.getKLine(code.replace('sh', '').replace('sz', ''), 'daily')
              .then((res: any) => {
                const klines = res?.klines || res
                if (klines && klines.length > 0) {
                  const last = klines[klines.length - 1]
                  const prev = klines.length > 1 ? klines[klines.length - 2] : null
                  const price = parseFloat(last.close)
                  const prevPrice = prev ? parseFloat(prev.close) : price
                  const change = price - prevPrice
                  const changePercent = prevPrice ? (change / prevPrice * 100) : 0
                  return {
                    code,
                    name: res?.name || code,
                    price,
                    change: parseFloat(change.toFixed(2)),
                    changePercent: parseFloat(changePercent.toFixed(2)),
                  }
                }
                return null
              }).catch(() => null)
          )
        ).then(results => {
          const qMap: Record<string, SectorStock> = {}
          results.forEach((r: any) => {
            if (r) qMap[r.code] = r
          })
          setQuotes(qMap)
        })
      })
      .catch(() => setStocks([]))
      .finally(() => setLoading(false))
  }, [sector])

  const decoded = sector ? decodeURIComponent(sector) : ''

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <ArrowLeftOutlined onClick={() => navigate(-1)} style={{ cursor: 'pointer', fontSize: 18 }} />
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 'bold' }}>📂 {decoded}</h2>
        <Tag color="blue">{stocks.length} 只</Tag>
      </div>

      <Spin spinning={loading}>
        <Row gutter={[10, 10]}>
          {stocks.map(stock => {
            const q = quotes[stock.code]
            const isUp = q ? (q.changePct ?? 0) >= 0 : true
            const upColor = '#ea4335'
            const downColor = '#34a853'
            return (
              <Col xs={12} sm={8} md={6} key={stock.code}>
                <Card
                  size="small"
                  hoverable
                  onClick={() => navigate(`/stock/${stock.code}`)}
                  style={{
                    background: 'var(--color-bg-card)',
                    borderRadius: 8,
                    cursor: 'pointer',
                    border: `1px solid var(--color-border)`,
                  }}
                  styles={{ body: { padding: '10px 12px' } }}
                >
                  <div style={{ fontWeight: 'bold', fontSize: 13, marginBottom: 4, color: 'var(--color-text)' }}
                    title={stock.name}>
                    {stock.name.length > 6 ? stock.name.slice(0, 6) + '…' : stock.name}
                  </div>
                  <div style={{ fontSize: 11, color: '#888', marginBottom: 4 }}>{stock.code}</div>
                  {q ? (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                      <span style={{ fontSize: 15, fontWeight: 'bold', color: isUp ? upColor : downColor }}>
                        {(q.price ?? 0).toFixed(2)}
                      </span>
                      <span style={{ fontSize: 12, fontWeight: 'bold', color: isUp ? upColor : downColor }}>
                        {isUp ? '+' : ''}{(q.changePct ?? 0).toFixed(2)}%
                      </span>
                    </div>
                  ) : (
                    <div style={{ fontSize: 11, color: '#aaa' }}>加载中…</div>
                  )}
                </Card>
              </Col>
            )
          })}
        </Row>

        {!loading && stocks.length === 0 && (
          <EmptyState description="暂无板块数据" />
        )}
      </Spin>
    </div>
  )
}
