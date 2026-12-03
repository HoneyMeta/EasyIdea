/**
 * HTML parser for PPTX export
 * Parses HTML content into AST for pptxgenjs TextProps conversion
 * Uses DOMParser (browser-native) instead of custom lexer/parser
 */

export interface TextSlice {
  text: string
  options: {
    fontSize?: number
    color?: string
    bold?: boolean
    italic?: boolean
    underline?: { color: string; style: string }
    strike?: string
    highlight?: string
    fontFace?: string
    align?: string
    breakLine?: boolean
    bullet?: { type?: string; indent: number }
    paraSpaceBefore?: number
    hyperlink?: { url: string }
    superscript?: boolean
    subscript?: boolean
    indentLevel?: number
  }
}

/**
 * Parse inline style string to object
 */
function parseStyle(styleStr: string): Record<string, string> {
  const obj: Record<string, string> = {}
  if (!styleStr) return obj
  for (const part of styleStr.split(';')) {
    const match = part.match(/([^:]+):\s*(.+)/)
    if (match) obj[match[1].trim()] = match[2].trim()
  }
  return obj
}

/**
 * Parse HTML string into pptxgenjs-compatible TextProps slices
 */
export function parseHtmlToTextSlices(html: string, ratioPx2Pt: number, defaultFontSize = 16): TextSlice[] {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html')
  const root = doc.body.firstElementChild
  if (!root) return [{ text: html, options: {} }]

  const slices: TextSlice[] = []
  let bulletFlag = false
  let listType = ''
  let indent = 0
  function walk(node: Node, inherited: Record<string, string>) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent || '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&gt;/g, '>')
        .replace(/&lt;/g, '<')
        .replace(/&amp;/g, '&')
        .replace(/\n/g, '')
      if (!text) return

      const opts: TextSlice['options'] = {}
      if (inherited['font-size']) opts.fontSize = parseInt(inherited['font-size']) / ratioPx2Pt
      if (inherited['color']) opts.color = inherited['color']
      if (inherited['background-color']) opts.highlight = inherited['background-color']
      if (inherited['font-weight'] === 'bold') opts.bold = true
      if (inherited['font-style'] === 'italic') opts.italic = true
      if (inherited['font-family']) opts.fontFace = inherited['font-family']
      if (inherited['text-align']) opts.align = inherited['text-align']
      if (inherited['href']) opts.hyperlink = { url: inherited['href'] }

      const textDeco = inherited['text-decoration-line'] || inherited['text-decoration'] || ''
      if (textDeco.includes('underline')) opts.underline = { color: opts.color || '#000000', style: 'sng' }
      if (textDeco.includes('line-through')) opts.strike = 'sngStrike'

      if (inherited['vertical-align'] === 'super') opts.superscript = true
      if (inherited['vertical-align'] === 'sub') opts.subscript = true

      if (bulletFlag && listType === 'ol') {
        opts.bullet = { type: 'number', indent: (opts.fontSize || defaultFontSize) * 1.25 }
        opts.paraSpaceBefore = 0.1
        bulletFlag = false
      }
      if (bulletFlag && listType === 'ul') {
        opts.bullet = { indent: (opts.fontSize || defaultFontSize) * 1.25 }
        opts.paraSpaceBefore = 0.1
        bulletFlag = false
      }
      if (indent) {
        opts.indentLevel = indent
        indent = 0
      }

      slices.push({ text, options: opts })
      return
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as HTMLElement
    const tag = el.tagName.toLowerCase()

    // Block tags trigger line break
    if (['div', 'li', 'p'].includes(tag) && slices.length) {
      const last = slices[slices.length - 1]
      last.options.breakLine = true
    }

    // Merge styles
    const style = { ...inherited, ...parseStyle(el.getAttribute('style') || '') }
    if (tag === 'em' || tag === 'i') style['font-style'] = 'italic'
    if (tag === 'strong' || tag === 'b') style['font-weight'] = 'bold'
    if (tag === 'sup') style['vertical-align'] = 'super'
    if (tag === 'sub') style['vertical-align'] = 'sub'
    if (tag === 'a') style['href'] = el.getAttribute('href') || ''
    if (tag === 'ul') listType = 'ul'
    if (tag === 'ol') listType = 'ol'
    if (tag === 'li') bulletFlag = true
    if (tag === 'p') {
      const dataIndent = el.getAttribute('data-indent')
      if (dataIndent) indent = parseInt(dataIndent)
    }
    if (tag === 'br') {
      slices.push({ text: '', options: { breakLine: true } })
      return
    }

    for (const child of Array.from(el.childNodes)) {
      walk(child, style)
    }
  }

  walk(root, {})
  return slices
}
