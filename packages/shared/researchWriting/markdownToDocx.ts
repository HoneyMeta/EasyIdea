import type { OfficeDocxBlock } from '../officeTools'

/** 去掉行内 Markdown 标记（Word 段落只放纯文本） */
export function stripInlineMarkdown(text: string): string {
  return String(text || '')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1 ($2)')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(^|[^\w*])\*([^*\n]+)\*(?!\w)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
}

/**
 * Markdown → office_docx_create 的 blocks：标题、段落、列表、引用块（斜体缩进）、表格。
 * 比主进程自带的 markdown 转换多支持引用块和行内标记清理，回复信里审稿意见原文要和回复区分开。
 */
export function markdownToDocxBlocks(markdown: string): OfficeDocxBlock[] {
  const blocks: OfficeDocxBlock[] = []
  const lines = String(markdown || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
  let paragraph: string[] = []
  let quote: string[] = []
  let table: string[][] = []

  const flush = () => {
    if (paragraph.length) blocks.push({ type: 'paragraph', text: stripInlineMarkdown(paragraph.join(' ')) })
    if (quote.length) blocks.push({ type: 'paragraph', quote: true, text: stripInlineMarkdown(quote.join(' ')) })
    if (table.length) blocks.push({ type: 'table', rows: table })
    paragraph = []
    quote = []
    table = []
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) {
      flush()
      continue
    }
    const heading = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line)
    if (heading) {
      flush()
      blocks.push({ type: 'heading', level: heading[1].length, text: stripInlineMarkdown(heading[2]) })
      continue
    }
    if (/^\|.+\|$/.test(line)) {
      if (paragraph.length || quote.length) flush()
      const cells = line
        .slice(1, -1)
        .split('|')
        .map((cell) => stripInlineMarkdown(cell.trim()))
      if (!cells.every((cell) => /^:?-{2,}:?$/.test(cell))) table.push(cells)
      continue
    }
    if (line.startsWith('>')) {
      if (paragraph.length || table.length) flush()
      const text = line.replace(/^>\s?/, '')
      if (!text.trim()) {
        flush()
        continue
      }
      quote.push(text)
      continue
    }
    const bullet = /^[-*+]\s+(.*)$/.exec(line)
    const ordered = /^(\d+)[.)]\s+(.*)$/.exec(line)
    if (bullet || ordered) {
      flush()
      blocks.push({
        type: 'paragraph',
        text: bullet ? `• ${stripInlineMarkdown(bullet[1])}` : `${ordered![1]}. ${stripInlineMarkdown(ordered![2])}`
      })
      continue
    }
    if (/^(-{3,}|\*{3,})$/.test(line)) {
      flush()
      continue
    }
    if (quote.length || table.length) flush()
    paragraph.push(line)
  }
  flush()
  return blocks
}
