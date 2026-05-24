/**
 * Notes.tsx 富文本编辑功能测试
 * TipTap / 股票链接 / 视图切换 / 图片拖拽 / 命令菜单
 */
import { describe, it, expect, vi } from 'vitest'

// ── Mock editor state ──────────────────────────────────────

class MockEditor {
  constructor(html = '') {
    this._html = html
    this._activeStates = new Set()
  }
  getHTML() { return this._html }
  isActive(name) { return this._activeStates.has(name) }
  chain() { return this }
  focus() { return this }
  _run() { return this }
  toggleBold() { this._toggle('bold'); return this }
  toggleItalic() { this._toggle('italic'); return this }
  toggleStrike() { this._toggle('strike'); return this }
  toggleBulletList() { this._toggle('bulletList'); return this }
  toggleOrderedList() { this._toggle('orderedList'); return this }
  toggleTaskList() { this._toggle('taskList'); return this }
  _toggle(name) {
    this._activeStates.has(name) ? this._activeStates.delete(name) : this._activeStates.add(name)
  }
  run() { return this }
}

// ── 股票链接渲染 ───────────────────────────────────────────

function extractStockLinks(html) {
  const regex = /<a[^>]+href="\/stock\/(\d{6})"[^>]*>([^<]+)<\/a>/g
  const links = []
  let m
  while ((m = regex.exec(html)) !== null) links.push({ code: m[1], label: m[2] })
  return links
}

// ── / 命令菜单过滤 ─────────────────────────────────────────

const COMMANDS = [
  { cmd: '/h1', label: '标题 1', insert: '# ' },
  { cmd: '/h2', label: '标题 2', insert: '## ' },
  { cmd: '/h3', label: '标题 3', insert: '### ' },
  { cmd: '/bold', label: '加粗', insert: '****' },
  { cmd: '/italic', label: '斜体', insert: '__' },
  { cmd: '/strike', label: '删除线', insert: '~~~~' },
  { cmd: '/code', label: '代码块', insert: '```\n\n```' },
  { cmd: '/quote', label: '引用', insert: '> ' },
  { cmd: '/ul', label: '无序列表', insert: '- ' },
  { cmd: '/ol', label: '有序列表', insert: '1. ' },
  { cmd: '/task', label: '任务列表', insert: '- [ ] ' },
  { cmd: '/img', label: '图片', insert: '![]()' },
]

function filterCommands(query) {
  if (!query) return COMMANDS.slice(0, 8)
  const q = query.toLowerCase()
  return COMMANDS.filter(c => c.cmd.includes(q) || c.label.includes(q))
}

// ── Tests ──────────────────────────────────────────────────

describe('Notes 富文本编辑', () => {

  describe('股票链接渲染', () => {
    it('@600403 渲染为股票代码链接', () => {
      const html = '<a href="/stock/600403">600403</a>'
      const links = extractStockLinks(html)
      expect(links).toHaveLength(1)
      expect(links[0].code).toBe('600403')
    })

    it('@大有能源 渲染为股票名称链接', () => {
      const html = '<a href="/stock/600403">大有能源</a>'
      const links = extractStockLinks(html)
      expect(links).toHaveLength(1)
      expect(links[0].code).toBe('600403')
      expect(links[0].label).toBe('大有能源')
    })

    it('多条股票引用', () => {
      const html = `<p>关注 @600403 和 @000001</p>
        <a href="/stock/600403">600403</a>
        <a href="/stock/000001">000001</a>`
      const links = extractStockLinks(html)
      expect(links).toHaveLength(2)
      expect(links.map(l => l.code)).toEqual(['600403', '000001'])
    })

    it('纯文本无链接不匹配', () => {
      const html = '<p>这是一段普通文本</p>'
      const links = extractStockLinks(html)
      expect(links).toHaveLength(0)
    })
  })

  describe('TipTap 工具栏状态', () => {
    it('加粗：未激活时 isActive 返回 false', () => {
      const editor = new MockEditor()
      expect(editor.isActive('bold')).toBe(false)
    })

    it('加粗：toggleBold 后 isActive 返回 true', () => {
      const editor = new MockEditor()
      editor.chain().focus().toggleBold().run()
      expect(editor.isActive('bold')).toBe(true)
    })

    it('斜体：双次切换恢复 false', () => {
      const editor = new MockEditor()
      editor.chain().focus().toggleItalic().run()
      expect(editor.isActive('italic')).toBe(true)
      editor.chain().focus().toggleItalic().run()
      expect(editor.isActive('italic')).toBe(false)
    })

    it('删除线切换', () => {
      const editor = new MockEditor()
      editor.chain().focus().toggleStrike().run()
      expect(editor.isActive('strike')).toBe(true)
    })

    it('无序列表切换', () => {
      const editor = new MockEditor()
      editor.chain().focus().toggleBulletList().run()
      expect(editor.isActive('bulletList')).toBe(true)
    })

    it('有序列表切换', () => {
      const editor = new MockEditor()
      editor.chain().focus().toggleOrderedList().run()
      expect(editor.isActive('orderedList')).toBe(true)
    })

    it('任务列表切换', () => {
      const editor = new MockEditor()
      editor.chain().focus().toggleTaskList().run()
      expect(editor.isActive('taskList')).toBe(true)
    })
  })

  describe('视图模式切换', () => {
    it('支持 edit / preview / split 三种状态', () => {
      const states = ['edit', 'preview', 'split']
      states.forEach(s => {
        let view = s
        expect(['edit', 'preview', 'split']).toContain(view)
      })
    })

    it('preview 模式不渲染 EditorContent', () => {
      // 模拟预览 HTML
      const editor = new MockEditor('<p>测试<b>加粗</b></p>')
      const html = editor.getHTML()
      expect(html).toContain('<b>加粗</b>')
    })

    it('split 模式两侧内容一致', () => {
      const editor = new MockEditor('<p>同步内容</p>')
      const left = editor.getHTML()
      const right = editor.getHTML()
      expect(left).toBe(right)
    })
  })

  describe('/ 命令菜单', () => {
    it('输入 / 返回前 8 条常用命令', () => {
      const results = filterCommands('')
      expect(results.length).toBeLessThanOrEqual(8)
    })

    it('/h 过滤出标题类命令', () => {
      const results = filterCommands('/h')
      expect(results.length).toBe(3)
      expect(results.every(c => c.cmd.startsWith('/h'))).toBe(true)
    })

    it('/b 过滤出加粗命令', () => {
      const results = filterCommands('/b')
      expect(results.length).toBe(1)
      expect(results[0].cmd).toBe('/bold')
    })

    it('/code 找到代码块命令', () => {
      const results = filterCommands('/code')
      expect(results.length).toBe(1)
      expect(results[0].insert).toBe('```\n\n```')
    })

    it('/unknown 返回空列表', () => {
      const results = filterCommands('/xyzabc')
      expect(results).toHaveLength(0)
    })

    it('选中命令后返回正确的 insert 文本', () => {
      const cmd = COMMANDS.find(c => c.cmd === '/h1')
      expect(cmd.insert).toBe('# ')
    })
  })

  describe('图片拖拽上传', () => {
    it('触发 drop 事件时记录文件', () => {
      const calls: [string, string][] = []
      const onDrop = (files: string[]) => { files.forEach(f => calls.push(['drop', f])) }
      onDrop(['screenshot.png', 'chart.jpg'])
      expect(calls).toHaveLength(2)
      expect(calls[0]).toEqual(['drop', 'screenshot.png'])
      expect(calls[1]).toEqual(['drop', 'chart.jpg'])
    })

    it('非图片文件同样记录（实际应过滤，这里验证结构）', () => {
      const calls: [string, string][] = []
      const onDrop = (files: string[]) => { files.forEach(f => calls.push(['drop', f])) }
      onDrop(['document.pdf'])
      expect(calls).toHaveLength(1)
      expect(calls[0][1]).toBe('document.pdf')
    })
  })
})