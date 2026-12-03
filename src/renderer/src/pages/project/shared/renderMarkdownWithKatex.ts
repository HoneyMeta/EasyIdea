import 'katex/dist/katex.min.css'

import { processLatexBrackets } from '@renderer/utils/markdown'
import katex from 'katex'
import type MarkdownIt from 'markdown-it'

const CODE_BLOCK_OR_INLINE_CODE_PATTERN = /(```[\s\S]*?```|`[^`]*`)/g
const DISPLAY_MATH_PATTERN = /(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$/g
const INLINE_MATH_PATTERN = /(?<!\\)\$((?:\\.|[^\\$\n])+?)(?<!\\)\$/g
const LINK_OR_URL_PATTERN = /(!?\[[^\]]*\]\([^)]*\)|https?:\/\/[^\s<>"')]+)/g
const LOOSE_MATH_EXPRESSION_PATTERN =
  /(^|[\s([（:：])([A-Za-zΑ-Ωα-ω][A-Za-z0-9Α-Ωα-ω_{}\\^'′*+\-./()|, \t·:<>≤≥≈∈∉∑ΣΠ∏∞√µμλθφψωηξγβα×]*?(?:=|≤|≥|≈|∈|∉|<|>)[A-Za-z0-9Α-Ωα-ω_{}\\^'′*+\-./()|, \t·:<>≤≥≈∈∉∑ΣΠ∏∞√µμλθφψωηξγβα×]+)(?=$|[\s)\]）。，；;!?！？]|[\u4e00-\u9fff])/gu

type ProtectedSegment = {
  marker: string
  value: string
}

const protectSegments = (
  content: string,
  pattern: RegExp,
  markerPrefix: string
): { text: string; segments: ProtectedSegment[] } => {
  const segments: ProtectedSegment[] = []
  const text = content.replace(pattern, (match) => {
    const marker = `__EASYIDEA_${markerPrefix}_${segments.length}__`
    segments.push({ marker, value: match })
    return marker
  })

  return { text, segments }
}

const protectCodeSegments = (content: string): { text: string; segments: ProtectedSegment[] } => {
  return protectSegments(content, CODE_BLOCK_OR_INLINE_CODE_PATTERN, 'CODE_PROTECTED')
}

const protectLinkSegments = (content: string): { text: string; segments: ProtectedSegment[] } => {
  return protectSegments(content, LINK_OR_URL_PATTERN, 'LINK_PROTECTED')
}

const protectMathSegments = (content: string): { text: string; segments: ProtectedSegment[] } => {
  const displayProtected = protectSegments(content, DISPLAY_MATH_PATTERN, 'DISPLAY_MATH_PROTECTED')
  const inlineProtected = protectSegments(displayProtected.text, INLINE_MATH_PATTERN, 'INLINE_MATH_PROTECTED')

  return {
    text: inlineProtected.text,
    segments: [...displayProtected.segments, ...inlineProtected.segments]
  }
}

const restoreSegments = (content: string, segments: ProtectedSegment[]): string => {
  if (segments.length === 0) {
    return content
  }

  return segments.reduce((current, segment) => current.split(segment.marker).join(segment.value), content)
}

const hasBalancedDollarMath = (value: string): boolean => {
  return new RegExp(DISPLAY_MATH_PATTERN.source).test(value) || new RegExp(INLINE_MATH_PATTERN.source).test(value)
}

const wrapLooseMathExpressions = (content: string): string => {
  if (!/[=≤≥≈∈∉<>]/u.test(content)) {
    return content
  }

  return content.replace(LOOSE_MATH_EXPRESSION_PATTERN, (match, prefix: string, expression: string) => {
    const trimmedExpression = expression.trim()
    if (!trimmedExpression || hasBalancedDollarMath(trimmedExpression)) {
      return match
    }

    const leadingWhitespace = expression.match(/^\s*/)?.[0] || ''
    const trailingWhitespace = expression.match(/\s*$/)?.[0] || ''
    const coreExpression = trimmedExpression.replace(/\\_/g, '_').replace(/\s+/g, ' ')
    return `${prefix}${leadingWhitespace}$${coreExpression}$${trailingWhitespace}`
  })
}

const renderMathExpression = (expression: string, displayMode: boolean): string => {
  const normalized = expression.trim()
  if (!normalized) {
    return displayMode ? '$$$$' : '$$'
  }

  try {
    return katex.renderToString(normalized, {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      output: 'htmlAndMathml'
    })
  } catch {
    return displayMode ? `$$${expression}$$` : `$${expression}$`
  }
}

export const normalizeMarkdownMath = (content: string): string => {
  const normalized = processLatexBrackets(String(content || ''))
  const codeProtected = protectCodeSegments(normalized)
  const linkProtected = protectLinkSegments(codeProtected.text)
  const mathProtected = protectMathSegments(linkProtected.text)
  const looseMathWrapped = wrapLooseMathExpressions(mathProtected.text)
  return restoreSegments(
    restoreSegments(restoreSegments(looseMathWrapped, mathProtected.segments), linkProtected.segments),
    codeProtected.segments
  )
}

const renderMathToKatex = (content: string): string => {
  const normalized = normalizeMarkdownMath(content)
  const codeProtected = protectCodeSegments(normalized)
  const linkProtected = protectLinkSegments(codeProtected.text)
  const text = linkProtected.text

  const withDisplayMath = text.replace(DISPLAY_MATH_PATTERN, (_match, expression: string) =>
    renderMathExpression(expression, true)
  )

  const withInlineMath = withDisplayMath.replace(INLINE_MATH_PATTERN, (_match, expression: string) =>
    renderMathExpression(expression, false)
  )

  return restoreSegments(restoreSegments(withInlineMath, linkProtected.segments), codeProtected.segments)
}

export const renderMarkdownWithKatex = (markdown: MarkdownIt, content: string): string => {
  return markdown.render(renderMathToKatex(content))
}
