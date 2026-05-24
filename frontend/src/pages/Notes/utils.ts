// ============================================================
// Utility functions extracted from Notes.tsx
// ============================================================
import { NoteMetadata, NOTE_META_KEY, STOCK_CODE_REGEX, TreeNode } from './types'

// Turndown 单例
let _turndown: any = null
export async function getTurndown() {
  if (!_turndown) {
    const mod = await import('turndown')
    _turndown = new (mod.default || mod)({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
      bulletListMarker: '-',
    })
    try {
      const gfm = await import('turndown-plugin-gfm')
      const gfmRules = gfm.gfm || gfm.default || gfm
      if (gfmRules.tables) _turndown.use(gfmRules.tables)
      if (gfmRules.strikethrough) _turndown.use(gfmRules.strikethrough)
      if (gfmRules.tasklistItems) _turndown.use(gfmRules.tasklistItems)
    } catch {}
  }
  return _turndown
}

export function isValidStockCode(code: string): boolean {
  if (!code || code.length !== 6) return false
  if (!/^\d{6}$/.test(code)) return false
  const valid = ['60', '00', '30', '68', '8', '9']
  return valid.some((p: string) => code.startsWith(p))
}

export function getNoteMeta(): Record<string, NoteMetadata> {
  try { return JSON.parse(localStorage.getItem(NOTE_META_KEY) || '{}') } catch { return {} }
}

export function saveNoteMeta(path: string, meta: NoteMetadata) {
  const all = getNoteMeta()
  all[path] = meta
  localStorage.setItem(NOTE_META_KEY, JSON.stringify(all))
}

// ============================================================
// 解析笔记中的 frontmatter 元数据
// ============================================================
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

// ============================================================
// 树形节点工具函数
// ============================================================

/**
 * 排序键：文件夹在前；同类型内 ASCII英文 > 中文
 */
export const sortKey = (name: string): [number, string] => {
  // 是否有非ASCII字符（含中文）
  const hasNonAscii = /[^\x00-\x7F]/.test(name)
  // 是否是纯ASCII英文（含数字、下划线等可打印ASCII，不含中文）
  const isAscii = !hasNonAscii
  // ASCII英文优先排前面(0)，中文排后面(1)；同组内localeCompare保持大小写顺序
  return [isAscii ? 0 : 1, name]
}

function sortChildren(nodes: TreeNode[]) {
  nodes.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
    const [pa, sa] = sortKey(a.name)
    const [pb, sb] = sortKey(b.name)
    if (pa !== pb) return pa - pb
    return sa.localeCompare(sb)
  })
  nodes.forEach(n => n.children && sortChildren(n.children))
}

export function buildTree(flat: TreeNode[]): TreeNode[] {
  const map: Record<string, TreeNode> = {}
  const roots: TreeNode[] = []
  flat.forEach(n => { map[n.path] = { ...n, children: n.children || [] } })
  flat.forEach(n => {
    const parts = n.path.split('/')
    if (parts.length === 1) roots.push(map[n.path])
    else { const parent = parts.slice(0, -1).join('/'); map[parent]?.children?.push(map[n.path]) }
  })

  roots.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
    const [pa, sa] = sortKey(a.name)
    const [pb, sb] = sortKey(b.name)
    if (pa !== pb) return pa - pb
    return sa.localeCompare(sb)
  })
  sortChildren(roots)
  return roots
}

export function findNode(nodes: TreeNode[], path: string): TreeNode | null {
  for (const n of nodes) {
    if (n.path === path) return n
    if (n.children) { const f = findNode(n.children, path); if (f) return f }
  }
  return null
}

export function collectFolders(nodes: TreeNode[], excludePath: string): TreeNode[] {
  return nodes.filter(n => n.type === 'dir' && n.path !== excludePath).map(n => ({
    ...n,
    children: n.children ? collectFolders(n.children, excludePath) : []
  }))
}