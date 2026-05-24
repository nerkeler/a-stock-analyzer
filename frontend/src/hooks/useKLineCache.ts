/**
 * K-line data local caching with TTL.
 * Uses localStorage to persist cache across page refreshes.
 * TTL: 5 minutes for daily data, 30 minutes for weekly/monthly.
 */

const DEFAULT_TTL = 5 * 60 * 1000 // 5 minutes

export interface CacheEntry<T> {
  data: T
  ts: number
  ttl: number
}

function storageKey(code: string, period: string): string {
  return `kline_cache_${code}_${period}`
}

export function getKLineCache<T>(code: string, period: string): T | null {
  try {
    const raw = localStorage.getItem(storageKey(code, period))
    if (!raw) return null
    const entry: CacheEntry<T> = JSON.parse(raw)
    if (Date.now() - entry.ts > entry.ttl) {
      localStorage.removeItem(storageKey(code, period))
      return null
    }
    return entry.data
  } catch {
    return null
  }
}

export function setKLineCache<T>(code: string, period: string, data: T): void {
  const ttl = period === 'daily' ? DEFAULT_TTL : DEFAULT_TTL * 6 // 30 min for weekly/monthly
  const entry: CacheEntry<T> = { data, ts: Date.now(), ttl }
  try {
    localStorage.setItem(storageKey(code, period), JSON.stringify(entry))
  } catch {
    // localStorage full — ignore
  }
}

export function clearKLineCache(code?: string, period?: string): void {
  if (!code) {
    // Clear all kline cache entries
    try {
      const keys = Object.keys(localStorage).filter(k => k.startsWith('kline_cache_'))
      keys.forEach(k => localStorage.removeItem(k))
    } catch {}
    return
  }
  if (period) {
    localStorage.removeItem(storageKey(code, period))
  } else {
    // Clear all periods for this code
    try {
      const keys = Object.keys(localStorage).filter(k => k.startsWith(`kline_cache_${code}_`))
      keys.forEach(k => localStorage.removeItem(k))
    } catch {}
  }
}
