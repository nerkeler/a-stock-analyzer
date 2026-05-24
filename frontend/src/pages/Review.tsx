import { useState, useEffect, useCallback, useRef } from 'react'
import { Tree, Button, Modal, Input, message, Tooltip, Drawer, Spin } from 'antd'
import { FileOutlined, FolderOpenOutlined, PlusOutlined, UploadOutlined, SaveOutlined, CloseOutlined, CheckSquareOutlined, TableOutlined, MoreOutlined, DeleteOutlined, SwapOutlined, BoldOutlined, ItalicOutlined, StrikethroughOutlined, UnorderedListOutlined, OrderedListOutlined, LinkOutlined, ExpandOutlined, ShrinkOutlined, HolderOutlined, ArrowLeftOutlined, EditOutlined, MenuOutlined, NodeIndexOutlined, CodeOutlined, ApiOutlined, AppstoreOutlined, MenuFoldOutlined, MenuUnfoldOutlined, AlignLeftOutlined } from '@ant-design/icons'
import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import Link from '@tiptap/extension-link'
import Placeholder from '@tiptap/extension-placeholder'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { Table } from '@tiptap/extension-table'
import { TableRow } from '@tiptap/extension-table-row'
import { TableCell } from '@tiptap/extension-table-cell'
import { TableHeader } from '@tiptap/extension-table-header'
import Strike from '@tiptap/extension-strike'
import axios from 'axios'
import { marked } from 'marked'
// @ts-ignore
import Turndown from 'turndown'
import { common, createLowlight } from 'lowlight'
const lowlight = createLowlight(common)
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight'
// 动态加载代码高亮 CSS（不阻塞首屏渲染）
import('./Notes.css').catch(() => {})
import('highlight.js/styles/github-dark.css').catch(() => {})

const API = '/api/review'

// Turndown 单例（避免每次保存都 new 实例）+ GFM 插件保证表格/代码块不丢失
let _turndown: any = null
async function getTurndown() {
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

interface TreeNode {
  name: string; type: 'file' | 'dir'; path: string; children?: TreeNode[]
}

function buildTree(flat: TreeNode[]): TreeNode[] {
  const map: Record<string, TreeNode> = {}
  const roots: TreeNode[] = []
  flat.forEach(n => { map[n.path] = { ...n, children: n.children || [] } })
  flat.forEach(n => {
    const parts = n.path.split('/')
    if (parts.length === 1) roots.push(map[n.path])
    else { const parent = parts.slice(0, -1).join('/'); map[parent]?.children?.push(map[n.path]) }
  })
  // 排序：文件夹在前；同类型内：ASCII英文 > 中文
  const sortKey = (name: string): [number, string] => {
    const hasNonAscii = /[^\x00-\x7F]/.test(name)
    return [hasNonAscii ? 1 : 0, name]
  }

  // 文件夹排在文件前面，同类型按名称排序
  roots.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
    const [pa, sa] = sortKey(a.name)
    const [pb, sb] = sortKey(b.name)
    if (pa !== pb) return pa - pb
    return sa.localeCompare(sb)
  })
  // 子节点也排序
  const sortChildren = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
      const [pa, sa] = sortKey(a.name)
      const [pb, sb] = sortKey(b.name)
      if (pa !== pb) return pa - pb
      return sa.localeCompare(sb)
    })
    nodes.forEach(n => n.children && sortChildren(n.children))
  }
  sortChildren(roots)
  return roots
}

function findNode(nodes: TreeNode[], path: string): TreeNode | null {
  for (const n of nodes) {
    if (n.path === path) return n
    if (n.children) { const f = findNode(n.children, path); if (f) return f }
  }
  return null
}

function collectFolders(nodes: TreeNode[], excludePath: string): TreeNode[] {
  return nodes.filter(n => n.type === 'dir' && n.path !== excludePath).map(n => ({
    ...n,
    children: n.children ? collectFolders(n.children, excludePath) : []
  }))
}

// 图片预览器：支持滚轮缩放（以鼠标为中心）和拖动（性能优化版）
const ImagePreviewer = ({ src, alt, showSidebar, onToggleSidebar }: { src: string; alt: string; showSidebar: boolean; onToggleSidebar: () => void }) => {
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

export default function Review() {
  const [tree, setTree] = useState<TreeNode[]>([])
  const [selectedKey, setSelectedKey] = useState('')
  const [openFiles, setOpenFiles] = useState<string[]>([])
  const [activeFile, setActiveFile] = useState('')
  const [imagePreview, setImagePreview] = useState<string | null>(null)
  const [savedContents, setSavedContents] = useState<Record<string, string>>({})
  const [createModal, setCreateModal] = useState({ open: false, parent: '', type: 'file' as 'file' | 'dir' })
  const [createName, setCreateName] = useState('')
  const [uploading, setUploading] = useState(false)
  const [contextMenu, setContextMenu] = useState({ visible: false, node: null as TreeNode | null, x: 0, y: 0 })
  const [moveModal, setMoveModal] = useState({ open: false, node: null as TreeNode | null })
  const [moveTarget, setMoveTarget] = useState('')
  const [sidebarView, setSidebarView] = useState<'tree' | 'outline'>('tree')
  const [showSource, setShowSource] = useState(false)
  const [sourceContent, setSourceContent] = useState('')
  const [editorFullscreen, _setEditorFullscreen] = useState(false)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const [isMobile, setIsMobile] = useState(false)
  const [showSidebar, setShowSidebar] = useState(true)
  const [showToolbar, setShowToolbar] = useState(() => !window.matchMedia('(max-width: 768px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 768px)')
    setIsMobile(mq.matches)
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches)
    mq.addEventListener('change', handler)
    return () => mq.removeEventListener('change', handler)
  }, [])
  const [_isDirty, setIsDirty] = useState<Record<string, boolean>>({})
  const [expandedKeys, setExpandedKeys] = useState<string[]>([])
  const [isAllExpanded, setIsAllExpanded] = useState(false)

  // 全文搜索
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<any[]>([])
  const [searching, setSearching] = useState(false)
  const [searchFocused, setSearchFocused] = useState(false)
  const searchBlurTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [searchHistory, setSearchHistory] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('review_search_history') || '[]') } catch { return [] }
  })
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const saveSearchHistory = (q: string) => {
    const trimmed = q.trim()
    if (!trimmed) return
    const next = [trimmed, ...searchHistory.filter(h => h !== trimmed)].slice(0, 10)
    setSearchHistory(next)
    localStorage.setItem('review_search_history', JSON.stringify(next))
  }

  // 搜索防抖
  useEffect(() => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current)
    if (!searchQuery.trim()) { setSearchResults([]); return }
    setSearching(true)
    searchTimerRef.current = setTimeout(async () => {
      try {
        const res = await axios.get(`${API}/search?q=${encodeURIComponent(searchQuery.trim())}`)
        setSearchResults(res.data || [])
      } catch { setSearchResults([]) }
      setSearching(false)
    }, 300)
    return () => { if (searchTimerRef.current) clearTimeout(searchTimerRef.current) }
  }, [searchQuery])

  const initialHtmlRef = useRef<Record<string, string>>({})
  const [_saveStatus, setSaveStatus] = useState<'idle' | 'modified' | 'saving' | 'saved'>('idle')
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cleanContentsRef = useRef<Record<string, string>>({})
  const [renamingPath, setRenamingPath] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const renameInputRef = useRef<HTMLInputElement>(null)

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3, 4, 5, 6] }, strike: false, codeBlock: false }),
      CodeBlockLowlight.configure({ lowlight, defaultLanguage: 'plaintext' }),
      Image.configure({ inline: false, allowBase64: true }),
      Link.configure({ openOnClick: false }),
      Placeholder.configure({ placeholder: '输入 / 查看命令菜单，或 @股票代码 引用股票…' }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Table.configure({ resizable: true }),
      TableRow,
      TableCell,
      TableHeader,
      Strike,
    ],
  }, [])

  // 移动端防止 Android contentEditable 自动聚焦弹键盘
  useEffect(() => {
    if (editor && isMobile) {
      editor.commands.blur()
      editor.view.dom.blur()
    }
  }, [editor, isMobile])

  const zoomMapRef = useRef<Record<string, string>>({})

  const applyZoom = useCallback(() => {
    const zoomMap = zoomMapRef.current
    document.querySelectorAll('.ProseMirror img').forEach((img: any) => {
      const key = (img.getAttribute('src') || '').replace(/^\//, '')
      if (zoomMap[key] && !img.getAttribute('data-zoom')) {
        img.setAttribute('data-zoom', zoomMap[key])
        img.style.zoom = zoomMap[key] + '%'
      }
    })
  }, [])

  useEffect(() => {
    if (!editor) return
    const observer = new MutationObserver(() => applyZoom())
    const el = document.querySelector('.ProseMirror')
    if (el) observer.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] })
    editor.on('transaction', () => { setTimeout(applyZoom, 0) })
    return () => { observer.disconnect() }
  }, [editor, applyZoom])

  const loadTree = useCallback(async () => {
    try {
      const res = await axios.get(API)
      setTree(buildTree(res.data || []))
    } catch {}
  }, [])

  useEffect(() => { loadTree() }, [loadTree])

  useEffect(() => {
    const handler = () => setContextMenu(p => ({ ...p, visible: false }))
    document.addEventListener('click', handler)
    return () => document.removeEventListener('click', handler)
  }, [])

  useEffect(() => {
    if (!editor) return
    const handler = () => {
      if (!activeFile) return
      setIsDirty(prev => ({ ...prev, [activeFile]: true }))
      setSaveStatus('modified')
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current)
      autoSaveTimerRef.current = setTimeout(() => {
        if (activeFile) doSave(activeFile)
      }, 1000)
    }
    editor.on('update', handler)
    return () => { editor.off('update', handler) }
  }, [editor, activeFile])

  const handleRenameStart = (node: TreeNode) => {
    setRenamingPath(node.path)
    setRenameValue(node.name)
    setContextMenu(p => ({ ...p, visible: false }))
    setTimeout(() => renameInputRef.current?.select(), 50)
  }

  const handleRenameConfirm = async () => {
    if (!renamingPath || !renameValue.trim()) { setRenamingPath(null); return }
    const parts = renamingPath.split('/')
    const oldName = parts.pop()!
    const newName = renameValue.trim()
    if (newName === oldName) { setRenamingPath(null); return }
    const parent = parts.join('/')
    const newPath = parent ? `${parent}/${newName}` : newName
    try {
      await axios.post(`${API}/move`, { old_path: renamingPath, new_path: newPath })
      if (openFiles.includes(renamingPath)) {
        setOpenFiles(prev => prev.map(f => f === renamingPath ? newPath : f))
        setActiveFile(prev => prev === renamingPath ? newPath : prev)
      }
      await loadTree()
      message.success('重命名成功')
    } catch { message.error('重命名失败') }
    setRenamingPath(null)
  }

  const loadFile = async (path: string) => {
    try {
      const res = await axios.get(`${API}/${path}`)
      let content = (res.data.content || '')
      const zoomMap: Record<string, string> = {}
      content = content.replace(/!\[(.*?)\]\((.*?)\)<!-- zoom:(\d+) -->/g, (_: string, _alt: string, src: string, zoom: string) => {
        const key = src.replace(/^\//, '')
        zoomMap[key] = zoom
        return `![${_alt}](${src})`
      })
      zoomMapRef.current = zoomMap
      const html = marked.parse(content) as string
      const noteDir = path.split('/').slice(0, -1).join('/')
      const noteDirForAsset = noteDir.replace(/^assets\/?/, '')
      const fixedHtml = html.replace(
        /src="(?:\.\/)?assets\/([^ )]+)"/g,
        (_m: string, filename: string) => `src="/api/review/assets/${noteDirForAsset ? noteDirForAsset + '/' : ''}${filename}"`
      )
      editor?.commands.setContent(fixedHtml)
      initialHtmlRef.current[path] = fixedHtml
      setSaveStatus('idle')
      requestAnimationFrame(() => applyZoom())
      if (!isMobile) {
        editor?.commands.focus('start')
      } else {
        // Android contentEditable 自动聚焦弹键盘 → 强制失焦
        editor?.commands.blur()
        editor?.view.dom.blur()
        setTimeout(() => { editor?.view.dom.blur() }, 100)
      }
      setSavedContents(prev => ({ ...prev, [path]: res.data.content || '' }))
      cleanContentsRef.current[path] = res.data.content || ''
    } catch {}
  }

  const handleFileOpen = async (node: TreeNode) => {
    if (isMobile) setMobileSidebarOpen(false)
    if (editor && activeFile && activeFile !== node.path) {
      const td = await getTurndown()
      const currentMd = td.turndown(editor.getHTML()).replace(/\\([!\[\]\(\)_*#`\-])/g, '$1')
      setSavedContents(prev => ({ ...prev, [activeFile]: currentMd }))
      cleanContentsRef.current[activeFile] = currentMd
    }
    setSelectedKey(node.path)
    if (!openFiles.includes(node.path)) setOpenFiles(prev => [...prev, node.path])
    setActiveFile(node.path)
    setImagePreview(null)
    setSaveStatus('idle')

    const ext = node.name.split('.').pop()?.toLowerCase()
    if (ext && ['jpg','jpeg','png','gif','webp','bmp'].includes(ext)) {
      const assetPath = node.path.replace(/^assets\//, '')
      setImagePreview(`/api/review/assets/${assetPath}`)
      return
    }

    await loadFile(node.path)
  }

  const handleClose = (path: string, e?: React.MouseEvent) => {
    e?.stopPropagation()
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current)
    setIsDirty(prev => { const n = {...prev}; delete n[path]; return n })
    setSavedContents(prev => { const n = {...prev}; delete n[path]; return n })
    const newClean = { ...cleanContentsRef.current }
    delete newClean[path]
    cleanContentsRef.current = newClean
    const newOpen = openFiles.filter(f => f !== path)
    setOpenFiles(newOpen)
    if (activeFile === path) {
      setActiveFile(newOpen[newOpen.length - 1] || '')
      setSaveStatus('idle')
      setImagePreview(null)
      if (newOpen[newOpen.length - 1]) {
        handleFileOpen({ name: newOpen[newOpen.length - 1].split('/').pop() || newOpen[newOpen.length - 1], path: newOpen[newOpen.length - 1], type: 'file' } as TreeNode)
      }
    }
  }

  const doSave = async (path: string) => {
    if (!editor) return
    try {
      const td = await getTurndown()
      let md = td.turndown(editor.getHTML()).replace(/\\([!\[\]\(\)_*#`\-])/g, '$1')
      document.querySelectorAll('.ProseMirror img[data-zoom]').forEach((img: any) => {
        const zoom = img.getAttribute('data-zoom')
        if (zoom && zoom !== '100') {
          const src = img.getAttribute('src') || ''
          const escapedSrc = src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
          const pattern = `!\\[([^\\]]*)\\]\\(${escapedSrc}\\)`
          md = md.replace(new RegExp(pattern), `$&<!-- zoom:${zoom} -->`)
        }
      })
      await axios.put(`${API}/${path}`, { content: md })
      setSavedContents(prev => ({ ...prev, [path]: md }))
      cleanContentsRef.current[path] = md
      setIsDirty(prev => { const n = { ...prev }; delete n[path]; return n })
      setSaveStatus('saved')
      setTimeout(() => setSaveStatus('idle'), 2000)
    } catch {
      setSaveStatus('modified')
    }
  }

  const handleSave = async () => {
    if (!activeFile || !editor) return
    setSaveStatus('saving')
    try {
      await doSave(activeFile)
      message.success('保存成功')
    } catch { message.error('保存失败') }
  }

  const handleCreate = async () => {
    if (!createName.trim()) return
    let name = createName.trim()
    if (createModal.type === 'file' && !name.endsWith('.md')) {
      name = name + '.md'
    }
    try {
      await axios.post(API, { name, path: createModal.parent, type: createModal.type })
      setCreateModal({ open: false, parent: '', type: 'file' })
      setCreateName('')
      await loadTree()
      message.success('创建成功')
    } catch { message.error('创建失败') }
  }

  const handleImageUpload = async (file: File) => {
    if (!activeFile || !editor) return
    const parts = activeFile.split('/'); parts.pop()
    const uploadPath = parts.join('/')
    const formData = new FormData()
    formData.append('file', file)
    setUploading(true)
    try {
      const res = await axios.post(`${API}/upload${uploadPath ? '/' + uploadPath : ''}`, formData)
      const url = `/api/review/assets/${res.data.filename}`
      editor?.chain().focus().setImage({ src: url }).run()
      message.success('图片已插入')
    } catch (err) {
      console.error(err)
      message.error('上传失败')
    }
    finally { setUploading(false) }
  }

  const handleDelete = async (node: TreeNode) => {
    try {
      await axios.delete(`${API}/${node.path}`)
      if (openFiles.includes(node.path)) handleClose(node.path)
      await loadTree()
      message.success('删除成功')
    } catch { message.error('删除失败') }
  }

  const handleMove = async (node: TreeNode, newParent: string) => {
    const parts = node.path.split('/')
    const oldName = parts.pop() || node.name
    const newPath = newParent ? `${newParent}/${oldName}` : oldName
    if (node.path === newPath) return
    try {
      await axios.post(`${API}/move`, { old_path: node.path, new_path: newPath })
      if (openFiles.includes(node.path)) {
        const newOpen = openFiles.map(f => f === node.path ? newPath : f)
        setOpenFiles(newOpen)
        setActiveFile(prev => prev === node.path ? newPath : prev)
      }
      await loadTree()
      message.success('移动成功')
    } catch { message.error('移动失败') }
  }


  const handleInsertLink = () => {
    Modal.confirm({
      title: '插入链接',
      content: <Input placeholder="输入链接 URL" id="link-url-input" autoFocus style={{ marginTop: 8 }} />,
      onOk: () => {
        const url = (document.getElementById('link-url-input') as HTMLInputElement)?.value
        if (url) editor?.chain().focus().setLink({ href: url }).run()
      },
    })
  }

  const handleOutlineToggle = () => {
    setSidebarView(v => v === 'outline' ? 'tree' : 'outline')
  }

  const handleClear = () => {
    if (!editor) return
    Modal.confirm({
      title: '确定清空当前内容？', content: '清空后不可恢复。',
      okText: '清空', cancelText: '取消', okButtonProps: { danger: true },
      onOk: () => { editor.commands.clearContent(); message.success('已清空') },
    })
  }

  const [outlineItems, setOutlineItems] = useState<{ level: number; text: string }[]>([])
  useEffect(() => {
    const content = savedContents[activeFile] || ''
    if (!content) { setOutlineItems([]); return }
    const items: { level: number; text: string }[] = []
    const lines = content.split('\n')
    lines.forEach((line: string) => {
      const m = line.match(/^(#{1,6}) (.+)/)
      if (m) items.push({ level: m[1].length, text: m[2] })
    })
    setOutlineItems(items)
  }, [activeFile, savedContents[activeFile]])

  useEffect(() => {
    if (activeFile && editor) {
      const timer = setTimeout(() => {
        editor.commands.focus('start')
      }, 80)
      return () => clearTimeout(timer)
    }
  }, [activeFile, editor])

  const handleOutlineClick = (_text: string) => {
    editor?.commands.focus('start')
  }

  const handleContextMenu = (e: React.MouseEvent, node: TreeNode) => {
    e.preventDefault()
    e.stopPropagation()
    setContextMenu({ visible: true, node, x: e.clientX, y: e.clientY })
  }

  const handleToggleExpandAll = () => {
    if (isAllExpanded) {
      setExpandedKeys([])
    } else {
      const allFolderPaths: string[] = []
      const collect = (nodes: TreeNode[]) => nodes.forEach((n: TreeNode) => { if (n.type === 'dir') { allFolderPaths.push(n.path); n.children && collect(n.children) } })
      collect(tree)
      setExpandedKeys(allFolderPaths)
    }
    setIsAllExpanded(v => !v)
  }

  const handleLocateCurrentFile = () => {
    if (!activeFile) return
    const parts = activeFile.split('/')
    const parents: string[] = []
    let cur = ''
    parts.slice(0, -1).forEach(p => { cur += (cur ? '/' : '') + p; parents.push(cur) })
    const currentExpanded = [...new Set([...expandedKeys, ...parents])]
    setExpandedKeys(currentExpanded)
    setSelectedKey(activeFile)
    setTimeout(() => { const el = document.querySelector(`[data-node-key="${activeFile}"]`); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' }) }, 100)
  }

  const renderTreeNodes = (nodes: TreeNode[]): any[] =>
    nodes.map(node => {
      const isRenaming = renamingPath === node.path
      const title = isRenaming ? (
        <input
          autoFocus
          ref={renameInputRef as any}
          value={renameValue}
          onChange={e => setRenameValue(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') handleRenameConfirm(); if (e.key === 'Escape') setRenamingPath(null) }}
          onBlur={handleRenameConfirm}
          onClick={e => e.stopPropagation()}
          style={{ padding: '1px 4px', fontSize: 13, width: '100%', border: '1px solid #1890ff', borderRadius: 4, outline: 'none', background: 'var(--color-bg)', color: 'var(--color-text-primary)' }}
        />
      ) : (
        <div
          style={{
            display: 'flex', alignItems: 'center', gap: 4, flex: 1,
            paddingLeft: node.type === 'file' ? 20 : 0,
          }}
          onClick={node.type === 'file' ? (e) => { e.stopPropagation(); handleFileOpen(node) } : undefined}
          onContextMenu={(e) => handleContextMenu(e, node)}
        >
          {openFiles.includes(node.path) && <span style={{ color: '#f39c12', marginRight: 2 }}>●</span>}
          {node.type === 'dir' ? <FolderOpenOutlined style={{ color: '#f39c12' }} /> : <FileOutlined style={{ color: '#74b9ff' }} />}
          <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{node.name}</span>
          <span
            className="tree-node-more"
            onClick={(e) => { e.stopPropagation(); handleContextMenu(e as unknown as React.MouseEvent, node) }}
            style={{ opacity: 0, cursor: 'pointer', fontSize: 14, lineHeight: 1 }}
          >
            <MoreOutlined />
          </span>
        </div>
      )
      if (node.type === 'dir') {
        const hasChildren = node.children && node.children.length > 0
        return { key: node.path, title, ...node, isLeaf: false, ...(hasChildren ? { children: renderTreeNodes(node.children!) } : {}) }
      }
      return { key: node.path, title, ...node, isLeaf: true }
    })

  const tabHeight = 40
  const moveFolderTree = moveModal.node ? collectFolders(tree, moveModal.node.path) : []

  const tbBtn = (active: boolean, color?: string) => ({
    size: 'small' as const,
    style: {
      fontWeight: 700, fontSize: 13,
      borderRadius: 6, height: 34, minWidth: 34, padding: '0 8px',
      background: active ? 'rgba(255,255,255,0.15)' : 'transparent',
      color: active ? 'var(--color-primary)' : (color || 'var(--color-text-primary)'),
      border: 'none', transition: 'all 0.15s',
    },
  })

  return (
    <div
      style={{
        display: 'flex', height: '100%', gap: 0,
        overflow: 'hidden', padding: 0,
        position: editorFullscreen ? 'relative' : 'relative', background: 'var(--color-bg)',
      }}
    >
      {/* 左侧面板 - PC */}
      {!editorFullscreen && !isMobile && showSidebar && (
        <div style={{
          width: 320, flexShrink: 0,
          display: 'flex', flexDirection: 'column',
          background: 'var(--color-bg-card)',
          borderRadius: 0,
          border: 'none',
          overflow: 'hidden',
        }}>
          {true && (
            <>
              {/* 搜索框 + 下拉区域 */}
              <div
                onMouseEnter={() => { if (searchBlurTimer.current) { clearTimeout(searchBlurTimer.current); searchBlurTimer.current = null } }}
                onMouseLeave={() => { if (searchFocused) { searchBlurTimer.current = setTimeout(() => setSearchFocused(false), 150) } }}
              >
                <div style={{ padding: '8px 12px', borderBottom: '1px solid var(--color-border)' }}>
                  <Input
                    size="small"
                    placeholder="搜索复盘内容…"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    onFocus={() => setSearchFocused(true)}
                    suffix={searching ? <Spin size="small" /> : undefined}
                    allowClear
                  />
                </div>
                {/* 搜索结果/历史 - 仅聚焦时显示，有历史才显示空状态提示 */}
                {searchFocused ? (
                  searchQuery.trim() ? (
                  <div style={{ flex: 1, overflow: 'auto', padding: '8px' }}>
                    {searchResults.length === 0 && !searching && (
                      <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', textAlign: 'center', padding: 20 }}>无结果</div>
                    )}
                    {searchResults.map(r => (
                      <div
                        key={r.path}
                        onClick={() => { saveSearchHistory(searchQuery); setSearchQuery(''); setSearchResults([]); setSearchFocused(false); handleFileOpen({ name: r.name, path: r.path, type: 'file' } as TreeNode) }}
                        style={{ cursor: 'pointer', padding: '6px 8px', borderRadius: 6, marginBottom: 4, fontSize: 12, background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}
                      >
                        <div style={{ fontWeight: 600, marginBottom: 2, color: 'var(--color-text)' }}>{r.name}</div>
                        <div style={{ color: 'var(--color-text-secondary)', fontSize: 11, lineHeight: 1.4 }}>{r.snippet}</div>
                      </div>
                    ))}
                  </div>
                  ) : searchHistory.length > 0 ? (
                  <div style={{ flex: 1, overflow: 'auto', padding: '8px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>搜索历史</span>
                      <span
                        style={{ fontSize: 11, color: '#1a73e8', cursor: 'pointer' }}
                        onClick={() => { setSearchHistory([]); localStorage.removeItem('review_search_history') }}
                      >清除</span>
                    </div>
                    {searchHistory.map((h, i) => (
                      <div
                        key={i}
                        style={{ cursor: 'pointer', padding: '5px 8px', borderRadius: 4, marginBottom: 2, fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}
                        onMouseEnter={e => (e.currentTarget as HTMLElement).style.background = 'var(--color-bg)'}
                        onMouseLeave={e => (e.currentTarget as HTMLElement).style.background = 'transparent'}
                        onClick={() => { setSearchQuery(h); setSearchFocused(false) }}
                      >
                        <span style={{ color: 'var(--color-text-secondary)', fontSize: 11 }}>🔍</span>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--color-text-primary)' }}>{h}</span>
                      </div>
                    ))}
                  </div>
                  ) : null
                ) : null}
              </div>
              {/* 文件树视图 */}
              {sidebarView === 'tree' && !searchFocused && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 12px 8px' }}>
                    <span style={{ fontSize: 13, color: 'var(--color-text-secondary)', fontWeight: 600 }}>目录</span>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <Button size="small" icon={<MenuOutlined />} onClick={handleToggleExpandAll} title={isAllExpanded ? '全部折叠' : '全部展开'} />
                      <Button size="small" icon={<NodeIndexOutlined />} onClick={handleLocateCurrentFile} title="定位到当前文件" disabled={!activeFile} />
                      <Button size="small" icon={<PlusOutlined />} onClick={() => setCreateModal({ open: true, parent: '', type: 'dir' })} title="新建文件夹" />
                      <Button size="small" icon={<FileOutlined />} onClick={() => setCreateModal({ open: true, parent: '', type: 'file' })} title="新建文件" />
                      <Tooltip title={showToolbar ? '隐藏工具栏' : '显示工具栏'} mouseEnterDelay={0.5}><Button size="small" icon={showToolbar ? <AlignLeftOutlined /> : <AppstoreOutlined />} onClick={() => setShowToolbar(v => !v)} disabled={!activeFile} /></Tooltip>
                    </div>
                  </div>
                  <div style={{ flex: 1, overflow: 'auto', padding: '0 8px 8px' }}>
                    <Tree
                      treeData={renderTreeNodes(tree)}
                      selectedKeys={[selectedKey]}
                      expandedKeys={expandedKeys}
                      onExpand={(keys) => setExpandedKeys(keys as string[])}
                      expandAction="click"
                      draggable
                      onDrop={(info) => {
                        const target = info.node as any
                        const draggedKey = info.dragNodesKeys[0] as string
                        const draggedNode = findNode(tree, draggedKey)
                        const targetNode = findNode(tree, target.key as string)
                        if (!draggedNode || !targetNode) return
                        if (targetNode.type !== 'dir') return
                        if (draggedNode.path.startsWith(target.key + '/')) { message.warning('不能移动到自己的子目录'); return }
                        if (draggedNode.path !== target.key) handleMove(draggedNode, target.key)
                      }}
                    />
                  </div>
                </>
              )}
            </>
          )}

          {sidebarView === 'outline' && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 12px 8px', borderBottom: '1px solid var(--color-border)' }}>
                <Button size="small" icon={<ArrowLeftOutlined />} onClick={handleOutlineToggle} title="返回目录" />
                <span style={{ fontSize: 13, color: 'var(--color-text-secondary)', fontWeight: 600 }}>大纲</span>
                {activeFile && <span style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginLeft: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>— {activeFile.split('/').pop()}</span>}
              </div>
              <div style={{ flex: 1, overflow: 'auto', padding: '8px' }}>
                {outlineItems.length === 0 && (
                  <div style={{ padding: '24px', textAlign: 'center', color: 'var(--color-text-secondary)', fontSize: 13 }}>当前文档无标题</div>
                )}
                {outlineItems.map((item: {level:number; text:string}, i: number) => (
                  <div
                    key={i}
                    onClick={() => handleOutlineClick(item.text)}
                    style={{
                      padding: '6px 8px', fontSize: 13, cursor: 'pointer',
                      paddingLeft: 8 + (item.level - 1) * 14,
                      color: 'var(--color-text-primary)',
                      borderRadius: 6, marginBottom: 2,
                      display: 'flex', alignItems: 'center', gap: 6,
                    }}
                    onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,0.05)'}
                    onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                  >
                    <span style={{ fontSize: 10, color: 'var(--color-text-secondary)', fontWeight: 700, minWidth: 14 }}>H{item.level}</span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.text}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* 移动端抽屉 */}
      <Drawer
        title="📂 复盘"
        placement="left"
        width={260}
        onClose={() => setMobileSidebarOpen(false)}
        open={mobileSidebarOpen}
        styles={{ body: { padding: 0, background: 'var(--color-bg-card)' } }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 4, padding: '8px 12px' }}>
            <Button size="small" icon={<MenuOutlined />} onClick={handleToggleExpandAll} title={isAllExpanded ? '全部折叠' : '全部展开'} />
            <Button size="small" icon={<NodeIndexOutlined />} onClick={handleLocateCurrentFile} title="定位到当前文件" disabled={!activeFile} />
            <Button size="small" icon={<PlusOutlined />} onClick={() => setCreateModal({ open: true, parent: '', type: 'dir' })} title="新建文件夹" />
            <Button size="small" icon={<FileOutlined />} onClick={() => setCreateModal({ open: true, parent: '', type: 'file' })} title="新建文件" />
          </div>
          <div style={{ flex: 1, overflow: 'auto', padding: '0 8px 8px' }}>
            <Tree
              treeData={renderTreeNodes(tree)}
              selectedKeys={[selectedKey]}
              expandedKeys={expandedKeys}
              onExpand={(keys) => setExpandedKeys(keys as string[])}
              expandAction="click"
              draggable
              onDrop={(info: any) => {
                const target = info.node as any
                const draggedKey = info.dragNodesKeys[0] as string
                const draggedNode = findNode(tree, draggedKey)
                const targetNode = findNode(tree, target.key as string)
                if (!draggedNode || !targetNode) return
                if (targetNode.type !== 'dir') return
                if (draggedNode.path.startsWith(target.key + '/')) { message.warning('不能移动到自己的子目录'); return }
                if (draggedNode.path !== target.key) handleMove(draggedNode, target.key)
              }}
            />
          </div>
        </div>
      </Drawer>

      {/* 主区域 */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, overflow: editorFullscreen ? 'hidden' : 'visible' }}>
        {/* 标签页 */}
        {openFiles.length > 0 && (
          <div style={{ display: 'flex', background: 'var(--color-bg-card)', borderRadius: 0, border: '1px solid var(--color-border)', borderBottom: 'none', overflow: 'auto', flexShrink: 0 }}>
            {isMobile && (
              <div style={{ display: 'flex', alignItems: 'center', padding: '0 8px', height: tabHeight, flexShrink: 0, borderRight: '1px solid var(--color-border)' }}>
                <Tooltip title="打开目录">
                  <Button size="small" icon={<AppstoreOutlined />} onClick={() => setMobileSidebarOpen(true)} style={{ fontSize: 15 }} />
                </Tooltip>
              </div>
            )}
            {openFiles.filter(f => !isMobile || f === activeFile).map(f => {
              const name = f.split('/').pop() || f
              const active = f === activeFile
              return (
                <div key={f} onClick={() => { setActiveFile(f); setImagePreview(null); const name = f.split('/').pop() || f; const ext = name.split('.').pop()?.toLowerCase(); if (ext && ['jpg','jpeg','png','gif','webp','bmp'].includes(ext)) { const assetPath = f.replace(/^assets\//, ''); setImagePreview(`/api/review/assets/${assetPath}`); return }; loadFile(f) }}
                  style={{ position: 'relative', display: 'flex', alignItems: 'center', padding: '0 14px', height: tabHeight, fontSize: 13, cursor: 'pointer', borderRight: '1px solid var(--color-border)', background: active ? 'var(--color-bg-card)' : 'transparent', color: active ? 'rgba(0,0,0,0.85)' : 'var(--color-text-secondary)', whiteSpace: 'nowrap', minWidth: 100 }}>
                  {active && <div style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', width: 6, height: 6, borderRadius: '50%', background: '#1890ff', pointerEvents: 'none' }} />}
                  <FileOutlined style={{ color: '#74b9ff', marginLeft: 10 }} />
                  <span style={{ marginLeft: 6 }}>{name}</span>
                  <CloseOutlined style={{ fontSize: 10, marginLeft: 4, opacity: 0.6 }} onClick={e => handleClose(f, e) } />
                </div>
              )
            })}
          </div>
        )}

        {/* 编辑区 */}
        <div style={{
          flex: 1, display: 'flex', flexDirection: 'column',
          background: 'var(--color-bg-card)',
          borderRadius: 0,
          border: '1px solid var(--color-border)',
          overflow: 'hidden',
        }}>
          {!activeFile ? (
            <div style={{
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
              height: '100%', gap: isMobile ? 10 : 16, padding: isMobile ? 12 : 24,
              color: 'var(--color-text-secondary)',
            }}>
              {isMobile ? (
                <>
                  <FileOutlined style={{ fontSize: 36, opacity: 0.4 }} />
                  <span style={{ fontSize: 13, marginBottom: 6 }}>点击下方按钮打开笔记目录</span>
                  <Button type="primary" icon={<AppstoreOutlined />} onClick={() => setMobileSidebarOpen(true)} size="small">
                    📂 打开笔记目录
                  </Button>
                </>
              ) : (
                <span>从左侧选择笔记</span>
              )}
            </div>
          ) : imagePreview ? (
            <ImagePreviewer src={imagePreview} alt={activeFile?.split('/').pop() || ''} showSidebar={showSidebar} onToggleSidebar={() => setShowSidebar(v => !v)} />
          ) : (
            <>
              {showToolbar && (
              <div
                style={{
                  display: 'flex', alignItems: 'center', gap: 2, padding: '6px 12px',
                  borderBottom: '1px solid var(--color-border)', flexShrink: 0,
                  background: 'var(--color-bg-card)',
                  flexWrap: 'wrap',
                }}
              >
                {isMobile && (
                  <Tooltip title="目录">
                    <Button size="small" icon={<AppstoreOutlined />} onClick={() => setMobileSidebarOpen(true)} style={{ fontSize: 16 }} />
                  </Tooltip>
                )}
                <Tooltip title="加粗 (Ctrl+B)" mouseEnterDelay={0.5}><Button {...tbBtn(editor?.isActive('bold') || false)} onClick={() => editor?.chain().focus().toggleBold().run()} icon={<BoldOutlined />} /></Tooltip>
                <Tooltip title="斜体 (Ctrl+I)" mouseEnterDelay={0.5}><Button {...tbBtn(editor?.isActive('italic') || false)} onClick={() => editor?.chain().focus().toggleItalic().run()} icon={<ItalicOutlined />} /></Tooltip>
                <Tooltip title="删除线" mouseEnterDelay={0.5}><Button {...tbBtn(editor?.isActive('strike') || false)} onClick={() => editor?.chain().focus().toggleStrike().run()} icon={<StrikethroughOutlined />} /></Tooltip>

                <div style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.12)', margin: '0 4px' }} />

                <Tooltip title="标题1" mouseEnterDelay={0.5}><Button {...tbBtn(editor?.isActive('heading', { level: 1 }) || false, 'rgba(0,0,0,0.65)')} onClick={() => editor?.chain().focus().toggleHeading({ level: 1 }).run()} style={{ fontWeight: 700 }}>H1</Button></Tooltip>
                <Tooltip title="标题2" mouseEnterDelay={0.5}><Button {...tbBtn(editor?.isActive('heading', { level: 2 }) || false, 'rgba(0,0,0,0.65)')} onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()} style={{ fontWeight: 700, fontSize: 12 }}>H2</Button></Tooltip>
                <Tooltip title="标题3" mouseEnterDelay={0.5}><Button {...tbBtn(editor?.isActive('heading', { level: 3 }) || false, 'rgba(0,0,0,0.65)')} onClick={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()} style={{ fontWeight: 700, fontSize: 11 }}>H3</Button></Tooltip>
                <Tooltip title="标题4" mouseEnterDelay={0.5}><Button {...tbBtn(editor?.isActive('heading', { level: 4 }) || false, 'rgba(0,0,0,0.65)')} onClick={() => editor?.chain().focus().toggleHeading({ level: 4 }).run()} style={{ fontWeight: 700, fontSize: 10 }}>H4</Button></Tooltip>
                <Tooltip title="标题5" mouseEnterDelay={0.5}><Button {...tbBtn(editor?.isActive('heading', { level: 5 }) || false, 'rgba(0,0,0,0.65)')} onClick={() => editor?.chain().focus().toggleHeading({ level: 5 }).run()} style={{ fontWeight: 700, fontSize: 10 }}>H5</Button></Tooltip>
                <Tooltip title="标题6" mouseEnterDelay={0.5}><Button {...tbBtn(editor?.isActive('heading', { level: 6 }) || false, 'rgba(0,0,0,0.65)')} onClick={() => editor?.chain().focus().toggleHeading({ level: 6 }).run()} style={{ fontWeight: 700, fontSize: 10 }}>H6</Button></Tooltip>

                <div style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.12)', margin: '0 4px' }} />

                <Tooltip title="无序列表" mouseEnterDelay={0.5}><Button {...tbBtn(editor?.isActive('bulletList') || false)} onClick={() => editor?.chain().focus().toggleBulletList().run()} icon={<UnorderedListOutlined />} /></Tooltip>
                <Tooltip title="有序列表" mouseEnterDelay={0.5}><Button {...tbBtn(editor?.isActive('orderedList') || false)} onClick={() => editor?.chain().focus().toggleOrderedList().run()} icon={<OrderedListOutlined />} /></Tooltip>
                <Tooltip title="任务列表" mouseEnterDelay={0.5}><Button {...tbBtn(editor?.isActive('taskList') || false)} onClick={() => editor?.chain().focus().toggleTaskList().run()} icon={<CheckSquareOutlined />} /></Tooltip>

                <div style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.12)', margin: '0 4px' }} />

                <Tooltip title="引用" mouseEnterDelay={0.5}><Button {...tbBtn(editor?.isActive('blockquote') || false)} onClick={() => editor?.chain().focus().toggleBlockquote().run()} icon={<HolderOutlined />} /></Tooltip>
                <Tooltip title="代码块" mouseEnterDelay={0.5}><Button {...tbBtn(editor?.isActive('codeBlock') || false)} onClick={() => editor?.chain().focus().toggleCodeBlock().run()} icon={<ApiOutlined />} /></Tooltip>
                <Tooltip title="插入链接" mouseEnterDelay={0.5}><Button {...tbBtn(editor?.isActive('link') || false)} onClick={handleInsertLink} icon={<LinkOutlined />} /></Tooltip>
                <Tooltip title="插入表格" mouseEnterDelay={0.5}><Button {...tbBtn(false)} onClick={() => editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()} icon={<TableOutlined />} /></Tooltip>
                <input type="file" accept="image/*" style={{ display: 'none' }} id="img-up" onChange={e => { const f = e.target.files?.[0]; if (f) handleImageUpload(f); e.target.value = '' }} />
                <Tooltip title="上传图片" mouseEnterDelay={0.5}><label><Button {...tbBtn(false)} icon={<UploadOutlined />} loading={uploading} /></label></Tooltip>

                <div style={{ flex: 1 }} />

                <Tooltip title="源文本" mouseEnterDelay={0.5}><Button {...tbBtn(showSource, 'rgba(0,0,0,0.75)')} onClick={async () => {
                    if (!showSource && activeFile) {
                      setSourceContent(savedContents[activeFile] || '')
                    }
                    if (showSource && sourceContent && activeFile) {
                      const zoomMap: Record<string, string> = {}
                      sourceContent.replace(/!\[(.*?)\]\((.*?)\)<!-- zoom:(\d+) -->/g, (_: string, _alt: string, src: string, zoom: string) => {
                        zoomMap[src.replace(/^\//, '')] = zoom
                        return ''
                      })
                      zoomMapRef.current = zoomMap
                      const html = marked.parse(sourceContent) as string
                      editor?.commands.setContent(html)
                      requestAnimationFrame(() => applyZoom())
                      setSavedContents(prev => ({ ...prev, [activeFile]: sourceContent }))
                      try {
                        await axios.put(`${API}/${activeFile}`, { content: sourceContent })
                      } catch { message.error('源码模式保存失败') }
                    }
                    setShowSource(v => !v)
                  }} icon={<CodeOutlined />} /></Tooltip>
                <div style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.12)', margin: '0 4px' }} />
                <Tooltip title={sidebarView === 'outline' ? '返回目录' : '大纲'} mouseEnterDelay={0.5}><Button {...tbBtn(sidebarView === 'outline', 'rgba(0,0,0,0.75)')} onClick={handleOutlineToggle} icon={<MenuOutlined />} /></Tooltip>
                <Tooltip title={showSidebar ? '显示文件栏' : '隐藏文件栏'} mouseEnterDelay={0.5}><Button {...tbBtn(!showSidebar)} onClick={() => setShowSidebar(v => !v)} icon={showSidebar ? <MenuFoldOutlined /> : <MenuUnfoldOutlined />} /></Tooltip>
                {!editorFullscreen && <Tooltip title="全屏" mouseEnterDelay={0.5}><Button {...tbBtn(false)} onClick={() => _setEditorFullscreen(true)} icon={<ExpandOutlined />} /></Tooltip>}
                {editorFullscreen && <Tooltip title="退出全屏" mouseEnterDelay={0.5}><Button {...tbBtn(true)} onClick={() => _setEditorFullscreen(false)} icon={<ShrinkOutlined />} /></Tooltip>}
                <Tooltip title="清空" mouseEnterDelay={0.5}><Button {...tbBtn(false, 'rgba(255,100,100,0.8)')} onClick={handleClear} icon={<DeleteOutlined />} /></Tooltip>
                <div style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.12)', margin: '0 4px' }} />
                {_saveStatus === 'modified' && <span style={{ fontSize: 11, color: '#f39c12', marginRight: 6 }}>● 已修改</span>}
                {_saveStatus === 'saving' && <span style={{ fontSize: 11, color: '#999', marginRight: 6 }}>保存中...</span>}
                {_saveStatus === 'saved' && <span style={{ fontSize: 11, color: '#52c41a', marginRight: 6 }}>✓ 已保存</span>}
                <Button size="small" type="primary" icon={<SaveOutlined />} onClick={handleSave} style={{ borderRadius: 6, height: 34 }}>保存</Button>
              </div>
              )}

              {showSource ? (
                <textarea
                  value={sourceContent}
                  onChange={e => setSourceContent(e.target.value)}
                  style={{ flex: 1, width: '100%', border: 'none', outline: 'none', background: 'var(--color-bg-card)', color: 'var(--color-text-primary)', fontFamily: 'SF Mono, Consolas, Monaco, monospace', fontSize: isMobile ? 13 : 14, lineHeight: 1.8, padding: isMobile ? '12px 16px' : '20px 32px', resize: 'none', boxSizing: 'border-box' }}
                />
              ) : (
                <div style={{ flex: 1, overflow: 'auto', padding: isMobile ? '12px 16px' : '20px 32px', background: 'var(--color-bg-card)' }}>
                <style>{`
                  .ProseMirror { outline: none; min-height: 100%; font-size: 17px; line-height: 1.8; color: var(--color-text); }
                  @media (max-width: 768px) {
                    .ProseMirror { font-size: 15px; }
                  }
                  .ProseMirror h1 { font-size: 1.8em; font-weight: 700; border-bottom: 1px solid var(--color-border); padding-bottom: 8px; margin: 1em 0 0.5em; }
                  .ProseMirror h2 { font-size: 1.4em; font-weight: 600; margin: 1em 0 0.5em; }
                  .ProseMirror h3 { font-size: 1.2em; font-weight: 600; margin: 0.8em 0 0.4em; }
                  .ProseMirror p { margin: 0.4em 0; }
                  .ProseMirror code { background: rgba(0,0,0,0.08); padding: 2px 6px; border-radius: 4px; font-size: 0.88em; font-family: 'JetBrains Mono', monospace; }
                  .ProseMirror pre {
                    background: #282c34 !important;
                    border-radius: 10px;
                    padding: 16px 20px;
                    margin: 0.8em 0;
                    overflow: auto;
                    border: 1px solid #3a3f4b;
                    box-shadow: 0 2px 12px rgba(0,0,0,0.25);
                    max-width: 760px;
                    display: block;
                  }
                  .ProseMirror pre code {
                    background: none !important;
                    padding: 0;
                    font-family: 'JetBrains Mono', 'Fira Code', monospace !important;
                    font-size: 13.5px;
                    line-height: 1.7;
                    color: #abb2bf;
                  }
                  .ProseMirror blockquote { border-left: 3px solid var(--color-border); padding-left: 12px; margin: 0.5em 0; color: var(--color-text-secondary); }
                  .ProseMirror img { max-width: 100%; border-radius: 4px; }
                  .ProseMirror ul, .ProseMirror ol { padding-left: 1.5em; margin: 0.4em 0; }
                  .ProseMirror li { margin: 0.2em 0; }
                  .ProseMirror hr { border: none; border-top: 2px solid var(--color-border); margin: 1.5em 0; }
                  .ProseMirror p.is-empty::before { content: attr(data-placeholder); float: left; color: var(--color-text-secondary); opacity: 0.5; pointer-events: none; height: 0; }
                  .ProseMirror.is-focused.is-empty::before { opacity: 0; }
                  .ant-tree-treenode:hover .tree-node-more { opacity: 1 !important; }
                  .tree-node-more { transition: opacity 0.15s; }
                  /* ===== 表格样式 ===== */
                  .ProseMirror table {
                    width: 100%;
                    max-width: 760px;
                    border-collapse: collapse;
                    margin: 0.8em 0;
                    border-radius: 8px;
                    overflow: hidden;
                    border: 1px solid #d0d7de;
                    box-shadow: 0 1px 4px rgba(0,0,0,0.08);
                  }
                  .ProseMirror table th {
                    background: #f1f3f5;
                    font-weight: 600;
                    text-align: left;
                    padding: 10px 14px;
                    border: 1px solid #d0d7de;
                    color: #1a1a1a;
                  }
                  .ProseMirror table td {
                    padding: 8px 14px;
                    border: 1px solid #e2e8f0;
                    vertical-align: top;
                  }
                  .ProseMirror table tr:nth-child(even) td { background: #fafbfc; }
                  .ProseMirror table tr:hover td { background: #eef2ff !important; }
                  .ProseMirror table td.selectedCell { background: #dbeafe !important; }
                  .ProseMirror .column-resize-handle { background-color: #1a73e8; width: 3px; }
                `}</style>
                <div onPaste={(e: React.ClipboardEvent) => {
                  const items = Array.from(e.clipboardData.items)
                  const imageItem = items.find((i: any) => i.type.startsWith('image/'))
                  if (!imageItem) return
                  e.preventDefault()
                  const file = (imageItem as any).getAsFile()
                  if (file) handleImageUpload(file)
                }} onContextMenu={(e: React.MouseEvent) => {
                  const target = e.target as HTMLElement
                  if (target.tagName !== 'IMG') return
                  e.preventDefault()
                  document.querySelectorAll('.img-zoom-menu').forEach((el: any) => el.remove())
                  const menu = document.createElement('div')
                  menu.className = 'img-zoom-menu'
                  menu.style.cssText = `position:fixed;left:${e.clientX}px;top:${e.clientY}px;background:var(--color-bg-card);border:1px solid var(--color-border);border-radius:8px;padding:4px 0;z-index:99999;min-width:140px;box-shadow:0 4px 12px rgba(0,0,0,0.15);`
                  const addItem = (label: string, action: () => void) => {
                    const item = document.createElement('div')
                    item.textContent = label
                    item.style.cssText = 'padding:6px 14px;cursor:pointer;font-size:13px;'
                    item.onmouseenter = () => item.style.background = 'rgba(0,0,0,0.06)'
                    item.onmouseleave = () => item.style.background = ''
                    item.onclick = () => { action(); menu.remove() }
                    menu.appendChild(item)
                  }
                  const zoomOptions = [10,20,30,50,75,100,125,150,200]
                  const clickedImg = target as HTMLImageElement
                  addItem('重置缩放', () => { clickedImg.style.zoom = ''; clickedImg.removeAttribute('data-zoom') })
                  zoomOptions.forEach((z: number) => addItem(`${z}%`, () => { clickedImg.style.zoom = `${z}%`; clickedImg.setAttribute('data-zoom', String(z)) }))
                  document.body.appendChild(menu)
                  const closeMenu = (ev: MouseEvent) => { if (!menu.contains(ev.target as Node)) { menu.remove(); document.removeEventListener('click', closeMenu) } }
                  setTimeout(() => document.addEventListener('click', closeMenu), 0)
                }}>
                  <EditorContent editor={editor} style={{ height: '100%', width: '100%' }} />
                </div>
              </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* 新建 */}
      <Modal title={createModal.type === 'dir' ? '新建文件夹' : '新建文件'} open={createModal.open} onOk={handleCreate}
        onCancel={() => { setCreateModal({ open: false, parent: '', type: 'file' }); setCreateName('') }} okText="创建" cancelText="取消">
        <Input placeholder="名称" value={createName} onChange={e => setCreateName(e.target.value)} onPressEnter={handleCreate} autoFocus />
      </Modal>

      {/* 移动 */}
      <Modal
        title={`移动「${moveModal.node?.name}」到...`}
        open={moveModal.open}
        onOk={async () => { if (!moveModal.node) return; await handleMove(moveModal.node, moveTarget); setMoveModal({ open: false, node: null }) }}
        onCancel={() => setMoveModal({ open: false, node: null })}
        okText="移动" cancelText="取消"
      >
        <div style={{ marginBottom: 8, fontSize: 13, color: 'var(--color-text-secondary)' }}>选择目标文件夹：</div>
        <div style={{ border: '1px solid var(--color-border)', borderRadius: 6, padding: 8, maxHeight: 260, overflow: 'auto' }}>
          <div onClick={() => setMoveTarget('')} style={{ padding: '4px 8px', borderRadius: 4, cursor: 'pointer', background: moveTarget === '' ? 'rgba(0,0,0,0.05)' : 'transparent', color: 'var(--color-text-secondary)', marginBottom: 4, fontSize: 13 }}>
            <FolderOpenOutlined style={{ color: '#f39c12', marginRight: 4 }} />根目录
          </div>
          <Tree
            treeData={renderTreeNodes(moveFolderTree)}
            selectedKeys={[moveTarget]}
            onSelect={([key]) => setMoveTarget((key as string) || '')}
          />
        </div>
      </Modal>

      {/* 右键菜单 */}
      {contextMenu.visible && contextMenu.node && (
        <div
          style={{ position: 'fixed', left: contextMenu.x, top: contextMenu.y, zIndex: 9999, background: 'var(--color-bg-card)', border: '1px solid var(--color-border)', borderRadius: 8, boxShadow: '0 4px 12px rgba(0,0,0,0.15)', padding: '4px 0', minWidth: 160 }}
          onClick={e => e.stopPropagation()}
        >
          {contextMenu.node.type === 'dir' && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', cursor: 'pointer', fontSize: 13 }}
                onClick={() => { const node = contextMenu.node!; setContextMenu(p => ({ ...p, visible: false })); setCreateModal({ open: true, parent: node.path, type: 'dir' }) }}>
                <FolderOpenOutlined style={{ color: '#f39c12' }} />在此创建文件夹
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', cursor: 'pointer', fontSize: 13 }}
                onClick={() => { const node = contextMenu.node!; setContextMenu(p => ({ ...p, visible: false })); setCreateModal({ open: true, parent: node.path, type: 'file' }) }}>
                <FileOutlined style={{ color: '#74b9ff' }} />在此创建文件
              </div>
            </>
          )}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', cursor: 'pointer', fontSize: 13 }}
            onClick={() => { handleRenameStart(contextMenu.node!) }}>
            <EditOutlined />重命名
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', cursor: 'pointer', fontSize: 13 }}
            onClick={() => { setMoveModal({ open: true, node: contextMenu.node }); setMoveTarget(''); setContextMenu(p => ({ ...p, visible: false })) }}>
            <SwapOutlined />移动到...
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', cursor: 'pointer', fontSize: 13, color: '#ff4d4f' }}
            onClick={() => {
              const node = contextMenu.node!
              setContextMenu(p => ({ ...p, visible: false }))
              Modal.confirm({
                title: `确定删除「${node.name}」？`,
                content: node.type === 'dir' ? '将递归删除所有内容，且不可恢复。' : '删除后不可恢复。',
                okText: '删除', cancelText: '取消', okButtonProps: { danger: true },
                onOk: () => handleDelete(node),
              })
            }}>
            <DeleteOutlined />删除
          </div>
        </div>
      )}
    </div>
  )
}
