import { useState, useEffect } from 'react'
import { Table, Card, Tag, Spin } from 'antd'
import { useNavigate } from 'react-router-dom'
import type { ColumnsType } from 'antd/es/table'
import type { MoneyFlowStock } from '../types'
import { moneyRankApi } from '../services/api'

const mockData: MoneyFlowStock[] = [
  { code: '300857', name: '协创数据', price: 85.60, change: 3.45, changePercent: 4.19, volume: 12345678, amount: 105678900000, turnover: 8.5, netInflow: 12345678, netInflowPercent: 15.6 },
  { code: '002049', name: '紫光国微', price: 128.30, change: 5.67, changePercent: 4.62, volume: 8765432, amount: 112345678000, turnover: 6.2, netInflow: 8765432, netInflowPercent: 12.3 },
  { code: '600519', name: '贵州茅台', price: 1680.00, change: -12.30, changePercent: -0.73, volume: 2345678, amount: 39345678900, turnover: 0.8, netInflow: -1234567, netInflowPercent: -5.2 },
  { code: '300750', name: '宁德时代', price: 195.60, change: 2.34, changePercent: 1.21, volume: 5678901, amount: 110987654000, turnover: 2.5, netInflow: 3456789, netInflowPercent: 8.9 },
]

export default function MoneyRank() {
  const [data, setData] = useState<MoneyFlowStock[]>([])
  const [loading, setLoading] = useState(true)
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768)
  const navigate = useNavigate()

  useEffect(() => {
    const handler = () => setIsMobile(window.innerWidth < 768)
    window.addEventListener('resize', handler)
    return () => window.removeEventListener('resize', handler)
  }, [])

  useEffect(() => {
    moneyRankApi.getList().then((res) => {
      setData(res.length > 0 ? res : mockData)
      setLoading(false)
    })
  }, [])

  const columns: ColumnsType<MoneyFlowStock> = [
    {
      title: '代码',
      dataIndex: 'code',
      key: 'code',
      render: (code: string) => <a onClick={() => navigate(`/stock/${code}`)}>{code}</a>,
    },
    { title: '名称', dataIndex: 'name', key: 'name' },
    {
      title: '现价',
      dataIndex: 'price',
      key: 'price',
      render: (v: number) => <b>{v.toFixed(2)}</b>,
    },
    {
      title: '涨跌幅',
      dataIndex: 'changePercent',
      key: 'changePercent',
      render: (v: number) => {
        const isUp = v >= 0
        return <span style={{ color: isUp ? '#ea4335' : '#34a853' }}>{isUp ? '+' : ''}{v.toFixed(2)}%</span>
      },
    },
    {
      title: '净流入',
      dataIndex: 'netInflow',
      key: 'netInflow',
      render: (v: number) => {
        const isUp = v >= 0
        const color = isUp ? '#ea4335' : '#34a853'
        const text = Math.abs(v) > 10000 ? (Math.abs(v) / 100000000).toFixed(2) + '亿' : (Math.abs(v) / 10000).toFixed(0) + '万'
        return <span style={{ color }}>{isUp ? '+' : '-'}{text}</span>
      },
    },
    {
      title: '净流入占比',
      dataIndex: 'netInflowPercent',
      key: 'netInflowPercent',
      render: (v: number) => {
        const isUp = v >= 0
        return (
          <Tag color={isUp ? 'red' : 'green'}>
            {isUp ? '+' : ''}{v.toFixed(1)}%
          </Tag>
        )
      },
    },
    {
      title: '成交额',
      dataIndex: 'amount',
      key: 'amount',
      render: (v: number) => (v / 100000000).toFixed(2) + '亿',
    },
  ]

  return (
    <div>
      <h2 style={{ fontSize: 20, fontWeight: 'bold', marginBottom: 20 }}>资金排行</h2>
      <Card style={{ background: 'var(--color-bg-card)', borderRadius: 12 }}>
        <Spin spinning={loading}>
          <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
            <Table
              columns={columns}
              dataSource={data}
              rowKey="code"
              scroll={{ x: isMobile ? 700 : undefined }}
              pagination={{ pageSize: isMobile ? 10 : 15 }}
            />
          </div>
        </Spin>
      </Card>
    </div>
  )
}
