import type {
  PdfPreviewNavigationTarget,
  PdfPreviewSelectionPayload,
  PdfPreviewSelectionRect,
  PdfSemanticBlockRecord
} from '@renderer/components/Preview/pdfPreviewTypes'
import { __REFERENCE_READER_TEST__ } from '@renderer/services/ReferenceReaderService'
import type { ReferenceReaderParagraph } from '@renderer/types/easyidea'

const DEFAULT_NAVIGATION_ALIGN_X = 50
const DEFAULT_NAVIGATION_ALIGN_Y = 28

const TRANSLATION_BUBBLE_EDGE_PADDING_PX = 12
const SEMANTIC_BLOCK_COORDINATE_PRECISION = 4

const MIN_MARKDOWN_SEARCH_TEXT_LENGTH = 8

export type ReferenceMarkdownSourceLocation = {
  sourceInputPath?: string | null
  sourceLine?: number | null
}

export type MarkdownLineSearchIndex = {
  lines: string[]
  normalizedLines: string[]
}

export type PdfSemanticBlockInterpretationRecord = PdfSemanticBlockRecord & {
  anchorId?: string | null
  sourceInputPath?: string | null
  sourceLine?: number | null
}

export type PdfSelectionInterpretationContext = ReferenceMarkdownSourceLocation & {
  anchorId?: string | null
  mergedBounds?: PdfPreviewSelectionRect | null
}

export type TranslationBubbleViewportRect = {
  left: number
  top: number
  width: number
  height: number
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

function getRectIntersectionArea(leftRect: TranslationBubbleViewportRect, rightRect: TranslationBubbleViewportRect) {
  const overlapWidth = Math.max(
    0,
    Math.min(leftRect.left + leftRect.width, rightRect.left + rightRect.width) - Math.max(leftRect.left, rightRect.left)
  )
  const overlapHeight = Math.max(
    0,
    Math.min(leftRect.top + leftRect.height, rightRect.top + rightRect.height) - Math.max(leftRect.top, rightRect.top)
  )

  return overlapWidth * overlapHeight
}

function roundSemanticBlockCoordinate(value: number) {
  if (!Number.isFinite(value)) {
    return 0
  }
  return Number(value.toFixed(SEMANTIC_BLOCK_COORDINATE_PRECISION))
}

function normalizeSemanticBlockRect(rect: PdfPreviewSelectionRect): PdfPreviewSelectionRect {
  return {
    left: roundSemanticBlockCoordinate(rect.left),
    top: roundSemanticBlockCoordinate(rect.top),
    width: roundSemanticBlockCoordinate(rect.width),
    height: roundSemanticBlockCoordinate(rect.height)
  }
}

export function buildMergedSelectionBounds(rects: PdfPreviewSelectionRect[]): PdfPreviewSelectionRect | null {
  if (!Array.isArray(rects) || rects.length === 0) {
    return null
  }

  const left = Math.min(...rects.map((rect) => rect.left))
  const top = Math.min(...rects.map((rect) => rect.top))
  const right = Math.max(...rects.map((rect) => rect.left + rect.width))
  const bottom = Math.max(...rects.map((rect) => rect.top + rect.height))

  return normalizeSemanticBlockRect({
    left,
    top,
    width: Math.max(right - left, 0),
    height: Math.max(bottom - top, 0)
  })
}

function normalizeMarkdownSearchText(value: string) {
  return String(value || '')
    .replace(/\r/g, ' ')
    .replace(/\n+/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`{1,3}[^`]*`{1,3}/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/[|*_~]+/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
    .toLowerCase()
}

function buildMarkdownSearchCandidates(values: Array<string | null | undefined>) {
  const candidates: string[] = []

  values.forEach((value) => {
    const normalized = String(value || '').trim()
    if (!normalized || normalized === '图像块' || normalized === '无可用文本') {
      return
    }

    const variants = [normalized]
    if (normalized.length > 220) {
      variants.push(normalized.slice(0, 220))
    }
    if (normalized.length > 120) {
      variants.push(normalized.slice(0, 120))
    }

    variants.forEach((variant) => {
      const deduped = variant.trim()
      if (deduped && !candidates.includes(deduped)) {
        candidates.push(deduped)
      }
    })
  })

  return candidates
}

export function buildMarkdownLineSearchIndex(markdownText: string): MarkdownLineSearchIndex {
  const lines = String(markdownText || '')
    .replace(/\r/g, '')
    .split('\n')
  return {
    lines,
    normalizedLines: lines.map((line) => normalizeMarkdownSearchText(line))
  }
}

export function findBestMarkdownLine(
  index: MarkdownLineSearchIndex,
  candidates: Array<string | null | undefined>,
  options?: { startLine?: number; endLine?: number }
): number | null {
  if (!index.lines.length) {
    return null
  }

  const startLine = Math.max(1, Math.min(options?.startLine || 1, index.lines.length))
  const endLine = Math.max(startLine, Math.min(options?.endLine || index.lines.length, index.lines.length))
  const rawWindowLines = index.lines.slice(startLine - 1, endLine)
  const windowLines = index.normalizedLines.slice(startLine - 1, endLine)
  if (!windowLines.length || !rawWindowLines.length) {
    return null
  }

  const rawJoinedWindowText = rawWindowLines.join(' ')
  const rawLineOffsets: number[] = []
  let rawCursor = 0
  rawWindowLines.forEach((line, lineIndex) => {
    rawLineOffsets.push(rawCursor)
    rawCursor += line.length
    if (lineIndex < rawWindowLines.length - 1) {
      rawCursor += 1
    }
  })

  const joinedWindowText = windowLines.join(' ')
  const lineOffsets: number[] = []
  let cursor = 0
  windowLines.forEach((line, lineIndex) => {
    lineOffsets.push(cursor)
    cursor += line.length
    if (lineIndex < windowLines.length - 1) {
      cursor += 1
    }
  })

  for (const candidate of buildMarkdownSearchCandidates(candidates)) {
    if (candidate.length >= MIN_MARKDOWN_SEARCH_TEXT_LENGTH) {
      const rawMatchOffset = rawJoinedWindowText.indexOf(candidate)
      if (rawMatchOffset >= 0) {
        let rawMatchedLineOffset = 0
        for (let indexOffset = 0; indexOffset < rawLineOffsets.length; indexOffset += 1) {
          if (rawLineOffsets[indexOffset] > rawMatchOffset) {
            break
          }
          rawMatchedLineOffset = indexOffset
        }

        return startLine + rawMatchedLineOffset
      }
    }

    const normalizedCandidate = normalizeMarkdownSearchText(candidate)
    if (normalizedCandidate.length < MIN_MARKDOWN_SEARCH_TEXT_LENGTH) {
      continue
    }

    const matchOffset = joinedWindowText.indexOf(normalizedCandidate)
    if (matchOffset < 0) {
      continue
    }

    let matchedLineOffset = 0
    for (let indexOffset = 0; indexOffset < lineOffsets.length; indexOffset += 1) {
      if (lineOffsets[indexOffset] > matchOffset) {
        break
      }
      matchedLineOffset = indexOffset
    }

    return startLine + matchedLineOffset
  }

  return null
}

export function resolveSemanticBlockInterpretationContent(
  block: Pick<PdfSemanticBlockInterpretationRecord, 'label' | 'text' | 'markdown' | 'labelDisplayName'>
) {
  const text = String(block.text || '').trim()
  const markdown = String(block.markdown || '').trim()

  if (block.label === 'image') {
    return markdown || text || block.labelDisplayName || ''
  }

  return text || markdown || block.labelDisplayName || ''
}

export function buildSemanticBlockLocatorPayload(block: PdfSemanticBlockInterpretationRecord) {
  return {
    blockId: block.id,
    anchorId: String(block.anchorId || '').trim() || null,
    pageNumber: block.pageNumber,
    label: block.label,
    labelDisplayName: block.labelDisplayName,
    sourceInputPath: String(block.sourceInputPath || '').trim() || null,
    sourceLine: Number.isFinite(block.sourceLine) ? Number(block.sourceLine) : null,
    mergedBounds: buildMergedSelectionBounds(block.rects),
    rects: block.rects.map((rect) => normalizeSemanticBlockRect(rect))
  }
}

export function buildSelectionLocatorPayload(
  payload: PdfPreviewSelectionPayload,
  context?: PdfSelectionInterpretationContext | null
) {
  return {
    anchorId: String(context?.anchorId || '').trim() || null,
    pageNumber: payload.pageNumber,
    sourceInputPath: String(context?.sourceInputPath || '').trim() || null,
    sourceLine: Number.isFinite(context?.sourceLine) ? Number(context?.sourceLine) : null,
    mergedBounds: context?.mergedBounds || buildMergedSelectionBounds(payload.rects),
    rects: payload.rects.map((rect) => normalizeSemanticBlockRect(rect))
  }
}

export function buildSemanticBlockContextExcerpt(block: PdfSemanticBlockInterpretationRecord) {
  const locator = buildSemanticBlockLocatorPayload(block)
  const content = resolveSemanticBlockInterpretationContent(block) || '无可用内容'

  return ['语义块定位：', JSON.stringify(locator), '', '语义块内容：', content].join('\n')
}

export function buildSelectionContextExcerpt(
  payload: PdfPreviewSelectionPayload,
  context?: PdfSelectionInterpretationContext | null
) {
  const locator = buildSelectionLocatorPayload(payload, context)
  const selectedText = String(payload.text || '').trim() || '无可用内容'

  return ['选区定位：', JSON.stringify(locator), '', '选区内容：', selectedText].join('\n')
}

export function getReferenceViewerAssistantDefaultWidth(viewportWidth: number) {
  if (viewportWidth <= 1220) {
    return 300
  }

  if (viewportWidth <= 1440) {
    return 336
  }

  return 372
}

export function resolveTranslationBubbleTargetBlockId(params: {
  pinnedBlockId?: string | null
  hoveredBlockId?: string | null
}) {
  return params.pinnedBlockId || params.hoveredBlockId || null
}

export function clampTranslationBubblePosition(params: {
  left: number
  top: number
  bubbleWidth: number
  bubbleHeight: number
  stageWidth: number
  stageHeight: number
  edgePadding?: number
}) {
  const edgePadding = params.edgePadding ?? TRANSLATION_BUBBLE_EDGE_PADDING_PX
  const maxLeft = Math.max(edgePadding, params.stageWidth - params.bubbleWidth - edgePadding)
  const maxTop = Math.max(edgePadding, params.stageHeight - params.bubbleHeight - edgePadding)

  return {
    left: clamp(params.left, edgePadding, maxLeft),
    top: clamp(params.top, edgePadding, maxTop)
  }
}

export function chooseTranslationBubblePosition(params: {
  anchorRect: TranslationBubbleViewportRect
  bubbleWidth: number
  bubbleHeight: number
  viewportWidth: number
  viewportHeight: number
  gap?: number
  edgePadding?: number
}): { left: number; top: number } {
  const gap = params.gap ?? 14
  const edgePadding = params.edgePadding ?? TRANSLATION_BUBBLE_EDGE_PADDING_PX
  const bubbleWidth = Math.max(params.bubbleWidth, 1)
  const bubbleHeight = Math.max(params.bubbleHeight, 1)
  const viewportWidth = Math.max(params.viewportWidth, bubbleWidth + edgePadding * 2)
  const viewportHeight = Math.max(params.viewportHeight, bubbleHeight + edgePadding * 2)
  const anchor = params.anchorRect
  const anchorRight = anchor.left + anchor.width
  const anchorBottom = anchor.top + anchor.height
  const anchorCenterX = anchor.left + anchor.width / 2
  const anchorCenterY = anchor.top + anchor.height / 2

  const candidates = [
    {
      left: anchorRight + gap,
      top: anchorCenterY - bubbleHeight / 2,
      freeSpace: viewportWidth - edgePadding - anchorRight - gap,
      requiredSpace: bubbleWidth
    },
    {
      left: anchor.left - bubbleWidth - gap,
      top: anchorCenterY - bubbleHeight / 2,
      freeSpace: anchor.left - edgePadding - gap,
      requiredSpace: bubbleWidth
    },
    {
      left: anchorCenterX - bubbleWidth / 2,
      top: anchorBottom + gap,
      freeSpace: viewportHeight - edgePadding - anchorBottom - gap,
      requiredSpace: bubbleHeight
    },
    {
      left: anchorCenterX - bubbleWidth / 2,
      top: anchor.top - bubbleHeight - gap,
      freeSpace: anchor.top - edgePadding - gap,
      requiredSpace: bubbleHeight
    }
  ]

  const scoredCandidates = candidates
    .map((candidate) => {
      const clamped = clampTranslationBubblePosition({
        left: candidate.left,
        top: candidate.top,
        bubbleWidth,
        bubbleHeight,
        stageWidth: viewportWidth,
        stageHeight: viewportHeight,
        edgePadding
      })
      const bubbleRect = {
        left: clamped.left,
        top: clamped.top,
        width: bubbleWidth,
        height: bubbleHeight
      }
      const rawFits =
        candidate.left >= edgePadding &&
        candidate.top >= edgePadding &&
        candidate.left + bubbleWidth <= viewportWidth - edgePadding &&
        candidate.top + bubbleHeight <= viewportHeight - edgePadding
      const primaryFits = candidate.freeSpace >= candidate.requiredSpace
      const clampDistance = Math.hypot(clamped.left - candidate.left, clamped.top - candidate.top)
      const overlapArea = getRectIntersectionArea(bubbleRect, anchor)

      return {
        left: clamped.left,
        top: clamped.top,
        score:
          (rawFits ? 1_000_000 : 0) +
          (primaryFits ? 100_000 : 0) +
          Math.max(candidate.freeSpace, 0) -
          overlapArea * 400 -
          clampDistance * 8
      }
    })
    .sort((left, right) => right.score - left.score)

  return scoredCandidates[0] ?? { left: edgePadding, top: edgePadding }
}

export function resolveTranslationBubbleText(params: {
  translation?: string | null
  pending?: boolean
  readerGenerating?: boolean
}) {
  const translation = String(params.translation || '').trim()
  if (translation) {
    return translation
  }

  return params.readerGenerating || params.pending ? '翻译中…' : '该块暂时没有可用翻译。'
}

function resolveRectCenter(rect?: PdfPreviewSelectionRect | null) {
  if (!rect) {
    return { relativeX: 0.5, relativeY: 0.2 }
  }

  return {
    relativeX: clamp(rect.left + rect.width / 2, 0, 1),
    relativeY: clamp(rect.top + rect.height / 2, 0, 1)
  }
}

export function buildPdfNavigationTarget(params: {
  paragraph?: ReferenceReaderParagraph | null
  clusterRect?: PdfPreviewSelectionRect | null
  behavior?: ScrollBehavior
}): PdfPreviewNavigationTarget | null {
  const paragraph = params.paragraph
  if (!paragraph) {
    return null
  }

  const center = resolveRectCenter(params.clusterRect || paragraph.rects[0])

  return {
    pageNumber: paragraph.pageNumber,
    relativeX: center.relativeX,
    relativeY: center.relativeY,
    alignX: DEFAULT_NAVIGATION_ALIGN_X,
    alignY: DEFAULT_NAVIGATION_ALIGN_Y,
    behavior: params.behavior || 'smooth'
  }
}

export function buildSemanticBlocksInterpretationTask(blocks: PdfSemanticBlockInterpretationRecord[]): {
  userContent: string
  promptContent: string
} | null {
  const normalizedBlocks = blocks.filter(Boolean)
  if (!normalizedBlocks.length) {
    return null
  }

  const userContent =
    normalizedBlocks.length > 1 ? `请解读我选中的 ${normalizedBlocks.length} 个语义块。` : '请解读我选中的语义块。'

  const promptContent = [
    '请基于以下 PDF 语义块做一次 AI 解读。',
    '要求：',
    '1. 用中文概括这些内容在论文中的作用、上下文与关键信息。',
    '2. 若涉及方法、公式、实验或结论，请解释它们的意义，而不是只复述原文。',
    '3. 多个语义块时，先说明它们之间的关系，再总结最值得记住的重点。',
    '4. 这是发送到右侧对话中的回答，不要改写左侧 AI 精读卡片。',
    '5. 若给出了 sourceInputPath/sourceLine，请先读取该 Markdown 行号附近的上下文，再开始解读；不要跳过这一步。',
    '6. 必须优先依据每个语义块的 block.id、anchorId、rects 与 mergedBounds 锁定目标；不要只凭页码或同页上下文猜测成其他图表。若图像内容不足以确认，也要明确说明不确定性。',
    ...normalizedBlocks.map((block, index) => {
      const locator = buildSemanticBlockLocatorPayload(block)
      return [
        `语义块 ${index + 1}（${block.labelDisplayName || '语义块'}，P${block.pageNumber}）:`,
        `定位信息：${JSON.stringify(locator)}`,
        `内容：${resolveSemanticBlockInterpretationContent(block) || '无可用文本'}`
      ].join('\n')
    })
  ].join('\n\n')

  return {
    userContent,
    promptContent
  }
}

export function buildSelectionInterpretationTask(
  payload: PdfPreviewSelectionPayload,
  context?: PdfSelectionInterpretationContext | null
): {
  userContent: string
  promptContent: string
} | null {
  const selectedText = String(payload.text || '').trim()
  if (!selectedText) {
    return null
  }

  const locator = buildSelectionLocatorPayload(payload, context)

  return {
    userContent: '请解读我选中的 PDF 内容。',
    promptContent: [
      '请基于以下 PDF 选中文本做一次 AI 解读。',
      '要求：',
      '1. 用中文解释这段内容的核心含义。',
      '2. 结合论文上下文，说明它在方法、实验、结论或论证中的作用。',
      '3. 若有术语、公式或缩写，请补充必要解释。',
      '4. 这是发送到右侧对话中的回答，不要改写左侧 AI 精读卡片。',
      '5. 若给出了 sourceInputPath/sourceLine，请先读取该 Markdown 行号附近的上下文，再开始解读；不要只凭页码猜测位置。',
      `定位信息：${JSON.stringify(locator)}`,
      `位置：P${payload.pageNumber}`,
      `原文：${selectedText}`
    ].join('\n\n')
  }
}

export function extractStudyMarkdownCandidate(content: string) {
  const normalized = String(content || '').trim()
  if (!normalized) {
    return ''
  }

  const anchorHeadingIndex = normalized.search(/^##\s+\[anchor:/m)
  return anchorHeadingIndex >= 0 ? normalized.slice(anchorHeadingIndex).trim() : normalized
}

export function inspectStudyMarkdownCandidate(markdown: string, paragraphs: ReferenceReaderParagraph[]) {
  const candidate = String(markdown || '').trim()
  if (!candidate) {
    return { valid: false, anchorIds: [] as string[], markdown: '' }
  }

  const sections = __REFERENCE_READER_TEST__.parseReferenceReaderStudyMarkdown({ markdown: candidate, paragraphs })
  const applicableSections = sections.filter(
    (section) =>
      String(section.overviewPlainText || '').trim() &&
      String(section.flowPlainText || '').trim() &&
      Array.isArray(section.keyPoints) &&
      section.keyPoints.length > 0
  )

  return {
    valid: applicableSections.length > 0,
    anchorIds: applicableSections.map((section) => section.anchorId),
    markdown: candidate
  }
}
