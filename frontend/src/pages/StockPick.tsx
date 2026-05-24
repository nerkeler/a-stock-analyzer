import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useIsMobile } from '../hooks/useIsMobile'
import {
  Button, Modal, Form, Input, Select, Tag, Space,
  message, Popconfirm, AutoComplete,
} from 'antd'
import {
  PlusOutlined, DeleteOutlined, StarFilled, ReloadOutlined,
} from '@ant-design/icons'
import axios from 'axios'

const API = '/api/stockpick'

// A 股标准配色：红涨绿跌（与东方财富/同花顺一致）
const AS_UP   = '#ef4444'   // 红
const AS_DOWN = '#22c55e'   // 绿

const REASON_OPTIONS = [
  { value: '看好业绩', label: '📈 看好业绩' },
  { value: '突破新高', label: '🚀 突破新高' },
  { value: '概念炒作', label: '💡 概念炒作' },
  { value: '低估价值', label: '💰 低估价值' },
  { value: '行业龙头', label: '🏭 行业龙头' },
  { value: '技术形态好', label: '📊 技术形态好' },
  { value: '资金流入', label: '💸 资金流入' },
  { value: '其他', label: '📝 其他' },
]

const TODAY = new Date().toISOString().split('T')[0]

// 名称 | 现价 | 涨跌 | 幅度 | 成交量 | 备注/操作(1fr) — 6列等宽 1fr 均分
const GRID_TEMPLATE = '1fr 1fr 1fr 1fr 1fr 1fr'

interface Favorite {
  id: number
  code: string
  name: string
  groupName: string
  reason: string
  addedAt: string
  price: number
  change: number
  changePct: number
  volume: number
}

interface GroupItem { name: string; count: number }
interface SearchResult { code: string; name: string }

type SortKey = 'name' | 'price' | 'changePct' | 'change' | 'volume'
type SortDir = 'asc' | 'desc'

function fmtVol(v: number): string {
  if (v >= 1e8) return (v / 1e8).toFixed(2) + '亿'
  if (v >= 1e4) return (v / 1e4).toFixed(2) + '万'
  return String(v)
}

const REASON_ICON: Record<string, string> = {
  '看好业绩': '📈', '突破新高': '🚀', '概念炒作': '💡',
  '低估价值': '💰', '行业龙头': '🏭', '技术形态好': '📊',
  '资金流入': '💸', '其他': '📝',
}

// ---- 行式单股 ----
function StockRow({ stock, index, onDelete, navigate, isMobile }: {
  stock: Favorite
  index: number
  onDelete: (id: number) => void
  navigate: (path: string) => void
  isMobile: boolean
}) {
  const positive = stock.changePct >= 0
  const trendColor = positive ? AS_UP : AS_DOWN
  const trendBg    = positive ? 'rgba(239,68,68,0.1)' : 'rgba(34,197,94,0.1)'
  const [hovered, setHovered] = useState(false)
  const isEven = index % 2 === 1

  return isMobile ? (
    <div
      onClick={() => { navigate(`/stock/${stock.code}?name=${encodeURIComponent(stock.name)}`) }}
      style={{
        padding: '12px 14px',
        marginBottom: 8,
        borderRadius: 12,
        background: isEven ? '#fafafa' : '#ffffff',
        border: '1px solid #f0f0f0',
        cursor: 'pointer',
        userSelect: 'none',
        transition: 'box-shadow 0.15s',
      }}
    >
      {/* 第一行：名称 + 现价 */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
        <div>
          <span style={{ fontSize: 15, fontWeight: 700, color: '#262626' }}>{stock.name}</span>
          <span style={{ fontSize: 11, color: '#aaa', marginLeft: 6 }}>{stock.code}</span>
        </div>
        <span style={{ fontWeight: 700, fontSize: 16, color: '#262626', fontVariantNumeric: 'tabular-nums' }}>
          {stock.price > 0 ? stock.price.toFixed(2) : '--'}
        </span>
      </div>
      {/* 第二行：涨跌幅 + 成交量 */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {stock.price > 0 ? (
            <>
              <span style={{ color: trendColor, fontWeight: 600, fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
                {positive ? '+' : ''}{stock.change.toFixed(2)}
              </span>
              <span style={{
                padding: '1px 8px', borderRadius: 4, fontSize: 13, fontWeight: 700,
                background: trendBg, color: trendColor, fontVariantNumeric: 'tabular-nums',
              }}>
                {positive ? '+' : ''}{stock.changePct.toFixed(2)}%
              </span>
            </>
          ) : <span style={{ color: '#ccc', fontSize: 13 }}>--</span>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ color: '#595959', fontSize: 13, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
            {stock.volume > 0 ? fmtVol(stock.volume) : '--'}
          </span>
          <span onClick={e => e.stopPropagation()}>
            {stock.reason && <span style={{ fontSize: 14, marginRight: 4 }}>{REASON_ICON[stock.reason]}</span>}
            <Popconfirm title="删除自选？" onConfirm={() => onDelete(stock.id)} okText="删除" cancelText="取消">
              <Button size="small" type="text" danger icon={<DeleteOutlined />} />
            </Popconfirm>
          </span>
        </div>
      </div>
    </div>
  ) : (
    <div
      className="stock-row-item"
      onClick={() => { navigate(`/stock/${stock.code}?name=${encodeURIComponent(stock.name)}`) }}
      style={{
        display: 'grid',
        gridTemplateColumns: GRID_TEMPLATE,
        alignItems: 'center',
        padding: '6px 16px',
        background: hovered ? '#f0f7ff' : (isEven ? '#fafafa' : '#ffffff'),
        borderBottom: '1px solid #f0f0f0',
        transition: 'background 0.1s ease',
        cursor: 'pointer',
        userSelect: 'none',
      }}
      onMouseEnter={e => {
        setHovered(true)
        e.currentTarget.style.transform = 'translateY(-1px)'
        e.currentTarget.style.boxShadow = 'inset 3px 0 0 #5b8def, 0 4px 12px rgba(0,0,0,0.08)'
      }}
      onMouseLeave={e => {
        setHovered(false)
        e.currentTarget.style.transform = ''
        e.currentTarget.style.boxShadow = 'none'
      }}
    >
      {/* 名称 */}
      <div>
        <div style={{ fontSize: 14, fontWeight: 600, color: hovered ? '#3b82f6' : '#262626', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', transition: 'color 0.15s ease' }}>
          {stock.name}
        </div>
        <div style={{ fontSize: 11, color: '#8c8c8c' }}>{stock.code}</div>
      </div>

      {/* 现价 */}
      <div style={{ textAlign: 'right', paddingRight: 15, fontWeight: 700, fontSize: 14, color: '#262626', fontVariantNumeric: 'tabular-nums' }}>
        {stock.price > 0 ? stock.price.toFixed(2) : '--'}
      </div>

      {/* 涨跌额 */}
      <div style={{ textAlign: 'right', paddingRight: 15, color: trendColor, fontWeight: 600, fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
        {stock.price > 0 ? `${positive ? '+' : ''}${stock.change.toFixed(2)}` : '--'}
      </div>

      {/* 涨跌幅药丸 */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', paddingRight: 10 }}>
        {stock.price > 0 ? (
          <span style={{
            width: 70, textAlign: 'center', borderRadius: 4, fontSize: 14, fontWeight: 700,
            background: trendBg, color: trendColor, fontVariantNumeric: 'tabular-nums',
          }}>
            {positive ? '+' : ''}{stock.changePct.toFixed(2)}%
          </span>
        ) : <span style={{ color: '#ccc' }}>--</span>}
      </div>

      {/* 成交量 */}
      <div style={{ textAlign: 'right', paddingRight: 10, color: '#595959', fontSize: 14, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
        {stock.volume > 0 ? fmtVol(stock.volume) : '--'}
      </div>

      {/* 备注与操作 */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12 }} onClick={e => e.stopPropagation()}>
        {stock.reason && <span style={{ fontSize: 16 }}>{REASON_ICON[stock.reason]}</span>}
        <Popconfirm title="删除自选？" onConfirm={() => onDelete(stock.id)} okText="删除" cancelText="取消">
          <Button size="small" type="text" danger icon={<DeleteOutlined />} style={{ opacity: hovered ? 1 : 0 }} />
        </Popconfirm>
      </div>
    </div>
  )
}

// ---- 空状态 ----
function EmptyState({ onAdd }: { onAdd: () => void }) {
  return (
    <div style={{
      textAlign: 'center', padding: '64px 24px',
      color: 'var(--color-text-secondary)',
    }}>
      <div style={{ fontSize: 48, marginBottom: 16 }}>⭐</div>
      <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>暂无自选股</div>
      <div style={{ fontSize: 13, marginBottom: 20, color: '#aaa' }}>
        添加关注的股票，实时追踪行情
      </div>
      <Button type="primary" icon={<PlusOutlined />} onClick={onAdd} style={{ borderRadius: 10 }}>
        添加自选
      </Button>
    </div>
  )
}

export default function StockPick() {
  const navigate = useNavigate()
  const isMobile = useIsMobile()
  const [favorites, setFavorites] = useState<Favorite[]>([])
  const [groups, setGroups] = useState<GroupItem[]>([{ name: '全部', count: 0 }])
  const [activeGroup, setActiveGroup] = useState('全部')
  const [loading, setLoading] = useState(true)
  const [addModalOpen, setAddModalOpen] = useState(false)
  const [addForm] = Form.useForm()
  const [messageApi, contextHolder] = message.useMessage()
  const [searchOptions, setSearchOptions] = useState<{ value: string; label: React.ReactNode }[]>([])
  const [searching, setSearching] = useState(false)
  const [addCatModalOpen, setAddCatModalOpen] = useState(false)
  const [addCatForm] = Form.useForm()
  const [lastUpdate, setLastUpdate] = useState('')
  const [sortKey, setSortKey] = useState<SortKey>('changePct')
  const [sortDir, setSortDir] = useState<SortDir>('desc')

  const loadGroups = useCallback(async () => {
    try {
      const res = await axios.get(`${API}/groups`)
      const items: GroupItem[] = [{ name: '全部', count: (res.data as GroupItem[]).reduce((s, g) => s + g.count, 0) }]
      for (const g of res.data as GroupItem[]) items.push(g)
      setGroups(items)
    } catch { /* ignore */ }
  }, [])

  const handleAddCat = async () => {
    try {
      const values = await addCatForm.validateFields()
      await axios.post(`${API}/groups`, { name: values.catName.trim() })
      setAddCatModalOpen(false)
      addCatForm.resetFields()
      await loadGroups()
      messageApi.success('分类已添加')
    } catch (e: any) {
      if (e.errorFields) return
      messageApi.error(e.response?.data?.error || '添加失败')
    }
  }


  const loadFavorites = useCallback(async () => {
    setLoading(true)
    try {
      const params = activeGroup !== '全部' ? { group: activeGroup } : {}
      const res = await axios.get(`${API}/favorites`, { params })
      setFavorites(res.data || [])
      setLastUpdate(new Date().toLocaleTimeString())
    } catch {
      messageApi.error('加载失败')
    } finally {
      setLoading(false)
    }
  }, [activeGroup])

  useEffect(() => { loadGroups() }, [loadGroups])
  useEffect(() => { loadFavorites() }, [loadFavorites])

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const searchResultsRef = useRef<Map<string, SearchResult>>(new Map())

  const handleSearch = (value: string) => {
    if (!value.trim()) { setSearchOptions([]); return }
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      setSearching(true)
      axios.get(`${API}/search?q=${encodeURIComponent(value.trim())}`)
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
    addForm.setFieldsValue({ code, name: result?.name || code })
  }

  const handleAdd = () => {
    addForm.validateFields().then(values => {
      axios.post(`${API}/favorites`, {
        code: values.code,
        name: values.name || values.code,
        reason: values.reason || '',
        addedAt: values.addedAt || TODAY,
        group: values.group || '个股自选',
      }).then(() => {
        messageApi.success('已添加个股自选')
        setAddModalOpen(false)
        addForm.resetFields()
        setSearchOptions([])
        loadGroups()
        loadFavorites()
      }).catch(e => messageApi.error(e.response?.data?.error || '添加失败'))
    })
  }

  const handleDelete = (id: number) => {
    axios.delete(`${API}/favorites/${id}`).then(() => {
      messageApi.success('已删除')
      loadGroups()
      loadFavorites()
    }).catch(e => messageApi.error(e.response?.data?.error || '删除失败'))
  }

  const sortStocks = (data: Favorite[], key: SortKey, dir: SortDir): Favorite[] => {
    return [...data].sort((a, b) => {
      let av: string | number = a[key] ?? 0
      let bv: string | number = b[key] ?? 0
      if (key === 'name') {
        return dir === 'asc'
          ? String(av).localeCompare(String(bv), 'zh')
          : String(bv).localeCompare(String(av), 'zh')
      }
      return dir === 'asc' ? (Number(av) - Number(bv)) : (Number(bv) - Number(av))
    })
  }

  const upCount   = favorites.filter(f => f.changePct > 0).length
  const downCount = favorites.filter(f => f.changePct < 0).length
  const flatCount = favorites.filter(f => f.price > 0 && f.changePct === 0).length
  const sorted    = sortStocks(favorites, sortKey, sortDir)

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSortKey(key); setSortDir('desc') }
  }

  const sortArrow = (key: SortKey) =>
    sortKey === key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''

  return (
    <div>
      {contextHolder}

      {/* Header */}
      <div style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start',
        marginBottom: isMobile ? 12 : 18, flexWrap: 'wrap', gap: isMobile ? 8 : 12,
      }}>
        <div>
          <h2 style={{ fontSize: isMobile ? 18 : 22, fontWeight: 900, margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <StarFilled style={{ color: '#faad14', fontSize: isMobile ? 16 : 20 }} />
            个股自选
          </h2>
          {lastUpdate && <div style={{ fontSize: isMobile ? 11 : 12, color: '#aaa', marginTop: isMobile ? 2 : 3 }}>更新 {lastUpdate}</div>}
        </div>
        <Space wrap>
          <Button icon={<ReloadOutlined />} onClick={() => { loadFavorites(); messageApi.info('行情已刷新') }} style={{ borderRadius: 10 }}>
            刷新
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setAddModalOpen(true)} style={{ borderRadius: 10 }}>
            添加自选
          </Button>
        </Space>
      </div>

      {/* 统计概览条 - A 股配色大数字卡片 */}
      {!loading && favorites.length > 0 && (
        <div style={{
          display: 'grid',
          gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(4, 1fr)',
          gap: isMobile ? 8 : 12,
          marginBottom: 16,
        }}>
          {[
            { label: '上涨', value: upCount,   icon: '▲', color: AS_UP,   bg: 'rgba(239,68,68,0.07)',   border: AS_UP   },
            { label: '下跌', value: downCount, icon: '▼', color: AS_DOWN, bg: 'rgba(34,197,94,0.07)',   border: AS_DOWN },
            { label: '平盘', value: flatCount, icon: '―', color: '#999',  bg: 'rgba(0,0,0,0.03)',       border: '#e0e0e0' },
            { label: '合计', value: favorites.length, icon: '✦', color: '#5b8def', bg: 'rgba(91,141,239,0.07)', border: '#5b8def' },
          ].map((item) => (
            <div key={item.label} style={{
              background: 'var(--color-bg-card)',
              borderRadius: 14,
              padding: isMobile ? '12px 10px' : '18px 16px',
              borderTop: `3px solid ${item.border}`,
              boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
              transition: 'box-shadow 0.2s, transform 0.2s',
              cursor: 'default',
            }}
              onMouseEnter={e => {
                (e.currentTarget as HTMLDivElement).style.boxShadow = '0 4px 16px rgba(0,0,0,0.09)'
                ;(e.currentTarget as HTMLDivElement).style.transform = 'translateY(-1px)'
              }}
              onMouseLeave={e => {
                (e.currentTarget as HTMLDivElement).style.boxShadow = '0 2px 8px rgba(0,0,0,0.04)'
                ;(e.currentTarget as HTMLDivElement).style.transform = 'translateY(0)'
              }}
            >
              <div style={{ fontSize: isMobile ? 10 : 11, color: '#aaa', marginBottom: isMobile ? 3 : 6, fontWeight: 500 }}>{item.label}</div>
              <div style={{
                fontSize: isMobile ? 24 : 30, fontWeight: 900,
                color: item.color,
                fontVariantNumeric: 'tabular-nums',
                lineHeight: 1,
              }}>
                {item.value}
              </div>
              <div style={{ fontSize: isMobile ? 11 : 13, color: '#aaa', marginTop: isMobile ? 2 : 4 }}>
                <span style={{ color: item.color }}>{item.icon}</span> {item.label}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 加载骨架 */}
      {loading && (
        <div style={{ borderRadius: 12, overflow: 'hidden', border: '1px solid var(--color-border)' }}>
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} style={{
              height: 52,
              background: 'var(--color-bg-card)',
              borderBottom: '1px solid var(--color-border)',
              animation: 'pulse 1.5s ease-in-out infinite',
            }} />
          ))}
        </div>
      )}

      {!loading && favorites.length === 0 && <EmptyState onAdd={() => setAddModalOpen(true)} />}

      {!loading && favorites.length > 0 && (
        <>
          {/* 分类标签 */}
          <div style={{
            display: 'flex', gap: 6, flexWrap: 'wrap',
            marginBottom: 12,
          }}>
            {groups.map(g => (
              <Tag.CheckableTag
                key={g.name}
                checked={activeGroup === g.name}
                onChange={() => setActiveGroup(g.name)}
                style={{
                  borderRadius: 20, padding: '2px 12px',
                  border: '1px solid var(--color-border)',
                  fontSize: 12,
                }}
              >
                {g.name === '全部' ? '全部' : g.name} ({g.count})
              </Tag.CheckableTag>
            ))}
            <Tag
              onClick={() => setAddCatModalOpen(true)}
              style={{ borderRadius: 20, padding: '2px 10px', cursor: 'pointer', fontSize: 12, color: '#aaa', border: '1px dashed var(--color-border)', background: 'transparent' }}
            >
              + 分类
            </Tag>
          </div>

          {/* 表格 */}
          <div style={{ borderRadius: isMobile ? 0 : 12, overflow: isMobile ? 'visible' : 'hidden', border: isMobile ? 'none' : '1px solid var(--color-border)' }}>
            {/* 表头 — 桌面端显示 */}
            {!isMobile && (
            <div style={{
              display: 'grid',
              gridTemplateColumns: GRID_TEMPLATE,
              background: 'var(--color-bg-card)',
              padding: '8px 16px',
              borderBottom: '2px solid var(--color-border)',
              fontSize: 12,
              color: '#848e9c',
              fontWeight: 600,
            }}>
              <div style={{ cursor: 'pointer' }} onClick={() => toggleSort('name')}>名称{sortArrow('name')}</div>
              <div style={{ cursor: 'pointer', textAlign: 'right', paddingRight: 15 }} onClick={() => toggleSort('price')}>现价{sortArrow('price')}</div>
              <div style={{ cursor: 'pointer', textAlign: 'right', paddingRight: 15 }} onClick={() => toggleSort('change')}>涨跌{sortArrow('change')}</div>
              <div style={{ cursor: 'pointer', textAlign: 'right', paddingRight: 10 }} onClick={() => toggleSort('changePct')}>幅度{sortArrow('changePct')}</div>
              <div style={{ cursor: 'pointer', textAlign: 'right', paddingRight: 10 }} onClick={() => toggleSort('volume')}>成交量{sortArrow('volume')}</div>
              <div style={{ textAlign: 'right' }}>备注/操作</div>
            </div>
            )}

            {/* 列表 */}
            <div style={{ maxHeight: isMobile ? 'none' : 'calc(100vh - 350px)', overflowY: isMobile ? 'visible' : 'auto', background: '#ffffff', padding: isMobile ? '4px 0' : 0 }}>
              {sorted.map((stock, idx) => (
                <StockRow key={stock.id} stock={stock} index={idx} onDelete={handleDelete} navigate={navigate} isMobile={isMobile} />
              ))}
            </div>
          </div>
        </>
      )}

      {/* 添加分类弹窗 */}
      <Modal
        title="添加分类"
        open={addCatModalOpen}
        onOk={handleAddCat}
        onCancel={() => { setAddCatModalOpen(false); addCatForm.resetFields() }}
        okText="确认添加" cancelText="取消" destroyOnHidden
        width={isMobile ? '98%' : undefined}
      >
        <Form form={addCatForm} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item label="分类名称" name="catName" rules={[{ required: true, message: '请输入分类名称' }]}>
            <Input placeholder="例如：科技股、ETF、创业板" />
          </Form.Item>
        </Form>
      </Modal>

      {/* 添加自选弹窗 */}
      <Modal
        title={<span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><StarFilled style={{ color: '#faad14' }} />添加自选</span>}
        open={addModalOpen}
        onOk={handleAdd}
        onCancel={() => { setAddModalOpen(false); addForm.resetFields(); setSearchOptions([]) }}
        okText="确认添加" cancelText="取消" destroyOnHidden
        width={isMobile ? '98%' : undefined}
      >
        <Form form={addForm} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item label="股票代码 / 名称" name="code" rules={[{ required: true, message: '请输入或搜索股票代码' }]}>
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
          <Form.Item label="股票名称（自动填充）" name="name">
            <Input placeholder="根据股票代码自动填入" readOnly />
          </Form.Item>
          <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', gap: isMobile ? 0 : 16, width: '100%' }}>
            <Form.Item label="添加日期" name="addedAt" style={{ flex: 1 }}>
              <Input type="date" defaultValue={TODAY} />
            </Form.Item>
            <Form.Item label="分组" name="group" style={{ flex: 1 }}>
              <Select placeholder="选择分组"
                options={groups.filter(g => g.name !== '全部').map(g => ({
                  value: g.name,
                  label: g.count > 0 ? `${g.name} (${g.count})` : g.name,
                }))}
              />
            </Form.Item>
          </div>
          <Form.Item label="添加原因" name="reason">
            <Select placeholder="选填" allowClear options={REASON_OPTIONS} />
          </Form.Item>
        </Form>
      </Modal>

      <style>{`
        @keyframes pulse {
          0%, 100% { opacity: 0.6; }
          50% { opacity: 1; }
        }
        .stock-card:active {
          transform: translateY(-2px) scale(0.98) !important;
        }
        .stock-row-item:hover .del-btn { opacity: 1 !important; }
        ::-webkit-scrollbar { width: 6px; }
        ::-webkit-scrollbar-thumb { background: #e0e0e0; border-radius: 3px; }
        ::-webkit-scrollbar-track { background: transparent; }
      `}</style>
    </div>
  )
}
