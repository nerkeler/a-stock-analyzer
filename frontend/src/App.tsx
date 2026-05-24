import { lazy, Suspense } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { Spin } from 'antd'
import { ToastProvider } from './hooks/useToast'
import Layout from './components/Layout'
import ErrorBoundary from './components/ErrorBoundary'

// ── 路由级代码分割（React.lazy）────────────────────────
const Dashboard = lazy(() => import('./pages/Dashboard'))
const DailyList = lazy(() => import('./pages/DailyList'))
const DailyDetail = lazy(() => import('./pages/DailyDetail'))
const StockDetail = lazy(() => import('./pages/StockDetail'))
const IndexDetail = lazy(() => import('./pages/IndexDetail'))
const ShortPick = lazy(() => import('./pages/ShortPick'))
const SectorDetail = lazy(() => import('./pages/SectorDetail'))
const MoneyRank = lazy(() => import('./pages/MoneyRank'))
const ReportCharts = lazy(() => import('./pages/ReportCharts'))
const Review = lazy(() => import('./pages/Review'))
const Notes = lazy(() => import('./pages/Notes'))
const Position = lazy(() => import('./pages/Position.tsx'))
const StockPick = lazy(() => import('./pages/StockPick'))
const Backtest = lazy(() => import('./pages/Backtest'))

const PAGE_LOADING = (
  <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: 300 }}>
    <Spin size="large" />
  </div>
)

function App({ darkMode, setDarkMode }: { darkMode: boolean; setDarkMode: (v: boolean) => void }) {
  return (
    <ToastProvider>
    <ErrorBoundary>
    <Suspense fallback={PAGE_LOADING}>
    <Routes>
      <Route path="/" element={<Layout darkMode={darkMode} setDarkMode={setDarkMode} />}>
        <Route index element={<Dashboard />} />
        <Route path="daily" element={<DailyList />} />
        <Route path="daily/:date" element={<DailyDetail />} />
        <Route path="charts" element={<ReportCharts />} />
        <Route path="stock/:code" element={<StockDetail />} />
        <Route path="index/:code" element={<IndexDetail />} />
        <Route path="short" element={<ShortPick />} />
        <Route path="money" element={<MoneyRank />} />
        <Route path="sector/:sector" element={<SectorDetail />} />
        <Route path="review" element={<Review />} />
        <Route path="notes" element={<Notes />} />
        <Route path="position" element={<Position />} />
        <Route path="stockpick" element={<StockPick />} />
        <Route path="backtest" element={<Backtest />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
    </Suspense>
    </ErrorBoundary>
    </ToastProvider>
  )
}

export default App
