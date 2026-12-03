import type {
  OpenCodeMessagePart,
  OpenCodeReasoningMessagePart,
  OpenCodeTextMessagePart
} from '../../plan-mode/openCodeMessageParts'

/**
 * 有些模型（经 OpenAI 兼容接口转发时尤其常见）会把英文的思考过程当成普通正文输出：
 * 工具调用之间的 "I realize that there's no need to..."、回复开头的 "**Verifying output**\n\nI'll..."。
 * 中文/日文界面下把这类段落折叠成“思考”行，正文只留给用户看的内容。英文界面不处理。
 */

const CJK_PATTERN = /[぀-ヿ㐀-鿿豈-﫿가-힯]/
const NARRATION_MARKER =
  /(^|[\s"'(])(I|I'm|I’m|I'll|I’ll|I've|I’ve|I'd|I’d|Let me|Let's|Let’s|We need|We should|We'll|We’ll|Now I|Next,? I|My plan)\b/
const BOLD_HEADER_ONLY = /^\*\*[^*\n]{3,80}\*\*$/
const BOLD_HEADER_START = /^\*\*[^*\n]{3,80}\*\*/

function hasCjk(text: string): boolean {
  return CJK_PATTERN.test(text)
}

/** 一段是否像模型的英文自言自语（不含中日韩文字、不是代码、有足够英文、带第一人称/计划口吻或粗体小标题） */
export function isLikelyInternalNarration(paragraph: string): boolean {
  const text = paragraph.trim()
  if (!text || hasCjk(text) || text.includes('```')) return false
  const letters = text.match(/[A-Za-z]/g)?.length ?? 0
  if (letters < 30) return false
  return NARRATION_MARKER.test(text) || BOLD_HEADER_START.test(text)
}

function isBoldHeaderOnly(paragraph: string): boolean {
  const text = paragraph.trim()
  return BOLD_HEADER_ONLY.test(text) && !hasCjk(text)
}

/** 拆出开头连续的英文自言自语段落 */
export function splitLeadingNarration(text: string): { narration: string; rest: string } {
  const paragraphs = text.split(/\n\s*\n/)
  let index = 0
  while (index < paragraphs.length) {
    const current = paragraphs[index]
    if (isLikelyInternalNarration(current)) {
      index += 1
      continue
    }
    if (
      isBoldHeaderOnly(current) &&
      index + 1 < paragraphs.length &&
      isLikelyInternalNarration(paragraphs[index + 1])
    ) {
      index += 2
      continue
    }
    break
  }
  return {
    narration: paragraphs.slice(0, index).join('\n\n').trim(),
    rest: paragraphs.slice(index).join('\n\n').trim()
  }
}

function toReasoning(id: string, text: string): OpenCodeReasoningMessagePart {
  return { id, type: 'reasoning', text, status: 'done' }
}

export function foldInternalNarrationParts(parts: OpenCodeMessagePart[], uiLanguage?: string): OpenCodeMessagePart[] {
  if (!uiLanguage || /^en\b/i.test(uiLanguage)) {
    return parts
  }

  return parts.flatMap<OpenCodeMessagePart>((part, index) => {
    if (part.type !== 'text' || part.synthetic) {
      return [part]
    }
    const { narration, rest } = splitLeadingNarration(part.text)
    if (!narration) {
      return [part]
    }
    if (!rest) {
      // 整段都是英文自言自语：只有后面还有工具调用/思考时才折叠（是过程，不是最终答复）；
      // 最后一段全英文可能是用户就要英文回复，保持原样
      const isIntermediate = parts.slice(index + 1).some((next) => next.type === 'tool' || next.type === 'reasoning')
      return isIntermediate ? [toReasoning(`${part.id}-narration`, narration)] : [part]
    }
    if (!hasCjk(rest)) {
      return [part]
    }
    return [toReasoning(`${part.id}-narration`, narration), { ...part, text: rest } satisfies OpenCodeTextMessagePart]
  })
}
