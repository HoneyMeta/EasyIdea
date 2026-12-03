import type { PdfPreviewSelectionRect, PdfPreviewSentenceHighlight, PdfSemanticBlockRecord } from './pdfPreviewTypes'

function resolveRectBounds(block: PdfSemanticBlockRecord, pageWidth: number, pageHeight: number) {
  return block.rects.map((rect) => ({
    left: rect.left * pageWidth,
    top: rect.top * pageHeight,
    right: (rect.left + rect.width) * pageWidth,
    bottom: (rect.top + rect.height) * pageHeight,
    area: rect.width * pageWidth * rect.height * pageHeight
  }))
}

export function findSemanticBlockAtPosition(params: {
  blocks: PdfSemanticBlockRecord[]
  x: number
  y: number
  pageWidth: number
  pageHeight: number
}): PdfSemanticBlockRecord | null {
  const { blocks, x, y, pageWidth, pageHeight } = params
  const matches = blocks
    .map((block) => {
      const matchedRect = resolveRectBounds(block, pageWidth, pageHeight).find(
        (rect) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
      )

      if (!matchedRect) {
        return null
      }

      return {
        block,
        area: matchedRect.area
      }
    })
    .filter(Boolean)
    .sort((left, right) => {
      if (!left || !right) {
        return 0
      }

      if (left.area !== right.area) {
        return left.area - right.area
      }

      const leftOrder = left.block.order ?? Number.MAX_SAFE_INTEGER
      const rightOrder = right.block.order ?? Number.MAX_SAFE_INTEGER
      if (leftOrder !== rightOrder) {
        return leftOrder - rightOrder
      }

      return left.block.id.localeCompare(right.block.id)
    })

  return matches[0]?.block ?? null
}

export interface TextSentenceRange {
  text: string
  start: number
  end: number
}

const SENTENCE_CLOSING_PUNCTUATION_PATTERN = /["'”’)\]}】]/u
const TWO_COLUMN_RECT_WIDTH_THRESHOLD = 0.66
const TWO_COLUMN_RECT_HEIGHT_THRESHOLD = 0.06
/** 无页面证据时，只有覆盖大半页高的特宽块才按"合并双栏"处理（单栏长段落通常到不了这个高度） */
const TWO_COLUMN_RECT_FALLBACK_HEIGHT_THRESHOLD = 0.35
const TWO_COLUMN_GUTTER_MIN = 0.018
const TWO_COLUMN_GUTTER_MAX = 0.045
const FLOW_REGION_MIN_CAPACITY = 0.000001

/**
 * 页面级栏式检测：同页其他块里，左右两个横向带各聚集了足够多的窄块 → 双栏页。
 * 证据不足（窄块太少，如整页都被合并成宽块）返回 null 交由兜底阈值判断。
 * 单栏文献的宽段落此前会被无条件按双栏劈开，导致悬浮翻译句子高亮框错位、只盖住半行。
 */
export function detectTwoColumnPageLayout(
  pageBlocks: PdfSemanticBlockRecord[] | undefined,
  excludeBlockId?: string
): boolean | null {
  if (!pageBlocks?.length) {
    return null
  }

  const narrowRects = pageBlocks
    .filter((block) => block.id !== excludeBlockId)
    .flatMap((block) => block.rects)
    .map((rect) => normalizeHighlightRect(rect))
    .filter((rect) => rect.width >= 0.12 && rect.width <= 0.6 && rect.height > 0.005)

  if (narrowRects.length < 4) {
    return null
  }

  const leftBand = narrowRects.filter((rect) => rect.left + rect.width / 2 < 0.45).length
  const rightBand = narrowRects.filter((rect) => rect.left + rect.width / 2 > 0.55).length
  if (leftBand >= 2 && rightBand >= 2) {
    return true
  }
  return false
}

function normalizeSentenceText(value: string) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

function roundRectCoordinate(value: number) {
  if (!Number.isFinite(value)) {
    return 0
  }
  return Number(value.toFixed(4))
}

function normalizeHighlightRect(rect: PdfPreviewSelectionRect): PdfPreviewSelectionRect {
  const left = clamp(rect.left, 0, 1)
  const top = clamp(rect.top, 0, 1)
  const width = clamp(rect.width, 0, 1 - left)
  const height = clamp(rect.height, 0, 1 - top)

  return {
    left: roundRectCoordinate(left),
    top: roundRectCoordinate(top),
    width: roundRectCoordinate(width),
    height: roundRectCoordinate(height)
  }
}

function getRectBounds(rects: PdfPreviewSelectionRect[]): PdfPreviewSelectionRect | null {
  const usableRects = rects.filter((rect) => rect.width > 0 && rect.height > 0)
  if (!usableRects.length) {
    return null
  }

  const left = Math.min(...usableRects.map((rect) => rect.left))
  const top = Math.min(...usableRects.map((rect) => rect.top))
  const right = Math.max(...usableRects.map((rect) => rect.left + rect.width))
  const bottom = Math.max(...usableRects.map((rect) => rect.top + rect.height))

  return normalizeHighlightRect({
    left,
    top,
    width: Math.max(right - left, 0.0001),
    height: Math.max(bottom - top, 0.0001)
  })
}

interface SemanticHighlightFlowRegion extends PdfPreviewSelectionRect {
  capacity: number
  originalIndex: number
}

function splitWideRectIntoFlowRegions(
  rect: PdfPreviewSelectionRect,
  originalIndex: number,
  twoColumnPage: boolean | null
): SemanticHighlightFlowRegion[] {
  const normalizedRect = normalizeHighlightRect(rect)
  // 单栏页绝不拆栏；双栏页沿用原阈值；无页面证据时只对覆盖大半页高的特宽块拆栏
  const shouldSplitIntoColumns =
    twoColumnPage !== false &&
    normalizedRect.width >= TWO_COLUMN_RECT_WIDTH_THRESHOLD &&
    normalizedRect.height >=
      (twoColumnPage === true ? TWO_COLUMN_RECT_HEIGHT_THRESHOLD : TWO_COLUMN_RECT_FALLBACK_HEIGHT_THRESHOLD)

  if (!shouldSplitIntoColumns) {
    return [
      {
        ...normalizedRect,
        capacity: Math.max(normalizedRect.width * normalizedRect.height, FLOW_REGION_MIN_CAPACITY),
        originalIndex
      }
    ]
  }

  const gutter = clamp(
    normalizedRect.width * 0.045,
    TWO_COLUMN_GUTTER_MIN,
    Math.min(TWO_COLUMN_GUTTER_MAX, normalizedRect.width / 5)
  )
  const columnWidth = Math.max((normalizedRect.width - gutter) / 2, FLOW_REGION_MIN_CAPACITY)
  const leftColumn = normalizeHighlightRect({
    left: normalizedRect.left,
    top: normalizedRect.top,
    width: columnWidth,
    height: normalizedRect.height
  })
  const rightColumn = normalizeHighlightRect({
    left: normalizedRect.left + columnWidth + gutter,
    top: normalizedRect.top,
    width: columnWidth,
    height: normalizedRect.height
  })

  return [leftColumn, rightColumn].map((column) => ({
    ...column,
    capacity: Math.max(column.width * column.height, FLOW_REGION_MIN_CAPACITY),
    originalIndex
  }))
}

function buildSemanticHighlightFlowRegions(
  rects: PdfPreviewSelectionRect[],
  twoColumnPage: boolean | null
): SemanticHighlightFlowRegion[] {
  const bounds = getRectBounds(rects)
  const usableRects = rects
    .map((rect, originalIndex) => ({
      rect: normalizeHighlightRect(rect),
      originalIndex
    }))
    .filter(({ rect }) => rect.width > 0 && rect.height > 0)

  if (!usableRects.length) {
    return []
  }

  const shouldUseColumnReadingOrder =
    twoColumnPage !== false &&
    Boolean(bounds && bounds.width >= TWO_COLUMN_RECT_WIDTH_THRESHOLD) &&
    usableRects.length > 1
  const boundsCenter = bounds ? bounds.left + bounds.width / 2 : 0.5
  const sortedRects = [...usableRects].sort((left, right) => {
    if (shouldUseColumnReadingOrder) {
      const leftColumn = left.rect.left + left.rect.width / 2 < boundsCenter ? 0 : 1
      const rightColumn = right.rect.left + right.rect.width / 2 < boundsCenter ? 0 : 1
      if (leftColumn !== rightColumn) {
        return leftColumn - rightColumn
      }
    }

    if (left.rect.top !== right.rect.top) {
      return left.rect.top - right.rect.top
    }

    if (left.rect.left !== right.rect.left) {
      return left.rect.left - right.rect.left
    }

    return left.originalIndex - right.originalIndex
  })

  return sortedRects.flatMap(({ rect, originalIndex }) =>
    splitWideRectIntoFlowRegions(rect, originalIndex, twoColumnPage)
  )
}

export function splitTextIntoSentenceRanges(value: string): TextSentenceRange[] {
  const normalized = normalizeSentenceText(value)
  if (!normalized) {
    return []
  }

  const ranges: TextSentenceRange[] = []
  let sentenceStart = 0

  for (let index = 0; index < normalized.length; index += 1) {
    const character = normalized[index]
    if (character !== '。' && character !== '.') {
      continue
    }

    let sentenceEnd = index + 1
    while (sentenceEnd < normalized.length && SENTENCE_CLOSING_PUNCTUATION_PATTERN.test(normalized[sentenceEnd])) {
      sentenceEnd += 1
    }

    if (character === '.' && sentenceEnd < normalized.length && !/\s/u.test(normalized[sentenceEnd])) {
      continue
    }

    const text = normalized.slice(sentenceStart, sentenceEnd).trim()
    if (text) {
      ranges.push({
        text,
        start: sentenceStart,
        end: sentenceEnd
      })
    }
    sentenceStart = sentenceEnd
    while (sentenceStart < normalized.length && /\s/u.test(normalized[sentenceStart])) {
      sentenceStart += 1
    }
    index = sentenceStart - 1
  }

  const tail = normalized.slice(sentenceStart).trim()
  if (tail) {
    ranges.push({
      text: tail,
      start: sentenceStart,
      end: normalized.length
    })
  }

  return ranges
}

function resolveSourceSentenceIndex(params: {
  hoverSentenceIndex: number
  translationSentenceCount?: number
  sourceSentenceCount: number
}) {
  const sourceSentenceCount = Math.max(params.sourceSentenceCount, 1)
  const hoverSentenceIndex = Math.max(0, params.hoverSentenceIndex)
  const translationSentenceCount = Math.max(params.translationSentenceCount || sourceSentenceCount, 1)

  if (translationSentenceCount > 1 && translationSentenceCount !== sourceSentenceCount) {
    return clamp(
      Math.round((hoverSentenceIndex / Math.max(translationSentenceCount - 1, 1)) * (sourceSentenceCount - 1)),
      0,
      sourceSentenceCount - 1
    )
  }

  return clamp(hoverSentenceIndex, 0, sourceSentenceCount - 1)
}

function buildSlicedHighlightRects(params: {
  rects: PdfPreviewSelectionRect[]
  startRatio: number
  endRatio: number
  sentenceIndex: number
  sentenceCount: number
  twoColumnPage: boolean | null
}): PdfPreviewSelectionRect[] {
  const regions = buildSemanticHighlightFlowRegions(params.rects, params.twoColumnPage)
  if (!regions.length) {
    return []
  }

  const sentenceCount = Math.max(params.sentenceCount, 1)
  const minSliceRatio = clamp(1 / (sentenceCount * 1.35), 0.08, 0.32)
  const fallbackStartRatio = params.sentenceIndex / sentenceCount
  const fallbackEndRatio = (params.sentenceIndex + 1) / sentenceCount

  let startRatio = Number.isFinite(params.startRatio) ? params.startRatio : fallbackStartRatio
  let endRatio = Number.isFinite(params.endRatio) ? params.endRatio : fallbackEndRatio
  startRatio = clamp(startRatio, 0, 1)
  endRatio = clamp(Math.max(endRatio, startRatio), 0, 1)

  if (endRatio - startRatio < minSliceRatio) {
    const center = clamp((startRatio + endRatio) / 2 || (fallbackStartRatio + fallbackEndRatio) / 2, 0, 1)
    startRatio = clamp(center - minSliceRatio / 2, 0, 1)
    endRatio = clamp(startRatio + minSliceRatio, 0, 1)
    startRatio = clamp(endRatio - minSliceRatio, 0, 1)
  }

  const totalCapacity = regions.reduce((total, region) => total + region.capacity, 0)
  if (totalCapacity <= 0) {
    return []
  }

  const startCapacity = startRatio * totalCapacity
  const endCapacity = Math.max(endRatio * totalCapacity, startCapacity + totalCapacity * 0.002)
  const rects: PdfPreviewSelectionRect[] = []
  let consumedCapacity = 0

  for (const region of regions) {
    const regionStart = consumedCapacity
    const regionEnd = regionStart + region.capacity
    consumedCapacity = regionEnd

    const overlapStart = Math.max(startCapacity, regionStart)
    const overlapEnd = Math.min(endCapacity, regionEnd)
    if (overlapEnd <= overlapStart) {
      continue
    }

    let localStartRatio = (overlapStart - regionStart) / region.capacity
    let localEndRatio = (overlapEnd - regionStart) / region.capacity
    const minRegionSliceRatio = clamp(minSliceRatio / Math.max(regions.length, 1), 0.025, 0.16)
    if (localEndRatio - localStartRatio < minRegionSliceRatio) {
      const center = clamp((localStartRatio + localEndRatio) / 2, 0, 1)
      localStartRatio = clamp(center - minRegionSliceRatio / 2, 0, 1)
      localEndRatio = clamp(localStartRatio + minRegionSliceRatio, 0, 1)
      localStartRatio = clamp(localEndRatio - minRegionSliceRatio, 0, 1)
    }

    rects.push(
      normalizeHighlightRect({
        left: region.left,
        top: region.top + region.height * localStartRatio,
        width: region.width,
        height: Math.max(region.height * (localEndRatio - localStartRatio), 0.0001)
      })
    )
  }

  return rects.length > 0 ? rects : [normalizeHighlightRect(regions[0])]
}

export function buildApproximateSemanticSentenceHighlight(params: {
  block: PdfSemanticBlockRecord
  hoverSentenceIndex: number
  translationSentenceCount?: number
  /** 同页全部语义块：用于检测页面是否双栏，决定宽块要不要按双栏流拆分句子高亮 */
  pageBlocks?: PdfSemanticBlockRecord[]
}): PdfPreviewSentenceHighlight | null {
  const blockText = normalizeSentenceText(params.block.text || params.block.markdown)
  if (!blockText || !params.block.rects.length) {
    return null
  }

  const sourceSentences = splitTextIntoSentenceRanges(blockText)
  if (!sourceSentences.length) {
    return null
  }

  const sentenceIndex = resolveSourceSentenceIndex({
    hoverSentenceIndex: params.hoverSentenceIndex,
    translationSentenceCount: params.translationSentenceCount,
    sourceSentenceCount: sourceSentences.length
  })
  const sentence = sourceSentences[sentenceIndex]
  if (!sentence) {
    return null
  }

  const rects = buildSlicedHighlightRects({
    rects: params.block.rects,
    startRatio: sentence.start / Math.max(blockText.length, 1),
    endRatio: sentence.end / Math.max(blockText.length, 1),
    sentenceIndex,
    sentenceCount: sourceSentences.length,
    twoColumnPage: detectTwoColumnPageLayout(
      params.pageBlocks?.filter((candidate) => candidate.pageNumber === params.block.pageNumber),
      params.block.id
    )
  })

  if (!rects.length) {
    return null
  }

  return {
    blockId: params.block.id,
    pageNumber: params.block.pageNumber,
    sentenceIndex,
    text: sentence.text,
    rects
  }
}
