import { loggerService } from '@logger'
import type { PdfPreviewSelectionRect, PdfSemanticBlockRecord } from '@renderer/components/Preview/pdfPreviewTypes'
import { db } from '@renderer/databases'
import type {
  Project,
  Reference,
  ReferenceReaderArtifacts,
  ReferenceReaderArtifactStatus,
  ReferenceReaderContextRef,
  ReferenceReaderJobState,
  ReferenceReaderOutlineNode,
  ReferenceReaderOverlayCluster,
  ReferenceReaderParagraph,
  ReferenceReaderSectionSummary,
  ReferenceReaderStudySection
} from '@renderer/types/easyidea'
import { jsonrepair } from 'jsonrepair'
import { v4 as uuid } from 'uuid'

import { toFileRenderUri } from './AssetReferenceService'
import EasyIdeaAiService from './EasyIdeaAiService'
import { loadPaddleSemanticBlocks } from './PaddleOcrOfficialService'
import { buildReferenceReaderSectionPromptRules } from './referenceReaderPrompts'
import {
  chunkTranslationBlocks,
  isReaderTranslationModelMissingError,
  requestReaderBlockTranslations
} from './referenceReaderTranslation'

const logger = loggerService.withContext('ReferenceReaderService')

export const REFERENCE_READER_VERSION = 4
const REFERENCE_READER_FILE = 'reader-artifacts.json'
const REFERENCE_READER_STUDY_FILE = 'study.md'
const SECTION_WINDOW_PADDING = 2
const MAX_STUDY_SECTION_RETRIES = 3

const TEXTUAL_BLOCK_LABELS = new Set([
  'doc_title',
  'paragraph_title',
  'abstract',
  'text',
  'list',
  'reference',
  'table_caption',
  'formula_caption'
])

const NON_MERGEABLE_LABELS = new Set(['doc_title', 'paragraph_title'])

const TITLE_LABELS = new Set(['doc_title', 'paragraph_title'])
const TRANSLATABLE_LABELS = new Set(['doc_title', 'paragraph_title', 'abstract', 'text', 'list'])
type ReaderJobStage = NonNullable<Reference['readerJobStage']>
type ReaderPersistMeta = {
  readerState?: Reference['readerState']
  readerJobState?: ReferenceReaderJobState
  readerJobStage?: ReaderJobStage
  readerProgress?: number
  readerError?: string
  readerJobId?: string
  readerGeneratedAt?: string
  readerUpdatedAt?: string
}

type ReaderJobRegistryItem = {
  jobId: string
  sourceHash: string
  promise: Promise<ReferenceReaderArtifacts>
}

type ReaderTranslationEntry = {
  anchorId: string
  translation: string
}

type ReaderAbortSignalRef = { aborted: boolean; controller?: AbortController }

type ReaderBlockTranslationEntry = {
  blockId: string
  translation: string
}

type ReaderJobStartResult = {
  jobId: string
  started: boolean
  state: ReferenceReaderJobState
  completion: Promise<ReferenceReaderArtifacts> | null
}

const readerWriteLocks = new Map<string, Promise<unknown>>()
const readerStudyMarkdownWrites = new Set<string>()
const readerJobs = new Map<string, ReaderJobRegistryItem>()

export interface ReferenceReaderGenerationProgress {
  stage: 'idle' | 'preprocess' | 'study' | 'outline' | 'summaries' | 'translations' | 'persist' | 'finalize'
  message: string
  progress: number
}

export interface ReferenceReaderJobCallbacks {
  onStreamingText?: (text: string) => void
  onMessageUpdate?: (text: string) => void
  onStageUpdate?: (text: string) => void
  onFinalText?: (text: string) => void
  onError?: (error: string) => void
  abortSignal?: ReaderAbortSignalRef
}

function emitReaderStageUpdate(callbacks: ReferenceReaderJobCallbacks | undefined, message: string) {
  if (!callbacks) {
    return
  }
  if (callbacks.onStageUpdate) {
    callbacks.onStageUpdate(message)
    return
  }
  callbacks.onMessageUpdate?.(message)
}

function getEffectiveMarkdownPath(reference: Reference): string {
  return String(reference.parsedMarkdownPath || reference.parsedTextPath || reference.mineruMarkdownPath || '').trim()
}

function getPathSeparator(filePath: string): string {
  return filePath.includes('\\') ? '\\' : '/'
}

function trimTrailingSlash(value: string): string {
  return value.replace(/[\\/]+$/, '')
}

function joinPath(basePath: string, ...segments: string[]): string {
  const separator = getPathSeparator(basePath)
  const normalizedBase = trimTrailingSlash(basePath)
  const normalizedSegments = segments
    .map((segment) =>
      String(segment || '')
        .replace(/[\\/]+/g, separator)
        .replace(/^[/\\]+|[/\\]+$/g, '')
    )
    .filter(Boolean)

  if (!normalizedSegments.length) {
    return normalizedBase
  }

  return `${normalizedBase}${separator}${normalizedSegments.join(separator)}`
}

function normalizeWhitespace(text: string): string {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
}

function truncateText(text: string, maxLength = 180): string {
  const normalized = normalizeWhitespace(text)
  if (normalized.length <= maxLength) {
    return normalized
  }
  return `${normalized.slice(0, maxLength - 3)}...`
}

function hashText(text: string): string {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return Math.abs(hash >>> 0).toString(36)
}

function stripMarkdownCodeFence(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```$/, '')
    .trim()
}

function parseJsonResponse<T>(raw: string): T | null {
  const cleaned = stripMarkdownCodeFence(raw)
  if (!cleaned) {
    return null
  }

  try {
    return JSON.parse(cleaned) as T
  } catch {
    try {
      return JSON.parse(jsonrepair(cleaned)) as T
    } catch {
      return null
    }
  }
}

function clampStatus(status?: ReferenceReaderArtifactStatus): ReferenceReaderArtifactStatus {
  return status || 'idle'
}

function computeRectBounds(rects: PdfPreviewSelectionRect[]): PdfPreviewSelectionRect | null {
  if (!rects.length) {
    return null
  }

  const left = Math.min(...rects.map((rect) => rect.left))
  const top = Math.min(...rects.map((rect) => rect.top))
  const right = Math.max(...rects.map((rect) => rect.left + rect.width))
  const bottom = Math.max(...rects.map((rect) => rect.top + rect.height))

  return {
    left,
    top,
    width: Math.max(right - left, 0.0001),
    height: Math.max(bottom - top, 0.0001)
  }
}

function inferParagraphSide(rects: PdfPreviewSelectionRect[], fallbackIndex: number): 'left' | 'right' {
  if (!rects.length) {
    return fallbackIndex % 2 === 0 ? 'left' : 'right'
  }
  const center = rects.reduce((sum, rect) => sum + rect.left + rect.width / 2, 0) / rects.length
  return center <= 0.52 ? 'left' : 'right'
}

function isPureNumbering(value: string): boolean {
  return /^\(?\d+(?:\.\d+)*\)?$/.test(String(value || '').trim())
}

function isFigureLikeTitle(value: string): boolean {
  const normalized = normalizeWhitespace(value).toLowerCase()
  if (!normalized) return true
  return /^(figure|fig\.?|table|algorithm|equation|eq\.?|appendix|reference|references)\b/.test(normalized)
}

function isReaderBackMatterTitle(value?: string | null): boolean {
  const normalized = normalizeWhitespace(String(value || '')).toLowerCase()
  if (!normalized) return false
  return /^(acknowledg(e)?ments?|data availability|availability of data|author contributions?|credit authorship|funding|conflicts? of interest|competing interests?|declaration(s)?|ethics|ethical approval|supplementary materials?|supplemental materials?|appendi(x|ces)|reference(s)?|bibliography)\b/.test(
    normalized
  )
}

function isMeaningfulSectionTitle(value?: string | null): boolean {
  const normalized = normalizeWhitespace(String(value || ''))
  if (!normalized) return false
  if (isPureNumbering(normalized)) return false
  if (/^[\d.()\-\s]+$/.test(normalized)) return false
  if (isFigureLikeTitle(normalized)) return false
  if (isReaderBackMatterTitle(normalized)) return false
  if (normalized.length <= 2) return false
  return true
}

function getDirectoryPath(filePath: string): string {
  const normalized = String(filePath || '').trim()
  if (!normalized) {
    return ''
  }
  const separator = getPathSeparator(normalized)
  const index = normalized.lastIndexOf(separator)
  return index > 0 ? normalized.slice(0, index) : ''
}

function resolveReferenceImageUri(reference: Reference, originalValue: string): string {
  const rawValue = String(originalValue || '').trim()
  if (!rawValue) {
    return ''
  }
  if (/^(?:[a-z]+:|\/)/i.test(rawValue) || rawValue.startsWith('data:')) {
    return rawValue
  }

  const markdownPath = getEffectiveMarkdownPath(reference)
  const markdownDir = getDirectoryPath(markdownPath)
  if (markdownDir) {
    return toFileRenderUri(joinPath(markdownDir, rawValue))
  }

  const imagesDir = String(reference.imagesDir || '').trim()
  if (imagesDir) {
    return toFileRenderUri(joinPath(imagesDir, rawValue.replace(/^\.?(?:[\\/])?imgs[\\/]/i, '')))
  }

  return rawValue
}

function normalizeReferenceStudyMarkdownAssetUris(reference: Reference, markdown: string): string {
  const normalized = String(markdown || '')
  if (!normalized) {
    return ''
  }

  return normalized
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_match, alt, src) => {
      const resolved = resolveReferenceImageUri(reference, src)
      return resolved ? `![${alt}](${resolved})` : ''
    })
    .replace(/<img\b([^>]*?)\ssrc=["']([^"']+)["']([^>]*)>/gi, (_match, before, src, after) => {
      const resolved = resolveReferenceImageUri(reference, src)
      return resolved ? `<img${before} src="${resolved}"${after}>` : ''
    })
}

function isMeaningfulSummary(value?: string | null, title?: string | null): boolean {
  const normalized = normalizeWhitespace(String(value || ''))
  if (!normalized) return false
  if (normalized.length < 8) return false
  if (isPureNumbering(normalized)) return false
  if (title && normalizeWhitespace(title).toLowerCase() === normalized.toLowerCase()) return false
  if (!/[\u4e00-\u9fff]/.test(normalized) && /[A-Za-z]/.test(normalized) && normalized.length < 120) {
    return false
  }
  return true
}

function flattenOutlineTree(nodes: ReferenceReaderOutlineNode[]): ReferenceReaderOutlineNode[] {
  return nodes.flatMap((node) => [node, ...(node.children ? flattenOutlineTree(node.children) : [])])
}

function walkOutlineTree(
  nodes: ReferenceReaderOutlineNode[],
  mapNode: (node: ReferenceReaderOutlineNode) => ReferenceReaderOutlineNode
): ReferenceReaderOutlineNode[] {
  return nodes.map((node) => {
    const mapped = mapNode(node)
    return {
      ...mapped,
      children: node.children?.length ? walkOutlineTree(node.children, mapNode) : undefined
    }
  })
}

function buildOutlineTree(
  nodes: Array<Pick<ReferenceReaderOutlineNode, 'title' | 'anchorId' | 'pageNumber' | 'level'>>
): ReferenceReaderOutlineNode[] {
  const roots: ReferenceReaderOutlineNode[] = []
  const stack: ReferenceReaderOutlineNode[] = []

  for (const item of nodes) {
    const node: ReferenceReaderOutlineNode = {
      id: `${item.anchorId}:${hashText(`${item.level}:${item.title}`)}`,
      title: item.title,
      anchorId: item.anchorId,
      pageNumber: item.pageNumber,
      level: Math.max(1, Math.min(4, item.level))
    }

    while (stack.length > 0 && stack[stack.length - 1].level >= node.level) {
      stack.pop()
    }

    const parent = stack[stack.length - 1]
    if (parent) {
      parent.children = [...(parent.children || []), node]
    } else {
      roots.push(node)
    }

    stack.push(node)
  }

  return roots
}

function normalizeOutlineNodes(nodes: ReferenceReaderOutlineNode[]): ReferenceReaderOutlineNode[] {
  return nodes.map((node) => ({
    ...node,
    level: Math.max(1, Math.min(4, Math.trunc(node.level || 1))),
    summary: String(node.summary || '').trim() || undefined,
    summarySource: node.summarySource || undefined,
    updatedAt: node.updatedAt || undefined,
    children: node.children?.length ? normalizeOutlineNodes(node.children) : undefined
  }))
}

function normalizeOutlineTitle(value: string, fallback?: string): string {
  const normalizedValue = normalizeWhitespace(String(value || ''))
  const normalizedFallback = normalizeWhitespace(String(fallback || ''))
  const withoutMarkdown = normalizedValue
    .replace(/^#+\s*/, '')
    .replace(/^[-*?]+\s*/, '')
    .trim()
  const withoutNumbering = withoutMarkdown.replace(/^\(?\d+(?:\.\d+)*(?:[.)]|\))?\s*/, '').trim()
  let nextTitle = withoutNumbering || withoutMarkdown || normalizedFallback

  if (!nextTitle || isPureNumbering(nextTitle) || isFigureLikeTitle(nextTitle)) {
    nextTitle = normalizedFallback || withoutMarkdown || withoutNumbering
  }

  if (!nextTitle) {
    nextTitle = normalizedValue || normalizedFallback || '未命名章节'
  }

  return truncateText(nextTitle, 80)
}

function deriveOutlineLevel(text: string, label: string): number {
  if (label === 'doc_title') {
    return 1
  }

  const normalized = normalizeWhitespace(text)
  const numbering = normalized.match(/^(\d+(?:\.\d+)*)\b/)
  if (numbering?.[1]) {
    return Math.max(1, Math.min(4, numbering[1].split('.').length + 1))
  }

  if (label === 'paragraph_title') {
    return 2
  }

  return 3
}

function shouldKeepBlock(block: PdfSemanticBlockRecord): boolean {
  const label = String(block.label || '').trim()
  if (!TEXTUAL_BLOCK_LABELS.has(label)) {
    return false
  }

  if (label === 'reference') {
    return false
  }

  if (!Array.isArray(block.rects)) {
    return false
  }

  const text = normalizeWhitespace(block.text || block.markdown)
  if (!text) {
    return false
  }

  if (label === 'paragraph_title' && !isMeaningfulSectionTitle(normalizeOutlineTitle(text, text))) {
    return false
  }

  return true
}

function averageTop(rects: PdfPreviewSelectionRect[]): number {
  if (!rects.length) {
    return 0
  }
  return rects.reduce((sum, rect) => sum + rect.top, 0) / rects.length
}

function averageHeight(rects: PdfPreviewSelectionRect[]): number {
  if (!rects.length) {
    return 0
  }
  return rects.reduce((sum, rect) => sum + rect.height, 0) / rects.length
}

function joinParagraphText(previousText: string, nextText: string): string {
  const left = String(previousText || '').trimEnd()
  const right = String(nextText || '').trimStart()

  if (!left) return right
  if (!right) return left
  if (left.endsWith('-')) return `${left.slice(0, -1)}${right}`
  if (/[（([“"'‘]$/.test(left)) return `${left}${right}`
  if (/^[，。！？；：、,.!?;:）)\]”"'’]/.test(right)) return `${left}${right}`
  if (/[\u4e00-\u9fff]$/.test(left) && /^[\u4e00-\u9fff]/.test(right)) return `${left}${right}`
  return `${left} ${right}`.replace(/\s+/g, ' ').trim()
}

function shouldMergeParagraph(previous: ReferenceReaderParagraph, next: ReferenceReaderParagraph): boolean {
  if (previous.pageNumber !== next.pageNumber) {
    return false
  }

  if (NON_MERGEABLE_LABELS.has(previous.label) || NON_MERGEABLE_LABELS.has(next.label)) {
    return false
  }

  if (previous.side !== next.side) {
    return false
  }

  const previousBounds = computeRectBounds(previous.rects)
  const nextBounds = computeRectBounds(next.rects)
  if (!previousBounds || !nextBounds) {
    return false
  }

  const horizontalGap = Math.abs(previousBounds.left - nextBounds.left)
  const verticalGap = nextBounds.top - (previousBounds.top + previousBounds.height)
  const overlapWidth =
    Math.min(previousBounds.left + previousBounds.width, nextBounds.left + nextBounds.width) -
    Math.max(previousBounds.left, nextBounds.left)
  const heightBase = Math.max(averageHeight(previous.rects), averageHeight(next.rects), 0.01)

  if (horizontalGap > 0.12 && overlapWidth <= 0.01) {
    return false
  }

  if (verticalGap > heightBase * 1.8) {
    return false
  }

  const previousText = normalizeWhitespace(previous.text)
  const nextText = normalizeWhitespace(next.text)
  if (!previousText || !nextText) {
    return false
  }

  if (/^[-*?]/.test(nextText)) {
    return false
  }

  if (isMeaningfulSectionTitle(nextText) && next.label === 'paragraph_title') {
    return false
  }

  if (/[。！？!?]$/.test(previousText)) {
    return false
  }

  if (/[:：]$/.test(previousText) && nextText.length > 18) {
    return false
  }

  return true
}
function getOutlineSeedFromParagraphs(
  paragraphs: ReferenceReaderParagraph[],
  referenceTitle: string
): ReferenceReaderOutlineNode[] {
  const candidates = paragraphs
    .filter(
      (paragraph) =>
        TITLE_LABELS.has(paragraph.label) || (paragraph.text.length <= 120 && isMeaningfulSectionTitle(paragraph.text))
    )
    .map((paragraph) => ({
      title: normalizeOutlineTitle(paragraph.text, paragraph.sectionTitle || referenceTitle),
      anchorId: paragraph.anchorId,
      pageNumber: paragraph.pageNumber,
      level: deriveOutlineLevel(paragraph.text, paragraph.label),
      label: paragraph.label
    }))
    .filter((item) => isMeaningfulSectionTitle(item.title))

  const deduped = candidates.filter(
    (item, index, list) => list.findIndex((entry) => entry.anchorId === item.anchorId) === index
  )
  const structuralCandidates = deduped.filter((item) => item.label !== 'doc_title')
  if (structuralCandidates.length > 0) {
    const baseLevel = Math.max(1, Math.min(...structuralCandidates.map((item) => item.level)))
    const normalizedStructuralCandidates = structuralCandidates.map(({ label: _label, ...item }) => ({
      ...item,
      level: Math.max(1, item.level - (baseLevel - 1))
    }))
    return buildOutlineTree(normalizedStructuralCandidates)
  }
  if (deduped.length > 0) {
    return buildOutlineTree(deduped.map(({ label: _label, ...item }) => item))
  }

  const firstParagraph = paragraphs[0]
  if (!firstParagraph) {
    return []
  }

  return [
    {
      id: `${firstParagraph.anchorId}:${hashText(referenceTitle || firstParagraph.text)}`,
      title: truncateText(referenceTitle || firstParagraph.text || '文献解读', 64),
      anchorId: firstParagraph.anchorId,
      pageNumber: firstParagraph.pageNumber,
      level: 1
    }
  ]
}

function assignSectionTitlesToParagraphs(
  paragraphs: ReferenceReaderParagraph[],
  outline: ReferenceReaderOutlineNode[],
  fallbackTitle: string
): ReferenceReaderParagraph[] {
  if (!paragraphs.length) {
    return []
  }

  const flatOutline = flattenOutlineTree(outline)
  const titleByAnchor = new Map(flatOutline.map((node) => [node.anchorId, node.title]))
  let currentSectionTitle = fallbackTitle

  return paragraphs.map((paragraph) => {
    if (titleByAnchor.has(paragraph.anchorId)) {
      currentSectionTitle = titleByAnchor.get(paragraph.anchorId) || currentSectionTitle
    }
    return {
      ...paragraph,
      sectionTitle: paragraph.sectionTitle || currentSectionTitle || fallbackTitle
    }
  })
}

const STUDY_SECTION_HEADING_PATTERN = /^##\s+\[anchor:\s*([^\]]+)\]\s*(.*)$/
const STUDY_SUBSECTION_HEADING_PATTERN = /^###\s+(概要|流程讲解|关键点解读)\s*$/
const STUDY_OPTIONAL_TITLE_HEADING_PATTERN = /^###\s+(.+?)\s*$/
const STUDY_KEY_POINT_HEADING_PATTERN = /^####\s*关键点\s*(\d+)?\s*[:：]\s*(.+)\s*$/
const STUDY_MERMAID_BLOCK_PATTERN = /```mermaid[\s\S]*?```/gi
const INVALID_STUDY_MARKDOWN_PATTERN =
  /(?:已深度思考|正在调用工具|正在执行工具调用|工具执行完成|tool status|Request was aborted|Reader task aborted|⚠️|⏳|<div\s+class="tool|创建文件|读取文件|获取文献Markdown|继续执行|本轮工具里有失败项)/i
const STUDY_OUTLINE_TITLES = new Set(['概要', '流程讲解', '关键点解读'])
const KEY_POINT_PLACEHOLDER_TITLE_PATTERN = /^关键点\s*\d+$/i
const STUDY_FLOW_EXPLANATION_MIN_LENGTH = 16

type StudyParserParagraph = Pick<ReferenceReaderParagraph, 'anchorId' | 'pageNumber' | 'sectionTitle' | 'text'>

type PendingStudySection = {
  anchorId: string
  title: string
  pageNumber: number
  order: number
  overviewLines: string[]
  flowLines: string[]
  keyPoints: Array<{ title: string; lines: string[] }>
  currentMode: 'overview' | 'flow' | 'keypoints' | null
  currentKeyPoint: { title: string; lines: string[] } | null
}

type ParsedStudySectionParts = {
  anchorId: string
  title: string
  overviewMarkdown: string
  flowMarkdown: string
  keyPointsMarkdown: string
}

function stripMarkdownToPlainText(value: string): string {
  return normalizeWhitespace(
    String(value || '')
      .replace(/```[\s\S]*?```/g, (match) =>
        String(match || '')
          .replace(/```[\w-]*\n?/g, '')
          .replace(/```/g, '')
      )
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_~`>|-]+/g, ' ')
  )
}

function extractStudyKeyPointTitle(value: string, index: number): string {
  const plain = normalizeWhitespace(stripMarkdownToPlainText(String(value || '')))
    .replace(/^[-*•]\s+/, '')
    .replace(/^####\s*关键点\s*(\d+)?\s*[:：]?/i, '')
    .trim()

  const boldMatch = plain.match(/^([^：:。；;]{2,24})[：:]/)
  if (boldMatch) {
    return sanitizeStudyMindmapLabel(boldMatch[1], 18) || `关键点 ${index + 1}`
  }

  return sanitizeStudyMindmapLabel(plain, 18) || `关键点 ${index + 1}`
}

function normalizeParsedStudyKeyPoints(
  anchorId: string,
  keyPoints: Array<{ title: string; markdown: string; plainText?: string; order?: number }>
): Array<{ id: string; anchorId: string; title: string; markdown: string; plainText: string; order: number }> {
  const normalized = keyPoints
    .map((item, index) => {
      const markdown = String(item.markdown || '').trim()
      const plainText = String(item.plainText || stripMarkdownToPlainText(markdown)).trim()
      return {
        title: normalizeOutlineTitle(item.title, `关键点 ${index + 1}`),
        markdown,
        plainText,
        order: typeof item.order === 'number' ? item.order : index
      }
    })
    .filter((item) => item.markdown || item.plainText)

  if (normalized.length <= 4) {
    return normalized.map((item, index) => ({
      id: `${anchorId}:key-point:${index + 1}`,
      anchorId,
      title: item.title,
      markdown: item.markdown,
      plainText: item.plainText,
      order: index
    }))
  }

  const targetCount = Math.max(3, Math.min(4, normalized.length))
  const batchSize = Math.ceil(normalized.length / targetCount)
  const merged: Array<{
    id: string
    anchorId: string
    title: string
    markdown: string
    plainText: string
    order: number
  }> = []

  for (let index = 0; index < normalized.length; index += batchSize) {
    const batch = normalized.slice(index, index + batchSize)
    const title = batch[0]?.title || `关键点 ${merged.length + 1}`
    const markdown = batch
      .map((item) => {
        const body = item.markdown.trim()
        return body.startsWith('- ') || body.startsWith('* ') ? body : `- ${body}`
      })
      .join('\n')
      .trim()
    const plainText = stripMarkdownToPlainText(markdown)
    merged.push({
      id: `${anchorId}:key-point:${merged.length + 1}`,
      anchorId,
      title,
      markdown,
      plainText,
      order: merged.length
    })
  }

  return merged
}

function extractMermaidNodeLabels(mermaidBlock: string): string[] {
  const labels = new Set<string>()
  const text = String(mermaidBlock || '')

  for (const match of text.matchAll(/\[([^\]]+)\]/g)) {
    const label = sanitizeStudyMindmapLabel(match[1], 20)
    if (label) {
      labels.add(label)
    }
  }
  for (const match of text.matchAll(/subgraph\s+[^[]*\[([^\]]+)\]/gi)) {
    const label = sanitizeStudyMindmapLabel(match[1], 20)
    if (label) {
      labels.add(label)
    }
  }
  for (const match of text.matchAll(/^\s{4,}(.+)$/gm)) {
    const label = sanitizeStudyMindmapLabel(match[1], 18)
    if (label && label !== 'mindmap') {
      labels.add(label)
    }
  }

  return Array.from(labels).slice(0, 6)
}

function buildStudyFlowNarrative(title: string, overviewPlainText: string, mermaidBlock: string): string {
  const labels = extractMermaidNodeLabels(mermaidBlock)
  const safeTitle = sanitizeStudyMindmapLabel(title, 16) || '本节方法'
  const overviewPreview =
    truncateText(stripMarkdownToPlainText(overviewPlainText || ''), 56) || '该章节围绕核心机制展开。'

  if (labels.length >= 4) {
    const firstGroup = labels.slice(0, 3).join('、')
    const secondGroup = labels.slice(3).join('、')
    return [
      `${safeTitle}的流程可概括为若干相互衔接的关键环节，核心模块首先围绕${firstGroup}展开，形成该章节的主干结构。`,
      secondGroup
        ? `在此基础上，进一步通过${secondGroup}完成信息整合与结果输出，从而支撑“${overviewPreview}”这一章节主旨。`
        : `这些模块协同完成“${overviewPreview}”这一章节主旨。`
    ].join('\n\n')
  }

  return `${safeTitle}的流程围绕“${overviewPreview}”展开，结构图用于帮助理解模块之间的先后关系与功能分工。`
}

function fallbackParseStudyMarkdownSections(markdown: string): ParsedStudySectionParts[] {
  const content = String(markdown || '')
    .replace(/\r\n/g, '\n')
    .trim()
  if (!content) {
    return []
  }

  const sections: ParsedStudySectionParts[] = []
  const sectionPattern = /^##\s+\[anchor:\s*([^\]]+)\]\s*(.*)$/gm
  const matches = Array.from(content.matchAll(sectionPattern))

  for (let index = 0; index < matches.length; index += 1) {
    const match = matches[index]
    const anchorId = String(match[1] || '').trim()
    const title = String(match[2] || '').trim()
    const start = match.index != null ? match.index + match[0].length : -1
    const end =
      index + 1 < matches.length && matches[index + 1].index != null ? matches[index + 1].index : content.length
    if (!anchorId || start < 0) {
      continue
    }

    const sectionBody = content.slice(start, end).trim()
    const overviewMatch = sectionBody.match(/###\s+概要\s*([\s\S]*?)(?=^###\s+流程讲解\s*$|Z)/m)
    const flowMatch = sectionBody.match(/###\s+流程讲解\s*([\s\S]*?)(?=^###\s+关键点解读\s*$|Z)/m)
    const keyPointsMatch = sectionBody.match(/###\s+关键点解读\s*([\s\S]*)$/m)

    sections.push({
      anchorId,
      title,
      overviewMarkdown: String(overviewMatch?.[1] || '').trim(),
      flowMarkdown: String(flowMatch?.[1] || '').trim(),
      keyPointsMarkdown: String(keyPointsMatch?.[1] || '').trim()
    })
  }

  return sections
}

function sanitizeStudyMindmapLabel(value: string, maxLength = 18): string {
  const normalized = normalizeWhitespace(String(value || ''))
    .replace(/^[:：\-–—•*\d.()（）\s]+/, '')
    .replace(/[()（）[\]{}]/g, ' ')
    .replace(/["'“”‘’]/g, '')
    .replace(/[:：]+$/, '')
    .trim()
  if (!normalized) {
    return ''
  }
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 1)}…` : normalized
}

type StudyMindmapGroup = {
  title: string
  children: string[]
}

function extractStudyMermaidBlock(flowMarkdown: string): string {
  const match = String(flowMarkdown || '').match(/```mermaid\s*([\s\S]*?)```/i)
  return match ? String(match[1] || '').trim() : ''
}

function detectStudyMermaidDiagramType(mermaidBlock: string): 'mindmap' | 'flowchart' | 'unknown' {
  const firstLine = String(mermaidBlock || '')
    .split(/\r?\n/)
    .map((line) => String(line || '').trim())
    .find(Boolean)
    ?.toLowerCase()

  if (!firstLine) {
    return 'unknown'
  }
  if (firstLine === 'mindmap') {
    return 'mindmap'
  }
  if (/^(graph|flowchart)\b/.test(firstLine)) {
    return 'flowchart'
  }
  return 'unknown'
}

function hasUsefulStudyMindmap(mermaidBlock: string): boolean {
  const lines = String(mermaidBlock || '')
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.replace(/\t/g, '    '))
    .filter((line) => String(line || '').trim())

  const topLevelCount = lines.filter((line) => /^\s{4}\S/.test(line)).length
  const childCount = lines.filter((line) => /^\s{6,}\S/.test(line)).length
  return topLevelCount >= 3 && topLevelCount + childCount >= 7
}

function hasUsefulStudyFlowchart(mermaidBlock: string): boolean {
  const text = String(mermaidBlock || '')
  const edgeCount = (text.match(/-->|==>|-.->|---|==/g) || []).length
  const nodeCount = (text.match(/\[[^\]]+\]|\([^)]*\)|\{[^}]+\}/g) || []).length
  return edgeCount >= 3 && nodeCount >= 5
}

function sanitizeStudyMermaidBlock(mermaidBlock: string): string {
  const normalized = String(mermaidBlock || '').trim()
  if (!normalized) {
    return ''
  }
  const repaired = normalized
    .split(/\r?\n/)
    .map((line) => repairMalformedMermaidLabelLine(line))
    .join('\n')

  return repaired.replace(/root\(\((.*?)\)\)/g, (_match, label) => {
    const safeLabel = sanitizeStudyMindmapLabel(String(label || ''), 16) || '章节流程'
    return `root((${safeLabel}))`
  })
}

function repairMalformedMermaidLabelLine(line: string): string {
  const text = String(line || '')
  const quoteCount = (text.match(/"/g) || []).length
  if (quoteCount % 2 === 0) {
    return text
  }

  const closeIndex = Math.max(text.lastIndexOf(']'), text.lastIndexOf(')'), text.lastIndexOf('}'))
  if (closeIndex < 0) {
    return text
  }

  const tail = text.slice(closeIndex)
  if (!/^[\])}]/.test(tail)) {
    return text
  }

  return `${text.slice(0, closeIndex)}"${text.slice(closeIndex)}`
}

function resolveExpectedStudySectionAnchorsFromMergeAnchors(params: {
  mergeAnchors?: string[]
  outline: ReferenceReaderOutlineNode[]
  paragraphs: ReferenceReaderParagraph[]
  referenceTitle?: string
}): string[] {
  const requestedAnchors = Array.from(
    new Set((params.mergeAnchors || []).map((anchorId) => String(anchorId || '').trim()).filter(Boolean))
  )
  if (!requestedAnchors.length) {
    return []
  }

  const paragraphIndexByAnchor = new Map(
    params.paragraphs.map((paragraph, index) => [paragraph.anchorId, index] as const)
  )
  const effectiveNodes = flattenOutlineTree(params.outline)
    .filter((node) => node.level === 1 && paragraphIndexByAnchor.has(node.anchorId))
    .sort(
      (left, right) =>
        (paragraphIndexByAnchor.get(left.anchorId) ?? 0) - (paragraphIndexByAnchor.get(right.anchorId) ?? 0)
    )

  const fallbackNodes =
    effectiveNodes.length > 0
      ? effectiveNodes
      : flattenOutlineTree(getOutlineSeedFromParagraphs(params.paragraphs, params.referenceTitle || '当前文献')).filter(
          (node) => node.level === 1 && paragraphIndexByAnchor.has(node.anchorId)
        )

  const expectedAnchors: string[] = []
  const seen = new Set<string>()

  const addExpectedAnchor = (anchorId?: string) => {
    const normalized = String(anchorId || '').trim()
    if (!normalized || seen.has(normalized)) {
      return
    }
    seen.add(normalized)
    expectedAnchors.push(normalized)
  }

  for (const anchorId of requestedAnchors) {
    const paragraphIndex = paragraphIndexByAnchor.get(anchorId)
    if (paragraphIndex === undefined) {
      addExpectedAnchor(anchorId)
      continue
    }

    const paragraph = params.paragraphs[paragraphIndex]
    if (paragraph?.label === 'paragraph_title' || paragraph?.label === 'doc_title') {
      addExpectedAnchor(anchorId)
      continue
    }

    const directNode = fallbackNodes.find((node) => node.anchorId === anchorId)
    if (directNode) {
      addExpectedAnchor(directNode.anchorId)
      continue
    }
  }

  if (expectedAnchors.length > 0) {
    return expectedAnchors
  }

  const firstKnownAnchor = requestedAnchors.find((anchorId) => paragraphIndexByAnchor.has(anchorId))
  return firstKnownAnchor ? [firstKnownAnchor] : requestedAnchors.slice(0, 1)
}

function shouldPreferStudyFlowchart(flowMarkdown: string): boolean {
  const normalized = String(flowMarkdown || '')
  return /(首先|然后|接着|随后|最后|最终|流程|阶段|输入|输出|训练|测试|推理|步骤|pipeline|stage)/i.test(normalized)
}

function buildStructuredStudyFlowchart(title: string, flowMarkdown: string, overviewPlainText: string): string {
  const proseMarkdown = String(flowMarkdown || '')
    .replace(STUDY_MERMAID_BLOCK_PATTERN, ' ')
    .trim()
  const lines = proseMarkdown
    .split(/\r?\n/)
    .map((line) => sanitizeStudyMindmapLabel(stripMarkdownToPlainText(line), 22))
    .filter(Boolean)

  const orderedSteps = Array.from(new Set(lines)).slice(0, 6)
  const fallbackSteps = normalizeWhitespace(stripMarkdownToPlainText(overviewPlainText || proseMarkdown || ''))
    .split(/[。；;！!？?]/)
    .map((item) => sanitizeStudyMindmapLabel(item, 18))
    .filter(Boolean)
    .slice(0, 6)
  const steps = orderedSteps.length >= 3 ? orderedSteps : fallbackSteps
  const safeTitle = sanitizeStudyMindmapLabel(title || '章节流程', 16) || '章节流程'
  const flowLines = ['```mermaid', 'flowchart LR']

  if (!steps.length) {
    flowLines.push(`  A[${safeTitle}]`)
    flowLines.push('```')
    return flowLines.join('\n')
  }

  flowLines.push(`  A[${safeTitle}]`)
  steps.forEach((step, index) => {
    const nodeId = String.fromCharCode(66 + index)
    flowLines.push(`  ${nodeId}[${step}]`)
    flowLines.push(index === 0 ? `  A --> ${nodeId}` : `  ${String.fromCharCode(65 + index)} --> ${nodeId}`)
  })
  flowLines.push('```')
  return flowLines.join('\n')
}

function buildStructuredStudyMindmap(title: string, flowMarkdown: string, overviewPlainText: string): string {
  const proseMarkdown = String(flowMarkdown || '')
    .replace(STUDY_MERMAID_BLOCK_PATTERN, ' ')
    .trim()
  const rawLines = proseMarkdown.split(/\r?\n/).map((line) => String(line || '').trim())
  const groups: StudyMindmapGroup[] = []
  let currentGroup: StudyMindmapGroup | null = null

  const pushTopLevel = (value: string) => {
    const label = sanitizeStudyMindmapLabel(value)
    if (!label) {
      return
    }
    if (groups.some((group) => group.title === label)) {
      currentGroup = groups.find((group) => group.title === label) || null
      return
    }
    if (groups.length >= 5) {
      return
    }
    const group = { title: label, children: [] as string[] }
    groups.push(group)
    currentGroup = group
  }

  const pushChild = (value: string) => {
    const label = sanitizeStudyMindmapLabel(value, 20)
    if (!label || !currentGroup) {
      return
    }
    if (currentGroup.children.includes(label) || currentGroup.children.length >= 3) {
      return
    }
    currentGroup.children.push(label)
  }

  rawLines.forEach((line) => {
    const plain = sanitizeStudyMindmapLabel(stripMarkdownToPlainText(line), 28)
    if (!plain) {
      return
    }

    const isBullet = /^[-*•]\s+/.test(line) || /^\d+[.)、]\s+/.test(line)
    const isHeading = /^#{1,6}\s+/.test(line) || /[:：]$/.test(line) || /^\*\*.+\*\*[:：]?$/.test(line)

    if (isHeading && plain.length <= 24) {
      pushTopLevel(plain)
      return
    }

    if (isBullet && plain.length <= 24) {
      if (!currentGroup) {
        pushTopLevel(plain)
      } else {
        pushChild(plain)
      }
      return
    }

    if (plain.length <= 18) {
      pushTopLevel(plain)
    }
  })

  if (!groups.length) {
    const fallbackSentences = normalizeWhitespace(stripMarkdownToPlainText(proseMarkdown || overviewPlainText || ''))
      .split(/[。；;！!？?]/)
      .map((item) => sanitizeStudyMindmapLabel(item, 16))
      .filter(Boolean)
      .slice(0, 4)

    fallbackSentences.forEach((sentence) => pushTopLevel(sentence))
  }

  const safeTitle = sanitizeStudyMindmapLabel(title || '章节流程', 14) || '章节流程'
  const mermaidLines = ['```mermaid', 'mindmap', `  root((${safeTitle}))`]

  if (groups.length > 0) {
    groups.forEach((group) => {
      mermaidLines.push(`    ${group.title}`)
      group.children.forEach((child) => {
        mermaidLines.push(`      ${child}`)
      })
    })
  } else {
    const overviewPreview = truncateText(stripMarkdownToPlainText(overviewPlainText || ''), 24) || '关键流程'
    mermaidLines.push(`    ${sanitizeStudyMindmapLabel(overviewPreview, 16) || '关键流程'}`)
  }

  mermaidLines.push('```')
  return mermaidLines.join('\n')
}

function ensureStudyFlowMarkdown(title: string, flowMarkdown: string, overviewPlainText: string): string {
  const normalized = String(flowMarkdown || '').trim()
  const proseMarkdown = normalized.replace(STUDY_MERMAID_BLOCK_PATTERN, ' ').trim()
  const existingMermaid = sanitizeStudyMermaidBlock(extractStudyMermaidBlock(normalized))
  const existingType = detectStudyMermaidDiagramType(existingMermaid)
  const proseLength = stripMarkdownToPlainText(proseMarkdown).length

  if (
    (existingType === 'mindmap' && hasUsefulStudyMindmap(existingMermaid)) ||
    (existingType === 'flowchart' && hasUsefulStudyFlowchart(existingMermaid))
  ) {
    const narrative =
      proseLength >= 120 ? proseMarkdown : buildStudyFlowNarrative(title, overviewPlainText, existingMermaid)
    return [narrative, ['```mermaid', existingMermaid, '```'].join('\n')].filter(Boolean).join('\n\n')
  }

  const rebuiltMermaid = shouldPreferStudyFlowchart(proseMarkdown)
    ? buildStructuredStudyFlowchart(title, proseMarkdown, overviewPlainText)
    : buildStructuredStudyMindmap(title, proseMarkdown, overviewPlainText)
  const narrative =
    proseLength >= 120 ? proseMarkdown : buildStudyFlowNarrative(title, overviewPlainText, rebuiltMermaid)
  return [narrative || normalized, rebuiltMermaid].filter(Boolean).join('\n\n')
}

function isPlaceholderStudyKeyPointTitle(title: string): boolean {
  return KEY_POINT_PLACEHOLDER_TITLE_PATTERN.test(normalizeWhitespace(title))
}

function hasMeaningfulStudyLines(lines: string[]): boolean {
  return Boolean(stripMarkdownToPlainText(lines.join('\n')).trim())
}

function hasMeaningfulFlowExplanation(flowMarkdown: string): boolean {
  const prose = stripMarkdownToPlainText(String(flowMarkdown || '').replace(STUDY_MERMAID_BLOCK_PATTERN, ' '))
  return prose.length >= STUDY_FLOW_EXPLANATION_MIN_LENGTH
}

function looksLikeStudyOutline(input: Array<any>): boolean {
  const stack = Array.isArray(input) ? [...input] : []
  while (stack.length > 0) {
    const node = stack.shift()
    const nodeId = String(node?.id || '').trim()
    const title = String(node?.title || '').trim()
    if (
      nodeId.startsWith('study:') ||
      nodeId.endsWith(':overview') ||
      nodeId.endsWith(':flow') ||
      nodeId.endsWith(':key-points') ||
      STUDY_OUTLINE_TITLES.has(title) ||
      isPlaceholderStudyKeyPointTitle(title)
    ) {
      return true
    }
    if (Array.isArray(node?.children) && node.children.length > 0) {
      stack.push(...node.children)
    }
  }
  return false
}

function normalizeOutlineCompareText(value?: string | null): string {
  return normalizeWhitespace(String(value || '').toLowerCase())
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ')
    .trim()
}

function titlesRoughlyMatch(left?: string | null, right?: string | null): boolean {
  const normalizedLeft = normalizeOutlineCompareText(left)
  const normalizedRight = normalizeOutlineCompareText(right)
  if (!normalizedLeft || !normalizedRight) {
    return false
  }
  if (normalizedLeft === normalizedRight) {
    return true
  }
  const leftPrefix = normalizedLeft.slice(0, Math.min(normalizedLeft.length, 40))
  const rightPrefix = normalizedRight.slice(0, Math.min(normalizedRight.length, 40))
  return (
    normalizedLeft.includes(normalizedRight) ||
    normalizedRight.includes(normalizedLeft) ||
    normalizedLeft.startsWith(rightPrefix) ||
    normalizedRight.startsWith(leftPrefix)
  )
}

function shouldRepairSourceOutline(
  rawOutline: Array<any> | undefined,
  paragraphs: ReferenceReaderParagraph[],
  referenceTitle: string
): boolean {
  if (!Array.isArray(rawOutline) || !rawOutline.length || !paragraphs.length) {
    return false
  }

  const normalizedOutline = normalizeOutlineNodes(normalizeOutlineInput(rawOutline, paragraphs, referenceTitle))
  const primaryNodes = flattenOutlineTree(normalizedOutline).filter((node) => node.level === 1)
  if (primaryNodes.length !== 1) {
    return false
  }

  const regeneratedPrimaryNodes = flattenOutlineTree(getOutlineSeedFromParagraphs(paragraphs, referenceTitle)).filter(
    (node) => node.level === 1
  )
  if (regeneratedPrimaryNodes.length <= 1) {
    return false
  }

  const firstParagraph = paragraphs[0]
  const onlyNode = primaryNodes[0]
  const referenceLikeTitle = normalizeOutlineTitle(
    referenceTitle,
    firstParagraph?.sectionTitle || firstParagraph?.text || referenceTitle
  )

  return onlyNode.anchorId === firstParagraph?.anchorId || titlesRoughlyMatch(onlyNode.title, referenceLikeTitle)
}

function resolveSourceOutline(params: {
  rawSourceOutline?: Array<any>
  rawOutline?: Array<any>
  paragraphs: ReferenceReaderParagraph[]
  referenceTitle: string
}): ReferenceReaderOutlineNode[] {
  const shouldUseRawSourceOutline =
    Array.isArray(params.rawSourceOutline) &&
    params.rawSourceOutline.length > 0 &&
    !looksLikeStudyOutline(params.rawSourceOutline) &&
    !shouldRepairSourceOutline(params.rawSourceOutline, params.paragraphs, params.referenceTitle)

  const shouldUseLegacyOutline =
    Array.isArray(params.rawOutline) &&
    params.rawOutline.length > 0 &&
    !looksLikeStudyOutline(params.rawOutline) &&
    !shouldRepairSourceOutline(params.rawOutline, params.paragraphs, params.referenceTitle)

  const sourceInput: Array<any> = shouldUseRawSourceOutline
    ? params.rawSourceOutline || []
    : shouldUseLegacyOutline
      ? params.rawOutline || []
      : []

  return normalizeOutlineNodes(normalizeOutlineInput(sourceInput, params.paragraphs, params.referenceTitle))
}

function parseReferenceReaderStudyMarkdown(params: {
  markdown?: string | null
  paragraphs: StudyParserParagraph[]
}): ReferenceReaderStudySection[] {
  const content = String(params.markdown || '')
    .replace(/\r\n/g, '\n')
    .trim()
  if (!content) {
    return []
  }

  const paragraphByAnchor = new Map(params.paragraphs.map((paragraph) => [paragraph.anchorId, paragraph] as const))
  const sections: ReferenceReaderStudySection[] = []
  const lines = content.split('\n')

  let currentSection: PendingStudySection | null = null

  const flushCurrentKeyPoint = () => {
    if (!currentSection?.currentKeyPoint) {
      return
    }
    if (!hasMeaningfulStudyLines(currentSection.currentKeyPoint.lines)) {
      currentSection.currentKeyPoint = null
      return
    }
    currentSection.keyPoints.push({
      title: currentSection.currentKeyPoint.title,
      lines: [...currentSection.currentKeyPoint.lines]
    })
    currentSection.currentKeyPoint = null
  }

  const flushSection = () => {
    if (!currentSection) {
      return
    }
    flushCurrentKeyPoint()
    const overviewMarkdown = currentSection.overviewLines.join('\n').trim()
    const overviewPlainText = stripMarkdownToPlainText(overviewMarkdown)
    const flowMarkdown = ensureStudyFlowMarkdown(
      currentSection.title,
      currentSection.flowLines.join('\n').trim(),
      overviewPlainText
    )
    const flowPlainText = stripMarkdownToPlainText(flowMarkdown)
    const section = currentSection
    const keyPoints = normalizeParsedStudyKeyPoints(
      section.anchorId,
      section.keyPoints.map((keyPoint, index) => {
        const markdown = keyPoint.lines.join('\n').trim()
        return {
          title: normalizeOutlineTitle(keyPoint.title, `关键点 ${index + 1}`),
          markdown,
          plainText: stripMarkdownToPlainText(markdown),
          order: index
        }
      })
    )

    sections.push({
      id: `study:${section.anchorId}`,
      anchorId: section.anchorId,
      pageNumber: section.pageNumber,
      title: normalizeOutlineTitle(section.title, section.title),
      order: section.order,
      overviewMarkdown,
      overviewPlainText,
      flowMarkdown,
      flowPlainText,
      keyPoints
    })
    currentSection = null
  }

  for (const line of lines) {
    const sectionMatch = line.match(STUDY_SECTION_HEADING_PATTERN)
    if (sectionMatch) {
      flushSection()
      const anchorId = String(sectionMatch[1] || '').trim()
      const paragraph = paragraphByAnchor.get(anchorId)
      currentSection = {
        anchorId,
        title: String(sectionMatch[2] || '').trim() || paragraph?.sectionTitle || paragraph?.text || '未命名章节',
        pageNumber: paragraph?.pageNumber || sections.length + 1,
        order: sections.length,
        overviewLines: [],
        flowLines: [],
        keyPoints: [],
        currentMode: null,
        currentKeyPoint: null
      }
      continue
    }

    if (!currentSection) {
      continue
    }

    const subsectionMatch = line.match(STUDY_SUBSECTION_HEADING_PATTERN)
    if (subsectionMatch) {
      flushCurrentKeyPoint()
      const subsectionTitle = subsectionMatch[1]
      currentSection.currentMode =
        subsectionTitle === '概要' ? 'overview' : subsectionTitle === '流程讲解' ? 'flow' : 'keypoints'
      continue
    }

    const optionalTitleMatch = line.match(STUDY_OPTIONAL_TITLE_HEADING_PATTERN)
    if (
      optionalTitleMatch &&
      !currentSection.currentMode &&
      !currentSection.overviewLines.length &&
      !currentSection.flowLines.length &&
      currentSection.keyPoints.length === 0
    ) {
      const nextTitle = String(optionalTitleMatch[1] || '').trim()
      if (nextTitle && !STUDY_OUTLINE_TITLES.has(nextTitle)) {
        currentSection.title = nextTitle
        continue
      }
    }

    const keyPointMatch = line.match(STUDY_KEY_POINT_HEADING_PATTERN)
    if (keyPointMatch) {
      flushCurrentKeyPoint()
      currentSection.currentMode = 'keypoints'
      currentSection.currentKeyPoint = {
        title: String(keyPointMatch[2] || '').trim() || `关键点 ${currentSection.keyPoints.length + 1}`,
        lines: []
      }
      continue
    }

    if (currentSection.currentMode === 'overview') {
      currentSection.overviewLines.push(line)
      continue
    }
    if (currentSection.currentMode === 'flow') {
      currentSection.flowLines.push(line)
      continue
    }
    if (currentSection.currentMode === 'keypoints') {
      const isBulletKeyPoint = /^[-*•]\s+/.test(line)
      if (isBulletKeyPoint && currentSection.currentKeyPoint?.lines.length) {
        flushCurrentKeyPoint()
      }
      if (!currentSection.currentKeyPoint) {
        currentSection.currentKeyPoint = {
          title: isBulletKeyPoint
            ? extractStudyKeyPointTitle(line, currentSection.keyPoints.length)
            : `关键点 ${currentSection.keyPoints.length + 1}`,
          lines: []
        }
      }
      currentSection.currentKeyPoint.lines.push(line)
    }
  }

  flushSection()
  if (sections.length > 0) {
    return sections
  }

  const fallbackSections = fallbackParseStudyMarkdownSections(content)
  return fallbackSections.map((section, index) => {
    const paragraph = paragraphByAnchor.get(section.anchorId)
    const keyPointLines = section.keyPointsMarkdown
      .split(/\r?\n/)
      .map((line) => String(line || '').trim())
      .filter(Boolean)

    const groupedKeyPoints: Array<{ title: string; markdown: string }> = []
    let currentTitle = ''
    let currentLines: string[] = []

    const flushFallbackKeyPoint = () => {
      if (!currentLines.length) {
        return
      }
      groupedKeyPoints.push({
        title: currentTitle || extractStudyKeyPointTitle(currentLines[0], groupedKeyPoints.length),
        markdown: currentLines.join('\n').trim()
      })
      currentTitle = ''
      currentLines = []
    }

    keyPointLines.forEach((line) => {
      const headingMatch = line.match(STUDY_KEY_POINT_HEADING_PATTERN)
      if (headingMatch) {
        flushFallbackKeyPoint()
        currentTitle = String(headingMatch[2] || '').trim()
        return
      }

      if (/^[-*•]\s+/.test(line) && currentLines.length > 0) {
        flushFallbackKeyPoint()
      }
      currentLines.push(line)
    })
    flushFallbackKeyPoint()

    const flowMarkdown = ensureStudyFlowMarkdown(
      section.title,
      section.flowMarkdown,
      stripMarkdownToPlainText(section.overviewMarkdown)
    )

    const keyPoints = normalizeParsedStudyKeyPoints(
      section.anchorId,
      groupedKeyPoints.map((keyPoint, keyPointIndex) => ({
        title: normalizeOutlineTitle(keyPoint.title, `关键点 ${keyPointIndex + 1}`),
        markdown: keyPoint.markdown,
        plainText: stripMarkdownToPlainText(keyPoint.markdown),
        order: keyPointIndex
      }))
    )

    return {
      id: `study:${section.anchorId}`,
      anchorId: section.anchorId,
      pageNumber: paragraph?.pageNumber || index + 1,
      title: normalizeOutlineTitle(section.title, paragraph?.sectionTitle || paragraph?.text || section.title),
      order: index,
      overviewMarkdown: section.overviewMarkdown,
      overviewPlainText: stripMarkdownToPlainText(section.overviewMarkdown),
      flowMarkdown,
      flowPlainText: stripMarkdownToPlainText(flowMarkdown),
      keyPoints
    }
  })
}

function buildStudyMarkdownFromSections(sections: ReferenceReaderStudySection[]): string {
  return sections
    .slice()
    .sort((left, right) => left.order - right.order)
    .map((section) => {
      const keyPointsMarkdown = section.keyPoints
        .slice()
        .sort((left, right) => left.order - right.order)
        .map((keyPoint) =>
          [`#### 关键点：${keyPoint.title}`, keyPoint.markdown || keyPoint.plainText].filter(Boolean).join('\n\n')
        )
        .join('\n\n')
      return [
        `## [anchor:${section.anchorId}] ${section.title}`,
        '',
        '### 概要',
        section.overviewMarkdown || section.overviewPlainText || '待补充。',
        '',
        '### 流程讲解',
        section.flowMarkdown || ensureStudyFlowMarkdown(section.title, '', section.overviewPlainText),
        '',
        '### 关键点解读',
        keyPointsMarkdown || '#### 关键点：待补充\n\n待补充。'
      ].join('\n')
    })
    .join('\n\n')
}

function normalizeBlockTranslations(raw: ReferenceReaderArtifacts['blockTranslations']): Record<string, string> {
  if (!raw || typeof raw !== 'object') {
    return {}
  }
  return Object.fromEntries(
    Object.entries(raw)
      .map(([blockId, translation]) => [String(blockId || '').trim(), String(translation || '').trim()] as const)
      .filter(([blockId, translation]) => Boolean(blockId && translation))
  )
}

function syncParagraphTranslationsFromBlockTranslations(
  paragraphs: ReferenceReaderParagraph[],
  blockTranslations: Record<string, string>
): ReferenceReaderParagraph[] {
  return paragraphs.map((paragraph) => {
    const translatedSegments = paragraph.blockIds.map((blockId) => blockTranslations[blockId]).filter(Boolean)
    const translation = translatedSegments.reduce((accumulator, item) => joinParagraphText(accumulator, item), '')
    const targetCount = paragraph.blockIds.length
    return {
      ...paragraph,
      translation: translation || paragraph.translation,
      translationStatus:
        targetCount === 0
          ? 'completed'
          : translatedSegments.length >= targetCount
            ? 'completed'
            : translatedSegments.length > 0
              ? 'partial'
              : paragraph.translationStatus || 'idle'
    }
  })
}

function computeSummaryStatus(outline: ReferenceReaderOutlineNode[]): ReferenceReaderArtifactStatus {
  const nodes = flattenOutlineTree(outline).filter((node) => isMeaningfulSectionTitle(node.title))
  if (!nodes.length) {
    return 'idle'
  }
  const filledCount = nodes.filter((node) => isMeaningfulSummary(node.summary, node.title)).length
  if (filledCount === 0) {
    return 'idle'
  }
  if (filledCount >= nodes.length) {
    return 'completed'
  }
  return 'partial'
}

function isStudySectionCompleted(section: ReferenceReaderStudySection): boolean {
  return (
    Boolean(section.overviewPlainText.trim()) &&
    Boolean(section.flowMarkdown.trim()) &&
    Array.isArray(section.keyPoints) &&
    section.keyPoints.length > 0
  )
}

function computeStudyStatus(
  studySections: ReferenceReaderStudySection[],
  outline: ReferenceReaderOutlineNode[]
): ReferenceReaderArtifactStatus {
  const targetSectionAnchorIds = getReferenceReaderStudyTargetAnchorIds(outline)

  if (!targetSectionAnchorIds.length) {
    if (!studySections.length) {
      return 'idle'
    }

    const completedCount = studySections.filter((section) => isStudySectionCompleted(section)).length
    if (completedCount === 0) {
      return 'idle'
    }
    if (completedCount >= studySections.length) {
      return 'completed'
    }
    return 'partial'
  }

  const completedAnchorIds = new Set(
    studySections.filter((section) => isStudySectionCompleted(section)).map((section) => section.anchorId)
  )
  const completedCount = targetSectionAnchorIds.filter((anchorId) => completedAnchorIds.has(anchorId)).length

  if (completedCount === 0) {
    return 'idle'
  }
  if (completedCount >= targetSectionAnchorIds.length) {
    return 'completed'
  }
  return 'partial'
}

export function getReferenceReaderStudyTargetAnchorIds(outline: ReferenceReaderOutlineNode[]): string[] {
  return Array.from(
    new Set(
      flattenOutlineTree(outline)
        .filter((node) => node.level === 1 && isMeaningfulSectionTitle(node.title))
        .map((node) => String(node.anchorId || '').trim())
        .filter(Boolean)
    )
  )
}

function computeOutlineStatus(outline: ReferenceReaderOutlineNode[]): ReferenceReaderArtifactStatus {
  const nodes = flattenOutlineTree(outline).filter((node) => isMeaningfulSectionTitle(node.title))
  return nodes.length > 0 ? 'completed' : 'idle'
}

async function readMarkdownText(reference: Reference): Promise<string> {
  const markdownPath = getEffectiveMarkdownPath(reference)
  if (!markdownPath) {
    return ''
  }
  return window.api.fs.readText(markdownPath).catch(() => '')
}

export function buildReferenceReaderSourceHash(reference: Reference, markdownText: string): string {
  return hashText(
    JSON.stringify({
      pdfPath: reference.pdfPath || '',
      markdownPath: getEffectiveMarkdownPath(reference),
      markdownLength: markdownText.length,
      markdownPreview: markdownText.slice(0, 4000),
      fullTextLength: reference.fullTextLength || 0,
      parsedTextPreview: String(reference.parsedText || '').slice(0, 1000)
    })
  )
}

function computeTranslationStatus(paragraphs: ReferenceReaderParagraph[]): ReferenceReaderArtifactStatus {
  const targets = paragraphs.filter((paragraph) => TRANSLATABLE_LABELS.has(paragraph.label))
  if (!targets.length) {
    return 'completed'
  }
  const translatedCount = targets.filter((paragraph) => String(paragraph.translation || '').trim()).length
  const failedCount = targets.filter((paragraph) => paragraph.translationStatus === 'failed').length
  if (translatedCount >= targets.length) {
    return 'completed'
  }
  if (translatedCount > 0) {
    return 'partial'
  }
  if (failedCount >= targets.length) {
    return 'failed'
  }
  return 'idle'
}

function estimateReaderProgress(artifacts: ReferenceReaderArtifacts, stage: ReaderJobStage): number {
  const studyScore = artifacts.studyStatus === 'completed' ? 1 : artifacts.studyStatus === 'partial' ? 0.55 : 0
  const outlineScore = artifacts.outlineStatus === 'completed' ? 1 : artifacts.outlineStatus === 'partial' ? 0.55 : 0
  const summaryScore = artifacts.summaryStatus === 'completed' ? 1 : artifacts.summaryStatus === 'partial' ? 0.55 : 0
  const translationScore =
    artifacts.translationStatus === 'completed' ? 1 : artifacts.translationStatus === 'partial' ? 0.55 : 0
  const base = artifacts.paragraphs.length ? 0.18 : 0
  const progress = Math.round(
    (base + studyScore * 0.36 + outlineScore * 0.12 + summaryScore * 0.12 + translationScore * 0.22) * 100
  )
  if (stage === 'finalize') {
    return artifacts.studyStatus === 'completed' && artifacts.translationStatus === 'completed'
      ? 100
      : Math.max(progress, 92)
  }
  if (stage === 'preprocess') return Math.max(progress, artifacts.paragraphs.length ? 18 : 8)
  if (stage === 'study') return Math.max(progress, 34)
  if (stage === 'outline') return Math.max(progress, 42)
  if (stage === 'summaries') return Math.max(progress, 54)
  if (stage === 'translations') return Math.max(progress, 72)
  return progress
}

function computeFinalJobState(artifacts: ReferenceReaderArtifacts, hadError: boolean): ReferenceReaderJobState {
  const allDone =
    artifacts.studyStatus === 'completed' &&
    artifacts.outlineStatus === 'completed' &&
    artifacts.summaryStatus === 'completed' &&
    artifacts.translationStatus === 'completed'
  const hasAny =
    artifacts.paragraphs.length > 0 ||
    artifacts.outline.length > 0 ||
    Boolean(String(artifacts.studyMarkdown || '').trim()) ||
    flattenOutlineTree(artifacts.outline).some((node) => String(node.summary || '').trim())

  if (allDone) {
    return 'completed'
  }
  if (hadError && hasAny) {
    return 'partial'
  }
  if (hadError) {
    return 'failed'
  }
  return hasAny ? 'partial' : 'failed'
}

function shouldClusterTogether(current: PdfPreviewSelectionRect[], next: PdfPreviewSelectionRect): boolean {
  const bounds = computeRectBounds(current)
  if (!bounds) {
    return true
  }
  const nextCenter = next.left + next.width / 2
  const boundsCenter = bounds.left + bounds.width / 2
  const horizontalClose =
    Math.abs(nextCenter - boundsCenter) < 0.14 ||
    Math.min(bounds.left + bounds.width, next.left + next.width) - Math.max(bounds.left, next.left) > 0.04
  const gap = next.top - (bounds.top + bounds.height)
  const heightBase = Math.max(bounds.height, next.height, 0.01)
  return horizontalClose && gap < heightBase * 3.2
}

function isReaderAbortError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return message === 'Reader task aborted' || message === 'This operation was aborted' || /abort/i.test(message)
}

function throwIfReaderTaskAborted(abortSignal?: ReaderAbortSignalRef) {
  if (abortSignal?.aborted || abortSignal?.controller?.signal.aborted) {
    throw new Error('Reader task aborted')
  }
}

async function translateRawSegments(
  segments: Array<{ anchorId: string; text: string }>,
  abortSignal?: ReaderAbortSignalRef
): Promise<ReaderTranslationEntry[]> {
  if (!segments.length) {
    return []
  }

  const pending = segments.map((segment) => ({
    blockId: String(segment.anchorId || '').trim(),
    text: normalizeWhitespace(segment.text)
  }))
  const translations = new Map<string, string>()

  for (const chunk of chunkTranslationBlocks(pending)) {
    const response = await requestReaderBlockTranslations(chunk, abortSignal)
    response.forEach((entry) => {
      if (entry.blockId && entry.translation) {
        translations.set(entry.blockId, entry.translation)
      }
    })
  }

  return Array.from(translations.entries()).map(([anchorId, translation]) => ({ anchorId, translation }))
}

export async function translateReferenceReaderSelection(
  text: string,
  abortSignal?: ReaderAbortSignalRef
): Promise<string> {
  const normalized = normalizeWhitespace(text)
  if (!normalized) {
    return ''
  }
  const translated = await translateRawSegments(
    [{ anchorId: `selection:${hashText(normalized)}`, text: normalized }],
    abortSignal
  )
  return translated[0]?.translation || ''
}

export async function translateReferenceReaderSegments(params: {
  reference: Reference
  project: Project
  anchorIds?: string[]
  segments?: Array<{ anchorId?: string; text: string }>
  abortSignal?: ReaderAbortSignalRef
}): Promise<ReaderTranslationEntry[]> {
  const artifacts = await ensureReferenceReaderArtifacts({ reference: params.reference, project: params.project })
  const paragraphByAnchor = new Map(artifacts.paragraphs.map((paragraph) => [paragraph.anchorId, paragraph]))
  const result = new Map<string, string>()
  const pending: Array<{ anchorId: string; text: string }> = []

  for (const anchorId of Array.isArray(params.anchorIds) ? params.anchorIds : []) {
    const normalizedAnchorId = String(anchorId || '').trim()
    if (!normalizedAnchorId) continue
    const paragraph = paragraphByAnchor.get(normalizedAnchorId)
    if (!paragraph) continue
    if (String(paragraph.translation || '').trim()) {
      result.set(normalizedAnchorId, paragraph.translation || '')
      continue
    }
    pending.push({ anchorId: normalizedAnchorId, text: paragraph.text })
  }

  for (const segment of Array.isArray(params.segments) ? params.segments : []) {
    const text = normalizeWhitespace(segment?.text)
    if (!text) continue
    const anchorId = String(segment?.anchorId || `segment:${hashText(text)}`).trim()
    if (result.has(anchorId) || pending.some((entry) => entry.anchorId === anchorId)) {
      continue
    }
    const paragraph = paragraphByAnchor.get(anchorId)
    if (paragraph && String(paragraph.translation || '').trim()) {
      result.set(anchorId, paragraph.translation || '')
      continue
    }
    pending.push({ anchorId, text: paragraph?.text || text })
  }

  if (pending.length > 0) {
    const translated = await translateRawSegments(pending, params.abortSignal)
    translated.forEach((entry) => {
      if (entry.anchorId && entry.translation) {
        result.set(entry.anchorId, entry.translation)
      }
    })
  }

  return Array.from(result.entries()).map(([anchorId, translation]) => ({ anchorId, translation }))
}

function normalizeReaderArtifacts(raw: ReferenceReaderArtifacts | null): ReferenceReaderArtifacts | null {
  if (!raw || !Array.isArray(raw.paragraphs)) {
    return null
  }

  const blockTranslations = normalizeBlockTranslations(raw.blockTranslations)
  const normalizedParagraphs = raw.paragraphs.map((paragraph, index) => ({
    ...paragraph,
    blockIds: Array.isArray(paragraph.blockIds) ? paragraph.blockIds : [paragraph.id || paragraph.anchorId],
    text: normalizeWhitespace(paragraph.text),
    markdown: String(paragraph.markdown || paragraph.text || '').trim(),
    rects: Array.isArray(paragraph.rects) ? paragraph.rects : [],
    side: paragraph.side || inferParagraphSide(Array.isArray(paragraph.rects) ? paragraph.rects : [], index),
    summaryStatus: clampStatus(
      paragraph.summaryStatus || (String(paragraph.summary || '').trim() ? 'completed' : undefined)
    ),
    translationStatus: clampStatus(
      paragraph.translationStatus || (String(paragraph.translation || '').trim() ? 'completed' : undefined)
    )
  }))

  const paragraphs = syncParagraphTranslationsFromBlockTranslations(normalizedParagraphs, blockTranslations)
  const studySections = Array.isArray(raw.studySections)
    ? raw.studySections
    : parseReferenceReaderStudyMarkdown({ markdown: raw.studyMarkdown, paragraphs })
  const studyMarkdown =
    String(raw.studyMarkdown || '').trim() ||
    (studySections.length ? buildStudyMarkdownFromSections(studySections) : '')
  const sourceOutline = resolveSourceOutline({
    rawSourceOutline: raw.sourceOutline,
    rawOutline: raw.outline,
    paragraphs,
    referenceTitle: raw.outline?.[0]?.title || paragraphs[0]?.sectionTitle || paragraphs[0]?.text || '文献解读'
  })
  const outline = sourceOutline
  const translationTargetCount = paragraphs.filter((paragraph) => TRANSLATABLE_LABELS.has(paragraph.label)).length
  const translatedCount = paragraphs.filter((paragraph) => String(paragraph.translation || '').trim()).length
  const summarizedOutlineCount = flattenOutlineTree(outline).filter((node) => String(node.summary || '').trim()).length

  return {
    version: Number(raw.version || REFERENCE_READER_VERSION),
    sourceHash: String(raw.sourceHash || ''),
    generatedAt: String(raw.generatedAt || ''),
    outlineStatus: clampStatus(raw.outlineStatus || (outline.length ? 'partial' : 'idle')),
    summaryStatus: clampStatus(raw.summaryStatus || (summarizedOutlineCount > 0 ? 'partial' : 'idle')),
    translationStatus: clampStatus(
      raw.translationStatus ||
        (translationTargetCount > 0 && translatedCount >= translationTargetCount
          ? 'completed'
          : translatedCount > 0
            ? 'partial'
            : 'idle')
    ),
    studyStatus: clampStatus(raw.studyStatus || (studySections.length ? 'completed' : 'idle')),
    studyMarkdown,
    studySections,
    blockTranslations,
    sourceOutline,
    outline,
    paragraphs
  }
}

function createEmptyArtifacts(sourceHash: string): ReferenceReaderArtifacts {
  return {
    version: REFERENCE_READER_VERSION,
    sourceHash,
    generatedAt: '',
    outlineStatus: 'idle',
    summaryStatus: 'idle',
    translationStatus: 'idle',
    studyStatus: 'idle',
    studyMarkdown: '',
    studySections: [],
    blockTranslations: {},
    sourceOutline: [],
    outline: [],
    paragraphs: []
  }
}

export function mergeReferenceReaderParagraphs(blocks: PdfSemanticBlockRecord[]): ReferenceReaderParagraph[] {
  const filtered = blocks.filter(shouldKeepBlock).sort((left, right) => {
    if (left.pageNumber !== right.pageNumber) {
      return left.pageNumber - right.pageNumber
    }
    const leftOrder = typeof left.order === 'number' ? left.order : Number.MAX_SAFE_INTEGER
    const rightOrder = typeof right.order === 'number' ? right.order : Number.MAX_SAFE_INTEGER
    if (leftOrder !== rightOrder) {
      return leftOrder - rightOrder
    }
    return averageTop(left.rects) - averageTop(right.rects)
  })

  const paragraphs: ReferenceReaderParagraph[] = []

  for (const block of filtered) {
    const paragraph: ReferenceReaderParagraph = {
      id: block.id,
      anchorId: '',
      blockIds: [block.id],
      pageNumber: block.pageNumber,
      order: typeof block.order === 'number' ? block.order : paragraphs.length,
      label: block.label,
      labelDisplayName: block.labelDisplayName,
      text: normalizeWhitespace(block.text || block.markdown),
      markdown: String(block.markdown || block.text || '').trim(),
      rects: [...block.rects],
      summaryStatus: 'idle',
      translationStatus: 'idle',
      side: inferParagraphSide(block.rects, paragraphs.length)
    }

    const previous = paragraphs[paragraphs.length - 1]
    if (previous && shouldMergeParagraph(previous, paragraph)) {
      previous.text = joinParagraphText(previous.text, paragraph.text)
      previous.markdown = joinParagraphText(previous.markdown, paragraph.markdown)
      previous.rects = [...previous.rects, ...paragraph.rects]
      previous.blockIds = [...previous.blockIds, ...paragraph.blockIds]
      previous.order = Math.min(previous.order, paragraph.order)
      previous.side = inferParagraphSide(previous.rects, paragraphs.length)
      continue
    }

    paragraphs.push(paragraph)
  }

  return paragraphs.map((paragraph, index) => {
    const anchorSeed = `${paragraph.pageNumber}:${index}:${paragraph.text}`
    return {
      ...paragraph,
      anchorId: `p${paragraph.pageNumber}-${index + 1}-${hashText(anchorSeed)}`,
      side: inferParagraphSide(paragraph.rects, index)
    }
  })
}

export function buildReferenceReaderOverlayClusters(
  paragraphs: ReferenceReaderParagraph[]
): ReferenceReaderOverlayCluster[] {
  const clusters: ReferenceReaderOverlayCluster[] = []

  paragraphs.forEach((paragraph) => {
    const rects = [...(paragraph.rects || [])].sort((left, right) => {
      if (left.top !== right.top) {
        return left.top - right.top
      }
      return left.left - right.left
    })
    if (!rects.length) {
      return
    }

    const grouped: PdfPreviewSelectionRect[][] = []
    rects.forEach((rect) => {
      const current = grouped[grouped.length - 1]
      if (!current || !shouldClusterTogether(current, rect)) {
        grouped.push([rect])
        return
      }
      current.push(rect)
    })

    grouped.forEach((group, index) => {
      const bounds = computeRectBounds(group)
      if (!bounds) {
        return
      }
      clusters.push({
        id: `${paragraph.anchorId}:cluster:${index + 1}`,
        anchorId: paragraph.anchorId,
        pageNumber: paragraph.pageNumber,
        order: paragraph.order + index / 10,
        side: paragraph.side,
        rects: group,
        bounds
      })
    })
  })

  return clusters.sort((left, right) => {
    if (left.pageNumber !== right.pageNumber) {
      return left.pageNumber - right.pageNumber
    }
    if (left.bounds.top !== right.bounds.top) {
      return left.bounds.top - right.bounds.top
    }
    return left.bounds.left - right.bounds.left
  })
}

export function buildReaderContextPayloadText(contextRefs: ReferenceReaderContextRef[]): string {
  if (!contextRefs.length) {
    return ''
  }

  const lines = contextRefs.map((contextRef) => {
    const payload = {
      referenceId: contextRef.referenceId,
      anchorId: contextRef.anchorId,
      pageNumber: contextRef.pageNumber,
      sourceType: contextRef.sourceType,
      label: contextRef.label,
      excerpt: truncateText(contextRef.excerpt, 160),
      sourceInputPath: contextRef.sourceInputPath,
      sourceLine: contextRef.sourceLine,
      blockId: contextRef.blockId,
      mergedBounds: contextRef.mergedBounds,
      rects: contextRef.rects
    }
    return `- ${JSON.stringify(payload)}`
  })

  return ['## 当前引用上下文', ...lines].join('\n')
}

export function buildReferenceReaderContextRef(params: {
  referenceId: string
  anchorId: string
  pageNumber: number
  label: string
  excerpt: string
  sourceType: 'outline' | 'summary' | 'paragraph'
  keySuffix?: string
  sourceInputPath?: string | null
  sourceLine?: number | null
  blockId?: string
  rects?: PdfPreviewSelectionRect[]
  mergedBounds?: PdfPreviewSelectionRect | null
}): ReferenceReaderContextRef {
  const baseKey = `${params.referenceId}:${params.anchorId}:${params.sourceType}`
  return {
    key: params.keySuffix ? `${baseKey}:${params.keySuffix}` : baseKey,
    referenceId: params.referenceId,
    anchorId: params.anchorId,
    pageNumber: params.pageNumber,
    label: params.label,
    excerpt: truncateText(params.excerpt, 240),
    sourceType: params.sourceType,
    sourceInputPath: params.sourceInputPath,
    sourceLine: params.sourceLine,
    blockId: params.blockId,
    rects: params.rects,
    mergedBounds: params.mergedBounds
  }
}

function getReferenceReaderArtifactsDir(project: Project, referenceId: string): string {
  return joinPath(project.dataPath, 'references', `${referenceId}_reader`)
}

function getReferenceReaderStudyMarkdownPath(project: Project, referenceId: string): string {
  return joinPath(getReferenceReaderArtifactsDir(project, referenceId), REFERENCE_READER_STUDY_FILE)
}

export function getReferenceReaderArtifactsPath(project: Project, referenceId: string): string {
  return joinPath(getReferenceReaderArtifactsDir(project, referenceId), REFERENCE_READER_FILE)
}

async function ensureArtifactsDir(project: Project, referenceId: string) {
  await window.api.file.mkdir(getReferenceReaderArtifactsDir(project, referenceId)).catch(() => undefined)
}

export async function clearReferenceReaderArtifacts(params: { reference: Reference; project: Project }): Promise<void> {
  const artifactsDir = getReferenceReaderArtifactsDir(params.project, params.reference.id)
  await window.api.file.deleteExternalDir(artifactsDir).catch((error: unknown) => {
    logger.warn('Failed to delete reference reader artifacts directory', {
      referenceId: params.reference.id,
      artifactsDir,
      error: error instanceof Error ? error.message : String(error)
    })
  })
  await db.references.update(params.reference.id, {
    readerState: 'idle',
    readerVersion: REFERENCE_READER_VERSION,
    readerArtifactsPath: '',
    readerGeneratedAt: '',
    readerSourceHash: '',
    readerError: '',
    readerJobState: 'idle',
    readerJobStage: 'idle',
    readerProgress: 0,
    readerUpdatedAt: new Date().toISOString(),
    readerJobId: ''
  })
}

async function withReferenceWriteLock<T>(referenceId: string, task: () => Promise<T>): Promise<T> {
  const previous = readerWriteLocks.get(referenceId) || Promise.resolve()
  let release!: () => void
  const waitForTurn = new Promise<void>((resolve) => {
    release = resolve
  })
  readerWriteLocks.set(
    referenceId,
    previous.catch(() => undefined).then(() => waitForTurn)
  )
  await previous.catch(() => undefined)
  try {
    return await task()
  } finally {
    release()
  }
}

async function writeArtifactsAndReference(
  project: Project,
  reference: Reference,
  artifacts: ReferenceReaderArtifacts,
  meta?: ReaderPersistMeta
): Promise<ReferenceReaderArtifacts> {
  const normalized = normalizeReaderArtifacts(artifacts) || artifacts
  const artifactsPath = getReferenceReaderArtifactsPath(project, reference.id)
  const now = meta?.readerUpdatedAt || new Date().toISOString()

  await ensureArtifactsDir(project, reference.id)
  await window.api.file.write(artifactsPath, JSON.stringify(normalized, null, 2))
  await window.api.file.write(
    getReferenceReaderStudyMarkdownPath(project, reference.id),
    String(normalized.studyMarkdown || '')
  )

  const referenceUpdate: Partial<Reference> = {
    readerVersion: REFERENCE_READER_VERSION,
    readerArtifactsPath: artifactsPath,
    readerSourceHash: normalized.sourceHash,
    readerUpdatedAt: now,
    readerState: meta?.readerState,
    readerJobState: meta?.readerJobState,
    readerJobStage: meta?.readerJobStage,
    readerProgress: meta?.readerProgress,
    readerError: meta?.readerError,
    readerJobId: meta?.readerJobId,
    readerGeneratedAt: meta?.readerGeneratedAt
  }

  Object.keys(referenceUpdate).forEach((key) => {
    if ((referenceUpdate as any)[key] === undefined) {
      delete (referenceUpdate as any)[key]
    }
  })

  await db.references.update(reference.id, referenceUpdate)
  return normalized
}

async function updateReferenceReaderArtifacts(params: {
  project: Project
  reference: Reference
  ensureSourceHash?: string
  meta?: ReaderPersistMeta
  updater: (current: ReferenceReaderArtifacts) => ReferenceReaderArtifacts
}): Promise<ReferenceReaderArtifacts> {
  const { project, reference, ensureSourceHash, meta, updater } = params
  return withReferenceWriteLock(reference.id, async () => {
    const latestReference = (await db.references.get(reference.id)) || reference
    const current =
      (await loadReferenceReaderArtifacts(latestReference, project)) ||
      createEmptyArtifacts(ensureSourceHash || latestReference.readerSourceHash || '')
    const next = updater(current)
    return writeArtifactsAndReference(project, latestReference, next, meta)
  })
}

export async function loadReferenceReaderArtifacts(
  reference: Reference,
  project?: Project
): Promise<ReferenceReaderArtifacts | null> {
  const artifactsPath =
    String(reference.readerArtifactsPath || '').trim() ||
    (project ? getReferenceReaderArtifactsPath(project, reference.id) : '')
  if (!artifactsPath) {
    return null
  }

  try {
    const content = await window.api.fs.readText(artifactsPath)
    return normalizeReaderArtifacts(parseJsonResponse<ReferenceReaderArtifacts>(content))
  } catch {
    return null
  }
}

export async function isReferenceReaderFresh(reference: Reference): Promise<boolean> {
  const artifacts = await loadReferenceReaderArtifacts(reference)
  if (!artifacts) {
    return false
  }
  const markdownText = await readMarkdownText(reference)
  const sourceHash = buildReferenceReaderSourceHash(reference, markdownText)
  return sourceHash === artifacts.sourceHash
}

async function buildBaseArtifacts(reference: Reference, project: Project): Promise<ReferenceReaderArtifacts> {
  void project
  const markdownPath = getEffectiveMarkdownPath(reference)
  if (!markdownPath) {
    throw new Error('当前文献还没有可用于解读的 Markdown 结果')
  }

  const markdownText = await readMarkdownText(reference)
  const sourceHash = buildReferenceReaderSourceHash(reference, markdownText)
  const semanticBlocks = await loadPaddleSemanticBlocks(markdownPath)
  const paragraphs = mergeReferenceReaderParagraphs(semanticBlocks)
  if (!paragraphs.length) {
    throw new Error('当前文献未提取到可交互段落')
  }

  const outlineSeed = getOutlineSeedFromParagraphs(paragraphs, reference.title || '文献解读')
  const nextParagraphs = assignSectionTitlesToParagraphs(paragraphs, outlineSeed, reference.title || '文献解读')

  return {
    version: REFERENCE_READER_VERSION,
    sourceHash,
    generatedAt: '',
    outlineStatus: outlineSeed.length ? 'partial' : 'idle',
    summaryStatus: 'idle',
    translationStatus: 'idle',
    studyStatus: 'idle',
    studyMarkdown: '',
    studySections: [],
    blockTranslations: {},
    sourceOutline: outlineSeed,
    outline: outlineSeed,
    paragraphs: nextParagraphs
  }
}

function normalizeOutlineInput(
  input: Array<any>,
  paragraphs: ReferenceReaderParagraph[],
  referenceTitle: string
): ReferenceReaderOutlineNode[] {
  const paragraphByAnchor = new Map(paragraphs.map((paragraph) => [paragraph.anchorId, paragraph]))
  const entries: Array<Pick<ReferenceReaderOutlineNode, 'title' | 'anchorId' | 'pageNumber' | 'level'>> = []

  const visit = (nodes: Array<any>, inheritedLevel = 1) => {
    nodes.forEach((node) => {
      const anchorId = String(node?.anchorId || '').trim()
      const paragraph = paragraphByAnchor.get(anchorId)
      if (!paragraph) return
      const title = normalizeOutlineTitle(
        String(node?.title || paragraph.text || paragraph.sectionTitle || referenceTitle),
        paragraph.text
      )
      if (!isMeaningfulSectionTitle(title)) return
      const level = Math.max(1, Math.min(4, Math.trunc(Number(node?.level) || inheritedLevel || 1)))
      entries.push({ title, anchorId, pageNumber: paragraph.pageNumber, level })
      if (Array.isArray(node?.children) && node.children.length > 0) {
        visit(node.children, Math.min(level + 1, 4))
      }
    })
  }

  visit(Array.isArray(input) ? input : [])
  if (!entries.length) {
    return getOutlineSeedFromParagraphs(paragraphs, referenceTitle)
  }

  const deduped = entries.filter(
    (item, index, list) => list.findIndex((entry) => entry.anchorId === item.anchorId) === index
  )
  return buildOutlineTree(deduped)
}

function getSectionRange(
  paragraphs: ReferenceReaderParagraph[],
  outline: ReferenceReaderOutlineNode[],
  anchorId: string,
  referenceTitle = '当前文献'
): { startIndex: number; endIndex: number; node: ReferenceReaderOutlineNode | null } {
  const paragraphIndexByAnchor = new Map(paragraphs.map((paragraph, index) => [paragraph.anchorId, index]))
  const primaryNodes = flattenOutlineTree(outline)
    .filter((node) => node.level === 1 && paragraphIndexByAnchor.has(node.anchorId))
    .sort(
      (left, right) =>
        (paragraphIndexByAnchor.get(left.anchorId) ?? 0) - (paragraphIndexByAnchor.get(right.anchorId) ?? 0)
    )
  const effectiveNodes =
    primaryNodes.length > 0
      ? primaryNodes
      : flattenOutlineTree(getOutlineSeedFromParagraphs(paragraphs, referenceTitle)).filter(
          (node) => node.level === 1 && paragraphIndexByAnchor.has(node.anchorId)
        )

  const directNode = effectiveNodes.find((node) => node.anchorId === anchorId) || null
  const anchorIndex = paragraphIndexByAnchor.get(anchorId) ?? 0
  const fallbackNode =
    effectiveNodes.filter((node) => (paragraphIndexByAnchor.get(node.anchorId) ?? 0) <= anchorIndex).slice(-1)[0] ||
    null
  const node = directNode || fallbackNode
  if (!node) {
    return {
      startIndex: Math.max(0, anchorIndex - SECTION_WINDOW_PADDING),
      endIndex: Math.min(paragraphs.length - 1, anchorIndex + SECTION_WINDOW_PADDING),
      node: null
    }
  }

  const nodeIndex = effectiveNodes.findIndex((item) => item.anchorId === node.anchorId)
  const startIndex = paragraphIndexByAnchor.get(node.anchorId) ?? anchorIndex
  const nextNode = effectiveNodes[nodeIndex + 1]
  const endIndex = Math.max(
    startIndex,
    Math.min(
      paragraphs.length - 1,
      nextNode ? (paragraphIndexByAnchor.get(nextNode.anchorId) ?? paragraphs.length) - 1 : paragraphs.length - 1
    )
  )

  return { startIndex, endIndex, node }
}

export async function getReferenceReaderOutlineSeed(params: {
  reference: Reference
  project: Project
}): Promise<ReferenceReaderOutlineNode[]> {
  const baseArtifacts = await ensureReferenceReaderArtifacts(params)
  return baseArtifacts.sourceOutline.length
    ? baseArtifacts.sourceOutline
    : baseArtifacts.outline.length
      ? baseArtifacts.outline
      : getOutlineSeedFromParagraphs(baseArtifacts.paragraphs, params.reference.title || '文献解读')
}

export async function getReferenceReaderSectionWindow(params: {
  reference: Reference
  project: Project
  anchorId: string
}): Promise<{
  refId: string
  anchorId: string
  title: string
  pageNumber: number
  startAnchorId: string
  endAnchorId: string
  paragraphs: Array<{
    anchorId: string
    pageNumber: number
    sectionTitle?: string
    text: string
    translation?: string
    label: string
  }>
}> {
  const artifacts = await ensureReferenceReaderArtifacts({ reference: params.reference, project: params.project })
  const { startIndex, endIndex, node } = getSectionRange(
    artifacts.paragraphs,
    artifacts.sourceOutline.length ? artifacts.sourceOutline : artifacts.outline,
    params.anchorId,
    params.reference.title || '当前文献'
  )
  const slice = artifacts.paragraphs.slice(startIndex, endIndex + 1)
  const title = node?.title || slice[0]?.sectionTitle || params.reference.title || '当前章节'

  return {
    refId: params.reference.id,
    anchorId: node?.anchorId || params.anchorId,
    title,
    pageNumber: slice[0]?.pageNumber || node?.pageNumber || 1,
    startAnchorId: slice[0]?.anchorId || params.anchorId,
    endAnchorId: slice[slice.length - 1]?.anchorId || params.anchorId,
    paragraphs: slice.map((paragraph) => ({
      anchorId: paragraph.anchorId,
      pageNumber: paragraph.pageNumber,
      sectionTitle: paragraph.sectionTitle,
      text: paragraph.text,
      translation: paragraph.translation,
      label: paragraph.label
    }))
  }
}

export async function applyReferenceReaderOutline(params: {
  reference: Reference
  project: Project
  outline: Array<any>
}): Promise<ReferenceReaderArtifacts> {
  const baseArtifacts = await ensureReferenceReaderArtifacts({ reference: params.reference, project: params.project })
  const nextOutline = normalizeOutlineInput(
    params.outline,
    baseArtifacts.paragraphs,
    params.reference.title || '文献解读'
  )
  return updateReferenceReaderArtifacts({
    project: params.project,
    reference: params.reference,
    ensureSourceHash: baseArtifacts.sourceHash,
    meta: {
      readerState: 'generating',
      readerJobState: 'running',
      readerJobStage: 'outline',
      readerProgress: estimateReaderProgress(baseArtifacts, 'outline'),
      readerJobId: params.reference.readerJobId,
      readerError: ''
    },
    updater: (current) => {
      const outline = normalizeOutlineNodes(nextOutline)
      const paragraphs = assignSectionTitlesToParagraphs(
        current.paragraphs,
        outline,
        params.reference.title || '文献解读'
      )
      return {
        ...current,
        sourceOutline: outline,
        outline,
        paragraphs,
        outlineStatus: computeOutlineStatus(outline)
      }
    }
  })
}

export async function applyReferenceReaderSectionSummaries(params: {
  reference: Reference
  project: Project
  summaries: Array<any>
}): Promise<ReferenceReaderArtifacts> {
  const baseArtifacts = await ensureReferenceReaderArtifacts({ reference: params.reference, project: params.project })
  const summaryMap = new Map<string, ReferenceReaderSectionSummary>()

  ;(Array.isArray(params.summaries) ? params.summaries : []).forEach((entry) => {
    const anchorId = String(entry?.anchorId || '').trim()
    const anchorParagraph = baseArtifacts.paragraphs.find((paragraph) => paragraph.anchorId === anchorId)
    if (!anchorId || !anchorParagraph) return
    const title = normalizeOutlineTitle(
      String(entry?.title || anchorParagraph.sectionTitle || anchorParagraph.text),
      anchorParagraph.sectionTitle || anchorParagraph.text
    )
    const summary = String(entry?.summary || '').trim()
    if (!isMeaningfulSummary(summary, title)) return
    summaryMap.set(anchorId, {
      anchorId,
      title,
      pageNumber: anchorParagraph.pageNumber,
      summary,
      summarySource: entry?.summarySource === 'manual' ? 'manual' : 'auto',
      updatedAt: new Date().toISOString()
    })
  })

  return updateReferenceReaderArtifacts({
    project: params.project,
    reference: params.reference,
    ensureSourceHash: baseArtifacts.sourceHash,
    meta: {
      readerState: 'generating',
      readerJobState: 'running',
      readerJobStage: 'study',
      readerProgress: estimateReaderProgress(baseArtifacts, 'summaries'),
      readerJobId: params.reference.readerJobId,
      readerError: ''
    },
    updater: (current) => {
      const outline = walkOutlineTree(current.outline, (node) => {
        const sectionSummary = summaryMap.get(node.anchorId)
        if (!sectionSummary) return node
        return {
          ...node,
          title: normalizeOutlineTitle(sectionSummary.title || node.title, node.title),
          summary: sectionSummary.summary,
          summarySource: sectionSummary.summarySource,
          updatedAt: sectionSummary.updatedAt
        }
      })

      const paragraphs = assignSectionTitlesToParagraphs(
        current.paragraphs.map((paragraph) => {
          const sectionSummary = summaryMap.get(paragraph.anchorId)
          if (!sectionSummary) {
            return {
              ...paragraph,
              summaryStatus: paragraph.summaryStatus === 'completed' ? 'completed' : paragraph.summaryStatus || 'idle'
            }
          }
          return {
            ...paragraph,
            sectionTitle: sectionSummary.title,
            summary: sectionSummary.summary,
            summaryStatus: 'completed' as const
          }
        }),
        outline,
        params.reference.title || '文献解读'
      )

      return {
        ...current,
        sourceOutline: outline,
        outline,
        paragraphs,
        summaryStatus: computeSummaryStatus(outline)
      }
    }
  })
}

export async function applyReferenceReaderStudyMarkdown(params: {
  reference: Reference
  project: Project
  markdown: string
  mergeAnchors?: string[]
  readerState?: Reference['readerState']
  jobState?: ReferenceReaderJobState
  jobStage?: ReaderJobStage
  progress?: number
}): Promise<ReferenceReaderArtifacts> {
  const studyWriteKey = getReferenceReaderStudyMarkdownPath(params.project, params.reference.id)
  if (readerStudyMarkdownWrites.has(studyWriteKey)) {
    throw new Error(
      'references_reader_apply_study_markdown 不可并发调用：同一文献的 AI 精读文件仍在写入中。失败原因：同一 study.md 写入冲突，请等待上一轮写入完成后再继续。'
    )
  }

  readerStudyMarkdownWrites.add(studyWriteKey)
  try {
    const baseArtifacts = await ensureReferenceReaderArtifacts({ reference: params.reference, project: params.project })
    const normalizedMarkdown = normalizeReferenceStudyMarkdownAssetUris(params.reference, params.markdown)
    const nextStudySections = parseReferenceReaderStudyMarkdown({
      markdown: normalizedMarkdown,
      paragraphs: baseArtifacts.paragraphs
    })
    const studyOutline = baseArtifacts.sourceOutline.length ? baseArtifacts.sourceOutline : baseArtifacts.outline
    const mergeAnchorSet = new Set(
      (params.mergeAnchors || []).map((anchorId) => String(anchorId || '').trim()).filter(Boolean)
    )

    if (mergeAnchorSet.size > 0) {
      const expectedSectionAnchors = resolveExpectedStudySectionAnchorsFromMergeAnchors({
        mergeAnchors: Array.from(mergeAnchorSet),
        outline: studyOutline,
        paragraphs: baseArtifacts.paragraphs,
        referenceTitle: params.reference.title || '当前文献'
      })
      const parsedSectionAnchorSet = new Set(nextStudySections.map((section) => section.anchorId))
      const missingAnchors = expectedSectionAnchors.filter((anchorId) => !parsedSectionAnchorSet.has(anchorId))

      if (missingAnchors.length > 0) {
        const titleByAnchor = new Map(
          baseArtifacts.paragraphs.map(
            (paragraph) => [paragraph.anchorId, paragraph.sectionTitle || paragraph.text] as const
          )
        )
        const missingTitles = missingAnchors.map((anchorId) => titleByAnchor.get(anchorId) || anchorId)
        throw new Error(`AI 精读 Markdown 缺少目标章节：${missingTitles.join('、')}`)
      }
    }

    return updateReferenceReaderArtifacts({
      project: params.project,
      reference: params.reference,
      ensureSourceHash: baseArtifacts.sourceHash,
      meta: {
        readerState: params.readerState || 'generating',
        readerJobState: params.jobState || 'running',
        readerJobStage: params.jobStage || 'study',
        readerProgress:
          params.progress ??
          estimateReaderProgress({ ...baseArtifacts, studyStatus: 'partial' }, params.jobStage || 'study'),
        readerJobId: params.reference.readerJobId,
        readerError: ''
      },
      updater: (current) => {
        const existingSections = Array.isArray(current.studySections) ? current.studySections : []
        const sectionMap = new Map(existingSections.map((section) => [section.anchorId, section]))
        let studySections = nextStudySections

        if (mergeAnchorSet.size > 0) {
          nextStudySections.forEach((section) => {
            if (mergeAnchorSet.has(section.anchorId)) {
              sectionMap.set(section.anchorId, section)
            }
          })
          studySections = Array.from(sectionMap.values())
        }

        const orderMap = new Map(
          flattenOutlineTree(current.sourceOutline.length ? current.sourceOutline : current.outline).map(
            (node, index) => [node.anchorId, index]
          )
        )
        studySections = studySections
          .map((section, index) => ({
            ...section,
            order: orderMap.get(section.anchorId) ?? section.order ?? index
          }))
          .sort((left, right) => left.order - right.order)

        const studyMarkdown = buildStudyMarkdownFromSections(studySections)
        const studyOutline = current.sourceOutline.length ? current.sourceOutline : current.outline
        const studyStatus = computeStudyStatus(studySections, studyOutline)

        return {
          ...current,
          studyMarkdown,
          studySections,
          studyStatus
        }
      }
    })
  } finally {
    readerStudyMarkdownWrites.delete(studyWriteKey)
  }
}

export async function applyReferenceReaderTranslations(params: {
  reference: Reference
  project: Project
  translations: ReaderTranslationEntry[]
  jobState?: ReferenceReaderJobState
  jobStage?: ReaderJobStage
  progress?: number
}): Promise<ReferenceReaderArtifacts> {
  const translations = params.translations
    .map((entry) => ({
      anchorId: String(entry.anchorId || '').trim(),
      translation: String(entry.translation || '').trim()
    }))
    .filter((entry) => entry.anchorId && entry.translation)
  const translationMap = new Map(translations.map((entry) => [entry.anchorId, entry.translation]))

  return updateReferenceReaderArtifacts({
    project: params.project,
    reference: params.reference,
    meta: {
      readerState: params.jobState === 'completed' ? 'ready' : 'generating',
      readerJobState: params.jobState || 'running',
      readerJobStage: params.jobStage || 'translations',
      readerProgress: params.progress,
      readerJobId: params.reference.readerJobId,
      readerError: ''
    },
    updater: (current) => {
      const paragraphs = current.paragraphs.map((paragraph) => {
        if (!translationMap.has(paragraph.anchorId)) return paragraph
        return {
          ...paragraph,
          translation: translationMap.get(paragraph.anchorId) || paragraph.translation,
          translationStatus: 'completed' as const
        }
      })
      return {
        ...current,
        paragraphs,
        translationStatus: computeTranslationStatus(paragraphs)
      }
    }
  })
}

export async function applyReferenceReaderBlockTranslations(params: {
  reference: Reference
  project: Project
  translations: ReaderBlockTranslationEntry[]
  jobState?: ReferenceReaderJobState
  jobStage?: ReaderJobStage
  progress?: number
}): Promise<ReferenceReaderArtifacts> {
  const translations = params.translations
    .map((entry) => ({
      blockId: String(entry.blockId || '').trim(),
      translation: String(entry.translation || '').trim()
    }))
    .filter((entry) => entry.blockId && entry.translation)
  return updateReferenceReaderArtifacts({
    project: params.project,
    reference: params.reference,
    meta: {
      readerState: params.jobState === 'completed' ? 'ready' : 'generating',
      readerJobState: params.jobState || 'running',
      readerJobStage: params.jobStage || 'translations',
      readerProgress: params.progress,
      readerJobId: params.reference.readerJobId,
      readerError: ''
    },
    updater: (current) => {
      const blockTranslations = {
        ...normalizeBlockTranslations(current.blockTranslations),
        ...Object.fromEntries(translations.map((entry) => [entry.blockId, entry.translation]))
      }
      const paragraphs = syncParagraphTranslationsFromBlockTranslations(current.paragraphs, blockTranslations)
      return {
        ...current,
        blockTranslations,
        paragraphs,
        translationStatus: computeTranslationStatus(paragraphs)
      }
    }
  })
}

async function markParagraphTranslationFailure(params: {
  reference: Reference
  project: Project
  anchorId: string
}): Promise<void> {
  await updateReferenceReaderArtifacts({
    project: params.project,
    reference: params.reference,
    meta: {
      readerState: 'generating',
      readerJobState: 'running',
      readerJobStage: 'translations',
      readerJobId: params.reference.readerJobId
    },
    updater: (current) => {
      const paragraphs = current.paragraphs.map((paragraph) =>
        paragraph.anchorId === params.anchorId ? { ...paragraph, translationStatus: 'failed' as const } : paragraph
      )
      return {
        ...current,
        paragraphs,
        translationStatus: computeTranslationStatus(paragraphs)
      }
    }
  })
}

async function loadReferenceReaderSemanticBlocks(reference: Reference): Promise<PdfSemanticBlockRecord[]> {
  const markdownPath = getEffectiveMarkdownPath(reference)
  if (!markdownPath) {
    return []
  }
  const blocks = await loadPaddleSemanticBlocks(markdownPath)
  return Array.isArray(blocks) ? blocks : []
}

function isTranslatableSemanticBlock(block: PdfSemanticBlockRecord): boolean {
  return TRANSLATABLE_LABELS.has(String(block.label || '').trim())
}

export async function ensureReferenceReaderBlockTranslations(params: {
  reference: Reference
  project: Project
  blockIds: string[]
  abortSignal?: ReaderAbortSignalRef
  onProgress?: (message: string) => void
}): Promise<Record<string, string>> {
  const requestedBlockIds = Array.from(
    new Set(params.blockIds.map((blockId) => String(blockId || '').trim()).filter(Boolean))
  )
  if (!requestedBlockIds.length) {
    return {}
  }

  const [artifacts, semanticBlocks] = await Promise.all([
    ensureReferenceReaderArtifacts({ reference: params.reference, project: params.project }),
    loadReferenceReaderSemanticBlocks(params.reference)
  ])
  const blockById = new Map(semanticBlocks.map((block) => [block.id, block] as const))
  const cachedTranslations = normalizeBlockTranslations(artifacts.blockTranslations)
  const pendingBlocks = requestedBlockIds
    .map((blockId) => blockById.get(blockId))
    .filter((block): block is PdfSemanticBlockRecord => Boolean(block && isTranslatableSemanticBlock(block)))
    .filter((block) => !cachedTranslations[block.id])

  if (pendingBlocks.length > 0) {
    const chunks = chunkTranslationBlocks(
      pendingBlocks.map((block) => ({
        blockId: block.id,
        text: normalizeWhitespace(block.text || block.markdown)
      }))
    )

    let completedChunks = 0
    for (const chunk of chunks) {
      throwIfReaderTaskAborted(params.abortSignal)
      params.onProgress?.(`正在翻译块 ${completedChunks + 1}/${chunks.length}...`)
      const translated = await requestReaderBlockTranslations(chunk, params.abortSignal)
      if (translated.length > 0) {
        await applyReferenceReaderBlockTranslations({
          reference: params.reference,
          project: params.project,
          translations: translated,
          jobState: params.reference.readerJobState || 'partial',
          jobStage: 'translations'
        })
        translated.forEach((entry) => {
          cachedTranslations[entry.blockId] = entry.translation
        })
      }
      completedChunks += 1
    }
  }

  return Object.fromEntries(
    requestedBlockIds
      .filter((blockId) => cachedTranslations[blockId])
      .map((blockId) => [blockId, cachedTranslations[blockId]])
  )
}

export async function ensureReferenceReaderAllTranslations(params: {
  reference: Reference
  project: Project
  abortSignal?: ReaderAbortSignalRef
  onProgress?: (message: string) => void
}): Promise<Record<string, string>> {
  const artifacts = await ensureReferenceReaderArtifacts({ reference: params.reference, project: params.project })
  const blockIds = Array.from(
    new Set(
      artifacts.paragraphs
        .flatMap((paragraph) => paragraph.blockIds)
        .map((blockId) => String(blockId || '').trim())
        .filter(Boolean)
    )
  )

  if (!blockIds.length) {
    return {}
  }

  return ensureReferenceReaderBlockTranslations({
    reference: params.reference,
    project: params.project,
    blockIds,
    abortSignal: params.abortSignal,
    onProgress: params.onProgress
  })
}

export async function ensureReferenceReaderParagraphTranslation(params: {
  reference: Reference
  project: Project
  anchorId: string
  abortSignal?: ReaderAbortSignalRef
}): Promise<string> {
  const artifacts = await ensureReferenceReaderArtifacts({ reference: params.reference, project: params.project })
  const paragraph = artifacts.paragraphs.find((entry) => entry.anchorId === params.anchorId)
  if (!paragraph) return ''
  if (String(paragraph.translation || '').trim()) {
    return paragraph.translation || ''
  }

  const translations = await ensureReferenceReaderBlockTranslations({
    reference: params.reference,
    project: params.project,
    blockIds: paragraph.blockIds,
    abortSignal: params.abortSignal
  })
  const translated = paragraph.blockIds.map((blockId) => translations[blockId]).filter(Boolean)
  if (!translated.length) {
    await markParagraphTranslationFailure(params)
    return ''
  }
  return translated.reduce((accumulator, item) => joinParagraphText(accumulator, item), '')
}

async function runTranslationWorkerPool(params: {
  reference: Reference
  project: Project
  baseArtifacts: ReferenceReaderArtifacts
  jobId: string
  abortSignal?: ReaderAbortSignalRef
  callbacks?: ReferenceReaderJobCallbacks
}): Promise<ReferenceReaderArtifacts> {
  const semanticBlocks = await loadReferenceReaderSemanticBlocks(params.reference)
  const cachedTranslations = normalizeBlockTranslations(params.baseArtifacts.blockTranslations)
  const targets = semanticBlocks
    .filter((block) => isTranslatableSemanticBlock(block) && !cachedTranslations[block.id])
    .map((block) => ({ blockId: block.id, text: normalizeWhitespace(block.text || block.markdown) }))
    .filter((block) => block.text)

  if (!targets.length) {
    return updateReferenceReaderArtifacts({
      project: params.project,
      reference: params.reference,
      ensureSourceHash: params.baseArtifacts.sourceHash,
      meta: {
        readerState: 'generating',
        readerJobState: 'running',
        readerJobStage: 'translations',
        readerProgress: estimateReaderProgress(
          { ...params.baseArtifacts, translationStatus: 'completed' },
          'translations'
        ),
        readerJobId: params.jobId,
        readerError: ''
      },
      updater: (current) => ({
        ...current,
        translationStatus: computeTranslationStatus(current.paragraphs)
      })
    })
  }

  await updateReferenceReaderArtifacts({
    project: params.project,
    reference: params.reference,
    ensureSourceHash: params.baseArtifacts.sourceHash,
    meta: {
      readerState: 'generating',
      readerJobState: 'running',
      readerJobStage: 'translations',
      readerProgress: estimateReaderProgress(params.baseArtifacts, 'translations'),
      readerJobId: params.jobId,
      readerError: ''
    },
    updater: (current) => ({
      ...current,
      translationStatus: current.translationStatus === 'completed' ? 'completed' : 'running'
    })
  })

  const chunks = chunkTranslationBlocks(targets)
  let completed = 0

  for (const chunk of chunks) {
    throwIfReaderTaskAborted(params.abortSignal)
    emitReaderStageUpdate(params.callbacks, `正在翻译文献文本块（${completed + 1}/${chunks.length}）...`)
    try {
      const translated = await requestReaderBlockTranslations(chunk, params.abortSignal)
      completed += 1
      if (translated.length) {
        await applyReferenceReaderBlockTranslations({
          reference: params.reference,
          project: params.project,
          translations: translated,
          jobState: 'running',
          jobStage: 'translations',
          progress: 72 + Math.round((completed / Math.max(chunks.length, 1)) * 22)
        })
      }
    } catch (error) {
      if (isReaderAbortError(error) || isReaderTranslationModelMissingError(error)) {
        throw error
      }
      completed += 1
      logger.warn('Reference reader block translation failed', error as Error)
    }
  }

  const latestReference = (await db.references.get(params.reference.id)) || params.reference
  return (await loadReferenceReaderArtifacts(latestReference, params.project)) || params.baseArtifacts
}

async function setReaderJobState(reference: Reference, meta: ReaderPersistMeta): Promise<void> {
  const now = meta.readerUpdatedAt || new Date().toISOString()
  await db.references.update(reference.id, {
    readerVersion: REFERENCE_READER_VERSION,
    readerState: meta.readerState,
    readerJobState: meta.readerJobState,
    readerJobStage: meta.readerJobStage,
    readerProgress: meta.readerProgress,
    readerUpdatedAt: now,
    readerError: meta.readerError,
    readerJobId: meta.readerJobId,
    readerGeneratedAt: meta.readerGeneratedAt
  })
}

function buildStudySectionGenerationPrompt(params: {
  reference: Reference
  sectionWindow: Awaited<ReturnType<typeof getReferenceReaderSectionWindow>>
}): string {
  const paragraphPayload = params.sectionWindow.paragraphs.map((paragraph, index) => ({
    index: index + 1,
    anchorId: paragraph.anchorId,
    pageNumber: paragraph.pageNumber,
    label: paragraph.label,
    sectionTitle: paragraph.sectionTitle,
    text: paragraph.text
  }))

  const contractLines = buildReferenceReaderSectionPromptRules({
    anchorId: params.sectionWindow.anchorId,
    title: params.sectionWindow.title
  })

  return [
    `请为文献《${params.reference.title || '当前文献'}》中的章节生成 AI 精读 Markdown。`,
    `章节锚点：${params.sectionWindow.anchorId}`,
    `章节标题：${params.sectionWindow.title}`,
    ...contractLines,
    '',
    JSON.stringify({
      refId: params.reference.id,
      section: {
        anchorId: params.sectionWindow.anchorId,
        title: params.sectionWindow.title,
        pageNumber: params.sectionWindow.pageNumber,
        startAnchorId: params.sectionWindow.startAnchorId,
        endAnchorId: params.sectionWindow.endAnchorId,
        paragraphs: paragraphPayload
      }
    })
  ].join('\n')
}

function buildStudySectionRetryPrompt(params: {
  reference: Reference
  sectionWindow: Awaited<ReturnType<typeof getReferenceReaderSectionWindow>>
  failureReason: string
  attempt: number
}): string {
  return [
    buildStudySectionGenerationPrompt({ reference: params.reference, sectionWindow: params.sectionWindow }),
    '',
    `上一次输出校验失败（当前即将进行第 ${params.attempt}/${MAX_STUDY_SECTION_RETRIES} 次尝试）。`,
    `失败原因：${params.failureReason}`,
    '请严格修正以上问题后重新生成。',
    '只允许输出最终 Markdown 正文，不要输出解释、道歉、思考过程、工具轨迹、状态文本或任何额外包裹。'
  ].join('\n')
}

type StudySectionMarkdownValidation = {
  markdown: string | null
  reason: string
}

function validateGeneratedStudySectionMarkdown(params: {
  anchorId: string
  title: string
  responseText: string
  paragraphs?: StudyParserParagraph[]
}): StudySectionMarkdownValidation {
  const cleaned = stripMarkdownCodeFence(String(params.responseText || '').trim())
  if (!cleaned) {
    return { markdown: null, reason: '输出为空。' }
  }
  if (INVALID_STUDY_MARKDOWN_PATTERN.test(cleaned)) {
    return { markdown: null, reason: '输出混入了工具轨迹、状态文本或思考过程。' }
  }

  const hasSectionHeading = /^##\s+\[anchor:[^\]]+\]\s+.+$/m.test(cleaned)
  if (!hasSectionHeading) {
    return { markdown: null, reason: '缺少 `## [anchor:...] 章节标题` 一级标题。' }
  }
  if (!/^###\s+概要\s*$/m.test(cleaned)) {
    return { markdown: null, reason: '缺少 `### 概要` 小节。' }
  }
  if (!/^###\s+流程讲解\s*$/m.test(cleaned)) {
    return { markdown: null, reason: '缺少 `### 流程讲解` 小节。' }
  }
  if (!/^###\s+关键点解读\s*$/m.test(cleaned)) {
    return { markdown: null, reason: '缺少 `### 关键点解读` 小节。' }
  }

  const parsedSections = parseReferenceReaderStudyMarkdown({
    markdown: cleaned,
    paragraphs: params.paragraphs || []
  })
  const targetSection =
    parsedSections.find((section) => section.anchorId === params.anchorId) ||
    parsedSections.find((section) => normalizeWhitespace(section.title) === normalizeWhitespace(params.title)) ||
    parsedSections[0]

  if (!targetSection) {
    return { markdown: null, reason: '无法从输出中解析出目标章节。' }
  }

  if (!hasMeaningfulFlowExplanation(targetSection.flowMarkdown || '')) {
    return { markdown: null, reason: '流程讲解缺少解释性正文，不能只有 Mermaid 图。' }
  }

  const meaningfulKeyPoints = targetSection.keyPoints.filter((keyPoint) => {
    const plainText = stripMarkdownToPlainText(keyPoint.markdown || keyPoint.plainText)
    return plainText.length >= 12 && !isPlaceholderStudyKeyPointTitle(keyPoint.title)
  })

  if (!meaningfulKeyPoints.length) {
    return { markdown: null, reason: '关键点解读缺少有效关键点，或仍是占位标题。' }
  }

  return { markdown: cleaned, reason: '' }
}

function normalizeGeneratedStudySectionMarkdown(params: {
  anchorId: string
  title: string
  responseText: string
  paragraphs?: StudyParserParagraph[]
}): string | null {
  return validateGeneratedStudySectionMarkdown(params).markdown
}

async function runReaderOutlineAndSummarySkill(params: {
  reference: Reference
  project: Project
  jobId: string
  focusAnchorId?: string
  callbacks?: ReferenceReaderJobCallbacks
}): Promise<void> {
  const { getModuleChatSystemPrompt } = await import('@renderer/pages/project/cross-generate/crossGeneratePrompts')

  const baseArtifacts = await ensureReferenceReaderArtifacts({ reference: params.reference, project: params.project })
  const currentArtifacts = (await loadReferenceReaderArtifacts(params.reference, params.project)) || baseArtifacts
  const availableSections = flattenOutlineTree(
    currentArtifacts.sourceOutline.length ? currentArtifacts.sourceOutline : currentArtifacts.outline
  ).filter((node) => node.level === 1 && isMeaningfulSectionTitle(node.title))
  const targetSections = params.focusAnchorId
    ? availableSections.filter((node) => node.anchorId === params.focusAnchorId)
    : availableSections

  if (!targetSections.length) {
    return
  }

  const extraContext = [
    `Current project: ${params.project.name || params.project.id}`,
    `Reference reader target: ${JSON.stringify({
      refId: params.reference.id,
      title: params.reference.title,
      jobId: params.jobId,
      mode: params.focusAnchorId ? 'single-section-study' : 'full-study'
    })}`
  ].join('\n')

  const systemPrompt = getModuleChatSystemPrompt('references', extraContext, params.project.dataPath)
  const generateFn = EasyIdeaAiService.createChatGenerateFn({
    systemPrompt,
    projectId: params.project.id,
    moduleKey: 'references',
    enableReasoning: false
  })

  const appliedSectionAnchors: string[] = []
  const generatedSectionsMarkdown: string[] = []
  const invalidSectionTitles: string[] = []

  for (const [index, sectionNode] of targetSections.entries()) {
    throwIfReaderTaskAborted(params.callbacks?.abortSignal)
    const sectionWindow = await getReferenceReaderSectionWindow({
      reference: params.reference,
      project: params.project,
      anchorId: sectionNode.anchorId
    })

    let normalizedSectionMarkdown: string | null = null
    let lastFailureReason = ''

    for (let attempt = 1; attempt <= MAX_STUDY_SECTION_RETRIES; attempt += 1) {
      throwIfReaderTaskAborted(params.callbacks?.abortSignal)
      emitReaderStageUpdate(
        params.callbacks,
        `正在生成 AI 精读章节 ${index + 1}/${targetSections.length}（第 ${attempt}/${MAX_STUDY_SECTION_RETRIES} 次尝试）：${sectionWindow.title}`
      )

      const promptContent =
        attempt === 1
          ? buildStudySectionGenerationPrompt({ reference: params.reference, sectionWindow })
          : buildStudySectionRetryPrompt({
              reference: params.reference,
              sectionWindow,
              failureReason: lastFailureReason || '输出不符合 AI 精读 Markdown 契约。',
              attempt
            })

      const responseText = await generateFn(
        [{ role: 'user', content: promptContent }],
        (displayText) => {
          params.callbacks?.onStreamingText?.(displayText)
          params.callbacks?.onMessageUpdate?.(displayText)
        },
        params.callbacks?.abortSignal?.controller?.signal
      )

      const validation = validateGeneratedStudySectionMarkdown({
        anchorId: sectionWindow.anchorId,
        title: sectionWindow.title,
        responseText,
        paragraphs: sectionWindow.paragraphs
      })

      if (validation.markdown) {
        normalizedSectionMarkdown = validation.markdown
        break
      }

      lastFailureReason = validation.reason || '输出不符合 AI 精读 Markdown 契约。'
      if (attempt < MAX_STUDY_SECTION_RETRIES) {
        emitReaderStageUpdate(
          params.callbacks,
          `章节“${sectionWindow.title}”第 ${attempt}/${MAX_STUDY_SECTION_RETRIES} 次尝试未通过校验：${lastFailureReason} 正在重试。`
        )
      }
    }

    if (!normalizedSectionMarkdown) {
      invalidSectionTitles.push(
        lastFailureReason ? `${sectionWindow.title}（${lastFailureReason}）` : sectionWindow.title
      )
      emitReaderStageUpdate(
        params.callbacks,
        `章节“${sectionWindow.title}”输出不符合 AI 精读 Markdown 契约，已保留旧结果。${lastFailureReason ? ` 失败原因：${lastFailureReason}` : ''}`
      )
      continue
    }

    generatedSectionsMarkdown.push(normalizedSectionMarkdown)
    appliedSectionAnchors.push(sectionWindow.anchorId)
    await applyReferenceReaderStudyMarkdown({
      reference: params.reference,
      project: params.project,
      markdown: generatedSectionsMarkdown.join('\n\n'),
      mergeAnchors: appliedSectionAnchors
    })
  }

  if (invalidSectionTitles.length > 0) {
    throw new Error(`AI 精读章节输出无效：${invalidSectionTitles.join('、')}`)
  }
}

export async function finalizeReferenceReaderJob(params: {
  reference: Reference
  project: Project
  error?: string
  jobId?: string
}): Promise<ReferenceReaderArtifacts> {
  const latestReference = (await db.references.get(params.reference.id)) || params.reference
  const artifacts =
    (await loadReferenceReaderArtifacts(latestReference, params.project)) ||
    createEmptyArtifacts(latestReference.readerSourceHash || '')
  const hadError = Boolean(params.error)
  const jobState = computeFinalJobState(artifacts, hadError)
  const generatedAt =
    jobState === 'completed'
      ? new Date().toISOString()
      : latestReference.readerGeneratedAt || artifacts.generatedAt || ''
  const finalizedArtifacts: ReferenceReaderArtifacts = {
    ...artifacts,
    generatedAt
  }
  return writeArtifactsAndReference(params.project, latestReference, finalizedArtifacts, {
    readerState: jobState === 'failed' ? 'error' : 'ready',
    readerJobState: jobState,
    readerJobStage: 'finalize',
    readerProgress: jobState === 'completed' ? 100 : estimateReaderProgress(finalizedArtifacts, 'finalize'),
    readerError: params.error || '',
    readerJobId: params.jobId || latestReference.readerJobId,
    readerGeneratedAt: generatedAt,
    readerUpdatedAt: new Date().toISOString()
  })
}

async function runReferenceReaderJob(params: {
  reference: Reference
  project: Project
  force?: boolean
  sourceHash: string
  jobId: string
  callbacks?: ReferenceReaderJobCallbacks
}): Promise<ReferenceReaderArtifacts> {
  const { reference, project, sourceHash, jobId, callbacks } = params
  let baseArtifacts = await ensureReferenceReaderArtifacts({ reference, project })

  await setReaderJobState(reference, {
    readerState: 'generating',
    readerJobState: 'running',
    readerJobStage: 'preprocess',
    readerProgress: 18,
    readerError: '',
    readerJobId: jobId,
    readerUpdatedAt: new Date().toISOString()
  })

  if (baseArtifacts.sourceHash !== sourceHash) {
    baseArtifacts = await ensureReferenceReaderArtifacts({
      reference: (await db.references.get(reference.id)) || reference,
      project
    })
  }

  let studyError = ''
  let translationError = ''

  await setReaderJobState(reference, {
    readerState: 'generating',
    readerJobState: 'running',
    readerJobStage: 'study',
    readerProgress: estimateReaderProgress({ ...baseArtifacts, studyStatus: 'partial' }, 'study'),
    readerError: '',
    readerJobId: jobId,
    readerUpdatedAt: new Date().toISOString()
  })

  await Promise.all([
    (async () => {
      try {
        await runReaderOutlineAndSummarySkill({ reference, project, jobId, callbacks })
      } catch (error) {
        studyError = error instanceof Error ? error.message : String(error)
        if (isReaderAbortError(error)) {
          callbacks?.onError?.('已停止当前 AI 精读任务')
        } else {
          logger.warn('Reference reader study generation failed', error as Error)
        }
      }
    })(),
    (async () => {
      try {
        await runTranslationWorkerPool({
          reference,
          project,
          baseArtifacts:
            (await loadReferenceReaderArtifacts((await db.references.get(reference.id)) || reference, project)) ||
            baseArtifacts,
          jobId,
          abortSignal: callbacks?.abortSignal,
          callbacks
        })
      } catch (error) {
        translationError = error instanceof Error ? error.message : String(error)
        if (!isReaderAbortError(error)) {
          logger.warn('Reference reader block translation failed', error as Error)
        }
      }
    })()
  ])

  const finalError = studyError || translationError
  const artifacts = await finalizeReferenceReaderJob({
    reference,
    project,
    jobId,
    error: finalError || undefined
  })
  if (finalError) {
    callbacks?.onError?.(finalError)
  } else {
    callbacks?.onFinalText?.('AI 精读已生成完成，左侧目录、精读卡片与翻译缓存已更新。')
  }
  return artifacts
}

export async function startReferenceReaderJob(params: {
  reference: Reference
  project: Project
  force?: boolean
  callbacks?: ReferenceReaderJobCallbacks
}): Promise<ReaderJobStartResult> {
  const { reference, project, force = false, callbacks } = params
  const markdownPath = getEffectiveMarkdownPath(reference)
  if (!markdownPath) {
    throw new Error('当前文献还没有可用于解读的 Markdown 结果')
  }

  const markdownText = await readMarkdownText(reference)
  const sourceHash = buildReferenceReaderSourceHash(reference, markdownText)
  const latestReference = (await db.references.get(reference.id)) || reference
  const currentJob = readerJobs.get(reference.id)
  if (
    currentJob &&
    latestReference.readerJobState &&
    ['queued', 'running'].includes(latestReference.readerJobState) &&
    (!force || currentJob.sourceHash === sourceHash)
  ) {
    return {
      jobId: latestReference.readerJobId || currentJob.jobId,
      started: false,
      state: latestReference.readerJobState,
      completion: currentJob.promise
    }
  }

  const jobId = uuid()
  await setReaderJobState(latestReference, {
    readerState: 'generating',
    readerJobState: 'queued',
    readerJobStage: 'preprocess',
    readerProgress: 0,
    readerError: '',
    readerJobId: jobId,
    readerUpdatedAt: new Date().toISOString()
  })

  const jobPromise = runReferenceReaderJob({
    reference: latestReference,
    project,
    force,
    sourceHash,
    jobId,
    callbacks
  }).finally(() => {
    const entry = readerJobs.get(reference.id)
    if (entry?.jobId === jobId) {
      readerJobs.delete(reference.id)
    }
  })

  readerJobs.set(reference.id, {
    jobId,
    sourceHash,
    promise: jobPromise
  })

  return { jobId, started: true, state: 'queued', completion: jobPromise }
}

export async function waitForReferenceReaderJobStage(params: {
  referenceId: string
  acceptableStates?: ReferenceReaderJobState[]
  timeoutMs?: number
}): Promise<Reference | undefined> {
  const timeoutMs = Math.max(1000, params.timeoutMs || 120000)
  const acceptableStates = params.acceptableStates || ['completed', 'partial', 'failed']
  const startedAt = Date.now()

  while (Date.now() - startedAt < timeoutMs) {
    const reference = await db.references.get(params.referenceId)
    if (reference?.readerJobState && acceptableStates.includes(reference.readerJobState)) {
      return reference
    }
    await new Promise((resolve) => window.setTimeout(resolve, 500))
  }

  return db.references.get(params.referenceId)
}

export async function getReferenceReaderJobState(params: { reference: Reference; project?: Project }): Promise<{
  refId: string
  jobId?: string
  readerState: Reference['readerState']
  readerJobState: ReferenceReaderJobState
  readerJobStage: ReaderJobStage
  readerProgress: number
  readerUpdatedAt?: string
  readerGeneratedAt?: string
  readerError?: string
  outlineStatus: ReferenceReaderArtifactStatus
  summaryStatus: ReferenceReaderArtifactStatus
  translationStatus: ReferenceReaderArtifactStatus
  paragraphCount: number
  outlineCount: number
}> {
  const artifacts = await loadReferenceReaderArtifacts(params.reference, params.project)
  return {
    refId: params.reference.id,
    jobId: params.reference.readerJobId,
    readerState: params.reference.readerState || 'idle',
    readerJobState: params.reference.readerJobState || 'idle',
    readerJobStage: params.reference.readerJobStage || 'idle',
    readerProgress: Math.max(0, Math.min(100, Math.trunc(Number(params.reference.readerProgress) || 0))),
    readerUpdatedAt: params.reference.readerUpdatedAt,
    readerGeneratedAt: params.reference.readerGeneratedAt,
    readerError: params.reference.readerError,
    outlineStatus: artifacts?.outlineStatus || 'idle',
    summaryStatus: artifacts?.summaryStatus || 'idle',
    translationStatus: artifacts?.translationStatus || 'idle',
    paragraphCount: artifacts?.paragraphs.length || 0,
    outlineCount: artifacts?.outline.length || 0
  }
}

export async function regenerateReferenceReaderSectionSummary(params: {
  reference: Reference
  project: Project
  anchorId: string
  callbacks?: ReferenceReaderJobCallbacks
}): Promise<ReferenceReaderArtifacts> {
  await ensureReferenceReaderArtifacts({ reference: params.reference, project: params.project })
  const jobId = params.reference.readerJobId || uuid()
  emitReaderStageUpdate(params.callbacks, '已接收章节精读重写任务，正在准备章节上下文。')
  await setReaderJobState(params.reference, {
    readerState: 'generating',
    readerJobState: 'running',
    readerJobStage: 'study',
    readerProgress: 56,
    readerError: '',
    readerJobId: jobId,
    readerUpdatedAt: new Date().toISOString()
  })

  try {
    emitReaderStageUpdate(params.callbacks, '已发送到右侧通用 AI 助手，正在重写当前章节的 AI 精读。')
    await runReaderOutlineAndSummarySkill({
      reference: params.reference,
      project: params.project,
      jobId,
      focusAnchorId: params.anchorId,
      callbacks: params.callbacks
    })
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    params.callbacks?.onError?.(errorMessage)
    return finalizeReferenceReaderJob({
      reference: params.reference,
      project: params.project,
      jobId,
      error: errorMessage
    })
  }

  const artifacts = await finalizeReferenceReaderJob({ reference: params.reference, project: params.project, jobId })
  params.callbacks?.onFinalText?.('当前章节的 AI 精读已更新，左侧目录与精读卡片已同步刷新。')
  return artifacts
}

export async function generateReferenceReaderArtifacts(params: {
  reference: Reference
  project: Project
  force?: boolean
  onProgress?: (progress: ReferenceReaderGenerationProgress) => void
}): Promise<ReferenceReaderArtifacts> {
  const { reference, project, force = false, onProgress } = params
  onProgress?.({ stage: 'preprocess', progress: 8, message: '正在准备 AI 精读任务...' })
  const startResult = await startReferenceReaderJob({ reference, project, force })
  const resolvedReference = await waitForReferenceReaderJobStage({
    referenceId: reference.id,
    acceptableStates: ['completed', 'partial', 'failed'],
    timeoutMs: 180000
  })
  const latestReference = resolvedReference || (await db.references.get(reference.id)) || reference
  const artifacts = await loadReferenceReaderArtifacts(latestReference, project)
  if (!artifacts) {
    throw new Error('AI 精读结果未生成成功')
  }
  const stage = latestReference.readerJobStage || 'finalize'
  onProgress?.({
    stage: stage === 'finalize' ? 'finalize' : stage,
    progress: Math.max(0, Math.min(100, Math.trunc(Number(latestReference.readerProgress) || 100))),
    message:
      latestReference.readerJobState === 'failed' ? latestReference.readerError || 'AI 精读生成失败' : 'AI 精读生成完成'
  })
  if (latestReference.readerJobState === 'failed' && !artifacts.paragraphs.length) {
    throw new Error(latestReference.readerError || `AI 精读后台任务失败（${startResult.jobId}）`)
  }
  return artifacts
}

export async function ensureReferenceReaderArtifacts(params: {
  reference: Reference
  project: Project
  onProgress?: (progress: ReferenceReaderGenerationProgress) => void
}): Promise<ReferenceReaderArtifacts> {
  const { reference, project, onProgress } = params
  const markdownText = await readMarkdownText(reference)
  const sourceHash = buildReferenceReaderSourceHash(reference, markdownText)

  const existing = await loadReferenceReaderArtifacts(reference, project)
  if (existing && existing.sourceHash === sourceHash && existing.paragraphs.length > 0) {
    return existing
  }

  onProgress?.({ stage: 'preprocess', progress: 12, message: '正在预处理文献段落...' })
  const baseArtifacts = await buildBaseArtifacts(reference, project)
  return writeArtifactsAndReference(project, reference, baseArtifacts, {
    readerState: reference.readerState === 'generating' ? 'generating' : 'idle',
    readerJobState: reference.readerJobState || 'idle',
    readerJobStage: reference.readerJobStage || 'preprocess',
    readerProgress: reference.readerProgress || 12,
    readerError: reference.readerError || '',
    readerJobId: reference.readerJobId,
    readerUpdatedAt: new Date().toISOString()
  })
}

export async function getReferenceReaderContextPayload(params: {
  reference: Reference
  anchorIds: string[]
}): Promise<ReferenceReaderParagraph[]> {
  const artifacts = await loadReferenceReaderArtifacts(params.reference)
  if (!artifacts) {
    return []
  }

  const requested = new Set(params.anchorIds.map((anchorId) => String(anchorId || '').trim()).filter(Boolean))
  return artifacts.paragraphs.filter((paragraph) => requested.has(paragraph.anchorId))
}

export async function getReferenceById(referenceId: string): Promise<Reference | undefined> {
  return db.references.get(referenceId)
}

export const __REFERENCE_READER_TEST__ = {
  getSectionRange,
  normalizeGeneratedStudySectionMarkdown,
  normalizeReaderArtifacts,
  parseReferenceReaderStudyMarkdown,
  resolveExpectedStudySectionAnchorsFromMergeAnchors,
  sanitizeStudyMermaidBlock
}
