export interface PdfAnnotationApplyContext {
  pdfPath: string
  annotationIds: string[]
}

export interface PdfAnnotationApplyPromptAnnotation {
  id: string
  sourceLabel: string
  text: string
  comments: string[]
}

export interface PdfAnnotationApplyResultEntry {
  annotationId: string
  summary: string
  details?: string
}

export interface PdfAnnotationApplyResult {
  changes: PdfAnnotationApplyResultEntry[]
}

export interface PdfAnnotationCommitChange {
  annotationId: string
  summary: string
  details?: string
}

export interface PdfAnnotationApplyPromptOptions {
  itemId?: string | null
  pdfPath?: string | null
  commitToolName?: string
}

const PDF_ANNOTATION_APPLY_RESULT_BLOCK = 'pdf-annotation-apply'
const GENERIC_FENCED_BLOCK_PATTERN = /```(?:[\w-]+)?\s*([\s\S]*?)\s*```/gi

function normalizeText(value: string | null | undefined): string {
  return String(value || '').trim()
}

function toApplyResult(parsed: unknown): PdfAnnotationApplyResult | null {
  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as PdfAnnotationApplyResult).changes)) {
    return null
  }

  return {
    changes: (parsed as PdfAnnotationApplyResult).changes
      .map((entry) => ({
        annotationId: normalizeText(entry?.annotationId),
        summary: normalizeText(entry?.summary),
        details: normalizeText(entry?.details) || undefined
      }))
      .filter((entry) => entry.annotationId && entry.summary)
  }
}

function tryParseApplyResult(raw: string): PdfAnnotationApplyResult | null {
  const candidate = normalizeText(raw)
  if (!candidate) {
    return null
  }

  try {
    return toApplyResult(JSON.parse(candidate))
  } catch {
    return null
  }
}

function parseTrailingInlineJson(normalized: string): PdfAnnotationApplyResult | null {
  const changesKeyIndex = normalized.lastIndexOf('"changes"')
  if (changesKeyIndex < 0) {
    return null
  }

  const openBraceIndex = normalized.lastIndexOf('{', changesKeyIndex)
  const closeBraceIndex = normalized.lastIndexOf('}')
  if (openBraceIndex < 0 || closeBraceIndex <= openBraceIndex) {
    return null
  }

  return tryParseApplyResult(normalized.slice(openBraceIndex, closeBraceIndex + 1))
}

export function buildPdfAnnotationApplyPrompt(
  annotations: PdfAnnotationApplyPromptAnnotation[],
  options?: PdfAnnotationApplyPromptOptions
): string {
  const commitToolName = normalizeText(options?.commitToolName) || 'writing_commit_pdf_annotation_changes'
  const lines = [
    '请基于当前写作模块已注入的内置 Skills 与可用 MCP / 工具链，处理下面这些 PDF 批注。',
    '要求：',
    '1. 优先遵循内置 Skill · LaTeX 写作闭环，先定位正确的写作条目和主 TeX 文件。',
    '2. 使用可用工具直接修改对应的 TeX 文件，不要只停留在口头建议。',
    '3. 逐条处理全部批注；若同一位置有多条批注，要合并考虑。',
    '4. 修改完成后必须重新编译 PDF，并依据编译结果继续修复问题。',
    `5. 在确认本轮修改和编译成功后，必须调用工具 ${commitToolName} 提交批注处理结果，不能只把结果写在自然语言回复里。`,
    '6. 最终自然语言回复中要清楚说明每条批注分别改了什么。',
    '7. 最终自然语言回复里不要输出 changes JSON、代码块或其他机器指令。',
    '',
    '本轮提交工具上下文：',
    `- itemId: ${normalizeText(options?.itemId) || '请先用 writing_get_items 确认后再调用提交工具'}`,
    `- pdfPath: ${normalizeText(options?.pdfPath) || '请传当前批注对应 PDF 的绝对路径'}`,
    `- 提交工具: ${commitToolName}`,
    '',
    '下面是待处理的 PDF 批注：',
    ''
  ]

  annotations.forEach((annotation, index) => {
    lines.push(`### 批注 ${index + 1}`)
    lines.push(`- annotationId: ${annotation.id}`)
    lines.push(`- 来源: ${normalizeText(annotation.sourceLabel) || '未知来源'}`)
    lines.push(`- 选中文本: ${normalizeText(annotation.text) || '（无）'}`)
    lines.push('- 批注要求:')
    if (annotation.comments.length > 0) {
      annotation.comments.forEach((comment, commentIndex) => {
        lines.push(`  ${commentIndex + 1}. ${normalizeText(comment)}`)
      })
    } else {
      lines.push('  1. （无额外批注，请结合上下文处理）')
    }
    lines.push('')
  })

  return lines.join('\n').trim()
}

export function parsePdfAnnotationApplyResult(text: string | null | undefined): PdfAnnotationApplyResult | null {
  const normalized = String(text || '')
  if (!normalized.trim()) {
    return null
  }

  const customBlockPattern = new RegExp('```' + PDF_ANNOTATION_APPLY_RESULT_BLOCK + '\\s*([\\s\\S]*?)\\s*```', 'i')
  const customMatch = normalized.match(customBlockPattern)
  if (customMatch?.[1]) {
    const parsed = tryParseApplyResult(customMatch[1])
    if (parsed) {
      return parsed
    }
  }

  const genericBlocks = Array.from(normalized.matchAll(GENERIC_FENCED_BLOCK_PATTERN))
  for (let index = genericBlocks.length - 1; index >= 0; index -= 1) {
    const parsed = tryParseApplyResult(genericBlocks[index]?.[1] || '')
    if (parsed) {
      return parsed
    }
  }

  return parseTrailingInlineJson(normalized)
}

export function stripPdfAnnotationApplyResult(text: string | null | undefined): string {
  const normalized = String(text || '')
  if (!normalized.trim()) {
    return ''
  }

  const customBlockPattern = new RegExp(
    '\\n?```' + PDF_ANNOTATION_APPLY_RESULT_BLOCK + '\\s*[\\s\\S]*?\\s*```\\s*$',
    'i'
  )
  const strippedCustom = normalized.replace(customBlockPattern, '').trim()
  if (strippedCustom !== normalized.trim()) {
    return strippedCustom
  }

  const genericBlocks = Array.from(normalized.matchAll(GENERIC_FENCED_BLOCK_PATTERN))
  for (let index = genericBlocks.length - 1; index >= 0; index -= 1) {
    const block = genericBlocks[index]
    const matchedText = block?.[0] || ''
    const body = block?.[1] || ''
    if (!matchedText || !tryParseApplyResult(body)) {
      continue
    }
    const blockIndex = normalized.lastIndexOf(matchedText)
    if (blockIndex >= 0) {
      return `${normalized.slice(0, blockIndex)}${normalized.slice(blockIndex + matchedText.length)}`.trim()
    }
  }

  const changesKeyIndex = normalized.lastIndexOf('"changes"')
  if (changesKeyIndex < 0) {
    return normalized.trim()
  }

  const openBraceIndex = normalized.lastIndexOf('{', changesKeyIndex)
  const closeBraceIndex = normalized.lastIndexOf('}')
  if (openBraceIndex < 0 || closeBraceIndex <= openBraceIndex) {
    return normalized.trim()
  }

  const candidate = normalized.slice(openBraceIndex, closeBraceIndex + 1)
  if (!tryParseApplyResult(candidate)) {
    return normalized.trim()
  }

  return `${normalized.slice(0, openBraceIndex)}${normalized.slice(closeBraceIndex + 1)}`.trim()
}
