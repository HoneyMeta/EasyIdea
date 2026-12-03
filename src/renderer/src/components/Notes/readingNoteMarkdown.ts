import { normalizeMarkdownMath, renderMarkdownWithKatex } from '@renderer/pages/project/shared/renderMarkdownWithKatex'
import DOMPurify from 'dompurify'
import MarkdownIt from 'markdown-it'

const readingNoteMarkdownRenderer = new MarkdownIt({
  html: true,
  linkify: true,
  typographer: true,
  breaks: true
})

const INLINE_CODE_PATTERN = /`([^`\n]+)`/g
const MATH_RELATION_PATTERN = /(?:=|≤|≥|≈|∈|∉|<|>)/u
const MATH_NOTATION_PATTERN = /(?:[_^\\]|[Α-Ωα-ωδµμλθφψωηξγβα])/u
const MATH_SYMBOL_PATTERN = /[A-Za-zΑ-Ωα-ωδµμλθφψωηξγβα]/u

function normalizeInlineCodeMath(markdown: string): string {
  return String(markdown || '').replace(INLINE_CODE_PATTERN, (match, expression: string) => {
    const value = expression.trim()
    if (!value || !MATH_SYMBOL_PATTERN.test(value)) {
      return match
    }

    if (!MATH_RELATION_PATTERN.test(value) && !MATH_NOTATION_PATTERN.test(value)) {
      return match
    }

    return `$${value.replace(/\\_/g, '_').replace(/\s+/g, ' ')}$`
  })
}

export function normalizeReadingNoteMarkdownForMath(markdown: string): string {
  return normalizeMarkdownMath(normalizeInlineCodeMath(markdown))
}

export function renderReadingNoteMarkdownHtml(markdown: string): string {
  return DOMPurify.sanitize(
    renderMarkdownWithKatex(readingNoteMarkdownRenderer, normalizeReadingNoteMarkdownForMath(markdown)),
    {
      ADD_ATTR: ['target'],
      ALLOWED_URI_REGEXP: /^(?:(?:https?|file|data):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i
    }
  )
}
