import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'

// Module-level scroll position store (persists across route changes)
const scrollPositions = new Map<string, number>()

export function useScrollRestore(key?: string) {
  const location = useLocation()
  const scrollKey = key ?? location.pathname
  const isRestoring = useRef(false)

  // Restore scroll on mount
  useEffect(() => {
    if (scrollPositions.has(scrollKey)) {
      isRestoring.current = true
      const pos = scrollPositions.get(scrollKey)!
      window.scrollTo({ top: pos, behavior: 'instant' })
      // Reset after a tick so future real scrolls can be captured
      setTimeout(() => { isRestoring.current = false }, 100)
    }
  }, [scrollKey])

  // Save scroll on unmount / before unload
  useEffect(() => {
    const save = () => {
      if (!isRestoring.current) {
        scrollPositions.set(scrollKey, window.scrollY)
      }
    }
    window.addEventListener('beforeunload', save)
    return () => {
      save()
      window.removeEventListener('beforeunload', save)
    }
  }, [scrollKey])
}

// Expose programmatic access for manual save/restore
export const scrollRestore = {
  save(key: string, pos: number) { scrollPositions.set(key, pos) },
  get(key: string) { return scrollPositions.get(key) ?? 0 },
  clear(key?: string) {
    if (key) scrollPositions.delete(key)
    else scrollPositions.clear()
  },
}
