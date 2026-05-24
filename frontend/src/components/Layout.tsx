import { useState, useEffect, useRef } from 'react'
import { Outlet, Link, useLocation, useNavigate } from 'react-router-dom'
import { Layout as AntLayout, Menu, Button, Spin, Drawer } from 'antd'
import {
  DashboardOutlined,
  FileTextOutlined,
  ThunderboltOutlined,
  WalletOutlined,
  BarChartOutlined,
  SunOutlined,
  MoonOutlined,
  SearchOutlined,
  MenuOutlined,
  StarOutlined,
  ExperimentOutlined,
} from '@ant-design/icons'
import axios from 'axios'
import { scrollRestore } from '../hooks/useScrollRestore'
import './Layout.mobile.css'

const { Header, Sider, Content } = AntLayout

const API_BASE = '/api'

interface SearchResult {
  code: string
  name: string
  price: number
  change: number
  changePercent: number
}

const baseMenuItems = [
  { key: '/', icon: <DashboardOutlined />, label: <Link to="/">大盘概览</Link> },
  { key: '/daily', icon: <FileTextOutlined />, label: <Link to="/daily">每日简报</Link> },
  { key: '/charts', icon: <BarChartOutlined />, label: <Link to="/charts">大盘趋势</Link> },
  { key: '/short', icon: <ThunderboltOutlined />, label: <Link to="/short">个股精选</Link> },
  { key: '/stockpick', icon: <StarOutlined />, label: <Link to="/stockpick">个股自选</Link> },
  { key: '/position', icon: <WalletOutlined />, label: <Link to="/position">持仓分析</Link> },
  { key: '/backtest', icon: <ExperimentOutlined />, label: <Link to="/backtest">量化回测</Link> },
  { key: '/review', icon: <FileTextOutlined />, label: <Link to="/review">交易复盘</Link> },
  { key: '/notes', icon: <FileTextOutlined />, label: <Link to="/notes">交易心得</Link> },
]

export default function Layout({ darkMode, setDarkMode }: { darkMode: boolean; setDarkMode: (v: boolean) => void }) {
  const [searchVal, setSearchVal] = useState('')
  const [searchResults, setSearchResults] = useState<SearchResult[]>([])
  const [searchLoading, setSearchLoading] = useState(false)
  const [showDropdown, setShowDropdown] = useState(false)
  const [searchHistory, setSearchHistory] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('stock_search_history') || '[]') } catch { return [] }
  })
  const [showHistory, setShowHistory] = useState(false)
  const searchRef = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const location = useLocation()

  const MAX_HISTORY = 10

  const saveHistory = (q: string) => {
    const trimmed = q.trim()
    if (!trimmed) return
    const next = [trimmed, ...searchHistory.filter(h => h !== trimmed)].slice(0, MAX_HISTORY)
    setSearchHistory(next)
    localStorage.setItem('stock_search_history', JSON.stringify(next))
  }

  const clearHistory = () => {
    setSearchHistory([])
    localStorage.removeItem('stock_search_history')
  }

  // 全局点击关闭搜索下拉
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setShowDropdown(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])



  // 搜索防抖
  useEffect(() => {
    if (!searchVal.trim()) {
      setSearchResults([])
      setShowDropdown(false)
      setShowHistory(false)
      return
    }
    setShowHistory(false)
    const timer = setTimeout(async () => {
      setSearchLoading(true)
      try {
        const res = await axios.get(`${API_BASE}/search?q=${encodeURIComponent(searchVal.trim())}`)
        setSearchResults(res.data || [])
        setShowDropdown(true)
      } catch {
        setSearchResults([])
      } finally {
        setSearchLoading(false)
      }
    }, 300)
    return () => clearTimeout(timer)
  }, [searchVal])

  const handleSelect = (code: string, q?: string) => {
    if (q) saveHistory(q)
    navigate(`/stock/${code}`)
    setSearchVal('')
    setShowDropdown(false)
    setShowHistory(false)
  }

  const handleHistorySelect = (q: string) => {
    setSearchVal(q)
    setShowHistory(false)
    // trigger search
    setSearchLoading(true)
    axios.get(`${API_BASE}/search?q=${encodeURIComponent(q)}`)
      .then(res => { setSearchResults(res.data || []); setShowDropdown(true) })
      .catch(() => setSearchResults([]))
      .finally(() => setSearchLoading(false))
  }

  const [drawerOpen, setDrawerOpen] = useState(false)
  const closeDrawer = () => setDrawerOpen(false)

  // 滚动恢复：每次路由切换时保存旧页面位置、恢复新页面位置
  const prevPathname = useRef(location.pathname)
  useEffect(() => {
    // 保存切换前的页面滚动位置
    scrollRestore.save(prevPathname.current, window.scrollY)
    // 恢复新页面的滚动位置
    const pos = scrollRestore.get(location.pathname)
    window.scrollTo({ top: pos, behavior: 'instant' })
    prevPathname.current = location.pathname
  }, [location.pathname])

  return (
    <AntLayout style={{ minHeight: '100vh' }}>
      {/* 移动端抽屉菜单 */}
      <Drawer
        placement="left"
        closable={false}
        onClose={closeDrawer}
        open={drawerOpen}
        width={220}
        styles={{ body: { padding: 0, ...(darkMode ? { background: '#16213e' } : {}) } }}
        className="mobile-drawer"
      >
        <Link to="/" style={{
          height: 64,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: darkMode ? '#e0e0e0' : '#1a73e8',
          fontSize: 18,
          fontWeight: 'bold',
          borderBottom: `1px solid ${darkMode ? '#2d3748' : '#e0e0e0'}`,
          textDecoration: 'none',
        }}>
          📈 A股分析
        </Link>
        <Menu
          theme={darkMode ? 'dark' : 'light'}
          mode="inline"
          selectedKeys={[location.pathname === '/' ? '/' : location.pathname]}
          items={baseMenuItems}
          style={{ border: 'none', marginTop: 8 }}
          onClick={closeDrawer}
        />
      </Drawer>
      <Sider
        theme={darkMode ? 'dark' : 'light'}
        breakpoint="lg"
        collapsedWidth="0"
        className="desktop-sider"
        width={300}
        style={{
          position: 'fixed',
          left: 0,
          top: 0,
          bottom: 0,
          background: darkMode ? '#0f192e' : '#f8fafc',
          boxShadow: '2px 0 12px rgba(0,0,0,0.12)',
          borderRight: `1px solid ${darkMode ? '#1e2d4d' : '#e8ecf0'}`,
          overflow: 'hidden',
          transition: 'width 0.25s ease',
        }}
      >
        <Link to="/" style={{
          height: 64,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-start',
          gap: 10,
          paddingLeft: 20,
          color: darkMode ? '#e0e0e0' : '#1a73e8',
          fontSize: 17,
          fontWeight: 'bold',
          textDecoration: 'none',
          borderBottom: `1px solid ${darkMode ? '#1e2d4d' : '#e0e7ee'}`,
          letterSpacing: '0.02em',
        }}>
          <span style={{ fontSize: 20 }}>📈</span>
          <span>A股分析系统</span>
        </Link>
        <div style={{ paddingTop: 12, paddingBottom: 12 }}>
          <div style={{ fontSize: 10, fontWeight: 600, color: darkMode ? '#4a5568' : '#94a3b8', letterSpacing: '0.1em', textTransform: 'uppercase', paddingLeft: 20, marginBottom: 6 }}>
            功能导航
          </div>
          <Menu
            theme={darkMode ? 'dark' : 'light'}
            mode="inline"
            selectedKeys={[location.pathname === '/' ? '/' : location.pathname]}
            items={baseMenuItems.map(item => ({
              ...item,
              label: (
                <span style={{
                  fontSize: 14,
                  fontWeight: location.pathname === item.key || (item.key !== '/' && location.pathname.startsWith(item.key))
                    ? '600' : '400',
                  transition: 'font-weight 0.15s',
                }}>
                  {item.label}
                </span>
              ),
            }))}
            style={{
              border: 'none',
              background: 'transparent',
            }}
            className="modern-menu"
          />
        </div>
        {/* 底部装饰 */}
        <div style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          height: 3,
          background: 'linear-gradient(90deg, #1a73e8, #34a853, #f59e0b, #ea4335)',
        }} />
      </Sider>

      <AntLayout style={{ marginLeft: 300, transition: 'margin-left 0.25s ease' }} className="main-layout">
        <Header
          style={{
            position: 'sticky',
            top: 0,
            zIndex: 100,
            background: darkMode ? 'rgba(22, 33, 62, 0.9)' : 'rgba(255, 255, 255, 0.9)',
            backdropFilter: 'blur(10px)',
            boxShadow: '0 1px 4px rgba(0,0,0,0.1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '0 16px',
            borderBottom: `1px solid ${darkMode ? '#2d3748' : '#e0e0e0'}`,
          }}
        >
          {/* 移动端汉堡按钮 */}
          <Button
            className="mobile-menu-btn"
            type="text"
            icon={<MenuOutlined />}
            onClick={() => setDrawerOpen(true)}
            style={{ fontSize: 18 }}
          />

          {/* 股票搜索 */}
          <div ref={searchRef} style={{ position: 'relative', flex: 1, maxWidth: 400 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <SearchOutlined style={{ color: darkMode ? '#a0a0a0' : '#888', fontSize: 14, flexShrink: 0 }} />
              <input
                value={searchVal}
                onChange={e => setSearchVal(e.target.value)}
                onFocus={() => { if (searchResults.length > 0) setShowDropdown(true); if (!searchVal.trim()) setShowHistory(true) }}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    if (searchVal.trim()) handleSelect(searchVal.trim(), searchVal)
                  }
                }}
                placeholder="搜索股票"
                className="search-input"
              />
              {searchLoading && <Spin size="small" />}
            </div>

            {/* 搜索下拉 */}
            {(showDropdown || showHistory) && searchResults.length === 0 && searchHistory.length === 0 && (
              <div style={{
                position: 'absolute',
                top: '100%',
                left: 0,
                right: 0,
                marginTop: 6,
                background: darkMode ? '#1e1e1e' : '#fff',
                border: `1px solid ${darkMode ? '#3d3d3d' : '#e0e0e0'}`,
                borderRadius: 8,
                boxShadow: '0 4px 16px rgba(0,0,0,0.2)',
                zIndex: 999,
                padding: '14px',
                textAlign: 'center',
                color: darkMode ? '#888' : '#999',
                fontSize: 13,
              }}>
                未找到相关股票
              </div>
            )}

            {showHistory && !searchVal.trim() && searchHistory.length > 0 && (
              <div style={{
                position: 'absolute',
                top: '100%',
                left: 0,
                right: 0,
                marginTop: 6,
                background: darkMode ? '#1e1e1e' : '#fff',
                border: `1px solid ${darkMode ? '#3d3d3d' : '#e0e0e0'}`,
                borderRadius: 8,
                boxShadow: '0 4px 16px rgba(0,0,0,0.2)',
                zIndex: 999,
                overflow: 'hidden',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px 6px', borderBottom: `1px solid ${darkMode ? '#2d2d2d' : '#f0f0f0'}` }}>
                  <span style={{ fontSize: 12, color: darkMode ? '#888' : '#999' }}>搜索历史</span>
                  <span onClick={clearHistory} style={{ fontSize: 12, color: '#1a73e8', cursor: 'pointer' }}>清除</span>
                </div>
                {searchHistory.map((h, i) => (
                  <div
                    key={i}
                    onClick={() => handleHistorySelect(h)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '10px 14px',
                      cursor: 'pointer',
                      borderBottom: `1px solid ${darkMode ? '#2d2d2d' : '#f0f0f0'}`,
                      transition: 'background 0.15s',
                    }}
                    onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = darkMode ? '#2a2a2a' : '#f5f5f5' }}
                    onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'transparent' }}
                  >
                    <span style={{ fontSize: 13, color: darkMode ? '#e0e0e0' : '#333' }}>{h}</span>
                  </div>
                ))}
              </div>
            )}

            {showDropdown && searchResults.length > 0 && (
              <div style={{
                position: 'absolute',
                top: '100%',
                left: 0,
                right: 0,
                marginTop: 6,
                background: darkMode ? '#1e1e1e' : '#fff',
                border: `1px solid ${darkMode ? '#3d3d3d' : '#e0e0e0'}`,
                borderRadius: 8,
                boxShadow: '0 4px 16px rgba(0,0,0,0.2)',
                zIndex: 999,
                overflow: 'hidden',
              }}>
                {searchResults.map(r => {
                  const isUp = r.change >= 0
                  return (
                    <div
                      key={r.code}
                      onClick={() => handleSelect(r.code)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '10px 14px',
                        cursor: 'pointer',
                        borderBottom: `1px solid ${darkMode ? '#2d2d2d' : '#f0f0f0'}`,
                        transition: 'background 0.15s',
                      }}
                      onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = darkMode ? '#2a2a2a' : '#f5f5f5' }}
                      onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'transparent' }}
                    >
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 14, color: darkMode ? '#e0e0e0' : '#333' }}>
                          {r.name}
                        </div>
                        <div style={{ fontSize: 11, color: darkMode ? '#888' : '#999', marginTop: 2 }}>
                          {r.code}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontWeight: 700, fontSize: 15, color: isUp ? '#ea4335' : '#34a853' }}>
                          {r.price > 0 ? r.price.toFixed(2) : '--'}
                        </div>
                        <div style={{ fontSize: 12, color: isUp ? '#ea4335' : '#34a853', marginTop: 2 }}>
                          {r.price > 0 ? `${isUp ? '+' : ''}${r.change.toFixed(2)} (${isUp ? '+' : ''}${r.changePercent.toFixed(2)}%)` : ''}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            {showDropdown && searchVal.trim() && !searchLoading && searchResults.length === 0 && (
              <div style={{
                position: 'absolute',
                top: '100%',
                left: 0,
                right: 0,
                marginTop: 6,
                background: darkMode ? '#1e1e1e' : '#fff',
                border: `1px solid ${darkMode ? '#3d3d3d' : '#e0e0e0'}`,
                borderRadius: 8,
                boxShadow: '0 4px 16px rgba(0,0,0,0.2)',
                zIndex: 999,
                padding: '14px',
                textAlign: 'center',
                color: darkMode ? '#888' : '#999',
                fontSize: 13,
              }}>
                未找到相关股票
              </div>
            )}
          </div>

          <Button
            type="text"
            icon={darkMode ? <SunOutlined /> : <MoonOutlined />}
            onClick={() => setDarkMode(!darkMode)}
            style={{ fontSize: 18 }}
          />
        </Header>

        <Content style={{ padding: location.pathname === '/notes' || location.pathname === '/review' || location.pathname.startsWith('/backtest') ? 0 : 16, height: 'calc(100vh - 64px)', overflow: location.pathname === '/notes' || location.pathname === '/review' || location.pathname.startsWith('/backtest') ? 'hidden' : 'auto' }}>
          <div
            style={{
              maxWidth: location.pathname === '/notes' || location.pathname === '/review' || location.pathname.startsWith('/backtest') ? '100%' : 1400,
              margin: location.pathname === '/notes' || location.pathname === '/review' || location.pathname.startsWith('/backtest') ? 0 : '0 auto',
              height: '100%',
              overflow: location.pathname === '/notes' || location.pathname === '/review' || location.pathname.startsWith('/backtest') ? 'hidden' : 'visible',
              transition: 'max-width 0.2s, margin 0.2s',
            }}
          >
            <Outlet />
          </div>
        </Content>
      </AntLayout>
    </AntLayout>
  )
}
