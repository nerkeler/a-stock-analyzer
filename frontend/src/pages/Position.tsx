import React, { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Card, Table, Button, Modal, Form, Input, InputNumber, Tag, message, Progress, Spin, AutoComplete } from 'antd'
import { PlusOutlined, CaretRightOutlined, CaretDownOutlined } from '@ant-design/icons'
import axios from 'axios'
import KLineChart from '../components/KLineChart'
import { fmtVolume } from '../utils/format'
import OperationAnalysisTab from './OperationAnalysisTab'
import AccountInfoTab from './AccountInfoTab'
import { useIsMobile } from '../hooks/useIsMobile'
import PortfolioAiModal from './PositionAiModal'

const API = '/api'

interface Position {
  code: string
  name: string
  volume: number
  avgCost: number
  cost: number
  price: number
  value: number
  pnl: number
  pnlPct: number
  holdingDays?: number
  sector?: string
  trendScore?: number
  scoreDelta?: number        // 趋势方向变化
  supportLevels?: { support: number; resistance: number; ma20: number; ma60: number }
  holdingAdvice?: string     // 持仓操作建议
  advice?: string
  riskLevel?: string
  topReasons?: string[]
  yesterdayPrice?: number
  dayPnl?: number
}

interface Trade {
  id: number
  code: string
  name: string
  type: 'BUY' | 'SELL'
  price: number
  volume: number
  amount: number
  tradeDate: string
  note: string
}

// 买卖配对视图
interface TradePair {
  code: string
  name: string
  buyTrades: Trade[]
  sellTrades: Trade[]
  buyTotalAmount: number
  sellTotalAmount: number
  buyTotalVolume: number
  sellTotalVolume: number
  pnl: number       // 卖出金额 - 买入金额
  pnlPct: number     // pnl / buyTotalAmount * 100
}

// 按股票聚合买卖记录
function groupTrades(trades: Trade[], priceMap?: Record<string, number>): TradePair[] {
  const map = new Map<string, TradePair>()
  for (const t of trades) {
    if (!map.has(t.code)) {
      map.set(t.code, { code: t.code, name: t.name, buyTrades: [], sellTrades: [], buyTotalAmount: 0, sellTotalAmount: 0, buyTotalVolume: 0, sellTotalVolume: 0, pnl: 0, pnlPct: 0 })
    }
    const p = map.get(t.code)!
    if (t.type === 'BUY') {
      p.buyTrades.push(t)
      p.buyTotalAmount += t.amount
      p.buyTotalVolume += t.volume
    } else {
      p.sellTrades.push(t)
      p.sellTotalAmount += t.amount
      p.sellTotalVolume += t.volume
    }
  }
  for (const p of map.values()) {
    const remainingVol = p.buyTotalVolume - p.sellTotalVolume
    const currentPrice = priceMap?.[p.code] ?? 0
    if (remainingVol > 0 && currentPrice > 0) {
      // 未清仓：总盈亏 = 剩余持仓市值 + 已卖出金额 - 总买入金额
      p.pnl = remainingVol * currentPrice + p.sellTotalAmount - p.buyTotalAmount
    } else {
      // 已清仓：只算已实现盈亏
      p.pnl = p.sellTotalAmount - p.buyTotalAmount
    }
    p.pnlPct = p.buyTotalAmount > 0 ? (p.pnl / p.buyTotalAmount) * 100 : 0
  }
  return Array.from(map.values())
}

interface Summary {
  totalCost: number
  totalValue: number
  totalPnl: number
  totalPnlPct: number
  count: number
  totalDailyPnl: number
  totalWeeklyPnl: number
  totalMonthlyPnl: number
  avgTrendScore?: number
  styleMatch?: string
  sectorConcentration?: Record<string, { count: number; percentage: number }>
  riskSignals?: string[]
  availableFunds?: number
  totalAssets?: number
}

interface SearchResult { code: string; name: string }

interface KLineItem {
  date: string
  open: number
  close: number
  high: number
  low: number
  volume?: number
}

// 小数字卡片（盈亏专用）
// PnlCard removed (unused)

// 盈亏进度条（表格用）
function PnlBar({ pnl, pnlPct }: { pnl: number; pnlPct: number }) {
  const absMax = Math.max(Math.abs(pnlPct), 15)
  const width = Math.min(Math.abs(pnlPct) / absMax * 100, 100)
  const positive = pnl >= 0
  const barColor = positive ? 'var(--color-danger)' : 'var(--color-success)'
  const barBg = 'var(--pnl-bar-bg)'
  return (
    <div style={{ minWidth: 80 }}>
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        justifyContent: 'space-between',
      }}>
        <span style={{
          color: barColor,
          fontWeight: 700,
          fontSize: 14,
          minWidth: 72,
          textAlign: 'right',
        }}>
          {positive ? '+' : ''}{pnl.toFixed(2)}
        </span>
        <Tag
          style={{
            background: positive ? 'var(--pnl-positive-bg)' : 'var(--pnl-negative-bg)',
            border: `1px solid ${positive ? 'var(--color-danger)' : 'var(--color-success)'}33`,
            color: barColor,
            fontWeight: 700,
            fontSize: 12,
            borderRadius: 4,
          }}
        >
          {positive ? '+' : ''}{pnlPct.toFixed(2)}%
        </Tag>
      </div>
      <div style={{
        marginTop: 4,
        height: 4,
        background: barBg,
        borderRadius: 2,
        overflow: 'hidden',
      }}>
        <div style={{
          width: `${width}%`,
          height: '100%',
          background: barColor,
          borderRadius: 2,
          transition: 'width 0.3s',
        }} />
      </div>
    </div>
  )
}

// 趋势分徽章 + 方向指示
function TrendBadge({ score, delta }: { score?: number; delta?: number }) {
  if (score == null) return null
  const color = score >= 60 ? '#52c41a' : score >= 40 ? '#faad14' : '#ff4d4f'
  const deltaIcon = delta != null ? (delta > 3 ? '↑' : delta < -3 ? '↓' : '→') : ''
  const deltaColor = delta != null ? (delta > 3 ? '#52c41a' : delta < -3 ? '#ff4d4f' : '#aaa') : '#aaa'
  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
      <Tag style={{ background: color + '22', color, border: `1px solid ${color}44`, borderRadius: 4, fontWeight: 700 }}>
        {score}
      </Tag>
      {deltaIcon && <span style={{ color: deltaColor, fontSize: 12, fontWeight: 600 }}>{deltaIcon}</span>}
    </span>
  )
}

// 建议标签
function AdviceTag({ advice }: { advice?: string }) {
  if (!advice) return null
  return (
    <Tag color={
      advice === '强势持有' ? 'success' :
      advice === '加仓机会' ? 'processing' :
      advice === '减仓观察' ? 'warning' :
      advice === '止损离场' ? 'error' : 'default'
    } style={{ borderRadius: 4, fontSize: 11 }}>
      {advice}
    </Tag>
  )
}

function TrendHealthCard({ summary, loading, positions, pairs, onAiClick, isMobile }:
  { summary: Summary; loading?: boolean; positions?: Position[]; pairs?: TradePair[]; onAiClick?: () => void; isMobile: boolean }) {
  const avgScore = summary.avgTrendScore ?? 50
  const styleMatch = summary.styleMatch ?? '平衡型'
  const riskSignals = summary.riskSignals ?? []
  const sectorConc = summary.sectorConcentration ?? {}
  const hasTrendData = summary.avgTrendScore != null

  const topSector = Object.entries(sectorConc).sort((a, b) => b[1].percentage - a[1].percentage)[0]
  const topSectorName = topSector ? topSector[0] : ''
  const topSectorPct = topSector ? topSector[1].percentage : 0

  const scoreColor = !hasTrendData ? '#ccc' : avgScore >= 60 ? '#52c41a' : avgScore >= 40 ? '#faad14' : '#ff4d4f'

  return (
    <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : '2fr 1fr 2fr 1.5fr 1.5fr', gap: isMobile ? 8 : 10, marginBottom: 12 }}>
      <Card size="small" style={{ borderRadius: 8, transition: 'box-shadow 0.2s, transform 0.2s', cursor: 'default' }} styles={{ body: { padding: isMobile ? '8px 10px' : '10px 12px' } }}
        onMouseEnter={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = '0 6px 20px rgba(0,0,0,0.12)'; c.style.transform = 'translateY(-2px)' } }}
        onMouseLeave={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = ''; c.style.transform = '' } }}>
        <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginBottom: 6, fontWeight: 500 }}>组合健康分 {loading ? <Spin size="small" style={{ marginLeft: 4 }} /> : null}</div>
        {!hasTrendData ? <div style={{ height: 20, background: '#f0f0f0', borderRadius: 4 }} /> : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Progress percent={avgScore} size="small" showInfo={false} strokeColor={scoreColor} trailColor="var(--pnl-bar-bg)" style={{ flex: 1, margin: 0 }} />
            <span style={{ fontSize: 14, fontWeight: 800, color: scoreColor, minWidth: 36 }}>{avgScore.toFixed(0)}分</span>
          </div>
        )}
      </Card>
      <Card size="small" style={{ borderRadius: 8, transition: 'box-shadow 0.2s, transform 0.2s', cursor: 'default' }} styles={{ body: { padding: isMobile ? '8px 10px' : '10px 12px', textAlign: 'center' } }}
        onMouseEnter={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = '0 6px 20px rgba(0,0,0,0.12)'; c.style.transform = 'translateY(-2px)' } }}
        onMouseLeave={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = ''; c.style.transform = '' } }}>
        <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginBottom: 4, fontWeight: 500 }}>风格</div>
        {!hasTrendData ? <div style={{ height: 22, background: '#f0f0f0', borderRadius: 4 }} /> : (
          <Tag color={styleMatch === '进攻型' ? 'success' : styleMatch === '防御型' ? 'warning' : 'processing'} style={{ borderRadius: 4, fontWeight: 600 }}>{styleMatch}</Tag>
        )}
      </Card>
      <Card size="small" style={{ borderRadius: 8, transition: 'box-shadow 0.2s, transform 0.2s', cursor: 'default' }} styles={{ body: { padding: isMobile ? '8px 10px' : '10px 12px' } }}
        onMouseEnter={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = '0 6px 20px rgba(0,0,0,0.12)'; c.style.transform = 'translateY(-2px)' } }}
        onMouseLeave={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = ''; c.style.transform = '' } }}>
        <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginBottom: 4, fontWeight: 500 }}>预警信号</div>
        {!hasTrendData ? <div style={{ height: 20, background: '#f0f0f0', borderRadius: 4 }} /> :
         riskSignals.length === 0 ? <span style={{ color: 'var(--color-success)', fontSize: 12 }}>暂无预警 ✓</span> :
         <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>{riskSignals.map((s, i) => <Tag key={i} color="error" style={{ borderRadius: 4, fontSize: 10 }}>{s}</Tag>)}</div>}
      </Card>
      <Card size="small" style={{ borderRadius: 8, transition: 'box-shadow 0.2s, transform 0.2s', cursor: 'default' }} styles={{ body: { padding: isMobile ? '8px 10px' : '10px 12px' } }}
        onMouseEnter={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = '0 6px 20px rgba(0,0,0,0.12)'; c.style.transform = 'translateY(-2px)' } }}
        onMouseLeave={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = ''; c.style.transform = '' } }}>
        <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginBottom: 4, fontWeight: 500 }}>板块集中</div>
        {topSectorName ? <span><Tag style={{ borderRadius: 4, fontSize: 11 }}>{topSectorName}</Tag><span style={{ fontSize: 12, fontWeight: 700, marginLeft: 4 }}>{topSectorPct}%</span></span> : <span style={{ color: 'var(--color-text-secondary)', fontSize: 12 }}>暂无</span>}
      </Card>
      <Card size="small" style={{ borderRadius: 8, transition: 'box-shadow 0.2s, transform 0.2s', cursor: 'pointer', background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)', color: '#fff' }} styles={{ body: { padding: isMobile ? '8px 10px' : '10px 12px' } }}
        onClick={onAiClick}
        onMouseEnter={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = '0 6px 20px rgba(0,0,0,0.2)'; c.style.transform = 'translateY(-2px)' } }}
        onMouseLeave={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = ''; c.style.transform = '' } }}>
        <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.7)', marginBottom: 4, fontWeight: 500 }}>🤖 AI 分析</div>
        <div style={{ fontSize: 12, fontWeight: 600, color: '#fff' }}>组合诊断 · 操作建议</div>
        <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.5)', marginTop: 2 }}>
          {positions?.length || 0}只股票 · {pairs?.length || 0}个波段
        </div>
      </Card>
    </div>
  )
}

// 盈亏统计：热力图 + 列表
function PnLStatistics({ pairs, isMobile }: { pairs: TradePair[]; isMobile: boolean }) {
  if (!pairs.length) {
    return <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-secondary)' }}>暂无交易记录</div>
  }

  // 按盈亏率排序（从高到低）
  const sorted = [...pairs].sort((a, b) => b.pnlPct - a.pnlPct)

  // 计算色阶
  const maxPnl = Math.max(...sorted.map(p => p.pnlPct), 0.01)
  const minLoss = Math.min(...sorted.map(p => p.pnlPct), -0.01)
  const absRange = Math.max(maxPnl, Math.abs(minLoss))

  const heatColor = (pnlPct: number): string => {
    if (pnlPct >= 0) {
      const intensity = Math.min(pnlPct / absRange, 1)
      const r = Math.round(34 + (255 - 34) * intensity)
      const g = Math.round(197 - (197 - 50) * intensity)
      const b = Math.round(94 - 94 * intensity)
      return `rgb(${r},${g},${b})`
    } else {
      const intensity = Math.min(Math.abs(pnlPct) / absRange, 1)
      const r = Math.round(255 - (255 - 239) * intensity)
      const g = Math.round(77 - (77 - 68) * intensity)
      const b = Math.round(79 - (79 - 68) * intensity)
      return `rgb(${r},${g},${b})`
    }
  }

  const textColorForBg = (pnlPct: number): string => {
    return Math.abs(pnlPct) / absRange > 0.6 ? '#fff' : 'var(--color-text)'
  }

  const statusText = (p: TradePair): string => {
    if (p.sellTrades.length === 0) return '持仓中'
    if (p.sellTotalVolume < p.buyTotalVolume) return '部分持仓'
    return '已清仓'
  }

  return (
    <div style={{ marginTop: 8 }}>
      {/* 热力图 */}
      <div style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
          📊 盈亏分布热力图
          <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--color-text-secondary)' }}>
            色阶：红色亏损 → 绿色盈利
          </span>
        </div>
        <div style={{
          display: 'grid',
          gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(auto-fill, minmax(180px, 1fr))',
          gap: isMobile ? 6 : 8,
        }}>
          {sorted.map(p => {
            const bg = heatColor(p.pnlPct)
            const fg = textColorForBg(p.pnlPct)
            return (
              <div
                key={p.code}
                style={{
                  background: bg,
                  color: fg,
                  borderRadius: 8,
                  padding: isMobile ? '10px 10px' : '12px 14px',
                  cursor: 'default',
                  transition: 'transform 0.15s, box-shadow 0.15s',
                }}
                onMouseEnter={e => {
                  e.currentTarget.style.transform = 'translateY(-2px)'
                  e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.15)'
                }}
                onMouseLeave={e => {
                  e.currentTarget.style.transform = ''
                  e.currentTarget.style.boxShadow = ''
                }}
              >
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>{p.name}</div>
                <div style={{ fontSize: 11, opacity: 0.8, marginBottom: 6 }}>{p.code}</div>
                <div style={{ fontWeight: 800, fontSize: 18, fontFamily: 'monospace' }}>
                  {p.pnl >= 0 ? '+' : ''}{Math.round(p.pnl).toLocaleString()}
                </div>
                <div style={{ fontSize: 12, fontWeight: 600, opacity: 0.9 }}>
                  {p.pnl >= 0 ? '+' : ''}{p.pnlPct.toFixed(2)}%
                </div>
                <div style={{ fontSize: 10, opacity: 0.7, marginTop: 4 }}>
                  {statusText(p)}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* 盈亏列表 */}
      <div>
        <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
          📋 盈亏明细表
        </div>
        <Table
          dataSource={sorted}
          rowKey="code"
          pagination={{ pageSize: 10, size: 'small' }}
          size="small"
          scroll={{ x: isMobile ? 820 : undefined }}
          columns={[
            {
              title: '股票',
              dataIndex: 'name',
              key: 'name',
              width: 140,
              render: (v: string, r: TradePair) => (
                <span>
                  <strong>{v}</strong>
                  <span style={{ color: 'var(--color-text-secondary)', fontSize: 11, marginLeft: 6 }}>{r.code}</span>
                </span>
              ),
            },
            {
              title: '买入总额',
              dataIndex: 'buyTotalAmount',
              key: 'buyTotalAmount',
              width: 110,
              align: 'right',
              render: (v: number) => <span style={{ fontFamily: 'monospace' }}>¥{v.toLocaleString('zh', { minimumFractionDigits: 2 })}</span>,
            },
            {
              title: '卖出总额',
              dataIndex: 'sellTotalAmount',
              key: 'sellTotalAmount',
              width: 110,
              align: 'right',
              render: (v: number, r: TradePair) => {
                let text = '--'
                if (r.sellTrades.length > 0) {
                  text = '¥' + v.toLocaleString('zh', { minimumFractionDigits: 2 })
                }
                return <span style={{ fontFamily: 'monospace' }}>{text}</span>
              },
            },
            {
              title: '盈亏额',
              dataIndex: 'pnl',
              key: 'pnl',
              width: 110,
              align: 'right',
              render: (v: number) => {
                const color = v >= 0 ? 'var(--color-danger)' : 'var(--color-success)'
                const sign = v >= 0 ? '+' : ''
                return <span style={{ fontFamily: 'monospace', fontWeight: 700, color }}>{sign}¥{Math.round(v).toLocaleString()}</span>
              },
              sorter: (a, b) => a.pnl - b.pnl,
            },
            {
              title: '盈亏率',
              dataIndex: 'pnlPct',
              key: 'pnlPct',
              width: 80,
              align: 'right',
              render: (v: number) => {
                const color = v >= 0 ? 'var(--color-danger)' : 'var(--color-success)'
                const sign = v >= 0 ? '+' : ''
                return <span style={{ fontFamily: 'monospace', fontWeight: 600, color }}>{sign}{v.toFixed(2)}%</span>
              },
              sorter: (a, b) => a.pnlPct - b.pnlPct,
              defaultSortOrder: 'descend',
            },
            {
              title: '状态',
              key: 'status',
              width: 80,
              render: (_: unknown, r: TradePair) => {
                if (r.sellTrades.length === 0) return <Tag color="orange" style={{ borderRadius: 4, fontWeight: 600, fontSize: 11 }}>持仓中</Tag>
                if (r.sellTotalVolume < r.buyTotalVolume) return <Tag color="cyan" style={{ borderRadius: 4, fontWeight: 600, fontSize: 11 }}>部分持仓</Tag>
                return <Tag color="blue" style={{ borderRadius: 4, fontWeight: 600, fontSize: 11 }}>已清仓</Tag>
              },
            },
          ]}
        />
      </div>
    </div>
  )
}

function AssetCurve({ totalValue: _tv, availableFunds: _af, isMobile: _isMobile }: { totalValue: number; availableFunds: number; isMobile: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [hoverInfo, setHoverInfo] = useState<{ x: number; y: number; label: string; value: number } | null>(null)
  const historyRef = useRef<{ t: string; v: number }[]>([])

  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return
    const ctx = canvas.getContext('2d'); if (!ctx) return
    try {
      const raw = JSON.parse(localStorage.getItem('position_asset_history') || '[]') as { t: string; v: number }[]
      // 按日聚合：取每天最后一条
      const dayMap = new Map<string, number>()
      raw.forEach(function(d) { dayMap.set(d.t.slice(0, 10), d.v) })
      historyRef.current = Array.from(dayMap.entries()).sort(function(a, b) { return a[0].localeCompare(b[0]) }).map(function(e) { return { t: e[0], v: e[1] } })
    } catch { historyRef.current = [] }
    const data = historyRef.current; const dpr = window.devicePixelRatio || 1
    const w = canvas.clientWidth; const h = canvas.clientHeight
    canvas.width = w * dpr; canvas.height = h * dpr; ctx.scale(dpr, dpr)
    if (data.length < 2) { ctx.fillStyle = '#aaa'; ctx.font = '13px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('数据不足，持仓后会在此显示资产曲线', w / 2, h / 2); return }
    const P = { t: 12, r: 12, b: 22, l: 60 }; const cw = w - P.l - P.r; const ch = h - P.t - P.b
    const vals = data.map(function(d) { return d.v }); const minV = Math.min.apply(null, vals); const maxV = Math.max.apply(null, vals); const range = maxV - minV || 1
    const yMin = minV - range * 0.08; const yMax = maxV + range * 0.08
    function xs(i: number) { return P.l + (i / (data.length - 1)) * cw }
    function ys(v: number) { return P.t + ch - ((v - yMin) / (yMax - yMin)) * ch }
    ctx.strokeStyle = 'rgba(128,128,128,0.12)'; ctx.lineWidth = 1
    for (var i = 0; i <= 4; i++) { var y = P.t + (ch / 4) * i; ctx.beginPath(); ctx.moveTo(P.l, y); ctx.lineTo(w - P.r, y); ctx.stroke() }
    ctx.fillStyle = '#999'; ctx.font = '11px monospace'; ctx.textAlign = 'right'
    for (var i = 0; i <= 4; i++) { var y = P.t + (ch / 4) * i; ctx.fillText(Math.round(yMax - (yMax - yMin) * (i / 4)).toLocaleString(), P.l - 6, y + 4) }
    ctx.beginPath(); ctx.moveTo(xs(0), ch + P.t); data.forEach(function(d, i) { ctx.lineTo(xs(i), ys(d.v)) }); ctx.lineTo(xs(data.length - 1), ch + P.t); ctx.closePath()
    var up = vals[vals.length - 1] >= vals[0]
    var g = ctx.createLinearGradient(0, P.t, 0, ch + P.t); g.addColorStop(0, up ? 'rgba(234,67,53,0.25)' : 'rgba(52,168,83,0.25)'); g.addColorStop(1, up ? 'rgba(234,67,53,0.02)' : 'rgba(52,168,83,0.02)'); ctx.fillStyle = g; ctx.fill()
    ctx.beginPath(); data.forEach(function(d, i) { if (i === 0) ctx.moveTo(xs(i), ys(d.v)); else ctx.lineTo(xs(i), ys(d.v)) })
    ctx.strokeStyle = up ? '#ea4335' : '#34a853'; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke()
    var lx = xs(data.length - 1); var ly = ys(data[data.length - 1].v)
    ctx.beginPath(); ctx.arc(lx, ly, 4, 0, Math.PI * 2); ctx.fillStyle = up ? '#ea4335' : '#34a853'; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke()
    ctx.fillStyle = '#999'; ctx.font = '10px monospace'; ctx.textAlign = 'center'
    var n = Math.min(data.length, 6); var step = Math.max(1, Math.floor((data.length - 1) / (n - 1)))
    for (var i = 0; i < data.length; i += step) ctx.fillText(data[i].t.slice(0, 10), xs(i), h - 4)
  })

  const handleMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current; if (!canvas) return
    const rect = canvas.getBoundingClientRect(); const mx = e.clientX - rect.left
    const data = historyRef.current; if (data.length < 2) return
    const cw = canvas.clientWidth - 72
    const idx = Math.round(((mx - 60) / cw) * (data.length - 1))
    if (idx < 0 || idx >= data.length) { setHoverInfo(null); return }
    const d = data[idx]; const P = { t: 12, r: 12, b: 22, l: 60 }; const ch = canvas.clientHeight - P.t - P.b
    const vals = data.map(function(x) { return x.v }); const minV = Math.min.apply(null, vals); const maxV = Math.max.apply(null, vals); var rng = maxV - minV || 1
    const yMin2 = minV - rng * 0.08; const yMax2 = maxV + rng * 0.08
    const xs2 = function(i: number) { return P.l + (i / (data.length - 1)) * (canvas.clientWidth - P.l - P.r) }
    const ys2 = function(v: number) { return P.t + ch - ((v - yMin2) / (yMax2 - yMin2)) * ch }
    setHoverInfo({ x: xs2(idx), y: ys2(d.v), label: d.t, value: d.v })
  }

  return (
    <Card size="small" title={<span style={{ fontSize: 14, fontWeight: 600 }}>📈 资产曲线</span>} style={{ marginTop: 16, borderRadius: 8 }}>
      <div style={{ position: 'relative', height: _isMobile ? 150 : 200 }}>
        <canvas ref={canvasRef} style={{ width: '100%', height: '100%' }} onMouseMove={handleMove} onMouseLeave={function() { setHoverInfo(null) }} />
        {hoverInfo && (
          <div style={{ position: 'absolute', left: hoverInfo.x + 12, top: Math.max(4, hoverInfo.y - 40), background: 'var(--color-bg-card)', border: '1px solid var(--color-border)', borderRadius: 6, padding: '6px 10px', fontSize: 12, pointerEvents: 'none', whiteSpace: 'nowrap', boxShadow: '0 2px 8px rgba(0,0,0,0.1)' }}>
            <div style={{ fontWeight: 600 }}>{hoverInfo.label}</div>
            <div style={{ fontFamily: 'monospace', fontWeight: 700 }}>¥{hoverInfo.value.toLocaleString('zh', { minimumFractionDigits: 2 })}</div>
          </div>
        )}
      </div>
    </Card>
  )
}

export default function Position() {
  const navigate = useNavigate()
  const isMobile = useIsMobile()
  const [positions, setPositions] = useState<Position[]>([])
  const [summary, setSummary] = useState<Summary | null>(null)
  const [tradeModalOpen, setTradeModalOpen] = useState(false)
  const [tradeType, setTradeType] = useState<'BUY' | 'SELL'>('BUY')
  const [form] = Form.useForm()
  const [messageApi, contextHolder] = message.useMessage()
  const [activeTab, setActiveTab] = useState<'position' | 'trades' | 'pnl' | 'operation' | 'account'>('position')
  const [expandedRowKeys, setExpandedRowKeys] = useState<string[]>([])
  const [pairedTrades, setPairedTrades] = useState<TradePair[]>([])
  const [loading, setLoading] = useState(true)
  const [trendLoading, setTrendLoading] = useState(false)
  const [searchOptions, setSearchOptions] = useState<{ value: string; label: React.ReactNode }[]>([])
  const [searching, setSearching] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const searchResultsRef = useRef<Map<string, SearchResult>>(new Map())
  const positionsRef = useRef<Position[]>([])
  const [availableFunds, setAvailableFunds] = useState<number>(() => {
    try { return parseFloat(localStorage.getItem('position_available_funds') || '0') || 0 } catch { return 0 }
  })
  const [showAllScores, setShowAllScores] = useState(false)
  const [fundModalOpen, setFundModalOpen] = useState(false)
  const [fundInput, setFundInput] = useState(0)
  const [detailModalStock, setDetailModalStock] = useState<Position | null>(null)
  const [analysisCache, setAnalysisCache] = useState<Record<string, any>>({})
  const [modalKline, setModalKline] = useState<KLineItem[]>([])
  const [aiModalOpen, setAiModalOpen] = useState(false)


  const loadPositions = () => {
    setLoading(true)
    axios.get(`${API}/position/base`).then(res => {
      const positions = res.data.positions || []
      setPositions(positions)
      positionsRef.current = positions
      const sm = res.data.summary || {}
      setSummary(sm)
      setLoading(false)
      try {
        const funds = sm.availableFunds != null ? sm.availableFunds : (parseFloat(localStorage.getItem('position_available_funds') || '0') || 0)
        setAvailableFunds(funds)
        const asset = (sm.totalValue ?? 0) + funds
        const now = new Date().toISOString().slice(0, 16)
        const history = JSON.parse(localStorage.getItem('position_asset_history') || '[]')
        if (history.length === 0 || history[history.length - 1].t !== now) {
          history.push({ t: now, v: Math.round(asset * 100) / 100 })
          if (history.length > 1000) history.splice(0, history.length - 1000)
          localStorage.setItem('position_asset_history', JSON.stringify(history))
        }
      } catch (e) { /* ignore */ }

      // 基础数据加载后，批量获取趋势分析
      if (positions.length > 0) {
        setTrendLoading(true)
        const codes = positions.map((p: Position) => p.code).join(',')
        axios.get(`${API}/position/analysis/batch?codes=${codes}`).then(batchRes => {
          const analyses = batchRes.data || {}
          setAnalysisCache(analyses)
          const updated = positions.map((p: Position) => {
            const a: Record<string, any> = analyses[p.code]
            if (!a || a.error) return p
            return {
              ...p,
              trendScore: a.score ?? 50,
              scoreDelta: a.scoreDelta ?? 0,
              supportLevels: a.supportLevels ?? undefined,
              holdingAdvice: a.holdingAdvice ?? undefined,
              advice: a.advice ?? '中性等待',
              riskLevel: a.riskLevel ?? '中风险',
              topReasons: a.reasons ?? [],
            }
          })
          setPositions(updated)
          // 一次性计算汇总
          const scores = updated.map((p: Position) => p.trendScore ?? 50)
          const avg = scores.reduce((a: number, b: number) => a + b, 0) / scores.length
          const styleMatch = avg >= 60 ? '进攻型' : avg < 40 ? '防御型' : '平衡型'
          const riskSignals = updated
            .filter((p: Position) => p.advice === '止损离场' || p.advice === '减仓观察')
            .map((p: Position) => p.name + ' ' + p.advice)
          setSummary(prev => prev ? {
            ...prev,
            avgTrendScore: Math.round(avg * 10) / 10,
            styleMatch,
            riskSignals,
          } : prev)
          setTrendLoading(false)
        }).catch(() => {
          setTrendLoading(false)
        })
      }
    }).catch(() => messageApi.error('加载失败'))
  }

  const loadTrades = () => {
    axios.get(`${API}/position/trades?limit=100`).then(res => {
      const td = res.data || []
      // 从当前持仓构建价格映射（用于未清仓股票的总盈亏计算）
      const priceMap: Record<string, number> = {}
      positionsRef.current.forEach(p => { priceMap[p.code] = p.price })
      setPairedTrades(groupTrades(td, priceMap))
    }).catch(() => messageApi.error('加载失败'))
  }

  useEffect(() => {
    loadPositions()
    loadTrades()
  }, [])

  // 详情弹窗打开时获取K线数据
  useEffect(() => {
    if (detailModalStock) {
      axios.get('/api/stock/' + detailModalStock.code + '?period=daily').then(function(res) {
        var raw = Array.isArray(res.data) ? res.data : (res.data?.klines || [])
        var klines = raw.map(function(k: any) { return { date: k.date || k.t || k.d, open: k.open || k.o, close: k.close || k.c, high: k.high || k.h, low: k.low || k.l, volume: k.volume || k.v } })
        setModalKline(klines)
      }).catch(function() { setModalKline([]) })
    }
  }, [detailModalStock])

  // 持仓数据更新时，同步刷新配对视图的盈亏（确保价格数据最新）
  useEffect(() => {
    if (positions.length > 0) {
      const priceMap: Record<string, number> = {}
      positions.forEach(p => { priceMap[p.code] = p.price })
      setPairedTrades(prev => groupTrades(
        prev.flatMap(p => [...p.buyTrades, ...p.sellTrades]),
        priceMap,
      ))
    }
  }, [positions])

  const handleSearch = (value: string) => {
    if (!value.trim()) { setSearchOptions([]); return }
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      setSearching(true)
      axios.get(`/api/stockpick/search?q=${encodeURIComponent(value.trim())}`)
        .then(res => {
          searchResultsRef.current = new Map()
          setSearchOptions(res.data.map((r: SearchResult) => {
            searchResultsRef.current.set(r.code, r)
            return {
              value: r.code,
              label: <span>{r.name} <span style={{ color: '#888', fontSize: 12 }}>{r.code}</span></span>,
            }
          }))
        })
        .catch(() => setSearchOptions([]))
        .finally(() => { setSearching(false) })
    }, 300)
  }

  const handleSelectCode = (code: string) => {
    const result = searchResultsRef.current.get(code)
    form.setFieldsValue({ stock_code: code, stock_name: result?.name || code })
  }

  const refreshAfterTrade = () => {
    // 轻量刷新：只更新持仓基础数据和交易列表，跳过批量趋势分析
    axios.get(`${API}/position/base`).then(res => {
      const positions = res.data.positions || []
      setPositions(positions)
      positionsRef.current = positions
      const sm = res.data.summary || {}
      setSummary(sm)
      if (sm.availableFunds != null) setAvailableFunds(sm.availableFunds)
    }).catch(() => {})
    loadTrades()
  }

  const handleDeleteTrade = (trade: Trade) => {
    Modal.confirm({
      title: `删除交易记录`,
      content: `确定删除 ${trade.name} (${trade.code}) 的 ${trade.type === 'BUY' ? '买入' : '卖出'}记录？`,
      okText: '确认删除',
      okType: 'danger',
      cancelText: '取消',
      onOk: () => {
        return axios.delete(`${API}/position/trade/${trade.id}`).then(() => {
          messageApi.success('已删除')
          refreshAfterTrade()
        }).catch(e => {
          messageApi.error(e.response?.data?.error || '删除失败')
          throw e
        })
      },
    })
  }

  const handleAddTrade = () => {
    form.validateFields().then(values => {
      const payload = {
        stock_code: values.stock_code,
        stock_name: values.stock_name,
        trade_type: tradeType,
        price: values.price,
        volume: values.volume,
        trade_date: values.trade_date,
        note: values.note || '',
      }
      axios.post(`${API}/position/trade`, payload).then(() => {
        messageApi.success('记录成功')
        setTradeModalOpen(false)
        form.resetFields()
        refreshAfterTrade()
      }).catch(e => messageApi.error(e.response?.data?.error || '添加失败'))
    })
  }

  const positionColumns = [
    {
      title: '股票',
      dataIndex: 'name',
      key: 'name',
      width: 150,
      render: (v: string, r: Position) => (
        <span
          onClick={() => { navigate(`/stock/${r.code}?name=${encodeURIComponent(v)}`) }}
          style={{ cursor: 'pointer', color: '#1a73e8' }}
        >
          <strong>{v}</strong>
          <span style={{ color: 'var(--color-text-secondary)', fontSize: 11, marginLeft: 6 }}>{r.code}</span>
        </span>
      ),
    },
    {
      title: '持仓天数',
      dataIndex: 'holdingDays',
      key: 'holdingDays',
      width: 80,
      render: (v?: number) => (
        <span style={{ fontFamily: 'monospace', fontSize: 12, color: 'var(--color-text-secondary)' }}>
          {v != null ? v + '天' : '--'}
        </span>
      ),
    },
    {
      title: '板块',
      dataIndex: 'sector',
      key: 'sector',
      width: 80,
      render: (v?: string) => v ? <Tag style={{ borderRadius: 4, fontSize: 11 }}>{v}</Tag> : null,
    },
    {
      title: '持仓量',
      dataIndex: 'volume',
      key: 'volume',
      width: 100,
      render: (v: number) => <span style={{ fontFamily: 'monospace' }}>{fmtVolume(v)}</span>,
    },
    {
      title: '成本价',
      dataIndex: 'avgCost',
      key: 'avgCost',
      width: 80,
      render: (v: number) => <span style={{ fontFamily: 'monospace', color: 'var(--color-text-secondary)' }}>{v > 0 ? v.toFixed(3) : '--'}</span>,
    },
    {
      title: '现价',
      dataIndex: 'price',
      key: 'price',
      width: 80,
      render: (v: number) => (
        <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>
          {v > 0 ? '¥' + v.toFixed(3) : '--'}
        </span>
      ),
    },
    {
      title: '市值',
      dataIndex: 'value',
      key: 'value',
      width: 110,
      render: (v: number) => (
        <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>
          ¥{v.toLocaleString('zh', { minimumFractionDigits: 2 })}
        </span>
      ),
    },
    {
      title: '盈亏',
      dataIndex: 'pnl',
      key: 'pnl',
      width: 200,
      render: (_: number, r: Position) => <PnlBar pnl={r.pnl} pnlPct={r.pnlPct} />,
    },
    {
      title: '趋势分',
      dataIndex: 'trendScore',
      key: 'trendScore',
      width: 80,
      render: (v: number, r: Position) => {
        const a = analysisCache[r.code] || {}
        return <TrendBadge score={v ?? a.score} delta={r.scoreDelta ?? a.scoreDelta} />
      },
    },
    {
      title: '建议',
      dataIndex: 'advice',
      key: 'advice',
      width: 90,
      render: (v?: string) => <AdviceTag advice={v} />,
    },
    {
      title: '操作',
      key: 'action',
      width: 80,
      render: (_: any, r: Position) => (
        <Button
          size="small"
          danger
          onClick={() => {
            setTradeType('SELL')
            form.setFieldsValue({
              stock_code: r.code,
              stock_name: r.name,
              price: r.price > 0 ? r.price : undefined,
              volume: r.volume,
              trade_date: new Date().toISOString().slice(0, 10),
            })
            setTradeModalOpen(true)
          }}
        >
          卖出
        </Button>
      ),
    },
  ]

  // 配对视图列（按股票合并买卖）
  const pairedColumns = [
    {
      title: '股票',
      dataIndex: 'name',
      key: 'name',
      width: 150,
      render: (v: string, r: TradePair) => (
        <span
          onClick={() => { navigate(`/stock/${r.code}`) }}
          style={{ cursor: 'pointer', color: '#1a73e8' }}
        >
          <strong>{v}</strong>
          <span style={{ color: 'var(--color-text-secondary)', fontSize: 11, marginLeft: 6 }}>{r.code}</span>
        </span>
      ),
    },
    {
      title: '买入次数',
      dataIndex: 'buyTrades',
      key: 'buyCount',
      width: 80,
      render: (v: Trade[]) => <Tag color="red" style={{ borderRadius: 4, fontWeight: 600 }}>{v.length}次</Tag>,
    },
    {
      title: '买入总额',
      dataIndex: 'buyTotalAmount',
      key: 'buyTotalAmount',
      width: 110,
      render: (v: number) => <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>¥{v.toLocaleString('zh', { minimumFractionDigits: 2 })}</span>,
    },
    {
      title: '卖出次数',
      dataIndex: 'sellTrades',
      key: 'sellCount',
      width: 80,
      render: (v: Trade[]) => v.length > 0 ? <Tag color="green" style={{ borderRadius: 4, fontWeight: 600 }}>{v.length}次</Tag> : '--',
    },
    {
      title: '卖出总额',
      dataIndex: 'sellTotalAmount',
      key: 'sellTotalAmount',
      width: 110,
      render: (v: number, r: TradePair) => r.sellTrades.length > 0 ? <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>¥{v.toLocaleString('zh', { minimumFractionDigits: 2 })}</span> : '--',
    },
    {
      title: '盈亏',
      dataIndex: 'pnl',
      key: 'pnl',
      width: 160,
      render: (_: number, r: TradePair) => {
        const color = r.pnl >= 0 ? 'var(--color-danger)' : 'var(--color-success)'
        const sign = r.pnl >= 0 ? '+' : ''
        return (
          <div style={{ fontFamily: 'monospace' }}>
            <div style={{ color, fontWeight: 800, fontSize: 15 }}>
              {sign}¥{Math.round(r.pnl).toLocaleString()}
            </div>
            <div style={{ fontSize: 12, fontWeight: 600, color }}>
              {sign}{r.pnlPct.toFixed(2)}%
            </div>
          </div>
        )
      },
    },
    {
      title: '状态',
      key: 'status',
      width: 90,
      render: (_: unknown, r: TradePair) => {
        const hasSell = r.sellTrades.length > 0
        if (!hasSell) return <Tag color="orange" style={{ borderRadius: 4, fontWeight: 600 }}>持仓中</Tag>
        const buyV = r.buyTotalVolume
        const sellV = r.sellTotalVolume
        if (sellV < buyV) return <Tag color="cyan" style={{ borderRadius: 4, fontWeight: 600 }}>部分持仓</Tag>
        return <Tag color="blue" style={{ borderRadius: 4, fontWeight: 600 }}>已清仓</Tag>
      },
    },
  ]

  // 展开行的交易明细列
  type DetailColumn = {
    title: string
    dataIndex?: keyof Trade
    key: string
    width?: number
    render?: (v: any, r: Trade) => React.ReactElement | null
  }
  const detailColumns: DetailColumn[] = [
    { title: '方向', dataIndex: 'type', key: 'type', width: 70, render: (v: string) => <Tag color={v === 'BUY' ? 'red' : 'green'} style={{ borderRadius: 4, fontWeight: 600 }}>{v === 'BUY' ? '买入' : '卖出'}</Tag> },
    { title: '日期', dataIndex: 'tradeDate', key: 'tradeDate', width: 110, render: (v: string) => <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{v}</span> },
    { title: '价格', dataIndex: 'price', key: 'price', width: 90, render: (v: number) => <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>¥{v.toFixed(3)}</span> },
    { title: '数量', dataIndex: 'volume', key: 'volume', width: 90, render: (v: number) => <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{fmtVolume(v)}</span> },
    { title: '金额', dataIndex: 'amount', key: 'amount', width: 110, render: (v: number) => <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>¥{v.toLocaleString('zh', { minimumFractionDigits: 2 })}</span> },
    { title: '备注', dataIndex: 'note', key: 'note', render: (v: string) => <span style={{ color: v ? undefined : '#aaa', fontWeight: 600 }}>{v || '(无)'}</span> },
    {
      title: '操作',
      key: 'action',
      width: 70,
      render: (_: unknown, r: Trade) => (
        <Button
          type="link"
          danger
          size="small"
          style={{ fontSize: 12, padding: 0 }}
          onClick={(e) => { e.stopPropagation(); handleDeleteTrade(r) }}
        >
          删除
        </Button>
      ),
    },
  ]

  // 展开行渲染器：显示所有买卖明细
  const expandedRowRender = (pair: TradePair) => {
    const allTrades = [...pair.buyTrades, ...pair.sellTrades].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate))
    return (
      <div style={{ padding: '8px 0' }}>
        <div style={{ marginBottom: 8, fontSize: 12, color: '#888' }}>
          共 {allTrades.length} 笔交易（买入 {pair.buyTrades.length} 次，卖出 {pair.sellTrades.length} 次）
        </div>
        <Table
          dataSource={allTrades}
          columns={detailColumns as any}
          rowKey="id"
          pagination={false}
          size="small"
          style={{ background: 'var(--color-bg-card)' }}
        />
      </div>
    )
  }

  const fmt = (v: number) => v.toLocaleString('zh', { minimumFractionDigits: 2, style: 'currency', currency: 'CNY' })
  const totalPnlPositive = (summary?.totalPnl ?? 0) >= 0

  return (
    <div>
      {contextHolder}
      <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', justifyContent: 'space-between', alignItems: isMobile ? 'stretch' : 'center', gap: isMobile ? 10 : 0, marginBottom: 20 }}>
        <h2 style={{ fontSize: isMobile ? 18 : 20, fontWeight: 'bold', margin: 0 }}>💼 持仓分析</h2>
        <div style={{ display: 'flex', gap: 8 }}>
          <Button type="primary" icon={<PlusOutlined />} style={{ flex: isMobile ? 1 : undefined }} size={isMobile ? 'small' : undefined} onClick={() => { setTradeType('BUY'); setTradeModalOpen(true) }}>买入</Button>
          <Button danger icon={<PlusOutlined />} style={{ flex: isMobile ? 1 : undefined }} size={isMobile ? 'small' : undefined} onClick={() => { setTradeType('SELL'); setTradeModalOpen(true) }}>卖出</Button>
        </div>
      </div>

      {summary && (
        <>
          {/* 第一行：总资产 | 浮动盈亏 | 当日盈亏 | 总市值 | 总盈亏率 | 可用资金 */}
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(6, 1fr)', gap: isMobile ? 8 : 10, marginBottom: 10 }}>
            <Card size="small" style={{ borderRadius: 8, transition: 'box-shadow 0.2s, transform 0.2s', cursor: 'default' }} styles={{ body: { padding: isMobile ? '10px 8px' : '14px 10px', textAlign: 'center' } }}
              onMouseEnter={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = '0 6px 20px rgba(0,0,0,0.12)'; c.style.transform = 'translateY(-2px)' } }}
              onMouseLeave={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = ''; c.style.transform = '' } }}>
              <div style={{ fontSize: isMobile ? 10 : 12, color: 'var(--color-text-secondary)', marginBottom: 6 }}>总资产</div>
              <div style={{ fontSize: isMobile ? 16 : 22, fontWeight: 800, fontFamily: 'monospace', color: 'var(--color-text)' }}>{fmt((summary.totalValue ?? 0) + (availableFunds ?? 0))}</div>
            </Card>
            <Card size="small" style={{ borderRadius: 8, background: totalPnlPositive ? 'var(--pnl-positive-bg)' : 'var(--pnl-negative-bg)', borderLeft: '4px solid ' + (totalPnlPositive ? 'var(--color-danger)' : 'var(--color-success)'), transition: 'box-shadow 0.2s, transform 0.2s', cursor: 'default' }} styles={{ body: { padding: isMobile ? '10px 8px' : '14px 10px', textAlign: 'center' } }}
              onMouseEnter={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = '0 6px 20px rgba(0,0,0,0.12)'; c.style.transform = 'translateY(-2px)' } }}
              onMouseLeave={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = ''; c.style.transform = '' } }}>
              <div style={{ fontSize: isMobile ? 10 : 12, color: 'var(--color-text-secondary)', marginBottom: 6 }}>浮动盈亏</div>
              <div style={{ fontSize: isMobile ? 16 : 22, fontWeight: 800, fontFamily: 'monospace', color: totalPnlPositive ? 'var(--color-danger)' : 'var(--color-success)' }}>{totalPnlPositive ? '+' : ''}{Math.round(summary.totalPnl ?? 0).toLocaleString()}</div>
            </Card>
            <Card size="small" style={{ borderRadius: 8, background: (summary.totalDailyPnl ?? 0) >= 0 ? 'var(--pnl-positive-bg)' : 'var(--pnl-negative-bg)', borderLeft: '4px solid ' + ((summary.totalDailyPnl ?? 0) >= 0 ? 'var(--color-danger)' : 'var(--color-success)'), transition: 'box-shadow 0.2s, transform 0.2s', cursor: 'default' }} styles={{ body: { padding: isMobile ? '10px 8px' : '14px 10px', textAlign: 'center' } }}
              onMouseEnter={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = '0 6px 20px rgba(0,0,0,0.12)'; c.style.transform = 'translateY(-2px)' } }}
              onMouseLeave={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = ''; c.style.transform = '' } }}>
              <div style={{ fontSize: isMobile ? 10 : 12, color: 'var(--color-text-secondary)', marginBottom: 6 }}>当日盈亏</div>
              <div style={{ fontSize: isMobile ? 16 : 20, fontWeight: 800, fontFamily: 'monospace', color: (summary.totalDailyPnl ?? 0) >= 0 ? 'var(--color-danger)' : 'var(--color-success)' }}>{(summary.totalDailyPnl ?? 0) >= 0 ? '+' : ''}{Math.round(summary.totalDailyPnl ?? 0).toLocaleString()}</div>
            </Card>
            <Card size="small" style={{ borderRadius: 8, transition: 'box-shadow 0.2s, transform 0.2s', cursor: 'default' }} styles={{ body: { padding: isMobile ? '10px 8px' : '14px 10px', textAlign: 'center' } }}
              onMouseEnter={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = '0 6px 20px rgba(0,0,0,0.12)'; c.style.transform = 'translateY(-2px)' } }}
              onMouseLeave={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = ''; c.style.transform = '' } }}>
              <div style={{ fontSize: isMobile ? 10 : 12, color: 'var(--color-text-secondary)', marginBottom: 6 }}>总市值</div>
              <div style={{ fontSize: isMobile ? 16 : 22, fontWeight: 800, fontFamily: 'monospace', color: 'var(--color-text)' }}>{fmt(summary.totalValue ?? 0)}</div>
            </Card>
            <Card size="small" style={{ borderRadius: 8, background: totalPnlPositive ? 'var(--pnl-positive-bg)' : 'var(--pnl-negative-bg)', borderLeft: '4px solid ' + (totalPnlPositive ? 'var(--color-danger)' : 'var(--color-success)'), transition: 'box-shadow 0.2s, transform 0.2s', cursor: 'default' }} styles={{ body: { padding: isMobile ? '10px 8px' : '14px 10px', textAlign: 'center' } }}
              onMouseEnter={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = '0 6px 20px rgba(0,0,0,0.12)'; c.style.transform = 'translateY(-2px)' } }}
              onMouseLeave={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = ''; c.style.transform = '' } }}>
              <div style={{ fontSize: isMobile ? 10 : 12, color: 'var(--color-text-secondary)', marginBottom: 6 }}>总盈亏率</div>
              <div style={{ fontSize: isMobile ? 16 : 22, fontWeight: 900, fontFamily: 'monospace', color: totalPnlPositive ? 'var(--color-danger)' : 'var(--color-success)' }}>{totalPnlPositive ? '+' : ''}{(summary.totalPnlPct ?? 0).toFixed(2)}%</div>
            </Card>
            <Card size="small" style={{ borderRadius: 8, transition: 'box-shadow 0.2s, transform 0.2s', cursor: 'pointer' }} styles={{ body: { padding: isMobile ? '10px 8px' : '14px 10px', textAlign: 'center' } }}
              onClick={() => { setFundInput(availableFunds); setFundModalOpen(true) }}
              onMouseEnter={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = '0 6px 20px rgba(0,0,0,0.12)'; c.style.transform = 'translateY(-2px)' } }}
              onMouseLeave={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = ''; c.style.transform = '' } }}>
              <div style={{ fontSize: isMobile ? 10 : 12, color: 'var(--color-text-secondary)', marginBottom: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}>可用资金 <span style={{ fontSize: 10, opacity: 0.5 }}>✏️</span></div>
              <div style={{ fontSize: isMobile ? 16 : 22, fontWeight: 800, fontFamily: 'monospace', color: 'var(--color-text)' }}>{fmt(availableFunds ?? 0)}</div>
            </Card>
          </div>

          {/* 第二行：组合健康度 */}
          <TrendHealthCard summary={summary} loading={trendLoading}
            positions={positions} pairs={pairedTrades}
            isMobile={isMobile}
            onAiClick={() => setAiModalOpen(true)} />

          {/* 趋势分析卡片（每只持仓股一个） */}
          {/* 个股评分卡片：动态列数，点击弹出详情 */}
          <div style={{ marginBottom: 12 }}>
            {(() => {
              const n = positions.length
              const cols = n >= 6 ? 3 : n || 3
              const limit = showAllScores ? n : Math.min(n, cols * 2)
              const display = positions.slice(0, limit)
              return (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'repeat(' + cols + ', 1fr)', gap: isMobile ? 8 : 10, transition: 'grid-template-columns 0.2s' }}>
                    {display.map(pos => {
                      const score = pos.trendScore
                      const advice = pos.advice
                      const color = score != null ? (score >= 50 ? 'var(--color-danger)' : 'var(--color-success)') : '#ccc'
                      return (
                        <Card key={pos.code} size="small" style={{ borderRadius: 8, borderLeft: '6px solid ' + color, transition: 'box-shadow 0.2s, transform 0.2s', cursor: 'pointer' }} styles={{ body: { padding: '10px 12px', display: 'flex', alignItems: 'center', gap: 10 } }}
                          onClick={() => setDetailModalStock(pos)}
                          onMouseEnter={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = '0 6px 20px rgba(0,0,0,0.12)'; c.style.transform = 'translateY(-2px)' } }}
                          onMouseLeave={e => { const c = e.currentTarget.closest('.ant-card') as HTMLDivElement; if (c) { c.style.boxShadow = ''; c.style.transform = '' } }}>
                          <div style={{ fontSize: isMobile ? 24 : 36, fontWeight: 900, lineHeight: 1, color, minWidth: isMobile ? 36 : 44, textAlign: 'center' }}>{score != null ? score : '--'}</div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 700, fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{pos.name}</span>
                              <span style={{ fontSize: 10, color: '#aaa', fontFamily: 'monospace', flexShrink: 0 }}>{pos.code}</span>
                            </div>
                            <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 2 }}>
                              <span style={{ fontFamily: 'monospace' }}>{pos.price > 0 ? '¥' + pos.price.toFixed(2) : '--'}</span>
                              <span style={{ marginLeft: 6, fontFamily: 'monospace', fontWeight: 700, color: pos.pnlPct >= 0 ? 'var(--color-danger)' : 'var(--color-success)' }}>{pos.pnlPct >= 0 ? '+' : ''}{pos.pnlPct.toFixed(2)}%</span>
                              {' \u00b7 '}
                              <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{pos.pnl >= 0 ? '+' : ''}{Math.round(pos.pnl).toLocaleString()}</span>
                            </div>
                          </div>
                          <AdviceTag advice={advice} />
                        </Card>
                      )
                    })}
                  </div>
                  {n > cols * 2 && (
                    <div style={{ textAlign: 'center', marginTop: 8 }}>
                      <Button type="link" size="small" onClick={() => setShowAllScores(!showAllScores)} style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                        {showAllScores ? '▲ \u6536\u8d77' : '▼ \u5c55\u5f00\u5168\u90e8 ' + n + ' \u53ea'}
                      </Button>
                    </div>
                  )}
                </>
              )
            })()}
          </div>
          {/* 移动端：自定义横向滚动标签栏 */}
          {isMobile && (
            <div style={{
              display: 'flex', gap: 0, marginBottom: 0,
              overflowX: 'auto', overflowY: 'hidden',
              whiteSpace: 'nowrap', WebkitOverflowScrolling: 'touch',
              borderBottom: '1px solid var(--color-border)',
              background: 'var(--color-bg-card)',
              borderRadius: '8px 8px 0 0',
            }}>
              {[
                { key: 'position', label: '📋 持仓' },
                { key: 'trades', label: '📜 交易' },
                { key: 'pnl', label: '📊 盈亏' },
                { key: 'operation', label: '🔍 操作' },
                { key: 'account', label: '💰 账户' },
              ].map(tab => (
                <div
                  key={tab.key}
                  onClick={() => setActiveTab(tab.key as any)}
                  style={{
                    flexShrink: 0, padding: '10px 14px', cursor: 'pointer',
                    fontSize: 13, fontWeight: activeTab === tab.key ? 700 : 400,
                    color: activeTab === tab.key ? 'var(--color-primary)' : 'var(--color-text-secondary)',
                    borderBottom: activeTab === tab.key ? '2px solid var(--color-primary)' : '2px solid transparent',
                    transition: 'all 0.15s',
                  }}
                >
                  {tab.label}
                </div>
              ))}
            </div>
          )}
          <Card
            size="small"
            tabList={isMobile ? undefined : [
              { key: 'position', label: '📋 当前持仓' },
              { key: 'trades', label: '📜 历史交易' },
              { key: 'pnl', label: '📊 盈亏统计' },
              { key: 'operation', label: '🔍 操作分析' },
              { key: 'account', label: '💰 账户明细' },
            ]}
            activeTabKey={isMobile ? undefined : activeTab}
            onTabChange={isMobile ? undefined : (k => setActiveTab(k as 'position' | 'trades' | 'pnl' | 'operation' | 'account'))}
          >
            {activeTab === 'position' ? (
              <Table
                dataSource={positions}
                columns={positionColumns}
                rowKey="code"
                loading={loading}
                pagination={false}
                locale={{ emptyText: '暂无持仓，点击上方买入按钮添加' }}
                size="middle"
                scroll={{ x: isMobile ? 900 : undefined }}
              />
            ) : activeTab === 'trades' ? (
              <Table
                dataSource={pairedTrades}
                columns={pairedColumns}
                rowKey="code"
                pagination={{ pageSize: isMobile ? 10 : 20 }}
                locale={{ emptyText: '暂无交易记录' }}
                size="middle"
                scroll={{ x: isMobile ? 900 : undefined }}
                expandable={{
                  expandedRowKeys,
                  onExpandedRowsChange: (keys) => setExpandedRowKeys(keys as string[]),
                  expandedRowRender: (r) => expandedRowRender(r as TradePair),
                  expandIcon: ({ expanded, onExpand, record }) => (
                    <span
                      onClick={e => { e.stopPropagation(); onExpand(record, e) }}
                      style={{ cursor: 'pointer', fontSize: 13, color: 'var(--color-text-secondary)', padding: '4px 6px', borderRadius: 4, transition: 'background 0.15s' }}
                      onMouseEnter={e => (e.currentTarget.style.background = 'var(--color-hover-bg, rgba(0,0,0,0.04))')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                    >
                      {expanded ? <CaretDownOutlined /> : <CaretRightOutlined />}
                    </span>
                  ),
                  expandRowByClick: false,
                }}
              />
            ) : activeTab === 'pnl' ? (
              <PnLStatistics pairs={pairedTrades} isMobile={isMobile} />
            ) : activeTab === 'operation' ? (
              <OperationAnalysisTab />
            ) : (
              <AccountInfoTab />
            )}
          </Card>
          <AssetCurve totalValue={summary.totalValue ?? 0} availableFunds={availableFunds} isMobile={isMobile} />
        </>
      )}

      <Modal
        title={<span style={{ fontWeight: 700, fontSize: 16 }}>{detailModalStock?.name ?? ''} <span style={{ fontSize: 13, fontWeight: 500, color: '#888' }}>{detailModalStock?.code ?? ''}</span></span>}
        open={detailModalStock != null}
        onCancel={() => { setDetailModalStock(null); setModalKline([]) }}
        footer={null}
        width={isMobile ? '98%' : 920}
        centered
        styles={{ body: { maxHeight: 'calc(90vh - 100px)', overflowY: 'auto', padding: isMobile ? '12px 14px' : '20px 24px' } }}
        destroyOnHidden
      >
        {detailModalStock && (() => {
          const pos = detailModalStock
          const analysis = analysisCache[pos.code] || {}
          const score = pos.trendScore ?? analysis.score
          const delta = pos.scoreDelta ?? analysis.scoreDelta
          const advice = pos.advice ?? analysis.advice
          const riskLevel = pos.riskLevel ?? analysis.riskLevel
          const reasons = pos.topReasons ?? analysis.reasons ?? []
          const sl = pos.supportLevels ?? analysis.supportLevels
          const signals = analysis.signalsSummary
          const dayPnl = pos.dayPnl ?? 0
          const hasDayPnl = pos.yesterdayPrice != null && pos.yesterdayPrice > 0
          const pnlPositive = pos.pnl >= 0
          const cardHover = {
            transition: 'box-shadow 0.2s, transform 0.2s',
            cursor: 'default',
          }
          const cardHoverIn = (e: any) => { const c = e.currentTarget; c.style.boxShadow = '0 6px 20px rgba(0,0,0,0.12)'; c.style.transform = 'translateY(-2px)' }
          const cardHoverOut = (e: any) => { const c = e.currentTarget; c.style.boxShadow = ''; c.style.transform = '' }
          return (
            <div>
              {/* 评分头部 */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 20, marginBottom: 20, padding: '16px 20px', background: 'var(--color-bg-card)', borderRadius: 12, border: '1px solid var(--color-border)' }}>
                <div style={{ fontSize: isMobile ? 36 : 56, fontWeight: 900, fontFamily: 'monospace', lineHeight: 1, color: score != null ? (score >= 50 ? 'var(--color-danger)' : 'var(--color-success)') : '#ccc' }}>{score ?? '--'}</div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-secondary)', marginBottom: 4 }}>趋势评分</div>
                  {delta != null && (
                    <div style={{ fontSize: 13, fontWeight: 700, color: delta > 3 ? '#52c41a' : delta < -3 ? '#ff4d4f' : '#aaa' }}>
                      {delta > 3 ? '↑ 上升趋势' : delta < -3 ? '↓ 下降趋势' : '→ 横盘震荡'} <span style={{ fontWeight: 400, color: '#999' }}>较上期 {delta > 0 ? '+' : ''}{delta} 分</span>
                    </div>
                  )}
                  {advice && <div style={{ marginTop: 6 }}><AdviceTag advice={advice} /></div>}
                </div>
                {riskLevel && <Tag color={riskLevel.includes('高') ? 'error' : riskLevel.includes('低') ? 'success' : 'warning'} style={{ borderRadius: 6, fontSize: 12, fontWeight: 700, padding: '2px 10px' }}>{riskLevel}</Tag>}
              </div>

              {/* 盈亏与持仓数据卡片 */}
              <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(4, 1fr)', gap: isMobile ? 6 : 10, marginBottom: 16 }}>
                {[
                  { label: '总盈亏', value: (pnlPositive ? '+' : '') + Math.round(pos.pnl).toLocaleString(), color: pnlPositive ? 'var(--color-danger)' : 'var(--color-success)', bg: pnlPositive ? 'rgba(234,67,53,0.06)' : 'rgba(52,168,83,0.06)' },
                  { label: '盈亏率', value: (pnlPositive ? '+' : '') + pos.pnlPct.toFixed(2) + '%', color: pnlPositive ? 'var(--color-danger)' : 'var(--color-success)', bg: pnlPositive ? 'rgba(234,67,53,0.06)' : 'rgba(52,168,83,0.06)' },
                  { label: '当日盈亏', value: hasDayPnl ? ((dayPnl >= 0 ? '+' : '') + Math.round(dayPnl).toLocaleString()) : '--', color: dayPnl >= 0 ? 'var(--color-danger)' : 'var(--color-success)', bg: dayPnl >= 0 ? 'rgba(234,67,53,0.06)' : 'rgba(52,168,83,0.06)' },
                  { label: '持仓数量', value: pos.volume.toLocaleString() + ' 股', color: 'var(--color-text)', bg: 'var(--color-bg-card)' },
                ].map(card => (
                  <div key={card.label} style={{ background: card.bg, borderRadius: 10, padding: '12px 14px', textAlign: 'center', border: '1px solid var(--color-border)', ...cardHover }}
                    onMouseEnter={cardHoverIn} onMouseLeave={cardHoverOut}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 4 }}>{card.label}</div>
                    <div style={{ fontSize: 17, fontWeight: 800, fontFamily: 'monospace', color: card.color }}>{card.value}</div>
                  </div>
                ))}
              </div>

              {/* 成本价 / 现价 / 持仓天数 */}
              <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(3, 1fr)', gap: isMobile ? 6 : 10, marginBottom: 16 }}>
                {[
                  { label: '成本均价', value: '¥' + pos.avgCost.toFixed(3), cmp: pos.price > pos.avgCost ? '低于现价' : pos.price < pos.avgCost ? '高于现价' : '持平', cmpColor: pos.price >= pos.avgCost ? 'var(--color-danger)' : 'var(--color-success)' },
                  { label: '当前现价', value: '¥' + pos.price.toFixed(3), cmp: '最新成交价', cmpColor: 'var(--color-text-secondary)' },
                  { label: '持仓天数', value: (pos.holdingDays != null ? pos.holdingDays + ' 天' : '--'), cmp: pos.holdingDays != null ? (pos.holdingDays >= 30 ? '已持超过1个月' : pos.holdingDays >= 7 ? '已持超过1周' : '短期持仓') : '', cmpColor: pos.holdingDays != null ? (pos.holdingDays >= 30 ? '#f59e0b' : '#888') : '#ccc' },
                ].map(card => (
                  <div key={card.label} style={{ background: 'var(--color-bg-card)', borderRadius: 8, padding: '10px 12px', border: '1px solid var(--color-border)', ...cardHover }}
                    onMouseEnter={cardHoverIn} onMouseLeave={cardHoverOut}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 3 }}>{card.label}</div>
                    <div style={{ fontSize: 16, fontWeight: 800, fontFamily: 'monospace', color: 'var(--color-text)' }}>{card.value}</div>
                    <div style={{ fontSize: 11, fontWeight: 500, color: card.cmpColor, marginTop: 2 }}>{card.cmp}</div>
                  </div>
                ))}
              </div>

              {/* 持仓分析 + 操作建议 */}
              <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: isMobile ? 6 : 10, marginBottom: 16 }}>
                <div style={{ background: 'var(--color-bg-card)', borderRadius: 8, padding: '12px 14px', border: '1px solid var(--color-border)', ...cardHover }}
                  onMouseEnter={cardHoverIn} onMouseLeave={cardHoverOut}>
                  <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>📊 持仓分析</div>
                  <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', lineHeight: 2 }}>
                    <div>持仓成本：<span style={{ fontWeight: 700, fontFamily: 'monospace' }}>¥{pos.avgCost.toFixed(3)}</span></div>
                    <div>持仓市值：<span style={{ fontWeight: 700, fontFamily: 'monospace' }}>¥{Math.round(pos.value).toLocaleString()}</span></div>
                    <div>浮动盈亏：<span style={{ fontWeight: 700, fontFamily: 'monospace', color: pnlPositive ? 'var(--color-danger)' : 'var(--color-success)' }}>{pnlPositive ? '+' : ''}{Math.round(pos.pnl).toLocaleString()}</span></div>
                    {hasDayPnl && <div>今日盈亏：<span style={{ fontWeight: 700, fontFamily: 'monospace', color: dayPnl >= 0 ? 'var(--color-danger)' : 'var(--color-success)' }}>{dayPnl >= 0 ? '+' : ''}{Math.round(dayPnl).toLocaleString()}</span></div>}
                    {pos.holdingDays != null && <div>持有时间：<span style={{ fontWeight: 700 }}>{pos.holdingDays} 天</span></div>}
                  </div>
                </div>
                <div style={{ background: 'var(--color-bg-card)', borderRadius: 8, padding: '12px 14px', border: '1px solid var(--color-border)', ...cardHover }}
                  onMouseEnter={cardHoverIn} onMouseLeave={cardHoverOut}>
                  <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>💡 操作建议</div>
                  <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', lineHeight: 2 }}>
                    {score != null && (
                      <div>
                        {score >= 75 ? <div>✅ <strong>强势信号</strong> — 多头趋势明确，持有为主</div> : null}
                        {score >= 60 && score < 75 ? <div>📈 <strong>偏强整理</strong> — 趋势向上，关注支撑位</div> : null}
                        {score >= 50 && score < 60 ? <div>⚖️ <strong>多空均衡</strong> — 震荡格局，等待方向</div> : null}
                        {score >= 35 && score < 50 ? <div>⚠️ <strong>偏弱整理</strong> — 注意回调风险，控制仓位</div> : null}
                        {score < 35 ? <div>🚨 <strong>趋势走弱</strong> — 建议关注止损线</div> : null}
                      </div>
                    )}
                    {sl && sl.support > 0 && <div style={{ marginTop: 4 }}>支撑位：<span style={{ fontWeight: 700, fontFamily: 'monospace' }}>¥{sl.support.toFixed(2)}</span>（{pos.price <= sl.support * 1.03 ? '⚠️ 接近支撑' : '距离较远'}）</div>}
                    {sl && sl.resistance > 0 && <div>阻力位：<span style={{ fontWeight: 700, fontFamily: 'monospace' }}>¥{sl.resistance.toFixed(2)}</span></div>}
                    {advice && <div style={{ marginTop: 4 }}><AdviceTag advice={advice} /></div>}
                  </div>
                </div>
              </div>

{/* 评分详情：触发信号 */}
              {analysis.topSignals && analysis.topSignals.length > 0 && (
                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>📊 评分详情</div>
                  <div style={{ fontSize: 11, color: '#888', marginBottom: 8 }}>
                    评分 = 60（基准）+ 看涨信号加分 - 看跌信号减分 | 共 {analysis.topSignals.length} 个触发信号
                  </div>
                  {analysis.topSignals.map((s: any, i: number) => {
                    const isBull = s.direction === 'bullish'
                    const sigColor = isBull ? '#e53935' : '#43a047'
                    const sigBg = isBull ? 'rgba(229,57,53,0.06)' : 'rgba(67,160,71,0.06)'
                    const strColor = s.strength >= 80 ? sigColor : s.strength >= 50 ? '#ff9800' : sigColor + '88'
                    return (
                      <div key={i} style={{
                        background: sigBg, borderRadius: 6, padding: '8px 12px', marginBottom: 6,
                        border: '1px solid var(--color-border)',
                      }}>
                        <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', justifyContent: 'space-between', alignItems: isMobile ? 'stretch' : 'center', gap: isMobile ? 4 : 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <Tag color={isBull ? 'red' : 'green'} style={{ borderRadius: 4, fontWeight: 700, fontSize: 10, margin: 0 }}>
                              {isBull ? '📈 看涨' : '📉 看跌'}
                            </Tag>
                            <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--color-text)' }}>{s.name}</span>
                            <span style={{ fontSize: 11, color: '#888' }}>{s.strategy}</span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <div style={{
                              width: 44, height: 22, borderRadius: 4,
                              background: strColor, color: '#fff', fontWeight: 700, fontSize: 11,
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                            }}>
                              {s.strength}
                            </div>
                            <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', flex: 1 }}>{s.signal || ''}</div>
                          </div>
                        </div>
                        {s.detail && (
                          <div style={{ fontSize: 11, color: '#888', marginTop: 4, fontStyle: 'italic', lineHeight: 1.5 }}>
                            {s.detail}
                          </div>
                        )}
                      </div>
                    )
                  })}
                  <div style={{ fontSize: 11, color: '#888', marginTop: 4, paddingLeft: 4 }}>
                    信号强度 0-100 | 看涨+
                    {analysis.topSignals.filter((s:any) => s.direction === 'bullish')
                      .reduce((a:number, s:any) => a + 5 + s.strength * 0.05, 0).toFixed(1)}分 / 看跌-
                    {analysis.topSignals.filter((s:any) => s.direction === 'bearish')
                      .reduce((a:number, s:any) => a + 5 + s.strength * 0.05, 0).toFixed(1)}分 = {analysis.score}分
                  </div>
                </div>
              )}

              {/* 信号明细 */}
              {signals && signals.groups && (
                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>📡 信号明细</div>
                  <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'repeat(2, 1fr)', gap: isMobile ? 4 : 6 }}>
                    {Object.entries(signals.groups).map(([g, info]: [string, any]) => (
                      <div key={g} style={{ background: 'var(--color-bg-card)', borderRadius: 6, padding: '8px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, border: '1px solid var(--color-border)', ...cardHover }}
                        onMouseEnter={cardHoverIn} onMouseLeave={cardHoverOut}>
                        <span style={{ fontWeight: 600 }}>{g}</span>
                        <span>
                          {info.bullish > 0 && <Tag color="red" style={{ borderRadius: 4, fontSize: 10, fontWeight: 700, marginLeft: 4 }}>看涨 +{info.bullish}</Tag>}
                          {info.bearish > 0 && <Tag color="green" style={{ borderRadius: 4, fontSize: 10, fontWeight: 700, marginLeft: 4 }}>看跌 -{info.bearish}</Tag>}
                          <span style={{ color: '#999', marginLeft: 4, fontSize: 11 }}>{info.triggered}/{info.total}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 支撑阻力 */}
              {sl && (
                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>📌 关键位置</div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {sl.support > 0 && <Tag style={{ borderRadius: 6, fontSize: 11, fontWeight: 700, padding: '2px 8px' }} color="green">支撑 ¥{sl.support.toFixed(2)}</Tag>}
                    {sl.resistance > 0 && <Tag style={{ borderRadius: 6, fontSize: 11, fontWeight: 700, padding: '2px 8px' }} color="red">阻力 ¥{sl.resistance.toFixed(2)}</Tag>}
                    {sl.ma20 > 0 && <Tag style={{ borderRadius: 6, fontSize: 11, fontWeight: 700, padding: '2px 8px' }}>MA20 ¥{sl.ma20.toFixed(2)}</Tag>}
                    {sl.ma60 > 0 && <Tag style={{ borderRadius: 6, fontSize: 11, fontWeight: 700, padding: '2px 8px' }}>MA60 ¥{sl.ma60.toFixed(2)}</Tag>}
                  </div>
                </div>
              )}

              {/* K线图 */}
              <div style={{ marginBottom: 14 }}>
                <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>📈 K线走势</div>
                <div style={{ height: isMobile ? 260 : 320, borderRadius: 8, overflow: 'hidden', border: '1px solid var(--color-border)' }}>
                  {modalKline.length > 0 ? (
                    <KLineChart data={modalKline} height={isMobile ? 260 : 320} />
                  ) : (
                    <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#aaa', fontSize: 12 }}>
                      加载中...
                    </div>
                  )}
                </div>
              </div>

              {/* 分析理由 */}
              {reasons.length > 0 && (
                <div style={{ background: 'var(--color-bg-card)', borderRadius: 8, padding: '12px 14px', border: '1px solid var(--color-border)', marginBottom: 14, ...cardHover }}
                  onMouseEnter={cardHoverIn} onMouseLeave={cardHoverOut}>
                  <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>📝 分析理由</div>
                  {reasons.slice(0, 5).map((r: string, i: number) => (
                    <div key={i} style={{ fontSize: 12, color: 'var(--color-text-secondary)', lineHeight: 1.8, padding: '2px 0' }}>• {r}</div>
                  ))}
                </div>
              )}
            </div>
          )
        })()}
      </Modal>

      <Modal
        title="设置可用资金"
        open={fundModalOpen}
        onOk={() => { setAvailableFunds(fundInput); localStorage.setItem('position_available_funds', String(fundInput)); setFundModalOpen(false) }}
        onCancel={() => setFundModalOpen(false)}
        okText="确认" cancelText="取消"
      >
        <div style={{ padding: '16px 0' }}>
          <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', marginBottom: 8 }}>请输入您的账户可用资金（元）：</div>
          <InputNumber
            style={{ width: '100%' }}
            min={0}
            step={1000}
            precision={2}
            defaultValue={availableFunds}
            value={fundInput}
            onChange={v => setFundInput(v ?? 0)}
            placeholder="0.00"
            autoFocus
          />
        </div>
      </Modal>

      <Modal
        title={tradeType === 'BUY' ? '记录买入' : '记录卖出'}
        open={tradeModalOpen}
        onOk={handleAddTrade}
        onCancel={() => { setTradeModalOpen(false); form.resetFields() }}
        okText="确认"
        cancelText="取消"
      >
        <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
          <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', gap: isMobile ? 0 : 12, width: '100%' }}>
            <Form.Item label="股票代码 / 名称" name="stock_code" rules={[{ required: true, message: '必填' }]} style={{ flex: 1 }}>
              <AutoComplete
                options={searchOptions}
                onSearch={handleSearch}
                onSelect={handleSelectCode}
                onClear={() => setSearchOptions([])}
                placeholder="输入代码或名称搜索，如 000001"
                notFoundContent={searching ? '搜索中...' : '无结果'}
                style={{ width: '100%' }}
              />
            </Form.Item>
            <Form.Item label="股票名称" name="stock_name" rules={[{ required: true, message: '必填' }]} style={{ flex: 1 }}>
              <Input placeholder="自动填充" readOnly />
            </Form.Item>
          </div>
          <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', gap: isMobile ? 0 : 12, width: '100%' }}>
            <Form.Item label="成交价" name="price" rules={[{ required: true, message: '必填' }]} style={{ flex: 1 }}>
              <InputNumber min={0} step={0.001} style={{ width: '100%' }} placeholder="0.000" />
            </Form.Item>
            <Form.Item label="成交量（股）" name="volume" rules={[{ required: true, message: '必填' }]} style={{ flex: 1 }}>
              <InputNumber min={1} style={{ width: '100%' }} placeholder="100" />
            </Form.Item>
            <Form.Item label="交易日期" name="trade_date" rules={[{ required: true, message: '必填' }]} style={{ flex: 1 }}>
              <Input type="date" />
            </Form.Item>
          </div>
          <Form.Item label="备注" name="note">
            <Input.TextArea rows={2} placeholder="可选" />
          </Form.Item>
        </Form>
      </Modal>
      <PortfolioAiModal open={aiModalOpen} onClose={() => setAiModalOpen(false)}
        summary={summary} positions={positions} pairs={pairedTrades} analysisCache={analysisCache} />
    </div>
  )
}
