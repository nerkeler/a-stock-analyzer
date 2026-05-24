import { useState, useEffect } from 'react'
import { STOCK_CODE_REGEX } from './types'
import { isValidStockCode } from './utils'

export default function PreviewContent({ editor }: { editor: any }) {
  const [html, setHtml] = useState('')

  useEffect(() => {
    if (!editor) return
    const update = () => setHtml(editor.getHTML())
    editor.on('update', update)
    update()
    return () => { editor.off('update', update) }
  }, [editor])

  const processedHtml = html.replace(STOCK_CODE_REGEX, (match: string, code: string) => {
    if (isValidStockCode(code)) {
      return `<a href="/stock/${code}" class="preview-stock-link" data-stock="${code}">@${code}</a>`
    }
    return match
  })

  return (
    <div
      className="preview-content"
      style={{ fontSize: 17, lineHeight: 1.8, color: 'var(--color-text)', maxWidth: 760 }}
      dangerouslySetInnerHTML={{ __html: processedHtml }}
    />
  )
}