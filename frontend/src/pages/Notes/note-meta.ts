import { NoteMetadata, STOCK_CODE_REGEX } from './types'
import { isValidStockCode } from './utils'

const NOTE_META_KEY = 'stock_report_notes_meta'

export function getNoteMeta(): Record<string, NoteMetadata> {
  try { return JSON.parse(localStorage.getItem(NOTE_META_KEY) || '{}') } catch { return {} }
}

export function saveNoteMeta(path: string, meta: NoteMetadata) {
  const all = getNoteMeta()
  all[path] = meta
  localStorage.setItem(NOTE_META_KEY, JSON.stringify(all))
}

export function parseFrontmatter(content: string): { meta: NoteMetadata; body: string } {
  const meta: NoteMetadata = { tags: [], stocks: [] }
  const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---\n?/)
  if (frontmatterMatch) {
    const yaml = frontmatterMatch[1]
    const tagMatch = yaml.match(/tags:\s*\[(.*?)\]/)
    if (tagMatch) meta.tags = tagMatch[1].split(',').map((t: string) => t.trim()).filter(Boolean)
    const stockMatch = yaml.match(/stocks:\s*\[(.*?)\]/)
    if (stockMatch) meta.stocks = stockMatch[1].split(',').map((s: string) => s.trim()).filter(Boolean)
    return { meta, body: content.substring(frontmatterMatch[0].length) }
  }
  // 从正文提取 @股票代码
  const stockCodes = new Set<string>()
  content.replace(STOCK_CODE_REGEX, (_: string, code: string) => { if (isValidStockCode(code)) stockCodes.add(code); return _ })
  meta.stocks = Array.from(stockCodes)
  return { meta, body: content }
}