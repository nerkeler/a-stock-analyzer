import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ConfigProvider, theme } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import App from './App'
import './styles/index.css'

function Root() {
  const [darkMode, setDarkMode] = React.useState(() => localStorage.getItem('theme') === 'dark')

  React.useEffect(() => {
    document.documentElement.setAttribute('data-theme', darkMode ? 'dark' : 'light')
    localStorage.setItem('theme', darkMode ? 'dark' : 'light')
  }, [darkMode])

  return (
    <ConfigProvider
      locale={zhCN}
      theme={{
        algorithm: darkMode ? theme.darkAlgorithm : theme.defaultAlgorithm,
        token: {
          colorPrimary: '#1a73e8',
          colorBgContainer: darkMode ? '#1e293b' : '#ffffff',
          colorBgElevated: darkMode ? '#334155' : '#ffffff',
          colorBorder: darkMode ? '#334155' : '#e0e0e0',
          colorText: darkMode ? '#e2e8f0' : '#202124',
          colorTextSecondary: darkMode ? '#94a3b8' : '#5f6368',
          borderRadius: 8,
        },
      }}
    >
      <App darkMode={darkMode} setDarkMode={setDarkMode} />
    </ConfigProvider>
  )
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <Root />
  </BrowserRouter>,
)
