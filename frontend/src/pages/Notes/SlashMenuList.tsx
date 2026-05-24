import { useState, useEffect, useRef } from 'react'
import { CommandItem } from './types'

interface SlashMenuListProps {
  items: CommandItem[]
  command: (item: CommandItem) => void
}

function SlashMenuList({ items, command }: SlashMenuListProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [selectedIndex, setSelectedIndex] = useState(0)

  useEffect(() => { setSelectedIndex(0) }, [items])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowUp') {
        setSelectedIndex((i) => (i - 1 + items.length) % items.length)
        return
      }
      if (e.key === 'ArrowDown') {
        setSelectedIndex((i) => (i + 1) % items.length)
        return
      }
      if (e.key === 'Enter') {
        if (items[selectedIndex]) command(items[selectedIndex])
      }
    }
    const el = ref.current
    if (el) el.addEventListener('keydown', handleKeyDown as any)
    return () => { if (el) el.removeEventListener('keydown', handleKeyDown as any) }
  }, [items, selectedIndex, command])

  return (
    <div
      ref={ref}
      style={{
        background: 'var(--color-bg-card)',
        border: '1px solid var(--color-border)',
        borderRadius: 10,
        boxShadow: '0 8px 24px rgba(0,0,0,0.25)',
        padding: '6px',
        minWidth: 240,
        maxHeight: 320,
        overflow: 'auto',
        zIndex: 99999,
      }}
    >
      {items.length === 0 && (
        <div style={{ padding: '12px 16px', fontSize: 13, color: 'var(--color-text-secondary)', textAlign: 'center' }}>
          未找到命令
        </div>
      )}
      {items.map((item, i) => (
        <div
          key={item.title}
          onClick={() => command(item)}
          style={{
            display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px',
            borderRadius: 6, cursor: 'pointer',
            background: i === selectedIndex ? 'rgba(24,144,255,0.15)' : 'transparent',
            border: i === selectedIndex ? '1px solid rgba(24,144,255,0.3)' : '1px solid transparent',
          }}
        >
          <span style={{ fontSize: 16, width: 28, textAlign: 'center', flexShrink: 0 }}>{item.icon}</span>
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text)' }}>{item.title}</div>
            <div style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{item.description}</div>
          </div>
        </div>
      ))}
    </div>
  )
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

export default SlashMenuList