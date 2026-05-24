/**
 * 操作分析标签页 — 从 Git 历史恢复的独立组件
 * 对每只股票的操作进行买入/卖出评分分析
 */
import { useState, useEffect } from 'react'
import { Card, Tag, Spin, Button, Modal, Form, Input, Select, message } from 'antd'
import axios from 'axios'
import { useIsMobile } from '../hooks/useIsMobile'
import KLineChart from '../components/KLineChart'

const API = '/api'

interface BuyReview {
  date: string; price: number; volume: number; amount: number
  label: string; score: number; detail?: string
  pctRank20d?: number; volumeRatio?: number; ma20Trend?: number
  forward5d?: number; forward10d?: number
  isChase?: boolean; isGoodTiming?: boolean
  technicalAdvice?: string; klineContext?: any
}

interface SellReview {
  date: string; price: number; volume: number; amount: number
  label: string; score: number; detail?: string
  forward5dMaxRise?: number; marketCompare5d?: number
  technicalAdvice?: string; klineContext?: any
}

interface HoldingStats { avgDays: number; distribution: Record<string, number>; maxDrawdownDepth: number }

interface StockAnalysisDetail {
  code: string; name: string; score: number
  totalPnl: number; totalPnlPct: number
  buyReviews: BuyReview[]; sellReviews: SellReview[]
  chaseBuyCount: number; chaseBuyLoss: number
  panicSellCount: number; panicSellLoss: number
  holdingStats: HoldingStats; suggestions: string[]
  kline: { date: string; open: number; close: number; high: number; low: number; volume?: number }[]
}

interface AnalysisSummary {
  totalStocks: number; totalTrades: number; avgOperationScore: number
  chaseBuyCount: number; chaseBuyLoss: number
  panicSellCount: number; panicSellLoss: number
  bestHoldingPeriod: string; suggestedStopLoss: number
}

function KLineMarker(time: string, position: 'belowBar' | 'aboveBar', color: string, shape: 'arrowUp' | 'arrowDown', text: string) {
  return { time, position, color, shape, text }
}

export default function OperationAnalysisTab() {
  const [messageApi, contextHolder] = message.useMessage()
  const isMobile = useIsMobile()
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<{ summary: AnalysisSummary; details: StockAnalysisDetail[] } | null>(null)
  const [expandedStock, setExpandedStock] = useState<string | null>(null)
  const [aiLoading, setAiLoading] = useState<string | null>(null)
  const [aiModalOpen, setAiModalOpen] = useState(false)
  const [aiModalContent, setAiModalContent] = useState<any>(null)
  const [aiProviderOpen, setAiProviderOpen] = useState(false)
  const [aiProviderForm] = Form.useForm()

  useEffect(() => {
    setLoading(true)
    axios.get(`${API}/position/operation-analysis`)
      .then(res => { setData(res.data); setLoading(false) })
      .catch(() => { messageApi.error('操作分析加载失败'); setLoading(false) })
  }, [])

  const triggerAiDiagnosis = (code: string) => {
    if (aiLoading) return
    setAiLoading(code)
    axios.post(`${API}/position/ai-review`, { code })
      .then(res => {
        const result = res.data
        if (result.error) messageApi.error(result.error)
        else { setAiModalContent(result); setAiModalOpen(true) }
        setAiLoading(null)
      })
      .catch(() => { messageApi.error('AI 诊断请求失败'); setAiLoading(null) })
  }

  const openProviderSettings = () => {
    axios.get(`${API}/position/ai-providers`)
      .then(res => {
        const providers = res.data || []
        aiProviderForm.setFieldsValue(providers[0] || { name: '', base_url: '', model: '', api_key: '' })
        setAiProviderOpen(true)
      })
      .catch(() => messageApi.error('加载 provider 配置失败'))
  }

  const saveProviders = () => {
    const values = aiProviderForm.getFieldsValue()
    axios.post(`${API}/position/ai-providers`, [values])
      .then(() => { messageApi.success('保存成功'); setAiProviderOpen(false) })
      .catch(() => messageApi.error('保存失败'))
  }

  if (loading) return <div style={{ padding: 60, textAlign: 'center' }}><Spin size="large" /></div>
  if (!data || data.details.length === 0) {
    return <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-secondary)' }}>暂无交易记录，开始交易后会自动生成操作分析</div>
  }

  const { summary, details } = data
  const scoreColor = (s: number) => s >= 80 ? '#2e7d32' : s >= 65 ? '#4caf50' : s >= 50 ? '#ff9800' : s >= 30 ? '#f44336' : '#b71c1c'
  const buildMarkers = (d: StockAnalysisDetail) => {
    const markers: any[] = []
    for (const b of d.buyReviews) markers.push(KLineMarker(b.date, 'belowBar', '#e53935', 'arrowUp', `B${b.price}`))
    for (const s of d.sellReviews) markers.push(KLineMarker(s.date, 'aboveBar', '#43a047', 'arrowDown', `S${s.price}`))
    return markers
  }

  return (
    <div>
      {contextHolder}
      <div className="analysis-summary-grid" style={{
        display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(auto-fill, minmax(140px, 1fr))',
        gap: 12, marginBottom: 20
      }}>
        {[
          { label: '分析股票', value: `${summary.totalStocks} 只` },
          { label: '交易笔数', value: `${summary.totalTrades} 笔` },
          { label: '操作评分', value: `${summary.avgOperationScore} 分`, color: scoreColor(summary.avgOperationScore) },
          { label: '追涨次数', value: `${summary.chaseBuyCount} 次`, color: summary.chaseBuyCount > 0 ? '#f44336' : undefined },
          { label: '杀跌次数', value: `${summary.panicSellCount} 次`, color: summary.panicSellCount > 0 ? '#f44336' : undefined },
          { label: '偏好周期', value: summary.bestHoldingPeriod },
          { label: '建议止损', value: `-${summary.suggestedStopLoss}%` },
        ].map(c => (
          <div key={c.label} style={{ padding: '12px 16px', borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg-container)' }}>
            <div style={{ fontSize: 12, color: '#888', marginBottom: 4 }}>{c.label}</div>
            <div style={{ fontSize: 18, fontWeight: 700, color: c.color || 'var(--color-text)' }}>{c.value}</div>
          </div>
        ))}
        <div onClick={openProviderSettings} style={{
          padding: '12px 16px', borderRadius: 8, border: '1px dashed var(--color-border)',
          background: 'var(--color-bg-container)', cursor: 'pointer', display: 'flex',
          alignItems: 'center', justifyContent: 'center', color: '#888', fontSize: 12
        }} title="配置 AI Provider">⚙️ AI设置</div>
      </div>

      {details.map(d => (
        <Card key={d.code} size="small" style={{ marginBottom: 12, borderRadius: 8, border: '1px solid var(--color-border)' }}
          styles={{ body: { padding: expandedStock === d.code ? '16px' : '12px 16px', cursor: 'pointer' } }}
          onClick={() => setExpandedStock(expandedStock === d.code ? null : d.code)}>
          <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', justifyContent: 'space-between', alignItems: isMobile ? 'stretch' : 'center', gap: isMobile ? 8 : 0 }}>
            <div>
              <span style={{ fontWeight: 700, fontSize: isMobile ? 14 : 15 }}>{d.name}</span>
              <span style={{ marginLeft: 8, fontSize: 13, color: '#888' }}>{d.code}</span>
              <span style={{ marginLeft: 12, fontSize: 13, color: d.totalPnl >= 0 ? '#e53935' : '#43a047' }}>
                {d.totalPnl >= 0 ? '+' : ''}{d.totalPnlPct}%
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Tag color={d.chaseBuyCount > 0 ? 'orange' : 'default'}>追涨 {d.chaseBuyCount}</Tag>
              <Tag color={d.panicSellCount > 0 ? 'red' : 'default'}>杀跌 {d.panicSellCount}</Tag>
              <Button size="small" type="link" loading={aiLoading === d.code}
                onClick={(e) => { e.stopPropagation(); triggerAiDiagnosis(d.code) }}
                style={{ fontSize: 12, padding: '0 4px' }}>AI诊断</Button>
              <div style={{ width: 40, height: 28, borderRadius: 6, background: scoreColor(d.score), color: '#fff', fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                {d.score}
              </div>
            </div>
          </div>

          {expandedStock === d.code && (
            <div style={{ marginTop: 16 }}>
              {d.buyReviews.length > 0 && (
                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 8, color: 'var(--color-text)' }}>买入分析</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {d.buyReviews.map((b, i) => (
                      <div key={i} style={{ fontSize: 13, padding: '6px 10px', background: 'var(--color-bg-secondary)', borderRadius: 6 }}>
                        <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', justifyContent: 'space-between', alignItems: isMobile ? 'flex-start' : 'center', gap: isMobile ? 4 : 0 }}>
                          <span>{b.date} <span style={{ fontWeight: 600 }}>{b.price}</span> × {b.volume}股</span>
                          <span>
                            <Tag color={b.score >= 60 ? 'green' : b.score >= 40 ? 'orange' : 'red'}>{b.label}</Tag>
                            <span style={{ marginLeft: 8, color: scoreColor(b.score), fontWeight: 600 }}>{b.score}分</span>
                          </span>
                        </div>
                        {b.detail && <div style={{ marginTop: 4, color: '#888', fontSize: 12 }}>{b.detail}</div>}
                        {b.technicalAdvice && <div style={{ marginTop: 2, color: '#1976d2', fontSize: 12, fontStyle: 'italic' }}>📊 {b.technicalAdvice}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {d.sellReviews.length > 0 && (
                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 8, color: 'var(--color-text)' }}>卖出分析</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {d.sellReviews.map((s, i) => (
                      <div key={i} style={{ fontSize: 13, padding: '6px 10px', background: 'var(--color-bg-secondary)', borderRadius: 6 }}>
                        <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', justifyContent: 'space-between', alignItems: isMobile ? 'flex-start' : 'center', gap: isMobile ? 4 : 0 }}>
                          <span>{s.date} <span style={{ fontWeight: 600 }}>{s.price}</span> × {s.volume}股</span>
                          <span>
                            <Tag color={s.score >= 60 ? 'green' : s.score >= 40 ? 'orange' : 'red'}>{s.label}</Tag>
                            <span style={{ marginLeft: 8, color: scoreColor(s.score), fontWeight: 600 }}>{s.score}分</span>
                          </span>
                        </div>
                        {s.detail && <div style={{ marginTop: 4, color: '#888', fontSize: 12 }}>{s.detail}</div>}
                        {s.technicalAdvice && <div style={{ marginTop: 2, color: '#1976d2', fontSize: 12, fontStyle: 'italic' }}>📊 {s.technicalAdvice}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {d.holdingStats && d.holdingStats.avgDays > 0 && (
                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 8, color: 'var(--color-text)' }}>持仓周期 平均 {d.holdingStats.avgDays}天</div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {Object.entries(d.holdingStats.distribution).map(([k, v]) => (
                      <Tag key={k} color={v > 40 ? 'blue' : 'default'}>{k} {v}%</Tag>
                    ))}
                  </div>
                </div>
              )}
              {d.suggestions.length > 0 && d.suggestions[0] !== '操作纪律良好，建议继续保持' && (
                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 8, color: 'var(--color-text)' }}>改进建议</div>
                  <ul style={{ margin: 0, paddingLeft: 20, fontSize: 13, color: '#d32f2f' }}>
                    {d.suggestions.map((s, i) => <li key={i}>{s}</li>)}
                  </ul>
                </div>
              )}
              {d.kline.length > 0 && (
                <div style={{ marginTop: 8 }}>
                  <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 8, color: 'var(--color-text)' }}>K线复盘</div>
                  <KLineChart data={d.kline} height={isMobile ? 240 : 320} stockName={d.name} markers={buildMarkers(d)} />
                </div>
              )}
            </div>
          )}
        </Card>
      ))}

      {/* AI 诊断弹窗 */}
      <Modal title="AI 操作诊断" open={aiModalOpen} onCancel={() => setAiModalOpen(false)}
        footer={null} width={isMobile ? '95%' : 560} centered>
        {aiModalContent?.summary && (
          <div>
            <div style={{ fontSize: 15, lineHeight: 1.8, marginBottom: 18, color: 'var(--color-text)' }}>{aiModalContent.summary.diagnosis}</div>
            {aiModalContent.summary.strengths?.length > 0 && (
              <div style={{ marginBottom: 14 }}>
                <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 8, color: '#4caf50' }}>✅ 优点</div>
                {aiModalContent.summary.strengths.map((s: string, i: number) => <div key={i} style={{ fontSize: 14, marginBottom: 6, paddingLeft: 14 }}>• {s}</div>)}
              </div>
            )}
            {aiModalContent.summary.weaknesses?.length > 0 && (
              <div style={{ marginBottom: 14 }}>
                <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 8, color: '#f44336' }}>❌ 不足</div>
                {aiModalContent.summary.weaknesses.map((s: string, i: number) => <div key={i} style={{ fontSize: 14, marginBottom: 6, paddingLeft: 14 }}>• {s}</div>)}
              </div>
            )}
            {aiModalContent.summary.suggestions?.length > 0 && (
              <div style={{ marginBottom: 18 }}>
                <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 8, color: '#2196f3' }}>💡 改进</div>
                {aiModalContent.summary.suggestions.map((s: string, i: number) => <div key={i} style={{ fontSize: 14, marginBottom: 6, paddingLeft: 14 }}>• {s}</div>)}
              </div>
            )}
            {aiModalContent.summary.score != null && (
              <div style={{ fontSize: 15, color: '#888' }}>
                AI 评分：<span style={{ fontWeight: 700, fontSize: 18, color: scoreColor(aiModalContent.summary.score) }}>{aiModalContent.summary.score} 分</span>
              </div>
            )}
            <div style={{ fontSize: 12, color: '#aaa', marginTop: 14 }}>
              AI 提供商：{aiModalContent.provider || 'deepseek'} | {aiModalContent.cached ? '（缓存）' : '（实时分析）'}
            </div>
          </div>
        )}
        {aiModalContent?.error && <div style={{ color: '#f44336', fontSize: 15 }}>{aiModalContent.error}</div>}
      </Modal>

      {/* AI Provider 设置弹窗 */}
      <Modal title="AI Provider 配置" open={aiProviderOpen} onCancel={() => setAiProviderOpen(false)}
        onOk={saveProviders} okText="保存" width={isMobile ? '95%' : 480} centered>
        <Form form={aiProviderForm} layout="vertical">
          <Form.Item label="提供商名称" name="name" rules={[{ required: true }]}>
            <Input placeholder="deepseek" />
          </Form.Item>
          <Form.Item label="API 地址" name="base_url" rules={[{ required: true }]}>
            <Input placeholder="https://api.deepseek.com" />
          </Form.Item>
          <Form.Item label="模型" name="model" rules={[{ required: true }]}>
            <Select placeholder="选择模型">
              <Select.Option value="deepseek-v4-flash">deepseek-v4-flash</Select.Option>
              <Select.Option value="deepseek-v4-pro">deepseek-v4-pro</Select.Option>
            </Select>
          </Form.Item>
          <Form.Item label="API Key" name="api_key" rules={[{ required: true }]}>
            <Input.Password placeholder="sk-..." />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}