const HTML_ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }

/** Escapes the five HTML-significant characters. Throws for non-string input. */
export const encodeHTML = (str: string) => str.replace(/[&<>"']/g, (char) => HTML_ENTITIES[char])

/**
 * Steps that reduce markdown to plain words for citation previews, applied in
 * order: drop images, keep link text, drop bare URLs, turn rules into spaces,
 * strip punctuation-like symbols, collapse whitespace.
 */
const PLAIN_TEXT_STEPS: Array<[RegExp, string]> = [
  [/!\[.*?]\(.*?\)/g, ''],
  [/\[(.*?)]\(.*?\)/g, '$1'],
  [/https?:\/\/\S+/g, ''],
  [/[-—–_=+]{3,}/g, ' '],
  [/[￥$€£¥%@#&*^()[\]{}<>~`'"\\|/_.]+/g, ''],
  [/\s+/g, ' ']
]

export const cleanMarkdownContent = (markdown: string): string =>
  markdown
    ? PLAIN_TEXT_STEPS.reduce((acc, [pattern, replacement]) => acc.replace(pattern, replacement), markdown).trim()
    : ''

/**
 * Text of the first `<title>` element (case-insensitive). An unclosed title
 * runs to the next tag or the end of the input. Returns '' when there is none.
 */
export const extractHtmlTitle = (page: string): string => {
  if (!page) return ''
  const found = /<title>(.*?)<\/title>/i.exec(page) ?? /<title>(.*?)($|<(?!\/title))/i.exec(page)
  return found?.[1]?.trim() ?? ''
}

/** A file-name stem from a page title: letters, digits and whitespace only, spaces joined by `-`. */
export const getFileNameFromHtmlTitle = (pageTitle: string): string =>
  pageTitle ? pageTitle.replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, '-') : ''

/** Drops blank lines inside every `<svg>...</svg>` (they break markdown rendering); other text is untouched. */
export const removeSvgEmptyLines = (source: string): string =>
  source.replace(/(<svg[\s\S]*?<\/svg>)/g, (svg) =>
    svg
      .split('\n')
      .filter((row) => row.trim() !== '')
      .join('\n')
  )
