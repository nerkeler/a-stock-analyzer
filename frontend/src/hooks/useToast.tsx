import { createContext, useCallback, useContext } from 'react'
import { message, Modal } from 'antd'

interface Toast {
  success: (content: string) => void
  error: (content: string) => void
  warning: (content: string) => void
  info: (content: string) => void
}

const ToastContext = createContext<Toast | null>(null)

export function ToastProvider({ children }: { children: React.ReactNode }) {
  return (
    <ToastContext.Provider value={message}>
      {children}
    </ToastContext.Provider>
  )
}

export function useToast(): Toast {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used within ToastProvider')
  return ctx
}

// 全局确认弹窗（操作确认）
export function useConfirm() {
  return useCallback((title: string, content: string): Promise<boolean> => {
    return new Promise(resolve => {
      Modal.confirm({
        title,
        content,
        okText: '确认',
        cancelText: '取消',
        onOk: () => resolve(true),
        onCancel: () => resolve(false),
      })
    })
  }, [])
}
