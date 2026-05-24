import { Component, ErrorInfo, ReactNode } from 'react'
import { Button } from 'antd'

interface Props {
  children: ReactNode
  fallback?: ReactNode
}

interface State {
  hasError: boolean
  error: Error | null
}

export default class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack)
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null })
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback
      return (
        <div style={{
          display: 'flex', flexDirection: 'column',
          justifyContent: 'center', alignItems: 'center',
          minHeight: 300, gap: 16, padding: 40,
          color: 'var(--color-text-secondary)',
        }}>
          <span style={{ fontSize: 48 }}>⚠️</span>
          <h2 style={{ margin: 0, color: 'var(--color-text)' }}>页面出错了</h2>
          <p style={{ textAlign: 'center', maxWidth: 400, fontSize: 13 }}>
            {this.state.error?.message || '未知错误'}
          </p>
          <Button type="primary" onClick={this.handleReset}>
            重试
          </Button>
        </div>
      )
    }
    return this.props.children
  }
}
