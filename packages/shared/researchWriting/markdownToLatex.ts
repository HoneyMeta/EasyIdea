/**
 * 确定性的 Markdown → LaTeX 转换（只覆盖研究文档常用子集：标题、段落、列表、引用块、表格、粗斜体、代码、链接）。
 * 用于把审稿回复信、模拟审稿报告等同时导出成 .tex；行内 $...$ 数学和 \cite/\ref 等命令原样保留。
 */

const PRESERVE_PATTERN =
  /(\$\$[^$]+\$\$|\$(?:[^\s$]|[^\s$][^$\n]*?[^\s$])\$(?!\d)|\\(?:cite[a-zA-Z]*|ref|eqref|autoref|cref|Cref|label|url)\*?(?:\[[^\]]*\])*\{[^}]*\})/g

export function escapeLatexText(value: string): string {
  return String(value || '').replace(/[\\&%$#_{}~^]/g, (ch) => {
    switch (ch) {
      case '\\':
        return '\\textbackslash{}'
      case '~':
        return '\\textasciitilde{}'
      case '^':
        return '\\textasciicircum{}'
      default:
        return `\\${ch}`
    }
  })
}

function convertEmphasisAndLinks(text: string): string {
  // 先抽出行内代码，避免其中的 * _ 被当成强调
  const codeSpans: string[] = []
  let working = text.replace(/`([^`]+)`/g, (_, code: string) => {
    codeSpans.push(code)
    return `\u0000C${codeSpans.length - 1}\u0000`
  })
  const links: Array<{ label: string; url: string }> = []
  working = working.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label: string, url: string) => {
    links.push({ label, url })
    return `\u0000L${links.length - 1}\u0000`
  })

  working = escapeLatexText(working)
    .replace(/\*\*([^*]+)\*\*/g, '\\textbf{$1}')
    .replace(/(^|[^\w*])\*([^*\n]+)\*(?!\w)/g, '$1\\emph{$2}')

  return working
    .replace(/\u0000C(\d+)\u0000/g, (_, index: string) => `\\texttt{${escapeLatexText(codeSpans[Number(index)])}}`)
    .replace(/\u0000L(\d+)\u0000/g, (_, index: string) => {
      const link = links[Number(index)]
      return `\\href{${link.url.replace(/[%#]/g, (ch) => `\\${ch}`)}}{${escapeLatexText(link.label)}}`
    })
}

/** 行内转换：保留数学与引用命令，其余转义 */
export function convertInlineMarkdown(text: string): string {
  const parts = String(text || '').split(PRESERVE_PATTERN)
  return parts.map((part, index) => (index % 2 === 1 ? part : convertEmphasisAndLinks(part))).join('')
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line)
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return trimmed.split(/(?<!\\)\|/).map((cell) => cell.trim())
}

function renderTable(rows: string[][]): string[] {
  const columnCount = Math.max(...rows.map((row) => row.length))
  const pad = (row: string[]) => [...row, ...Array(columnCount - row.length).fill('')]
  const [header, ...body] = rows
  const spec = Array(columnCount).fill('l').join('')
  return [
    '\\begin{table}[htbp]',
    '\\centering',
    `\\begin{tabular}{${spec}}`,
    '\\toprule',
    `${pad(header).map(convertInlineMarkdown).join(' & ')} \\\\`,
    '\\midrule',
    ...body.map((row) => `${pad(row).map(convertInlineMarkdown).join(' & ')} \\\\`),
    '\\bottomrule',
    '\\end{tabular}',
    '\\end{table}'
  ]
}

const HEADING_COMMANDS = ['section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph']

export interface MarkdownToLatexOptions {
  /** 最上层 # 映射到哪一级（默认 0 = \section） */
  headingOffset?: number
  /** 带 * 的标题（不编号） */
  unnumberedHeadings?: boolean
}

export function markdownToLatexBody(markdown: string, options: MarkdownToLatexOptions = {}): string {
  const lines = String(markdown || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
  const out: string[] = []
  const offset = options.headingOffset ?? 0
  const star = options.unnumberedHeadings ? '*' : ''
  let paragraph: string[] = []
  let listType: 'itemize' | 'enumerate' | null = null
  let inCode = false

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      out.push(convertInlineMarkdown(paragraph.join(' ')), '')
      paragraph = []
    }
  }
  const closeList = () => {
    if (listType) {
      out.push(`\\end{${listType}}`, '')
      listType = null
    }
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (/^\s*```/.test(line)) {
      flushParagraph()
      closeList()
      out.push(inCode ? '\\end{verbatim}' : '\\begin{verbatim}')
      if (inCode) out.push('')
      inCode = !inCode
      continue
    }
    if (inCode) {
      out.push(line)
      continue
    }

    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
    if (heading) {
      flushParagraph()
      closeList()
      const level = Math.min(HEADING_COMMANDS.length - 1, heading[1].length - 1 + offset)
      out.push(`\\${HEADING_COMMANDS[level]}${star}{${convertInlineMarkdown(heading[2])}}`, '')
      continue
    }

    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      flushParagraph()
      closeList()
      const rows = [splitTableRow(line)]
      i += 2
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        rows.push(splitTableRow(lines[i]))
        i += 1
      }
      i -= 1
      out.push(...renderTable(rows), '')
      continue
    }

    if (/^\s*>/.test(line)) {
      flushParagraph()
      closeList()
      const quoted: string[] = []
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        quoted.push(lines[i].replace(/^\s*>\s?/, ''))
        i += 1
      }
      i -= 1
      const quoteParagraphs = quoted
        .join('\n')
        .split(/\n\s*\n/)
        .map((block) => convertInlineMarkdown(block.replace(/\n/g, ' ').trim()))
        .filter(Boolean)
      out.push('\\begin{quote}', quoteParagraphs.join('\n\n'), '\\end{quote}', '')
      continue
    }

    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line)
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line)
    if (bullet || numbered) {
      flushParagraph()
      const nextType = bullet ? 'itemize' : 'enumerate'
      if (listType !== nextType) {
        closeList()
        out.push(`\\begin{${nextType}}`)
        listType = nextType
      }
      out.push(`  \\item ${convertInlineMarkdown((bullet || numbered)![1])}`)
      continue
    }

    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      flushParagraph()
      closeList()
      out.push('\\medskip\\hrule\\medskip', '')
      continue
    }

    if (!line.trim()) {
      flushParagraph()
      closeList()
      continue
    }

    if (listType && /^\s{2,}\S/.test(line)) {
      out[out.length - 1] += ` ${convertInlineMarkdown(line.trim())}`
      continue
    }
    closeList()
    paragraph.push(line.trim())
  }
  flushParagraph()
  closeList()
  if (inCode) out.push('\\end{verbatim}')

  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function containsCjk(value: string): boolean {
  return /[㐀-鿿豈-﫿]/.test(String(value || ''))
}

/** 生成可独立编译的 .tex（含中文时用 ctexart，需 xelatex） */
export function markdownToLatexDocument(markdown: string, title?: string): string {
  const cjk = containsCjk(`${title || ''}\n${markdown}`)
  const preamble = [
    cjk ? '\\documentclass[11pt,a4paper]{ctexart}' : '\\documentclass[11pt,a4paper]{article}',
    '\\usepackage[margin=2.5cm]{geometry}',
    '\\usepackage{amsmath,amssymb}',
    '\\usepackage{booktabs}',
    '\\usepackage{hyperref}',
    ''
  ]
  const titleBlock = title?.trim()
    ? [`\\title{${convertInlineMarkdown(title.trim())}}`, '\\date{}', '', '\\begin{document}', '\\maketitle', '']
    : ['\\begin{document}', '']
  return [
    ...preamble,
    ...titleBlock,
    markdownToLatexBody(markdown, { unnumberedHeadings: true }),
    '',
    '\\end{document}',
    ''
  ].join('\n')
}
