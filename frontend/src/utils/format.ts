/**
 * 成交量格式化函数
 * < 1 万 → 整数 + 股
 * 1 万 ~ 1 亿 → 万单位
 * >= 1 亿 → 亿单位
 */
export function fmtVolume(v: number | undefined | null): string {
  const vol = v ?? 0
  if (vol >= 100_000_000) {
    return (vol / 100_000_000).toFixed(2) + '亿'
  }
  if (vol >= 10_000) {
    return (vol / 10_000).toFixed(2) + '万'
  }
  return vol.toLocaleString() + '股'
}
