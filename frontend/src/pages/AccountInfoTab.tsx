/**
 * 账户明细标签页 — 从 Git 历史恢复的独立组件
 * 资产记录、出入金管理、日/月/季切换、大盘对比
 */
import { useState, useEffect } from 'react'
import { Button, Modal, Form, Input, InputNumber, DatePicker, Select, Table, Tag, Radio, message } from 'antd'
import { DownloadOutlined } from '@ant-design/icons'
import axios from 'axios'
import { useIsMobile } from '../hooks/useIsMobile'

const API = '/api'

interface AssetRecord {
  record_date: string
  cash: number
  stock_value: number
  total_asset: number
  daily_pnl: number
  total_pnl: number
  total_pnl_pct: number
}

export default function AccountInfoTab() {
  const [messageApi, contextHolder] = message.useMessage()
  const isMobile = useIsMobile()
  const [initModalOpen, setInitModalOpen] = useState(false)
  const [initInput, setInitInput] = useState(0)
  const [refreshLoading, setRefreshLoading] = useState(false)
  const [localHistory, setLocalHistory] = useState<AssetRecord[]>([])
  const [localInitialCapital, setLocalInitialCapital] = useState(0)
  const [cfModalOpen, setCfModalOpen] = useState(false)
  const [cfLoading, setCfLoading] = useState(false)
  const [cfList, setCfList] = useState<any[]>([])
  const [cfForm] = Form.useForm()
  const [period, setPeriod] = useState<string>('day')

  useEffect(() => {
    refreshAccountData().catch(() => {})
  }, [])

  const latest = localHistory.length > 0 ? localHistory[localHistory.length - 1] : null
  const totalPnl = latest ? latest.total_pnl : 0
  const totalPnlPct = latest ? latest.total_pnl_pct : 0
  const totalPnlPositive = totalPnl >= 0

  const refreshAccountData = () => {
    return axios.get(`${API}/position/assets?days=90`).then(res => {
      setLocalHistory(res.data.history || [])
      setLocalInitialCapital(res.data.initialCapital ?? localInitialCapital)
      const latestCash = res.data.latest?.cash ?? 0
      if (latestCash > 0) localStorage.setItem('position_available_funds', String(latestCash))
    })
  }

  const handleSetInitial = () => {
    if (initInput <= 0) { messageApi.error('初始资金必须大于0'); return }
    setRefreshLoading(true)
    axios.post(`${API}/position/assets/init`, { amount: initInput })
      .then(() => { messageApi.success('初始资金设置成功'); setInitModalOpen(false); return refreshAccountData() })
      .then(() => setRefreshLoading(false))
      .catch(() => { messageApi.error('操作失败'); setRefreshLoading(false) })
  }

  const handleRefresh = () => {
    setRefreshLoading(true)
    axios.post(`${API}/position/assets/refresh`)
      .then(() => refreshAccountData())
      .then(() => { messageApi.success('资产数据已刷新'); setRefreshLoading(false) })
      .catch(() => { messageApi.error('刷新失败'); setRefreshLoading(false) })
  }

  const openCfModal = () => {
    cfForm.resetFields(); setCfLoading(true); setCfModalOpen(true)
    axios.get(`${API}/position/cash-flows`)
      .then(res => { setCfList(res.data || []); setCfLoading(false) })
      .catch(() => { messageApi.error('加载出入金记录失败'); setCfLoading(false) })
  }

  const handleAddCashFlow = () => {
    cfForm.validateFields().then(values => {
      setCfLoading(true)
      axios.post(`${API}/position/cash-flow`, {
        flow_date: values.flow_date.format('YYYY-MM-DD'),
        type: values.type === '入金' ? 'DEPOSIT' : 'WITHDRAW',
        amount: values.amount, note: values.note || '',
      }).then(() => {
        messageApi.success('添加成功'); cfForm.resetFields()
        return axios.get(`${API}/position/cash-flows`)
      }).then(res => { setCfList(res.data || []); setCfLoading(false); refreshAccountData().catch(() => {}) })
        .catch(() => { messageApi.error('操作失败'); setCfLoading(false) })
    }).catch(() => {})
  }

  const handleDeleteCashFlow = (id: number) => {
    setCfLoading(true)
    axios.delete(`${API}/position/cash-flow/${id}`)
      .then(() => axios.get(`${API}/position/cash-flows`))
      .then(res => { setCfList(res.data || []); setCfLoading(false); refreshAccountData().catch(() => {}) })
      .catch(() => { messageApi.error('删除失败'); setCfLoading(false) })
  }

  const handlePeriodChange = (e: any) => {
    const newPeriod = e.target.value; setPeriod(newPeriod)
    if (newPeriod === 'day') { refreshAccountData().catch(() => {}) }
    else {
      axios.get(`${API}/position/assets/summary?period=${newPeriod === 'month' ? 'monthly' : 'quarterly'}`)
        .then(res => {
          // 后端返回字段与 AssetRecord 接口不匹配，需要映射
          const data = (res.data || []).map((item: any) => ({
            record_date: item.period || item.start_date || '',
            cash: item.start_asset ?? 0,
            stock_value: (item.end_asset ?? 0) - (item.start_asset ?? 0),
            total_asset: item.end_asset ?? 0,
            daily_pnl: item.pnl ?? 0,
            total_pnl: item.pnl ?? 0,
            total_pnl_pct: item.pnl_pct ?? 0,
          }))
          setLocalHistory(data)
        })
        .catch(() => { messageApi.error('加载汇总数据失败'); setPeriod('day') })
    }
  }

  const fmt = (v: number) => '¥' + v.toLocaleString('zh', { minimumFractionDigits: 2 })

  const columns = [
    { title: '日期', dataIndex: 'record_date', key: 'record_date', width: 110,
      render: (v: string) => <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{v}</span> },
    { title: '现金', dataIndex: 'cash', key: 'cash', width: 130,
      render: (v: number) => <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{fmt(v)}</span> },
    { title: '持仓市值', dataIndex: 'stock_value', key: 'stock_value', width: 130,
      render: (v: number) => <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{fmt(v)}</span> },
    { title: '总资产', dataIndex: 'total_asset', key: 'total_asset', width: 140,
      render: (v: number) => <span style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: 14 }}>{fmt(v)}</span> },
    { title: '日盈亏', dataIndex: 'daily_pnl', key: 'daily_pnl', width: 120,
      render: (v: number) => <span style={{ fontFamily: 'monospace', fontWeight: 600, color: v >= 0 ? 'var(--color-danger)' : 'var(--color-success)' }}>{v >= 0 ? '+' : ''}{fmt(v)}</span> },
    { title: '累计盈亏', dataIndex: 'total_pnl', key: 'total_pnl', width: 130,
      render: (v: number) => <span style={{ fontFamily: 'monospace', fontWeight: 600, color: v >= 0 ? 'var(--color-danger)' : 'var(--color-success)' }}>{v >= 0 ? '+' : ''}{fmt(v)}</span> },
    { title: '收益率', dataIndex: 'total_pnl_pct', key: 'total_pnl_pct', width: 100,
      render: (v: number) => <span style={{ fontFamily: 'monospace', fontWeight: 700, color: v >= 0 ? 'var(--color-danger)' : 'var(--color-success)' }}>{v >= 0 ? '+' : ''}{v.toFixed(2)}%</span> },
  ]

  const cfColumns = [
    { title: '日期', dataIndex: 'flow_date', key: 'flow_date', width: 110,
      render: (v: string) => <span style={{ fontFamily: 'monospace' }}>{v}</span> },
    { title: '类型', dataIndex: 'type', key: 'type', width: 70,
      render: (v: string) => <Tag color={v === 'DEPOSIT' ? 'green' : 'red'}>{v === 'DEPOSIT' ? '入金' : '出金'}</Tag> },
    { title: '金额', dataIndex: 'amount', key: 'amount', width: 120,
      render: (v: number) => <span style={{ fontFamily: 'monospace', fontWeight: 600, color: v >= 0 ? 'var(--color-danger)' : 'var(--color-success)' }}>{fmt(v)}</span> },
    { title: '备注', dataIndex: 'note', key: 'note', width: 150, render: (v: string) => v || '-' },
    { title: '操作', key: 'action', width: 60,
      render: (_: any, record: any) => <Button size="small" danger onClick={() => handleDeleteCashFlow(record.id)}>删除</Button> },
  ]

  return (
    <div>
      {contextHolder}
      <div className="account-summary-grid" style={{
        display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(6, 1fr)',
        gap: isMobile ? 8 : 10, marginBottom: 16
      }}>
        {[
          { label: '初始资金', value: fmt(localInitialCapital), bg: 'var(--color-bg-container)', color: 'var(--color-text)' },
          { label: '可用现金', value: latest ? fmt(latest.cash) : '--', bg: 'var(--color-bg-container)', color: 'var(--color-text)' },
          { label: '持仓市值', value: latest ? fmt(latest.stock_value) : '--', bg: 'var(--color-bg-container)', color: 'var(--color-text)' },
          { label: '总资产', value: latest ? fmt(latest.total_asset) : '--', bg: 'var(--color-bg-container)', color: 'var(--color-text)', bold: true },
          { label: '累计盈亏', value: latest ? (totalPnlPositive ? '+' : '') + fmt(totalPnl) : '--', bg: totalPnlPositive ? 'var(--pnl-positive-bg)' : 'var(--pnl-negative-bg)', color: totalPnlPositive ? 'var(--color-danger)' : 'var(--color-success)' },
          { label: '累计收益率', value: latest ? (totalPnlPositive ? '+' : '') + totalPnlPct.toFixed(2) + '%' : '--', bg: totalPnlPositive ? 'var(--pnl-positive-bg)' : 'var(--pnl-negative-bg)', color: totalPnlPositive ? 'var(--color-danger)' : 'var(--color-success)', bold: true },
        ].map(c => (
          <div key={c.label} style={{ padding: '12px 14px', borderRadius: 8, border: '1px solid var(--color-border)', background: c.bg, textAlign: 'center' }}>
            <div style={{ fontSize: isMobile ? 10 : 12, color: '#888', marginBottom: 4 }}>{c.label}</div>
            <div style={{ fontSize: (c.bold ? (isMobile ? 16 : 20) : (isMobile ? 14 : 18)), fontWeight: c.bold ? 900 : 800, fontFamily: 'monospace', color: c.color }}>{c.value}</div>
          </div>
        ))}
      </div>

      <div style={{ marginBottom: 16, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Button size="small" onClick={() => { setInitInput(localInitialCapital); setInitModalOpen(true) }}>设置初始资金</Button>
        <Button size="small" loading={refreshLoading} onClick={handleRefresh}>刷新资产数据</Button>
        <Button size="small" onClick={openCfModal}>出入金管理</Button>
        <a href="/api/position/assets/export" download><Button size="small" icon={<DownloadOutlined />}>导出CSV</Button></a>
      </div>

      <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)' }}>资产记录</span>
        <Radio.Group value={period} onChange={handlePeriodChange} size="small" optionType="button" buttonStyle="solid">
          <Radio.Button value="day">日</Radio.Button>
          <Radio.Button value="month">月</Radio.Button>
          <Radio.Button value="quarter">季</Radio.Button>
        </Radio.Group>
      </div>
      <Table dataSource={localHistory.slice().reverse()} columns={columns} rowKey="record_date"
        pagination={{ pageSize: 20, showSizeChanger: false }} size="small"
        locale={{ emptyText: localHistory.length === 0 ? '暂无资产记录，请先录入交易' : '暂无数据' }}
        scroll={{ x: isMobile ? 760 : 860 }} />

      {/* 设置初始资金弹窗 */}
      <Modal title="设置初始资金" open={initModalOpen} onOk={handleSetInitial} onCancel={() => setInitModalOpen(false)}
        okText="确认" cancelText="取消" confirmLoading={refreshLoading}>
        <div style={{ padding: '16px 0' }}>
          <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', marginBottom: 8 }}>请输入账户初始资金（元）：</div>
          <InputNumber style={{ width: '100%' }} min={0} step={10000} precision={2}
            value={initInput} onChange={v => setInitInput(v ?? 0)} placeholder="1000000.00" autoFocus />
        </div>
      </Modal>

      {/* 出入金管理弹窗 */}
      <Modal title="出入金管理" open={cfModalOpen} onCancel={() => setCfModalOpen(false)}
        footer={null} width={isMobile ? '95%' : 600} destroyOnClose>
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8, color: 'var(--color-text-secondary)' }}>添加出入金</div>
          <Form form={cfForm} layout={isMobile ? 'vertical' : 'inline'} style={{ flexWrap: 'wrap', gap: 8 }}>
            <Form.Item name="flow_date" rules={[{ required: true, message: '请选择日期' }]}>
              <DatePicker placeholder="选择日期" style={{ width: 140 }} />
            </Form.Item>
            <Form.Item name="type" rules={[{ required: true, message: '请选择类型' }]} initialValue="入金">
              <Select style={{ width: 90 }}><Select.Option value="入金">入金</Select.Option><Select.Option value="出金">出金</Select.Option></Select>
            </Form.Item>
            <Form.Item name="amount" rules={[{ required: true, message: '请输入金额' }]}>
              <InputNumber style={{ width: 140 }} min={0} precision={2} placeholder="金额（元）" />
            </Form.Item>
            <Form.Item name="note"><Input style={{ width: 160 }} placeholder="备注（可选）" /></Form.Item>
            <Form.Item><Button type="primary" loading={cfLoading} onClick={handleAddCashFlow}>添加</Button></Form.Item>
          </Form>
        </div>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8, color: 'var(--color-text-secondary)' }}>出入金记录</div>
          <Table dataSource={cfList} columns={cfColumns} rowKey="id" size="small" pagination={false} loading={cfLoading} locale={{ emptyText: '暂无出入金记录' }} />
        </div>
      </Modal>
    </div>
  )
}