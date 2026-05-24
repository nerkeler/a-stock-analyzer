/**
 * PortfolioAiModal — AI 投资组合分析弹窗
 * 数据裁剪 → 预览 → AI分析 → 结果展示 → 下载/持久化
 */
import { useState, useEffect, useMemo } from 'react'
import { Modal, Button, Checkbox, Radio, Spin, message, Tooltip, Empty, Tag } from 'antd'
import { DownloadOutlined, CopyOutlined, ReloadOutlined, HistoryOutlined, SettingOutlined } from '@ant-design/icons'
import axios from 'axios'
import { useIsMobile } from '../hooks/useIsMobile'

const API = '/api'

interface HistoryItem { id: number; created_at: string; provider: string; data_sources: string; format: string; preview: string }

const DATA_SOURCES = [
  { key: 'summary', label: '📊 组合概况', desc: '总市值/盈亏/可用资金/健康分/风格/预警' },
  { key: 'positions', label: '🏢 持仓明细', desc: '每只持股成本/现价/盈亏/仓位占比' },
  { key: 'analysis', label: '📈 评分分析', desc: '每只趋势评分/信号强度/方向' },
  { key: 'pairs', label: '🔄 配对盈亏', desc: '波段买入/卖出记录、已实现/浮动盈亏' },
  { key: 'trades', label: '📋 交易流水', desc: '原始买卖明细（最占token）' },
]

function buildPrompt(
  summary: any,
  positions: any[],
  analysisCache: Record<string, any>,
  pairs: any[],
  selectedSources: string[],
  fmt: string
): string {
  const now = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })
const prefix = `你是一个专业的 A 股投资顾问。以下是当前投资组合的完整数据，请从以下四个维度进行分析：

1. 组合现状评估 — 健康度、风险暴露、板块集中度、资金利用效率
2. 个股持仓分析 — 每只股票的买入/卖出时机评价、趋势判断
3. 后续操作建议 — 具体的调仓方向（增持/减持/清仓）、止盈止损价位
4. 历史操作复盘 — 追涨杀跌行为统计、改进建议

数据格式：${fmt}
时间：${now}

K 线查询接口（分析时可调用）：
- 本服务代理端点：/api/stock/{code}（自动 fallback 腾讯→新浪→东方财富）
- 腾讯 K 线：https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?_var=kline_dayqfq&param={code},day,,,500,qfq
- 新浪 K 线：https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol={code}&scale=240&ma=no&datalen=500
代码示例：${fmt === 'json' ? '/api/stock/sz000001' : '/api/stock/sz000001'}

---

`

  let body = ''

  if (selectedSources.includes('summary') && summary) {
    const s = summary
    const sectors = s.sectorConcentration
      ? Object.entries(s.sectorConcentration).map(([k, v]: [string, any]) => `${k}: ${v.percentage}%(${v.count}只)`).join(', ')
      : '暂无'

    if (fmt === 'json') {
      body += JSON.stringify({ summary: s }, null, 2) + '\n\n'
    } else if (fmt === 'yaml') {
      body += `# ===== 组合概况 =====\n`
      body += `total_cost: ${s.totalCost}\ntotal_value: ${s.totalValue}\ntotal_pnl: ${s.totalPnl} (${s.totalPnlPct}%)\n`
      body += `stock_count: ${s.count}\navailable_funds: ${s.availableFunds ?? 0}\ntotal_assets: ${s.totalAssets ?? 0}\n`
      body += `avg_trend_score: ${s.avgTrendScore ?? '--'}\nstyle: ${s.styleMatch ?? '--'}\n`
      body += `risk_signals: ${(s.riskSignals ?? []).join(', ') || '无'}\n`
      body += `sectors: ${sectors}\n\n`
    } else {
      body += `## 组合概况\n`
      body += `| 指标 | 值 |\n|------|----|\n`
      body += `| 总成本 | ${s.totalCost} 元 |\n| 总市值 | ${s.totalValue} 元 |\n| 总盈亏 | ${s.totalPnl} 元 (${s.totalPnlPct}%) |\n`
      body += `| 持仓数量 | ${s.count} 只 |\n| 可用资金 | ${s.availableFunds ?? 0} 元 |\n| 总资产 | ${s.totalAssets ?? 0} 元 |\n`
      body += `| 健康评分 | ${s.avgTrendScore ?? '--'} 分 |\n| 投资风格 | ${s.styleMatch ?? '--'} |\n`
      body += `| 预警信号 | ${(s.riskSignals ?? []).join(', ') || '暂无'} |\n`
      body += `| 板块分布 | ${sectors} |\n\n`
    }
  }

  if (selectedSources.includes('positions') && positions.length > 0) {
    const posData = positions.map(p => ({
      code: p.code, name: p.name, volume: p.volume, cost: p.cost,
      price: p.price, pnl: p.pnl, pnlPct: p.pnlPct,
      weight: summary?.totalValue ? Math.round(p.price * p.volume / summary.totalValue * 1000) / 10 : 0,
      trendScore: p.trendScore, advice: p.advice, riskLevel: p.riskLevel,
    }))

    if (fmt === 'json') {
      body += JSON.stringify({ positions: posData }, null, 2) + '\n\n'
    } else if (fmt === 'yaml') {
      body += '# ===== 持仓明细 =====\n'
      for (const p of posData) {
        body += `- code: ${p.code}  name: ${p.name}  vol: ${p.volume}  cost: ${p.cost}\n`
        body += `  price: ${p.price}  pnl: ${p.pnl} (${p.pnlPct}%)  weight: ${p.weight}%\n`
        body += `  trend_score: ${p.trendScore ?? '--'}  advice: ${p.advice ?? '--'}\n`
      }
      body += '\n'
    } else {
      body += '## 持仓明细\n'
      for (const p of posData) {
        body += `### ${p.name} (${p.code})\n`
        body += `- 持仓: ${p.volume}股 × 成本${p.cost} | 现价: ${p.price} | 盈亏: ${p.pnl}元 (${p.pnlPct}%) | 仓位: ${p.weight}%\n`
        body += `- 趋势评分: ${p.trendScore ?? '--'} | 建议: ${p.advice ?? '--'} | 风险: ${p.riskLevel ?? '--'}\n`
      }
      body += '\n'
    }
  }

  if (selectedSources.includes('analysis') && Object.keys(analysisCache).length > 0) {
    const analysisData: Record<string, any> = {}
    for (const [code, a] of Object.entries(analysisCache)) {
      if (a && !a.error) {
        analysisData[code] = {
          score: a.score,
          signals: (a.topSignals || []).slice(0, 5).map((s: any) => ({
            signal: s.name || s.signal, direction: s.direction, strength: s.strength, detail: s.detail,
          }))
        }
      }
    }

    if (fmt === 'json') {
      body += JSON.stringify({ analysis: analysisData }, null, 2) + '\n\n'
    } else if (fmt === 'yaml') {
      body += '# ===== 评分分析 =====\n'
      for (const [code, ad] of Object.entries(analysisData)) {
        body += `${code}:\n  score: ${(ad as any).score ?? '--'}\n  signals:\n`
        for (const sig of (ad as any).signals || []) {
          body += `    - {${sig.signal ?? '--'}, ${sig.direction ?? '--'}, st:${sig.strength ?? '--'}}\n`
        }
      }
      body += '\n'
    } else {
      body += '## 评分分析\n'
      for (const [code, ad] of Object.entries(analysisData)) {
        body += `### ${code} — 评分 ${(ad as any).score ?? '--'}\n`
        for (const sig of (ad as any).signals || []) {
          const icon = sig.direction === 'bullish' ? '🟢' : '🔴'
          body += `- ${icon} ${sig.signal ?? '--'} (强度:${sig.strength ?? '--'}) — ${sig.detail || ''}\n`
        }
      }
      body += '\n'
    }
  }

  if (selectedSources.includes('pairs') && pairs.length > 0) {
    const pairData = pairs.map(p => {
      const remainingVol = (p.buyTotalVolume || 0) - (p.sellTotalVolume || 0)
      const status = remainingVol > 0 ? '持仓中' : '已清仓'
      return {
        code: p.code, name: p.name, status,
        pnl: p.pnl ?? 0, pnlPct: p.pnlPct ?? 0,
        buyAmt: p.buyTotalAmount ?? 0, sellAmt: p.sellTotalAmount ?? 0,
        buys: p.buyTrades.map((t: any) => ({ date: t.tradeDate, price: t.price, vol: t.volume })),
        sells: p.sellTrades.map((t: any) => ({ date: t.tradeDate, price: t.price, vol: t.volume })),
      }
    })

    if (fmt === 'json') {
      body += JSON.stringify({ pairs: pairData }, null, 2) + '\n\n'
    } else if (fmt === 'yaml') {
      body += '# ===== 配对交易 =====\n'
      for (const p of pairData) {
        body += `- code: ${p.code}  ${p.status}  pnl:${p.pnlPct}%\n`
        body += `  buys: ${(p.buys as any[]).map((b: any) => `${b.date}@${b.price}x${b.vol}`).join(', ')}\n`
        if ((p.sells as any[]).length > 0) {
          body += `  sells: ${(p.sells as any[]).map((s: any) => `${s.date}@${s.price}x${s.vol}`).join(', ')}\n`
        }
      }
      body += '\n'
    } else {
      body += '## 配对交易\n'
      for (const p of pairData) {
        const buys = (p.buys as any[]).map((b: any) => `${b.date} ${b.price}×${b.vol}`).join(', ')
        const sells = (p.sells as any[]).map((s: any) => `${s.date} ${s.price}×${s.vol}`).join(', ') || '未卖出'
        body += `### ${p.name} — ${p.status}\n`
        body += `- 买入: ${buys}\n- 卖出: ${sells}\n- 盈亏: ${p.pnl}元 (${p.pnlPct}%)\n`
      }
      body += '\n'
    }
  }

  if (selectedSources.includes('trades') && pairs.length > 0) {
    const allTrades = pairs.flatMap((p: any) => [
      ...(p.buyTrades || []).map((t: any) => ({ ...t, direction: '买入' })),
      ...(p.sellTrades || []).map((t: any) => ({ ...t, direction: '卖出' })),
    ]).sort((a: any, b: any) => (a.tradeDate || '').localeCompare(b.tradeDate || ''))

    if (fmt === 'json') {
      body += JSON.stringify({ trades: allTrades }, null, 2) + '\n\n'
    } else if (fmt === 'yaml') {
      body += '# ===== 交易流水 =====\n'
      for (const t of allTrades) {
        body += `- ${t.tradeDate} ${t.direction} ${t.name || t.code} ¥${t.price}×${t.volume} ￥${t.amount?.toFixed(2)}\n`
      }
      body += '\n'
    } else {
      body += '## 交易流水\n'
      body += '| 日期 | 方向 | 股票 | 价格 | 数量 | 金额 |\n|------|------|------|------|------|------|\n'
      for (const t of allTrades) {
        body += `| ${t.tradeDate} | ${t.direction === '买入' ? '🟢买入' : '🔴卖出'} | ${t.name || t.code} | ${t.price} | ${t.volume} | ¥${t.amount?.toFixed(2)} |\n`
      }
      body += '\n'
    }
  }

  const suffix = `---
请严格按照以下格式输出分析结果：

## 组合现状评估
2-3 段文字分析

## 个股持仓分析
每只股票一段

## 后续操作建议
- 优先关注：
- 调仓建议：
- 止盈止损：

## 历史操作复盘
- 主要问题：
- 改进建议：

## 综合评分
{0-100 分}
`

  return prefix + body + suffix
}

function downloadFile(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = filename
  document.body.appendChild(a); a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

interface Props {
  open: boolean
  onClose: () => void
  summary: any
  positions: any[]
  pairs: any[]
  analysisCache: Record<string, any>
}

export default function PortfolioAiModal({ open, onClose, summary, positions, pairs, analysisCache }: Props) {
  const isMobile = useIsMobile()
  const [messageApi, contextHolder] = message.useMessage()

  // 数据源选择
  const [selectedSources, setSelectedSources] = useState<string[]>(DATA_SOURCES.map(d => d.key))
  // 导出格式 — 默认 MD
  const [format, setFormat] = useState<string>('md')
  // AI 分析状态
  const [analyzing, setAnalyzing] = useState(false)
  const [result, setResult] = useState<string>('')
  const [provider, setProvider] = useState<string>('')
  const [lastAiId, setLastAiId] = useState<number | null>(null)
  // 历史记录
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [showHistory, setShowHistory] = useState(false)
  const [historyLoading, setHistoryLoading] = useState(false)
  // AI 设置弹窗
  const [providerModalOpen, setProviderModalOpen] = useState(false)
  const [providerName, setProviderName] = useState('')
  const [providerUrl, setProviderUrl] = useState('')
  const [providerModel, setProviderModel] = useState('')
  const [providerKey, setProviderKey] = useState('')

  // 数据预览
  const previewText = useMemo(() => {
    return buildPrompt(summary, positions, analysisCache, pairs, selectedSources, format)
  }, [summary, positions, analysisCache, pairs, selectedSources, format])

  // 加载 provider 配置
  const loadProviders = async () => {
    try {
      const res = await axios.get(`${API}/position/ai-providers`)
      const list = res.data || []
      if (list.length > 0) {
        setProviderName(list[0].name || '')
        setProviderUrl(list[0].base_url || '')
        setProviderModel(list[0].model || '')
        setProviderKey(list[0].api_key || '')
      }
    } catch { /* ignore */ }
  }

  useEffect(() => { if (open) loadProviders() }, [open])

  // 开始 AI 分析
  const handleAnalyze = async () => {
    if (analyzing) return
    setAnalyzing(true)
    setResult('')
    try {
      const res = await axios.post(`${API}/position/ai-portfolio-review`, { prompt: previewText })
      const content = res.data.content || ''
      setResult(content)
      setProvider(res.data.provider || 'deepseek')

      // 异步保存
      try {
        const saveRes = await axios.post(`${API}/position/ai-portfolio-save`, {
          provider: res.data.provider || 'deepseek',
          inputSummary: previewText.slice(0, 5000),
          resultContent: content,
          dataSources: selectedSources.join(','),
          format,
        })
        setLastAiId(saveRes.data.id)
      } catch { /* save is best-effort */ }

      messageApi.success('分析完成')
    } catch (e: any) {
      const errMsg = e.response?.data?.error || 'AI 分析失败，请检查 provider 配置'
      messageApi.error(errMsg)
      setResult(`## 错误\n\n${errMsg}\n\n请点击 ⚙️ 设置 配置 AI Provider。`)
    } finally {
      setAnalyzing(false)
    }
  }

  // 加载历史
  const loadHistory = async () => {
    setHistoryLoading(true)
    try {
      const res = await axios.get(`${API}/position/ai-portfolio-history?limit=20`)
      setHistory(res.data || [])
    } catch { messageApi.error('加载历史失败') }
    finally { setHistoryLoading(false) }
  }

  const openHistory = () => { setShowHistory(true); loadHistory() }

  // 加载历史记录详情
  const loadHistoryDetail = async (id: number) => {
    try {
      const res = await axios.get(`${API}/position/ai-portfolio-history/${id}`)
      setResult(res.data.result_content || '')
      setProvider(res.data.provider || '')
      setShowHistory(false)
    } catch { messageApi.error('加载历史详情失败') }
  }

  // 删除历史
  const deleteHistory = async (id: number) => {
    try {
      await axios.delete(`${API}/position/ai-portfolio-history/${id}`)
      setHistory(prev => prev.filter(h => h.id !== id))
      messageApi.success('已删除')
    } catch { messageApi.error('删除失败') }
  }

  // 保存 provider
  const saveProvider = async () => {
    try {
      await axios.post(`${API}/position/ai-providers`, [{
        name: providerName, base_url: providerUrl, model: providerModel, api_key: providerKey,
      }])
      messageApi.success('保存成功')
      setProviderModalOpen(false)
    } catch { messageApi.error('保存失败') }
  }

  // 下载 prompt 数据
  const downloadData = () => {
    const ext = format === 'json' ? 'json' : format === 'yaml' ? 'yaml' : 'md'
    const mime = format === 'json' ? 'application/json' : 'text/plain'
    downloadFile(previewText, `portfolio_data.${ext}`, mime)
    messageApi.success(`已下载 portfolio_data.${ext}`)
  }

  // 下载分析结果
  const downloadResult = () => {
    if (!result) return
    downloadFile(result, `ai_portfolio_analysis_${new Date().toISOString().slice(0, 10)}.md`, 'text/markdown')
    messageApi.success('已下载分析结果')
  }

  // 复制结果
  const copyResult = async () => {
    try {
      await navigator.clipboard.writeText(result)
      messageApi.success('已复制到剪贴板')
    } catch { messageApi.error('复制失败') }
  }

  return (
    <>
      {contextHolder}
      <Modal title={
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          🤖 AI 投资组合分析
          <Tooltip title="AI Provider 设置">
            <Button type="text" size="small" icon={<SettingOutlined />}
              onClick={(e) => { e.stopPropagation(); setProviderModalOpen(true) }} />
          </Tooltip>
        </div>
      }
        open={open} onCancel={onClose}
        footer={null} width={isMobile ? '98%' : 820}
        styles={{ body: { maxHeight: 'calc(100vh - 200px)', overflowY: 'auto', padding: '16px 24px' } }}
      >
        {/* 数据源选择 */}
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#888', marginBottom: 8 }}>📋 选择分析数据源</div>
          <Checkbox.Group
            value={selectedSources}
            onChange={(vals) => setSelectedSources(vals as string[])}
            options={DATA_SOURCES.map(d => ({
              label: <span style={{ fontSize: 14 }}>{d.label} <span style={{ color: '#aaa', fontSize: 12 }}>{d.desc}</span></span>,
              value: d.key,
            }))}
          />
        </div>

        {/* 格式选择 + 操作按钮 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#888' }}>📄 导出格式：</div>
          <Radio.Group value={format} onChange={e => setFormat(e.target.value)}>
            <Radio.Button value="json">JSON</Radio.Button>
            <Radio.Button value="yaml">YAML</Radio.Button>
            <Radio.Button value="md">Markdown</Radio.Button>
          </Radio.Group>
          <Button icon={<DownloadOutlined />} onClick={downloadData}>下载数据</Button>
          <Button icon={<HistoryOutlined />} onClick={openHistory}>历史记录</Button>
        </div>

{/* 数据预览（可折叠） */}
        <details style={{ marginBottom: 16 }}>
          <summary style={{ fontSize: 13, color: '#888', cursor: 'pointer', userSelect: 'none' }}>
            📝 数据预览（{previewText.length} 字符）
          </summary>
          <pre style={{
            fontSize: 12, maxHeight: 240, overflow: 'auto', padding: 10,
            background: 'var(--color-bg-secondary)', borderRadius: 6,
            marginTop: 6, lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-all'
          }}>{previewText.slice(0, 3000)}{previewText.length > 3000 ? '\n...(截断)' : ''}</pre>
        </details>

        {/* 分析按钮 */}
        <div style={{ marginBottom: 20 }}>
          <Button type="primary" loading={analyzing}
            onClick={handleAnalyze} style={{ marginRight: 8 }}>
            🤖 {analyzing ? '分析中...' : '开始分析'}
          </Button>
          {result && (
            <>
              <Button icon={<ReloadOutlined />} onClick={handleAnalyze} style={{ marginRight: 8 }}>重新分析</Button>
              <Button icon={<CopyOutlined />} onClick={copyResult} style={{ marginRight: 8 }}>复制结果</Button>
              <Button icon={<DownloadOutlined />} onClick={downloadResult}>导出结果</Button>
            </>
          )}
        </div>

        {/* 分析结果 */}
        {result && (
          <div style={{
            borderTop: '1px solid var(--color-border)', paddingTop: 16,
          }}>
            <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 10 }}>📊 分析结果</div>
            <div style={{
              fontSize: 14, lineHeight: 1.8, color: 'var(--color-text)',
              padding: 14, background: 'var(--color-bg-secondary)', borderRadius: 8,
              maxHeight: 480, overflow: 'auto',
            }}>
              {result.split('\n').map((line, i) => {
                if (line.startsWith('## ')) return <div key={i} style={{ fontSize: 16, fontWeight: 700, marginTop: 14, marginBottom: 8 }}>{line.replace('## ', '')}</div>
                if (line.startsWith('### ')) return <div key={i} style={{ fontSize: 15, fontWeight: 600, marginTop: 10, marginBottom: 6 }}>{line.replace('### ', '')}</div>
                if (line.startsWith('- **')) return <div key={i} style={{ marginLeft: 10, marginBottom: 3 }}>{line}</div>
                if (line.startsWith('- ')) return <div key={i} style={{ marginLeft: 6, marginBottom: 2 }}>{line}</div>
                if (line.startsWith('| ')) return <div key={i} style={{ fontFamily: 'monospace', fontSize: 13 }}>{line}</div>
                if (line.trim() === '') return <div key={i} style={{ height: 6 }} />
                return <div key={i} style={{ marginBottom: 3 }}>{line}</div>
              })}
            </div>
            <div style={{ fontSize: 12, color: '#aaa', marginTop: 10, display: 'flex', justifyContent: 'space-between' }}>
              <span>提供商: {provider || '--'} {lastAiId ? `| ID: ${lastAiId}` : ''}</span>
              <span>{new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}</span>
            </div>
          </div>
        )}

        {/* 历史记录侧边栏 */}
        <Modal title="📜 AI 分析历史记录" open={showHistory}
          onCancel={() => setShowHistory(false)} footer={null}
          width={isMobile ? '95%' : 540}
        >
          {historyLoading ? <div style={{ textAlign: 'center', padding: 40 }}><Spin /></div> : (
            history.length === 0 ? <Empty description="暂无历史记录" /> : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {history.map(h => (
                  <div key={h.id} style={{
                    padding: '12px 14px', borderRadius: 8, border: '1px solid var(--color-border)',
                    cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                  }}>
                    <div style={{ flex: 1, overflow: 'hidden' }} onClick={() => loadHistoryDetail(h.id)}>
                      <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                        {h.provider || '--'} <Tag style={{ fontSize: 12 }}>{h.format}</Tag>
                        <Tag style={{ fontSize: 12 }}>{h.data_sources}</Tag>
                      </div>
                      <div style={{ fontSize: 12, color: '#888' }}>{new Date(h.created_at).toLocaleString('zh-CN')}</div>
                      <div style={{ fontSize: 11, color: '#aaa', marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {h.preview?.slice(0, 100)}
                      </div>
                    </div>
                    <Button type="text" size="small" danger
                      onClick={(e) => { e.stopPropagation(); deleteHistory(h.id) }}
                    >删除</Button>
                  </div>
                ))}
              </div>
            )
          )}
        </Modal>

        {/* AI Provider 设置弹窗 */}
        <Modal title="⚙️ AI Provider 配置" open={providerModalOpen}
          onCancel={() => setProviderModalOpen(false)}
          onOk={saveProvider} okText="保存"
          width={isMobile ? '95%' : 500}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6, color: '#888' }}>提供商名称</div>
              <input style={{ width: '100%', padding: '8px 12px', borderRadius: 6, border: '1px solid var(--color-border)', fontSize: 14 }}
                value={providerName} onChange={e => setProviderName(e.target.value)} placeholder="deepseek" />
            </div>
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6, color: '#888' }}>API 地址</div>
              <input style={{ width: '100%', padding: '8px 12px', borderRadius: 6, border: '1px solid var(--color-border)', fontSize: 14 }}
                value={providerUrl} onChange={e => setProviderUrl(e.target.value)} placeholder="https://api.deepseek.com" />
            </div>
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6, color: '#888' }}>模型</div>
              <select style={{ width: '100%', padding: '8px 12px', borderRadius: 6, border: '1px solid var(--color-border)', fontSize: 14 }}
                value={providerModel} onChange={e => setProviderModel(e.target.value)}>
                <option value="deepseek-v4-flash">deepseek-v4-flash</option>
                <option value="deepseek-v4-pro">deepseek-v4-pro</option>
              </select>
            </div>
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6, color: '#888' }}>API Key</div>
              <input type="password" style={{ width: '100%', padding: '8px 12px', borderRadius: 6, border: '1px solid var(--color-border)', fontSize: 14 }}
                value={providerKey} onChange={e => setProviderKey(e.target.value)} placeholder="sk-..." />
            </div>
          </div>
        </Modal>
      </Modal>
    </>
  )
}