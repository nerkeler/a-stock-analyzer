import { useState, useEffect, useRef, useCallback } from 'react'

// 图片预览器：支持滚轮缩放（以鼠标为中心）和拖动（性能优化版）
export default function ImagePreviewer({ src, alt, showSidebar, onToggleSidebar }: { src: string; alt: string; showSidebar: boolean; onToggleSidebar: () => void }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const pctRef = useRef<HTMLSpanElement>(null)

  const transform = useRef({ x: 0, y: 0, scale: 1 })
  const isDragging = useRef(false)
  const startPos = useRef({ x: 0, y: 0 })
  const [initialized, setInitialized] = useState(false)

  useEffect(() => {
    setInitialized(false)
    transform.current = { x: 0, y: 0, scale: 1 }
    if (imgRef.current?.complete) {
      requestAnimationFrame(() => fitToScreen())
    }
  }, [src])

  const updateTransform = () => {
    if (imgRef.current) {
      const { x, y, scale: s } = transform.current
      imgRef.current.style.setProperty('--x', `${x}px`)
      imgRef.current.style.setProperty('--y', `${y}px`)
      imgRef.current.style.setProperty('--s', `${s}`)
      if (pctRef.current) pctRef.current.textContent = `${Math.round(s * 100)}%`
    }
  }

  const fitToScreen = useCallback(() => {
    if (containerRef.current && imgRef.current) {
      const containerW = containerRef.current.clientWidth
      const containerH = containerRef.current.clientHeight
      const imgW = imgRef.current.naturalWidth
      const imgH = imgRef.current.naturalHeight
      if (!imgW || !imgH) return
      const initialScale = Math.min(containerW / imgW, containerH / imgH, 0.95)
      transform.current = {
        scale: initialScale,
        x: (containerW - imgW * initialScale) / 2,
        y: (containerH - imgH * initialScale) / 2,
      }
      updateTransform()
      requestAnimationFrame(() => setInitialized(true))
    }
  }, [])

  const handleImageLoad = () => { fitToScreen() }

  useEffect(() => {
    window.addEventListener('resize', fitToScreen)
    return () => window.removeEventListener('resize', fitToScreen)
  }, [fitToScreen])

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault()
    const zoomSpeed = 0.2
    const delta = e.deltaY > 0 ? -zoomSpeed : zoomSpeed
    const oldScale = transform.current.scale
    const newScale = Math.min(Math.max(oldScale + delta * oldScale, 0.05), 20)
    if (containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect()
      const mouseX = e.clientX - rect.left
      const mouseY = e.clientY - rect.top
      transform.current.x = mouseX - (mouseX - transform.current.x) * (newScale / oldScale)
      transform.current.y = mouseY - (mouseY - transform.current.y) * (newScale / oldScale)
      transform.current.scale = newScale
      requestAnimationFrame(updateTransform)
    }
  }

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return
    isDragging.current = true
    startPos.current = { x: e.clientX - transform.current.x, y: e.clientY - transform.current.y }
    if (imgRef.current) imgRef.current.style.transition = 'none'
  }

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging.current) return
    transform.current.x = e.clientX - startPos.current.x
    transform.current.y = e.clientY - startPos.current.y
    requestAnimationFrame(updateTransform)
  }

  const handleMouseUp = () => {
    isDragging.current = false
    if (imgRef.current) imgRef.current.style.transition = 'transform 0.1s ease-out, opacity 0.3s ease'
  }

  const handleReset = () => {
    if (containerRef.current && imgRef.current) {
      const containerW = containerRef.current.clientWidth
      const containerH = containerRef.current.clientHeight
      transform.current = { scale: 1, x: containerW / 2, y: containerH / 2 }
      imgRef.current.style.transition = 'transform 0.2s cubic-bezier(0.2, 0, 0.2, 1), opacity 0.3s ease'
      updateTransform()
    }
  }

  return (
    <div
      ref={containerRef}
      style={{ width: '100%', height: '100%', overflow: 'hidden', position: 'relative', background: '#141414', cursor: isDragging.current ? 'grabbing' : 'grab' }}
      onWheel={handleWheel}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
    >
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        onLoad={handleImageLoad}
        draggable={false}
        style={{
          position: 'absolute',
          transform: 'translate(var(--x, 0), var(--y, 0)) scale(var(--s, 1))',
          transformOrigin: '0 0',
          opacity: initialized ? 1 : 0,
          transition: initialized ? 'transform 0.15s cubic-bezier(0.2, 0, 0.2, 1), opacity 0.4s ease' : 'none',
          maxWidth: 'none',
          userSelect: 'none',
          willChange: 'transform',
          left: 0,
          top: 0,
        } as React.CSSProperties}
      />
      <div style={{ position: 'absolute', bottom: 20, left: '50%', transform: 'translateX(-50%)', display: 'flex', alignItems: 'center', gap: 12, background: 'rgba(0,0,0,0.6)', padding: '6px 16px', borderRadius: 20, backdropFilter: 'blur(8px)', zIndex: 10 }}>
        <span ref={pctRef} style={{ color: '#fff', fontSize: 12, minWidth: 40 }}>100%</span>
        <div style={{ width: 1, height: 14, background: 'rgba(255,255,255,0.2)' }} />
        <button onClick={fitToScreen} style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', padding: 0, fontSize: 12 }}>自适应</button>
        <div style={{ width: 1, height: 14, background: 'rgba(255,255,255,0.2)' }} />
        <button onClick={handleReset} style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', padding: 0, fontSize: 12 }}>重置</button>
        <div style={{ width: 1, height: 14, background: 'rgba(255,255,255,0.2)' }} />
        <button onClick={onToggleSidebar} style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', padding: 0, fontSize: 12 }}>{showSidebar ? '全屏' : '退出'}</button>
      </div>
    </div>
  )
}