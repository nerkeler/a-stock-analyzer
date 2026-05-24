// Turndown 单例 — HTML → Markdown 转换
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