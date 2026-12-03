export type MarkdownRenderMode = 'full' | 'reduced' | 'plain'

export interface MarkdownRenderPlan {
  mode: MarkdownRenderMode
  content: string
  notice: string | null
}

const MAX_FULL_RENDER_LENGTH = 48_000
const MAX_REDUCED_RENDER_LENGTH = 120_000
const MAX_RENDER_LENGTH = 200_000
const MAX_RAW_HTML_TAG_COUNT = 40
const MAX_LATEX_DELIMITER_COUNT = 120
const MAX_STYLE_TAG_COUNT = 2
const MAX_STYLE_ATTRIBUTE_COUNT = 8

const countMatches = (value: string, pattern: RegExp): number => value.match(pattern)?.length || 0

const truncateForSafeRender = (value: string, limit: number): string => {
  if (value.length <= limit) {
    return value
  }

  return `${value.slice(0, limit)}\n\n[内容过长，已切换安全模式并截断显示]`
}

export const createMarkdownRenderPlan = (raw: string): MarkdownRenderPlan => {
  const content = String(raw || '')
  if (!content) {
    return {
      mode: 'full',
      content,
      notice: null
    }
  }

  const rawHtmlTagCount = countMatches(content, /<\/?[a-z][^>]*>/gi)
  const latexDelimiterCount = countMatches(content, /\\\[|\\\]|\\\(|\\\)|\$\$/g)
  const styleTagCount = countMatches(content, /<style\b/gi)
  const dangerousStyleAttributeCount = countMatches(
    content,
    /\bstyle\s*=\s*["'][^"']*(?:position\s*:\s*(?:fixed|sticky|absolute)|z-index\s*:|inset\s*:|top\s*:|right\s*:|bottom\s*:|left\s*:|width\s*:\s*100vw|height\s*:\s*100vh)[^"']*["']/gi
  )

  if (
    content.length > MAX_RENDER_LENGTH ||
    dangerousStyleAttributeCount > 0 ||
    styleTagCount > MAX_STYLE_TAG_COUNT ||
    rawHtmlTagCount > MAX_RAW_HTML_TAG_COUNT
  ) {
    return {
      mode: 'plain',
      content: truncateForSafeRender(content, MAX_REDUCED_RENDER_LENGTH),
      notice: '内容包含高风险 HTML/CSS，已切换为安全文本模式。'
    }
  }

  if (
    content.length > MAX_REDUCED_RENDER_LENGTH ||
    latexDelimiterCount > MAX_LATEX_DELIMITER_COUNT ||
    dangerousStyleAttributeCount > 0
  ) {
    return {
      mode: 'plain',
      content: truncateForSafeRender(content, MAX_REDUCED_RENDER_LENGTH),
      notice: '内容过长或结构过重，已切换为安全文本模式。'
    }
  }

  if (
    content.length > MAX_FULL_RENDER_LENGTH ||
    styleTagCount > 0 ||
    dangerousStyleAttributeCount > 0 ||
    latexDelimiterCount > Math.floor(MAX_LATEX_DELIMITER_COUNT / 2)
  ) {
    return {
      mode: 'reduced',
      content,
      notice: '内容较重，已关闭高开销渲染以保证窗口稳定。'
    }
  }

  if (dangerousStyleAttributeCount >= MAX_STYLE_ATTRIBUTE_COUNT) {
    return {
      mode: 'plain',
      content: truncateForSafeRender(content, MAX_REDUCED_RENDER_LENGTH),
      notice: '检测到异常样式注入，已切换为安全文本模式。'
    }
  }

  return {
    mode: 'full',
    content,
    notice: null
  }
}
