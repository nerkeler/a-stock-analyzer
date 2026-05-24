import { useState, useEffect } from 'react'
import { Row, Col, Card, Progress, Spin } from 'antd'
import { RiseOutlined, FallOutlined } from '@ant-design/icons'
import type { IndexData, SectorHot } from '../types'
import { indexApi } from '../services/api'

function IndexCard({ data }: { data: IndexData }) {
  const isUp = data.change >= 0
  return (
    <Card
      size="small"
      style={{ cursor: 'pointer', background: 'var(--color-bg-card)', borderRadius: 12 }}
      styles={{ body: { padding: 16 } }}
      onClick={() => { window.location.href = `/index/${data.code}` }}
    >
      <div style={{ fontSize: 14, color: 'var(--color-text-secondary)', marginBottom: 8 }}>{data.name}</div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <span style={{ fontSize: 24, fontWeight: 'bold', color: isUp ? '#ea4335' : '#34a853' }}>
          {data.price.toFixed(2)}
        </span>
        <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
          高 {data.high?.toFixed(2) || '-'}
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
        {isUp ? <RiseOutlined style={{ color: '#ea4335' }} /> : <FallOutlined style={{ color: '#34a853' }} />}
        <span style={{ color: isUp ? '#ea4335' : '#34a853', fontWeight: 500 }}>
          {isUp ? '+' : ''}{data.change.toFixed(2)} ({isUp ? '+' : ''}{data.changePercent.toFixed(2)}%)
        </span>
      </div>
      <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 4 }}>
        成交 {data.amount > 100000000 ? (data.amount / 100000000).toFixed(2) + '亿' : (data.amount / 10000).toFixed(0) + '万'}
      </div>
    </Card>
  )
}

function SectorCard({ data }: { data: SectorHot }) {
  const isUp = data.changePercent >= 0
  return (
    <Card
      size="small"
      style={{ background: 'var(--color-bg-card)', borderRadius: 12, cursor: 'pointer' }}
      styles={{ body: { padding: 12 } }}
      onClick={() => { window.location.href = `/sector/${encodeURIComponent(data.name)}` }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <span style={{ fontWeight: 'bold', fontSize: 15 }}>{data.name}</span>
        <span style={{ color: isUp ? '#ea4335' : '#34a853', fontWeight: 'bold' }}>
          {isUp ? '+' : ''}{data.changePercent.toFixed(2)}%
        </span>
      </div>
      <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
        龙头: {data.leadStock} {isUp ? '+' : ''}{data.leadStockChange.toFixed(2)}%
      </div>
      <Progress
        percent={data.heat}
        size="small"
        showInfo={false}
        strokeColor={isUp ? '#ea4335' : '#34a853'}
        style={{ marginTop: 8 }}
      />
      <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', textAlign: 'right', marginTop: 4 }}>
        热度 {data.heat}
      </div>
    </Card>
  )
}

export default function Dashboard() {
  const [indices, setIndices] = useState<IndexData[]>([])
  const [sectors, setSectors] = useState<SectorHot[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    Promise.all([
      indexApi.getIndices(),
      indexApi.getHotSectors(),
    ]).then(([ind, sec]) => {
      setIndices(ind)
      setSectors([...(sec as SectorHot[])].sort((a, b) => b.heat - a.heat))
      setLoading(false)
    })
  }, [])

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: 60 }}>
        <Spin size="large" />
      </div>
    )
  }

  return (
    <div>
      <h2 style={{ fontSize: 20, fontWeight: 'bold', marginBottom: 20 }}>大盘概览</h2>

      <Row gutter={[16, 16]} style={{ marginBottom: 24 }}>
        {indices.map((item) => (
          <Col xs={12} sm={12} md={6} key={item.code}>
            <IndexCard data={item} />
          </Col>
        ))}
      </Row>

      <h2 style={{ fontSize: 20, fontWeight: 'bold', marginBottom: 16 }}>板块热点</h2>
      <Row gutter={[12, 12]}>
        {sectors.map((item) => (
          <Col xs={12} sm={8} md={6} key={item.name}>
            <SectorCard data={item} />
          </Col>
        ))}
      </Row>
    </div>
  )
}
