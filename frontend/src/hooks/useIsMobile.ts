import { useState, useEffect } from 'react'

/**
 * 响应式 hook — 检测窗口是否小于指定断点（默认 768px）
 * @param breakpoint 断点宽度，默认 768
 */
export function useIsMobile(breakpoint = 768) {
  const [mobile, setMobile] = useState(
    typeof window !== 'undefined' ? window.innerWidth < breakpoint : false
  )
  useEffect(() => {
    const handler = () => setMobile(window.innerWidth < breakpoint)
    window.addEventListener('resize', handler)
    return () => window.removeEventListener('resize', handler)
  }, [breakpoint])
  return mobile
}