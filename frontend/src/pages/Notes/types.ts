// ============================================================
// Types, Interfaces & Constants extracted from Notes.tsx
// ============================================================

export const API = '/api/notes'

// ============================================================
// P4-股票链接 - 正则
// 识别 @股票代码 并渲染为可点击链接
// A股代码: 6位数字(沪/深/北)
// ============================================================
export const STOCK_CODE_REGEX = /@(5\d{5}|0\d{5}|3\d{5}|68\d{5}|8\d{5}|9\d{5})/g

// ============================================================
// P4-命令菜单 - / Slash 命令 类型
// ============================================================
export interface CommandItem {
  title: string
  description: string
  icon: string
  command: (editor: any) => void
}

export const SLASH_COMMANDS: CommandItem[] = [
  {
    title: '股票链接',
    description: '插入股票代码，如 @600519',
    icon: '📈',
    command: (editor) => editor.chain().focus().insertContent('@').run(),
  },
  {
    title: '标题 1',
    description: '大标题',
    icon: 'H1',
    command: (editor) => editor.chain().focus().toggleHeading({ level: 1 }).run(),
  },
  {
    title: '标题 2',
    description: '中标题',
    icon: 'H2',
    command: (editor) => editor.chain().focus().toggleHeading({ level: 2 }).run(),
  },
  {
    title: '标题 3',
    description: '小标题',
    icon: 'H3',
    command: (editor) => editor.chain().focus().toggleHeading({ level: 3 }).run(),
  },
  {
    title: '无序列表',
    description: '普通列表',
    icon: '•',
    command: (editor) => editor.chain().focus().toggleBulletList().run(),
  },
  {
    title: '有序列表',
    description: '数字编号列表',
    icon: '1.',
    command: (editor) => editor.chain().focus().toggleOrderedList().run(),
  },
  {
    title: '任务列表',
    description: '带复选框的任务',
    icon: '☑',
    command: (editor) => editor.chain().focus().toggleTaskList().run(),
  },
  {
    title: '引用块',
    description: '引用文本',
    icon: '"',
    command: (editor) => editor.chain().focus().toggleBlockquote().run(),
  },
  {
    title: '代码块',
    description: '代码高亮块',
    icon: '</>',
    command: (editor) => editor.chain().focus().toggleCodeBlock().run(),
  },
  {
    title: '分割线',
    description: '水平分割线',
    icon: '—',
    command: (editor) => editor.chain().focus().setHorizontalRule().run(),
  },
  {
    title: '表格',
    description: '插入 3x3 表格',
    icon: '▦',
    command: (editor) => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
]

// ============================================================
// Note 元数据类型 & 常量
// ============================================================
export interface NoteMetadata {
  tags: string[]
  stocks: string[]
}

export const NOTE_META_KEY = 'stock_report_notes_meta'

// ============================================================
// 树形节点类型
// ============================================================
export interface TreeNode {
  name: string
  type: 'file' | 'dir'
  path: string
  children?: TreeNode[]
}