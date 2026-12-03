/**
 * CrossModuleService - 跨模块数据读写统一服务
 * 为"一秒生成"功能提供各模块数据的读取和修改能力
 */
import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import {
  captureDatahubImageVersionFields,
  type DatahubImageVersionCaptureOptions
} from '@renderer/pages/project/datahub/datahubImageVersions'
import { normalizePlotlyManifest } from '@renderer/pages/project/datahub/plotly/plotlyUtils'
import type { MindMapNodeData } from '@renderer/pages/project/idea/components/MindMapNode'
import type { IdeaNodeBlock } from '@renderer/pages/project/idea/types/ideaBlocks'
import {
  findIdeaBlockPath,
  getIdeaNodeBlocks,
  mergeIdeaBlocksForEdit,
  normalizeIdeaBlocks,
  normalizeIdeaRelatedPapers,
  splitIdeaBlockIntoNodes
} from '@renderer/pages/project/idea/utils/ideaBlocks'
import { layoutTree } from '@renderer/pages/project/idea/utils/layoutTree'
import { normalizeIdeaText } from '@renderer/pages/project/idea/utils/normalizeIdeaText'
import {
  getReportStylesForTool,
  type HtmlDeckSlideInput,
  normalizeReportSpeakerNotesInput,
  reportExportDeck,
  reportGetDeck,
  reportResyncHtmlDeckSlidesJson,
  reportSaveHtmlDeck,
  reportUpdateHtmlDeckSpeakerNotes,
  reportValidateHtmlDeck
} from '@renderer/pages/project/report/htmlDeckService'
import {
  getReportStylePreset,
  normalizeReportStyleId,
  REPORT_DESIGN_BRIEF
} from '@renderer/pages/project/report/reportStyles'
import type { AISlide } from '@renderer/pages/project/report/slideEditor/ai/aiSlideTypes'
import { htmlSlidesToSlides } from '@renderer/pages/project/report/slideEditor/utils/htmlToSlides'
import { parseGeneratedHtml } from '@renderer/pages/project/report/templateService'
import { CodingWorkspaceGateway } from '@renderer/services/CodingWorkspaceGateway'
import { EVENT_NAMES, EventEmitter } from '@renderer/services/EventService'
import {
  parseReadingNoteBlockLinks,
  type ReadingNoteCreateInput,
  ReadingNotesService,
  type ReadingNoteUpdateInput
} from '@renderer/services/ReadingNotesService'
import {
  buildReferenceLandingPageUrl,
  buildReferencePdfVerificationUrls,
  downloadReferencePdfForReference,
  fetchReferenceWebMarkdownForReference,
  parseReferencePdfWithPaddleOcrForReference
} from '@renderer/services/ReferencePdfService'
import {
  applyReferenceReaderOutline,
  applyReferenceReaderSectionSummaries,
  applyReferenceReaderStudyMarkdown,
  applyReferenceReaderTranslations,
  ensureReferenceReaderArtifacts,
  finalizeReferenceReaderJob,
  generateReferenceReaderArtifacts,
  getReferenceReaderContextPayload,
  getReferenceReaderJobState,
  getReferenceReaderOutlineSeed,
  getReferenceReaderSectionWindow,
  getReferenceReaderStudyTargetAnchorIds,
  loadReferenceReaderArtifacts,
  startReferenceReaderJob,
  translateReferenceReaderSegments
} from '@renderer/services/ReferenceReaderService'
import type { ActiveCodingWorkspace, IdeaMap, ReferenceReaderParagraph } from '@renderer/types/easyidea'
import type { NotesTreeNode } from '@renderer/types/note'
import type { ReadingNoteBlockLink } from '@renderer/types/readingNote'
import { normalizeAuthorsJson } from '@renderer/utils/referenceAuthors'
import type {
  CodeGraphLayer,
  CodeGraphPatchMutation,
  CodeGraphSemanticNodePatch,
  CodeGraphSemanticTourStepPatch
} from '@shared/codeGraph'
import type { Edge, Node } from '@xyflow/react'

import {
  createDatahubAssetReference,
  createReferenceImageAssetReference,
  getDatahubAssetVariants,
  resolveProjectAssetReference
} from './AssetReferenceService'

const logger = loggerService.withContext('CrossModuleService')

type NoteToolBlockKeyResolution = {
  key: string
  matchedBy: 'anchorId' | 'blockId'
  paragraph: ReferenceReaderParagraph
}

function normalizeAnchorIds(anchorIds?: string[]): string[] {
  return Array.from(new Set((anchorIds || []).map((anchorId) => String(anchorId || '').trim()).filter(Boolean)))
}

function normalizeNoteToolString(value: unknown): string {
  if (value === null || value === undefined) {
    return ''
  }
  return String(value).trim()
}

function getObjectRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  return value as Record<string, unknown>
}

function normalizeNoteToolRect(value: unknown): ReadingNoteBlockLink['rects'][number] | null {
  const rect = getObjectRecord(value)
  if (!rect) {
    return null
  }

  const left = Number(rect.left)
  const top = Number(rect.top)
  const width = Number(rect.width)
  const height = Number(rect.height)
  if (![left, top, width, height].every(Number.isFinite)) {
    return null
  }

  return { left, top, width, height }
}

function normalizeNoteToolRects(value: unknown): ReadingNoteBlockLink['rects'] {
  if (!Array.isArray(value)) {
    return []
  }

  return value
    .map((rect) => normalizeNoteToolRect(rect))
    .filter((rect): rect is ReadingNoteBlockLink['rects'][number] => Boolean(rect))
}

function normalizeNoteToolPageNumber(value: unknown, fallback: number): number {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : fallback
}

function createNoteToolBlockLinkFromParagraph(
  referenceId: string,
  resolution: NoteToolBlockKeyResolution
): ReadingNoteBlockLink {
  const { key, matchedBy, paragraph } = resolution
  const paragraphBlockId = normalizeNoteToolString(paragraph.blockIds?.[0])
  const blockId = matchedBy === 'blockId' ? key : paragraphBlockId || paragraph.anchorId

  return {
    referenceId,
    blockId,
    pageNumber: Number.isFinite(Number(paragraph.pageNumber)) ? Number(paragraph.pageNumber) : 0,
    rects: normalizeNoteToolRects(paragraph.rects),
    text:
      normalizeNoteToolString(paragraph.text) ||
      normalizeNoteToolString(paragraph.markdown) ||
      normalizeNoteToolString(paragraph.summary) ||
      key,
    sectionTitle:
      normalizeNoteToolString(paragraph.sectionTitle) ||
      normalizeNoteToolString(paragraph.labelDisplayName) ||
      normalizeNoteToolString(paragraph.label) ||
      undefined,
    anchorId: normalizeNoteToolString(paragraph.anchorId) || undefined
  }
}

async function loadReaderParagraphsForNoteLinkResolution(
  referenceId?: string,
  projectId?: string
): Promise<ReferenceReaderParagraph[]> {
  const normalizedReferenceId = normalizeNoteToolString(referenceId)
  if (!normalizedReferenceId) {
    return []
  }

  const reference = await db.references.get(normalizedReferenceId)
  if (!reference) {
    return []
  }

  try {
    const project = await db.projects.get(reference.projectId || projectId || '')
    const artifacts = project
      ? (await loadReferenceReaderArtifacts(reference, project)) ||
        (await ensureReferenceReaderArtifacts({ reference, project }))
      : await loadReferenceReaderArtifacts(reference)
    return artifacts?.paragraphs || []
  } catch (error) {
    logger.warn('Failed to resolve note block links from reference reader artifacts', {
      error: error instanceof Error ? error.message : String(error),
      referenceId: normalizedReferenceId
    })
    return []
  }
}

function createNoteToolBlockLinkResolver(
  paragraphs: ReferenceReaderParagraph[]
): (key: string) => NoteToolBlockKeyResolution | null {
  const byAnchorId = new Map<string, ReferenceReaderParagraph>()
  const byBlockId = new Map<string, ReferenceReaderParagraph>()

  for (const paragraph of paragraphs) {
    const anchorId = normalizeNoteToolString(paragraph.anchorId)
    if (anchorId && !byAnchorId.has(anchorId)) {
      byAnchorId.set(anchorId, paragraph)
    }

    for (const blockId of paragraph.blockIds || []) {
      const normalizedBlockId = normalizeNoteToolString(blockId)
      if (normalizedBlockId && !byBlockId.has(normalizedBlockId)) {
        byBlockId.set(normalizedBlockId, paragraph)
      }
    }
  }

  return (rawKey: string) => {
    const key = normalizeNoteToolString(rawKey)
    if (!key) {
      return null
    }

    const anchorMatch = byAnchorId.get(key)
    if (anchorMatch) {
      return { key, matchedBy: 'anchorId', paragraph: anchorMatch }
    }

    const blockMatch = byBlockId.get(key)
    if (blockMatch) {
      return { key, matchedBy: 'blockId', paragraph: blockMatch }
    }

    return null
  }
}

function normalizeNoteToolBlockLinkObject(
  value: Record<string, unknown>,
  referenceId: string,
  resolveBlockKey: (key: string) => NoteToolBlockKeyResolution | null
): ReadingNoteBlockLink | null {
  const explicitReferenceId = normalizeNoteToolString(value.referenceId)
  const explicitAnchorId = normalizeNoteToolString(value.anchorId)
  const explicitBlockId = normalizeNoteToolString(value.blockId)
  const anchorResolution = explicitAnchorId ? resolveBlockKey(explicitAnchorId) : null
  const blockResolution = explicitBlockId ? resolveBlockKey(explicitBlockId) : null
  const resolution = anchorResolution || blockResolution
  const resolvedLink = resolution ? createNoteToolBlockLinkFromParagraph(referenceId, resolution) : null
  const rects = normalizeNoteToolRects(value.rects)
  const blockId =
    resolution?.matchedBy === 'anchorId'
      ? resolvedLink?.blockId || explicitBlockId || explicitAnchorId
      : explicitBlockId || resolvedLink?.blockId || explicitAnchorId
  const text =
    normalizeNoteToolString(value.text) || resolvedLink?.text || explicitAnchorId || explicitBlockId || undefined
  const normalizedReferenceId = explicitReferenceId || resolvedLink?.referenceId || referenceId

  if (!normalizedReferenceId && !blockId && !text && rects.length === 0) {
    return null
  }

  return {
    referenceId: normalizedReferenceId,
    blockId,
    pageNumber: normalizeNoteToolPageNumber(value.pageNumber, resolvedLink?.pageNumber ?? 0),
    rects: rects.length > 0 ? rects : resolvedLink?.rects || [],
    text: text || '',
    sectionTitle: normalizeNoteToolString(value.sectionTitle) || resolvedLink?.sectionTitle,
    anchorId: explicitAnchorId || resolvedLink?.anchorId || undefined,
    createdFromSelection: value.createdFromSelection ? true : undefined
  }
}

function dedupeNoteToolBlockLinks(blockLinks: ReadingNoteBlockLink[]): ReadingNoteBlockLink[] {
  const byKey = new Map<string, ReadingNoteBlockLink>()

  for (const link of blockLinks) {
    const key = [link.referenceId, link.anchorId || '', link.blockId, link.pageNumber].join(':')
    if (!byKey.has(key)) {
      byKey.set(key, link)
    }
  }

  return Array.from(byKey.values())
}

async function normalizeNoteToolBlockLinks(params: {
  blockLinks?: unknown
  projectId?: string
  referenceId?: string
}): Promise<ReadingNoteBlockLink[]> {
  const rawBlockLinks = Array.isArray(params.blockLinks) ? params.blockLinks : []
  if (rawBlockLinks.length === 0) {
    return []
  }

  const referenceId = normalizeNoteToolString(params.referenceId)
  const paragraphs = await loadReaderParagraphsForNoteLinkResolution(referenceId, params.projectId)
  const resolveBlockKey = createNoteToolBlockLinkResolver(paragraphs)
  const normalizedLinks: ReadingNoteBlockLink[] = []

  for (const rawLink of rawBlockLinks) {
    const stringKey = typeof rawLink === 'string' ? normalizeNoteToolString(rawLink) : ''
    if (stringKey) {
      const resolution = resolveBlockKey(stringKey)
      normalizedLinks.push(
        resolution
          ? createNoteToolBlockLinkFromParagraph(referenceId, resolution)
          : {
              referenceId,
              blockId: stringKey,
              pageNumber: 0,
              rects: [],
              text: stringKey,
              anchorId: stringKey
            }
      )
      continue
    }

    const objectLink = getObjectRecord(rawLink)
    if (!objectLink) {
      continue
    }

    const normalizedLink = normalizeNoteToolBlockLinkObject(objectLink, referenceId, resolveBlockKey)
    if (normalizedLink) {
      normalizedLinks.push(normalizedLink)
    }
  }

  return dedupeNoteToolBlockLinks(normalizedLinks)
}

function extractStudyMarkdownAnchorIds(markdown: string): string[] {
  const content = String(markdown || '').replace(/\r\n/g, '\n')
  const anchorIds = new Set<string>()
  for (const match of content.matchAll(/^##\s+\[anchor:\s*([^\]]+)\]/gm)) {
    const anchorId = String(match[1] || '').trim()
    if (anchorId) {
      anchorIds.add(anchorId)
    }
  }
  return Array.from(anchorIds)
}

function haveSameAnchorSet(left: string[], right: string[]): boolean {
  if (left.length !== right.length) {
    return false
  }
  const rightSet = new Set(right)
  return left.every((anchorId) => rightSet.has(anchorId))
}

// ============ Types ============

export type ModuleType = 'idea' | 'coding' | 'writing' | 'report' | 'datahub' | 'references' | 'journals' | 'git'

export interface ModuleSubItem {
  id: string
  name: string
  type: string // itemType or mode
  moduleType: ModuleType
}

interface ReportSlideInventoryEntry {
  pageNumber: number
  slideIndex: number
  slideId: string
  previewText: string
  rawSlide?: any
  rawHtml?: string
}

interface ReportSlideInventory {
  mode: 'slide_editor' | 'html' | 'none'
  totalSlides: number
  entries: ReportSlideInventoryEntry[]
}

interface CodingWorkspaceListEntry {
  path: string
  isDirectory: boolean
}

interface CodingWorkspaceListResult {
  entries: CodingWorkspaceListEntry[]
  truncated: boolean
}

interface FlattenedCodingWorkspaceEntry {
  path: string
  isDirectory: boolean
  depth: number
}

const ideaMapMutationQueues = new Map<string, Promise<unknown>>()

async function runIdeaMapMutationLocked<T>(
  mapId: string,
  operation: () => Promise<T>,
  mutationName: string = 'unknown'
): Promise<T> {
  const previous = ideaMapMutationQueues.get(mapId) || Promise.resolve()
  let release!: () => void
  const current = new Promise<void>((resolve) => {
    release = resolve
  })
  ideaMapMutationQueues.set(
    mapId,
    previous.then(() => current)
  )

  const queueWaitStartedAt = Date.now()
  await previous
  const queueWaitMs = Date.now() - queueWaitStartedAt
  if (queueWaitMs >= 100) {
    logger.info('Idea map mutation waited for lock', {
      mapId,
      mutationName,
      queueWaitMs
    })
  }
  try {
    return await operation()
  } finally {
    release()
    if (ideaMapMutationQueues.get(mapId) === current) {
      ideaMapMutationQueues.delete(mapId)
    }
  }
}

interface FlattenedCodingWorkspaceResult {
  entries: FlattenedCodingWorkspaceEntry[]
  truncated: boolean
}

type CodingFileWriteResult = {
  success: boolean
  blocked?: boolean
  error?: string
  fileName?: string
  filePath?: string
  graphStatus?: string
  graphUpdated?: boolean
  graphUpdateError?: string
  affectedNodes?: string[]
  newChars?: number
  replacedChars?: number
  replaceEntireFile?: boolean
  verified?: boolean
  workspaceKind?: ActiveCodingWorkspace['kind']
  workspaceRoot?: string
}

type CodingEditFileInput = {
  content?: string
  newContent?: string
  oldContent?: string
  replaceEntireFile?: boolean
}

interface RemoteCodingWorkspaceSnapshot {
  entries: FlattenedCodingWorkspaceEntry[]
  truncated: boolean
  fallbackReason?: 'timeout' | 'error'
}

type IdeaGraphNode = Node<MindMapNodeData>
type IdeaGraphEdge = Edge

function formatCodingGraphSummaryForTool(
  graphResult: Awaited<ReturnType<typeof CodingWorkspaceGateway.codeGraphGetGraph>>
) {
  const { graph } = graphResult
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]))
  const summary = graph.summary
  const entryNodes = summary.entryNodeIds
    .map((nodeId) => nodeById.get(nodeId))
    .filter((node): node is NonNullable<typeof node> => Boolean(node))
    .slice(0, 8)
  const keyNodes = summary.keyNodeIds
    .map((nodeId) => nodeById.get(nodeId))
    .filter((node): node is NonNullable<typeof node> => Boolean(node))
    .slice(0, 12)
  const tour = graph.tour.slice(0, 5)

  return [
    `代码图谱已就绪：${summary.fileCount} 文件，${summary.functionCount} 函数，${summary.classCount} 类，${summary.edgeCount} 关系。`,
    entryNodes.length > 0 ? `入口候选：${entryNodes.map((node) => node.path || node.name).join('；')}` : '',
    keyNodes.length > 0
      ? `关键节点：${keyNodes.map((node) => `${node.name}${node.path ? `(${node.path})` : ''}`).join('；')}`
      : '',
    tour.length > 0 ? `推荐阅读路径：${tour.map((step) => `${step.order}. ${step.title}`).join('；')}` : '',
    `提示：图谱工具只做确定性读取/搜索/写入，不调用 AI；解释、总结和语义增强必须在当前可见 OpenCode 会话中完成。`
  ]
    .filter(Boolean)
    .join('\n')
}

async function patchCodingGraphAfterWrite(
  projectId: string,
  projectDataPath: string,
  params: {
    files: string[]
    mutation: CodeGraphPatchMutation
  }
): Promise<Pick<CodingFileWriteResult, 'affectedNodes' | 'graphStatus' | 'graphUpdated' | 'graphUpdateError'>> {
  try {
    const status = await CodingWorkspaceGateway.codeGraphStatus(projectId, projectDataPath)
    if (!status.supported || !status.exists) {
      return {
        graphStatus: status.status,
        graphUpdated: false
      }
    }

    const patchResult = await CodingWorkspaceGateway.codeGraphPatchFiles(projectId, projectDataPath, {
      files: params.files,
      mutation: params.mutation
    })

    return {
      affectedNodes: patchResult.affectedNodes,
      graphStatus: patchResult.status.status,
      graphUpdated: patchResult.graphUpdated,
      graphUpdateError: patchResult.success ? undefined : patchResult.error
    }
  } catch (error) {
    return {
      graphUpdated: false,
      graphUpdateError: error instanceof Error ? error.message : String(error)
    }
  }
}

const REPORT_SUPPORTED_AI_SLIDE_TYPES = new Set([
  'cover',
  'contents',
  'transition',
  'content',
  'chart',
  'table',
  'figure',
  'svg',
  'diagram',
  'end'
])

function relayoutIdeaGraph(nodes: IdeaGraphNode[], edges: IdeaGraphEdge[]): IdeaGraphNode[] {
  if (nodes.length <= 1 || edges.length === 0) {
    return nodes
  }

  return layoutTree(nodes, edges)
}

function createDefaultIdeaNodes(projectName?: string): IdeaGraphNode[] {
  return [
    {
      id: 'root',
      type: 'rootNode',
      position: { x: 400, y: 50 },
      data: { label: projectName || '输入你的研究方向' }
    }
  ]
}

function createIdeaGraphNodeId(): string {
  return globalThis.crypto?.randomUUID?.() || `node_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

function summarizeIdeaBlockForTool(block: IdeaNodeBlock): Record<string, unknown> {
  return {
    id: block.id,
    title: block.title,
    summary: block.summary,
    annotation: block.annotation
  }
}

function buildIdeaMainBranchNodeIds(edges: IdeaGraphEdge[], mainBranchNodeId?: string | null): Set<string> {
  if (!mainBranchNodeId) {
    return new Set<string>()
  }

  const nodeIds = new Set<string>()
  let currentId: string | null = mainBranchNodeId
  while (currentId) {
    nodeIds.add(currentId)
    const parentEdge = edges.find((edge) => edge.target === currentId && !edge.data?.isSideConnection)
    currentId = parentEdge ? parentEdge.source : null
  }

  const collectDescendants = (nodeId: string) => {
    const childEdges = edges.filter((edge) => edge.source === nodeId && !edge.data?.isSideConnection)
    for (const childEdge of childEdges) {
      if (!nodeIds.has(childEdge.target)) {
        nodeIds.add(childEdge.target)
        collectDescendants(childEdge.target)
      }
    }
  }

  collectDescendants(mainBranchNodeId)
  return nodeIds
}

function getValidIdeaMainBranchNodeId(nodes: Array<{ id?: string }>, mainBranchNodeId?: string | null): string | null {
  const normalizedMainBranchNodeId = String(mainBranchNodeId || '').trim()
  if (!normalizedMainBranchNodeId) {
    return null
  }
  return nodes.some((node) => node.id === normalizedMainBranchNodeId) ? normalizedMainBranchNodeId : null
}

const REPORT_STRUCTURAL_AI_SLIDE_TYPES = new Set(['cover', 'contents', 'end'])

const REPORT_AI_SLIDE_TYPE_ALIASES: Record<string, string> = {
  title: 'cover',
  cover_page: 'cover',
  front_page: 'cover',
  opening: 'cover',
  toc: 'contents',
  agenda: 'contents',
  outline: 'contents',
  catalog: 'contents',
  index: 'contents',
  table_of_contents: 'contents',
  section: 'transition',
  chapter: 'transition',
  divider: 'transition',
  part: 'transition',
  section_break: 'transition',
  chapter_break: 'transition',
  text: 'content',
  bullet: 'content',
  bullets: 'content',
  points: 'content',
  paragraph: 'content',
  summary: 'content',
  conclusion: 'content',
  conclusions: 'content',
  graph: 'chart',
  plot: 'chart',
  histogram: 'chart',
  line_chart: 'chart',
  bar_chart: 'chart',
  grouped_bar: 'chart',
  stacked_bar: 'chart',
  horizontal_bar: 'chart',
  donut: 'chart',
  doughnut: 'chart',
  matrix: 'table',
  comparison: 'table',
  comparison_table: 'table',
  single_figure: 'figure',
  double_figure: 'figure',
  single_table: 'table',
  double_table: 'table',
  figure_table: 'figure',
  image: 'figure',
  picture: 'figure',
  illustration: 'figure',
  photo: 'figure',
  screenshot: 'figure',
  vector: 'svg',
  flowchart: 'diagram',
  workflow: 'diagram',
  architecture: 'diagram',
  framework: 'diagram',
  process: 'diagram',
  mindmap: 'diagram',
  thanks: 'end',
  thankyou: 'end',
  thank_you: 'end',
  thank_you_slide: 'end',
  closing: 'end',
  ending: 'end',
  qa: 'end',
  q_a: 'end'
}

function pickFirstNonEmptyText(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  }
  return ''
}

function normalizeCodingPath(value: string): string {
  return String(value || '')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .trim()
}

function normalizeTextForFileVerification(value: string): string {
  return String(value || '')
    .replace(/\r\n/g, '\n')
    .trimEnd()
}

function countNormalizedLines(value: string): number {
  return String(value || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n').length
}

function resolveCodingWorkspacePath(rootPath: string, targetPath: string): string {
  const normalizedRootPath = normalizeCodingPath(rootPath).replace(/\/$/, '') || '/'
  const normalizedTargetPath = normalizeCodingPath(targetPath)
  if (!normalizedTargetPath) {
    return normalizedRootPath
  }
  if (normalizedTargetPath.startsWith('/')) {
    return normalizedTargetPath
  }
  return `${normalizedRootPath}/${normalizedTargetPath}`.replace(/\/+/g, '/')
}

function getCodingPathBaseNamePreserveCase(targetPath: string): string {
  const normalized = normalizeCodingPath(targetPath).replace(/\/+$/, '')
  if (!normalized) return ''
  const segments = normalized.split('/').filter(Boolean)
  return segments[segments.length - 1] || normalized
}

function normalizeCodingWorkspaceTargetPath(rootPath: string, targetPath: string): string {
  const normalizedRootPath = normalizeCodingPath(rootPath).replace(/\/$/, '') || '/'
  const normalizedTargetPath = normalizeCodingPath(targetPath).replace(/^\.\//, '').replace(/\/+$/, '')

  if (!normalizedTargetPath) {
    return ''
  }

  const workspaceBaseName = getCodingPathBaseNamePreserveCase(normalizedRootPath)
  if (workspaceBaseName) {
    const lowerTargetPath = normalizedTargetPath.toLowerCase()
    const lowerWorkspaceBaseName = workspaceBaseName.toLowerCase()
    if (lowerTargetPath === lowerWorkspaceBaseName) {
      return ''
    }
    if (lowerTargetPath.startsWith(`${lowerWorkspaceBaseName}/`)) {
      return normalizedTargetPath.slice(workspaceBaseName.length + 1)
    }
  }

  const normalizedRootPathLower = normalizedRootPath.toLowerCase()
  if (normalizedTargetPath.toLowerCase().startsWith(`${normalizedRootPathLower}/`)) {
    return normalizedTargetPath.slice(normalizedRootPath.length + 1)
  }

  return normalizedTargetPath
}

function getCodingPathDirName(targetPath: string): string {
  const normalized = normalizeCodingPath(targetPath).replace(/\/+$/, '')
  if (!normalized || normalized === '/') {
    return ''
  }

  const separatorIndex = normalized.lastIndexOf('/')
  if (separatorIndex < 0) {
    return ''
  }
  if (separatorIndex === 0) {
    return '/'
  }
  return normalized.slice(0, separatorIndex)
}

const CODING_SOURCE_EXTENSIONS = ['.py', '.ts', '.tsx', '.js', '.jsx', '.java', '.cpp', '.c', '.go', '.rs']

const REMOTE_WORKSPACE_TREE_TIMEOUT_MS = 5000
const REMOTE_WORKSPACE_LIST_TIMEOUT_MS = 3000
const REMOTE_WORKSPACE_STAT_TIMEOUT_MS = 1500
const REMOTE_WORKSPACE_READ_TIMEOUT_MS = 2500
const REMOTE_WORKSPACE_TIMEOUT_PREFIX = 'REMOTE_WORKSPACE_TIMEOUT'

const CODING_DISCOVERY_FILE_NAMES = new Set([
  'package.json',
  'tsconfig.json',
  'jsconfig.json',
  'pnpm-workspace.yaml',
  'pnpm-lock.yaml',
  'yarn.lock',
  'package-lock.json',
  'requirements.txt',
  'pyproject.toml',
  'setup.py',
  'go.mod',
  'cargo.toml',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'cmakelists.txt',
  'makefile',
  'readme.md'
])

function getCodingPathBaseName(targetPath: string): string {
  const normalized = normalizeCodingPath(targetPath).replace(/\/+$/, '')
  if (!normalized) return ''
  const segments = normalized.split('/').filter(Boolean)
  return (segments[segments.length - 1] || normalized).toLowerCase()
}

function isCodingSourceFilePath(targetPath: string): boolean {
  const lowerPath = normalizeCodingPath(targetPath).toLowerCase()
  return CODING_SOURCE_EXTENSIONS.some((ext) => lowerPath.endsWith(ext))
}

function isCodingDiscoveryFilePath(targetPath: string): boolean {
  return CODING_DISCOVERY_FILE_NAMES.has(getCodingPathBaseName(targetPath))
}

function createRemoteWorkspaceTimeoutMessage(operation: string): string {
  return `${REMOTE_WORKSPACE_TIMEOUT_PREFIX}:${operation}`
}

function isRemoteWorkspaceTimeout(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith(`${REMOTE_WORKSPACE_TIMEOUT_PREFIX}:`)
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, timeoutMessage: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs)
  })

  try {
    return await Promise.race([promise, timeoutPromise])
  } finally {
    if (timer) {
      clearTimeout(timer)
    }
  }
}

function flattenCodingWorkspaceNodes(nodes: NotesTreeNode[], maxEntries = 500): FlattenedCodingWorkspaceResult {
  const entries: FlattenedCodingWorkspaceEntry[] = []
  let truncated = false

  const walk = (currentNodes: NotesTreeNode[], depth: number) => {
    for (const node of currentNodes || []) {
      if (entries.length >= maxEntries) {
        truncated = true
        return
      }

      entries.push({
        path: normalizeCodingPath(node.externalPath || node.treePath || node.name),
        isDirectory: node.type === 'folder',
        depth
      })

      if (node.children?.length) {
        walk(node.children, depth + 1)
        if (truncated) {
          return
        }
      }
    }
  }

  walk(nodes || [], 0)
  return { entries, truncated }
}

function scoreCodingWorkspaceEntry(entry: FlattenedCodingWorkspaceEntry): number {
  const lowerPath = normalizeCodingPath(entry.path).toLowerCase()
  const baseName = getCodingPathBaseName(lowerPath)
  let score = 0

  if (isCodingSourceFilePath(lowerPath)) {
    score += 80
  }
  if (CODING_DISCOVERY_FILE_NAMES.has(baseName)) {
    score += 45
  }
  if (/(^|\/)(src|app|lib|server|backend|frontend|client|core|cmd)(\/|$)/.test(lowerPath)) {
    score += 15
  }
  if (/(^|\/)(test|tests|__tests__|spec|specs)(\/|$)/.test(lowerPath)) {
    score -= 10
  }

  score -= entry.depth
  return score
}

async function listCodingWorkspaceEntries(
  projectId: string,
  projectDataPath: string,
  dirPath: string,
  maxEntries = 200
): Promise<CodingWorkspaceListResult> {
  const entryPaths = await withTimeout(
    CodingWorkspaceGateway.listDirectory(projectId, projectDataPath, dirPath),
    REMOTE_WORKSPACE_LIST_TIMEOUT_MS,
    createRemoteWorkspaceTimeoutMessage('list-directory')
  )
  const limitedEntryPaths = entryPaths.slice(0, maxEntries)
  const settled = await Promise.allSettled(
    limitedEntryPaths.map(async (entryPath) => ({
      path: normalizeCodingPath(entryPath),
      isDirectory: await withTimeout(
        CodingWorkspaceGateway.isDirectory(projectId, projectDataPath, entryPath),
        REMOTE_WORKSPACE_STAT_TIMEOUT_MS,
        createRemoteWorkspaceTimeoutMessage('stat-directory')
      )
    }))
  )

  return {
    entries: settled
      .flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
      .sort((left, right) => {
        if (left.isDirectory !== right.isDirectory) {
          return left.isDirectory ? -1 : 1
        }
        return left.path.localeCompare(right.path, 'zh-CN')
      }),
    truncated: entryPaths.length > maxEntries
  }
}

async function getRemoteCodingWorkspaceSnapshot(
  projectId: string,
  projectDataPath: string,
  rootPath: string,
  treeMaxEntries: number,
  fallbackMaxEntries: number
): Promise<RemoteCodingWorkspaceSnapshot> {
  try {
    const files = await withTimeout(
      CodingWorkspaceGateway.getDirectoryStructureAll(projectId, projectDataPath, rootPath),
      REMOTE_WORKSPACE_TREE_TIMEOUT_MS,
      createRemoteWorkspaceTimeoutMessage('get-directory-structure-all')
    )
    const flattened = flattenCodingWorkspaceNodes(files || [], treeMaxEntries)
    return {
      entries: flattened.entries,
      truncated: flattened.truncated
    }
  } catch (error) {
    const fallback = await listCodingWorkspaceEntries(projectId, projectDataPath, rootPath, fallbackMaxEntries)
    return {
      entries: fallback.entries.map((entry) => ({ path: entry.path, isDirectory: entry.isDirectory, depth: 0 })),
      truncated: fallback.truncated,
      fallbackReason: isRemoteWorkspaceTimeout(error) ? 'timeout' : 'error'
    }
  }
}

function normalizeTextList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((entry) => {
        if (typeof entry === 'string') return entry.trim()
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
          const record = entry as Record<string, unknown>
          return pickFirstNonEmptyText(record.title, record.name, record.label, record.text, record.content)
        }
        return ''
      })
      .filter(Boolean)
  }

  const textValue = pickFirstNonEmptyText(value)
  if (!textValue) return []
  return Array.from(
    new Set(
      textValue
        .split(/[\r\n,，、；;]+/)
        .map((item) => item.trim())
        .filter(Boolean)
    )
  )
}

function normalizeContentItems(value: unknown): Array<{ title: string; text: string }> {
  if (Array.isArray(value)) {
    return value
      .map((entry) => {
        if (typeof entry === 'string') {
          const text = entry.trim()
          return text ? { title: '', text } : null
        }
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
          const record = entry as Record<string, unknown>
          const title = pickFirstNonEmptyText(record.title, record.heading, record.label, record.name)
          const text = pickFirstNonEmptyText(
            record.text,
            record.content,
            record.description,
            record.body,
            record.value,
            record.detail,
            record.summary
          )
          if (!title && !text) return null
          if (!text && title) return { title: '', text: title }
          return { title, text }
        }
        return null
      })
      .filter((entry): entry is { title: string; text: string } => Boolean(entry))
  }

  const textValue = pickFirstNonEmptyText(value)
  if (!textValue) return []
  const parts = textValue
    .split(/\n+/)
    .map((item) => item.replace(/^[-•\d.\s]+/, '').trim())
    .filter(Boolean)
  if (parts.length > 1) {
    return parts.map((item) => ({ title: '', text: item }))
  }
  return [{ title: '', text: textValue }]
}

function normalizeChartType(value: unknown): 'bar' | 'column' | 'line' | 'pie' | 'ring' | 'area' | 'radar' {
  const normalized = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  switch (normalized) {
    case 'column':
    case 'vertical_bar':
      return 'column'
    case 'line':
    case 'line_chart':
    case 'scatter':
      return 'line'
    case 'pie':
      return 'pie'
    case 'ring':
    case 'donut':
    case 'doughnut':
      return 'ring'
    case 'area':
    case 'stacked_area':
      return 'area'
    case 'radar':
      return 'radar'
    default:
      return 'bar'
  }
}

function normalizeNumberList(value: unknown): number[] {
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => {
      const numeric = typeof entry === 'number' ? entry : Number.parseFloat(String(entry || ''))
      return Number.isFinite(numeric) ? numeric : null
    })
    .filter((entry): entry is number => entry !== null)
}

function normalizeNumberMatrix(value: unknown): number[][] {
  if (Array.isArray(value)) {
    if (value.every((entry) => typeof entry === 'number' || typeof entry === 'string')) {
      const row = normalizeNumberList(value)
      return row.length > 0 ? [row] : []
    }
    if (value.every(Array.isArray)) {
      return value.map((entry) => normalizeNumberList(entry)).filter((entry) => entry.length > 0)
    }
    if (value.every((entry) => entry && typeof entry === 'object' && !Array.isArray(entry))) {
      return value
        .map((entry) => {
          const record = entry as Record<string, unknown>
          return normalizeNumberList(record.data ?? record.values ?? record.series)
        })
        .filter((entry) => entry.length > 0)
    }
  }

  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.values(value as Record<string, unknown>)
      .map((entry) => normalizeNumberList(entry))
      .filter((entry) => entry.length > 0)
  }

  return []
}

function extractPathLikeValue(value: unknown): string {
  const resolvedAsset = resolveProjectAssetReference(value)
  if (resolvedAsset?.absolutePath) return resolvedAsset.absolutePath
  if (typeof value === 'string') return value.trim()
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>
    return pickFirstNonEmptyText(
      record.absolutePath,
      record.imagePath,
      record.renderedImagePath,
      record.pngPath,
      record.src,
      record.url,
      record.path,
      record.filePath
    )
  }
  return ''
}

function normalizeAiSlideTypeValue(value: unknown): string {
  const normalized = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  if (!normalized) return ''
  if (REPORT_SUPPORTED_AI_SLIDE_TYPES.has(normalized)) return normalized
  if (REPORT_AI_SLIDE_TYPE_ALIASES[normalized]) return REPORT_AI_SLIDE_TYPE_ALIASES[normalized]
  if (['line', 'bar', 'column', 'pie', 'ring', 'area', 'radar', 'scatter'].includes(normalized)) return 'chart'
  if (normalized.startsWith('chart_') || normalized.endsWith('_chart')) return 'chart'
  if (normalized.startsWith('table_') || normalized.endsWith('_table')) return 'table'
  if (normalized.startsWith('figure_') || normalized.endsWith('_figure')) return 'figure'
  if (normalized.startsWith('diagram_') || normalized.endsWith('_diagram')) return 'diagram'
  if (normalized.startsWith('svg_') || normalized.endsWith('_svg')) return 'svg'
  return ''
}

function normalizeReportAiSlide(
  rawSlide: unknown,
  index: number
): { slide?: AISlide; rawType: string; reason?: string } {
  if (!rawSlide || typeof rawSlide !== 'object' || Array.isArray(rawSlide)) {
    return { rawType: '', reason: '幻灯片不是对象' }
  }

  const record = rawSlide as Record<string, any>
  const rawType = pickFirstNonEmptyText(record.type, record.slideType, record.pageType, record.kind, record.layout)
  const mergedData = [record, record.data, record.payload, record.slide, record.slideData]
    .filter((entry) => entry && typeof entry === 'object' && !Array.isArray(entry))
    .reduce<Record<string, any>>((acc, entry) => ({ ...acc, ...(entry as Record<string, any>) }), {})

  let type = normalizeAiSlideTypeValue(rawType)
  if (!type) {
    if (
      extractPathLikeValue(
        mergedData.imagePath || mergedData.image || mergedData.pngPath || mergedData.renderedImagePath
      )
    ) {
      type = 'figure'
    } else if (pickFirstNonEmptyText(mergedData.svg, mergedData.svgContent, mergedData.content).includes('<svg')) {
      type = 'svg'
    } else if (
      (mergedData.diagram && Array.isArray(mergedData.diagram.nodes)) ||
      (Array.isArray(mergedData.nodes) && Array.isArray(mergedData.edges))
    ) {
      type = 'diagram'
    } else if (
      mergedData.chartType ||
      Array.isArray(mergedData.series) ||
      Array.isArray(mergedData.values) ||
      Array.isArray(mergedData.datasets)
    ) {
      type = 'chart'
    } else if (
      Array.isArray(mergedData.headers) ||
      Array.isArray(mergedData.columns) ||
      Array.isArray(mergedData.rows) ||
      Array.isArray(mergedData.body)
    ) {
      type = 'table'
    } else if (
      Array.isArray(mergedData.tocItems) ||
      Array.isArray(mergedData.toc) ||
      Array.isArray(mergedData.sections) ||
      Array.isArray(mergedData.chapters)
    ) {
      type = 'contents'
    } else if (
      Array.isArray(mergedData.figures) ||
      (mergedData.figure && typeof mergedData.figure === 'object' && !Array.isArray(mergedData.figure))
    ) {
      type = 'figure'
    } else if (
      Array.isArray(mergedData.tables) ||
      (mergedData.table && typeof mergedData.table === 'object' && !Array.isArray(mergedData.table))
    ) {
      type = 'table'
    } else if (
      Array.isArray(mergedData.items) ||
      Array.isArray(mergedData.points) ||
      Array.isArray(mergedData.bullets) ||
      Array.isArray(mergedData.comparisonItems) ||
      pickFirstNonEmptyText(mergedData.text, mergedData.content, mergedData.description)
    ) {
      type = 'content'
    }
  }

  if (!type) {
    return { rawType, reason: '无法识别 slide type' }
  }

  const primaryFigure = (
    Array.isArray(mergedData.figures) && mergedData.figures[0] && typeof mergedData.figures[0] === 'object'
      ? mergedData.figures[0]
      : mergedData.figure && typeof mergedData.figure === 'object'
        ? mergedData.figure
        : null
  ) as Record<string, unknown> | null

  switch (type) {
    case 'cover': {
      const title = pickFirstNonEmptyText(mergedData.title, mergedData.heading, mergedData.name)
      const text = pickFirstNonEmptyText(
        mergedData.text,
        mergedData.subtitle,
        mergedData.subTitle,
        mergedData.description,
        mergedData.author,
        mergedData.presenter
      )
      if (!title) return { rawType: type, reason: 'cover 缺少 title' }
      return { slide: { type, data: { title, text } }, rawType: type }
    }
    case 'contents': {
      const items = normalizeTextList(
        mergedData.items ??
          mergedData.tocItems ??
          mergedData.toc ??
          mergedData.sections ??
          mergedData.chapters ??
          mergedData.outline ??
          mergedData.agenda ??
          mergedData.list
      )
      if (items.length === 0) return { rawType: type, reason: 'contents 缺少 items' }
      return { slide: { type, data: { items } }, rawType: type }
    }
    case 'transition': {
      const title = pickFirstNonEmptyText(
        mergedData.title,
        mergedData.heading,
        mergedData.name,
        mergedData.sectionTitle
      )
      const text = pickFirstNonEmptyText(
        mergedData.text,
        mergedData.subtitle,
        mergedData.subTitle,
        mergedData.description,
        mergedData.summary
      )
      if (!title) return { rawType: type, reason: 'transition 缺少 title' }
      return { slide: { type, data: { title, text } }, rawType: type }
    }
    case 'content': {
      const title = pickFirstNonEmptyText(
        mergedData.title,
        mergedData.heading,
        mergedData.name,
        mergedData.sectionTitle,
        mergedData.topic
      )
      let items = normalizeContentItems(
        mergedData.items ??
          mergedData.points ??
          mergedData.bullets ??
          mergedData.bulletPoints ??
          mergedData.list ??
          mergedData.keyPoints ??
          mergedData.highlights ??
          mergedData.comparisonItems ??
          mergedData.contents ??
          mergedData.text ??
          mergedData.content ??
          mergedData.description
      )
      if (items.length === 0) {
        const futureWorkText = pickFirstNonEmptyText(mergedData.futureWork, mergedData.nextStep, mergedData.outlook)
        items = [
          ...normalizeContentItems(mergedData.conclusions),
          ...normalizeContentItems(mergedData.contributions),
          ...(futureWorkText ? [{ title: '未来工作', text: futureWorkText }] : [])
        ]
      }
      if (items.length === 0) return { rawType: type, reason: 'content 缺少 items/text' }
      return {
        slide: {
          type,
          data: {
            title: title || `内容页 ${index + 1}`,
            items
          }
        },
        rawType: type
      }
    }
    case 'chart': {
      const rawSeries = mergedData.series ?? mergedData.values ?? mergedData.datasets ?? mergedData.data
      const series = normalizeNumberMatrix(rawSeries)
      const labels = normalizeTextList(
        mergedData.labels ?? mergedData.categories ?? mergedData.xAxis ?? mergedData.xLabels ?? mergedData.axisLabels
      )
      const legends = normalizeTextList(mergedData.legends ?? mergedData.legend ?? mergedData.seriesNames)
      const seriesNames = Array.isArray(rawSeries)
        ? rawSeries
            .map((entry, seriesIndex) => {
              if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
                const seriesRecord = entry as Record<string, unknown>
                return (
                  pickFirstNonEmptyText(
                    seriesRecord.name,
                    seriesRecord.label,
                    seriesRecord.legend,
                    seriesRecord.title
                  ) || `系列${seriesIndex + 1}`
                )
              }
              return ''
            })
            .filter(Boolean)
        : []
      if (series.length === 0) return { rawType: type, reason: 'chart 缺少 series 数据' }
      const normalizedLabels = labels.length > 0 ? labels : series[0].map((_, pointIndex) => `数据${pointIndex + 1}`)
      const normalizedLegends =
        legends.length > 0
          ? legends
          : seriesNames.length > 0
            ? seriesNames
            : series.map((_, seriesIndex) => `系列${seriesIndex + 1}`)
      return {
        slide: {
          type,
          data: {
            title:
              pickFirstNonEmptyText(mergedData.title, mergedData.heading, mergedData.name) || `图表页 ${index + 1}`,
            chartType: normalizeChartType(mergedData.chartType || rawType),
            labels: normalizedLabels,
            legends: normalizedLegends,
            series,
            description: pickFirstNonEmptyText(
              mergedData.description,
              mergedData.summary,
              mergedData.insight,
              mergedData.text
            )
          }
        },
        rawType: type
      }
    }
    case 'table': {
      const primaryTable = (
        Array.isArray(mergedData.tables) && mergedData.tables[0] && typeof mergedData.tables[0] === 'object'
          ? mergedData.tables[0]
          : mergedData.table && typeof mergedData.table === 'object'
            ? mergedData.table
            : null
      ) as Record<string, unknown> | null
      let headers = normalizeTextList(
        mergedData.headers ??
          mergedData.columns ??
          mergedData.tableHeaders ??
          primaryTable?.headers ??
          primaryTable?.columns
      )
      const rawRows =
        mergedData.rows ??
        mergedData.data ??
        mergedData.body ??
        mergedData.tableRows ??
        primaryTable?.rows ??
        primaryTable?.data ??
        primaryTable?.body
      let rows: string[][] = []
      if (Array.isArray(rawRows)) {
        if (rawRows.every(Array.isArray)) {
          rows = rawRows.map((row) => row.map((cell) => pickFirstNonEmptyText(cell)))
        } else if (rawRows.every((row) => row && typeof row === 'object' && !Array.isArray(row))) {
          const recordRows = rawRows as Array<Record<string, unknown>>
          headers = headers.length > 0 ? headers : Array.from(new Set(recordRows.flatMap((row) => Object.keys(row))))
          rows = recordRows.map((row) => headers.map((header) => pickFirstNonEmptyText(row[header])))
        }
      }
      if (rows.length === 0) {
        const tableHtml = pickFirstNonEmptyText(primaryTable?.tableHtml, mergedData.tableHtml)
        if (tableHtml && typeof DOMParser !== 'undefined') {
          try {
            const doc = new DOMParser().parseFromString(tableHtml, 'text/html')
            const trNodes = Array.from(doc.querySelectorAll('tr'))
            const parsedRows = trNodes
              .map((tr) =>
                Array.from(tr.querySelectorAll('th,td')).map((cell) => pickFirstNonEmptyText(cell.textContent || ''))
              )
              .filter((row) => row.some((cell) => cell !== ''))
            if (parsedRows.length > 0) {
              const headerCells = Array.from(doc.querySelectorAll('thead tr th')).map((cell) =>
                pickFirstNonEmptyText(cell.textContent || '')
              )
              if (headerCells.length > 0) {
                headers = headerCells
                rows = parsedRows.slice(1)
              } else {
                rows = parsedRows
              }
            }
          } catch {
            // ignore malformed table HTML and fall through to validation below
          }
        }
      }
      rows = rows.filter((row) => row.some((cell) => cell !== ''))
      if (rows.length === 0) return { rawType: type, reason: 'table 缺少 rows 数据' }
      if (headers.length === 0) {
        headers = rows[0].map((_, columnIndex) => `列${columnIndex + 1}`)
      }
      return {
        slide: {
          type,
          data: {
            title:
              pickFirstNonEmptyText(mergedData.title, mergedData.heading, mergedData.name) || `表格页 ${index + 1}`,
            headers,
            rows,
            description: pickFirstNonEmptyText(mergedData.description, mergedData.summary, mergedData.text)
          }
        },
        rawType: type
      }
    }
    case 'figure': {
      const imagePath = extractPathLikeValue(
        mergedData.imagePath ||
          mergedData.image ||
          mergedData.imageSrc ||
          mergedData.src ||
          mergedData.path ||
          mergedData.filePath ||
          mergedData.renderedImagePath ||
          mergedData.pngPath ||
          mergedData.asset ||
          primaryFigure?.imagePath ||
          primaryFigure?.image ||
          primaryFigure?.imageSrc ||
          primaryFigure?.src ||
          primaryFigure?.path ||
          primaryFigure?.filePath ||
          primaryFigure?.renderedImagePath ||
          primaryFigure?.pngPath ||
          primaryFigure?.asset
      )
      const asset = resolveProjectAssetReference(mergedData.asset || primaryFigure?.asset || imagePath)
      if (!imagePath) return { rawType: type, reason: 'figure 缺少 imagePath/pngPath/asset' }
      return {
        slide: {
          type,
          data: {
            title:
              pickFirstNonEmptyText(mergedData.title, mergedData.heading, mergedData.name) || `插图页 ${index + 1}`,
            imagePath,
            asset: asset || undefined,
            datahubId:
              pickFirstNonEmptyText(mergedData.datahubId, mergedData.itemId, mergedData.assetId) ||
              asset?.datahubId ||
              (asset?.sourceType === 'datahub' ? asset.sourceId : undefined),
            caption:
              pickFirstNonEmptyText(mergedData.caption, mergedData.note, mergedData.summary, primaryFigure?.caption) ||
              undefined,
            description:
              pickFirstNonEmptyText(
                mergedData.description,
                mergedData.text,
                mergedData.summary,
                primaryFigure?.description
              ) || undefined
          }
        },
        rawType: type
      }
    }
    case 'svg': {
      const svg = pickFirstNonEmptyText(mergedData.svg, mergedData.svgContent, mergedData.content)
      if (!svg || !svg.includes('<svg')) return { rawType: type, reason: 'svg 缺少有效 SVG 内容' }
      return {
        slide: {
          type,
          data: {
            title:
              pickFirstNonEmptyText(mergedData.title, mergedData.heading, mergedData.name) || `SVG 页 ${index + 1}`,
            svg,
            description:
              pickFirstNonEmptyText(
                mergedData.description,
                mergedData.text,
                mergedData.summary,
                primaryFigure?.description
              ) || undefined
          }
        },
        rawType: type
      }
    }
    case 'diagram': {
      const diagram =
        mergedData.diagram && typeof mergedData.diagram === 'object' && !Array.isArray(mergedData.diagram)
          ? mergedData.diagram
          : {
              direction: mergedData.direction,
              groups: mergedData.groups,
              nodes: mergedData.nodes,
              edges: mergedData.edges
            }
      if (!Array.isArray(diagram.nodes) || diagram.nodes.length === 0) {
        return { rawType: type, reason: 'diagram 缺少 nodes/edges' }
      }
      return {
        slide: {
          type,
          data: {
            title:
              pickFirstNonEmptyText(mergedData.title, mergedData.heading, mergedData.name) || `结构图页 ${index + 1}`,
            diagram,
            description:
              pickFirstNonEmptyText(
                mergedData.description,
                mergedData.text,
                mergedData.summary,
                primaryFigure?.description
              ) || undefined
          }
        },
        rawType: type
      }
    }
    case 'end':
      return { slide: { type }, rawType: type }
    default:
      return { rawType: type, reason: '暂不支持的 slide type' }
  }
}

function normalizeReportAiSlides(rawSlides: unknown[]) {
  const slides: AISlide[] = []
  const droppedSlides: Array<{ index: number; rawType: string; reason: string }> = []

  rawSlides.forEach((rawSlide, index) => {
    const normalized = normalizeReportAiSlide(rawSlide, index)
    if (normalized.slide) {
      slides.push(normalized.slide)
      return
    }
    droppedSlides.push({
      index: index + 1,
      rawType:
        normalized.rawType || pickFirstNonEmptyText((rawSlide as any)?.type, (rawSlide as any)?.slideType) || 'unknown',
      reason: normalized.reason || '未知原因'
    })
  })

  return { slides, droppedSlides }
}

function parseReportAiSlidesPayload(aiSlidesJson: unknown): { parsed?: any; error?: string } {
  try {
    if (Array.isArray(aiSlidesJson)) {
      return { parsed: aiSlidesJson }
    }

    if (aiSlidesJson && typeof aiSlidesJson === 'object') {
      return { parsed: aiSlidesJson }
    }

    if (typeof aiSlidesJson === 'string') {
      try {
        return { parsed: JSON.parse(aiSlidesJson) }
      } catch {
        const fixed = aiSlidesJson.replace(/\n/g, '\\n').replace(/\t/g, '\\t')
        try {
          return { parsed: JSON.parse(fixed) }
        } catch {
          return { parsed: JSON.parse(aiSlidesJson.replace(/'/g, '"')) }
        }
      }
    }

    return { error: 'aiSlidesJson 为空或格式无效，请传入 JSON 字符串、对象或数组' }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

function extractReportAiRawSlides(parsed: any): unknown[] {
  if (Array.isArray(parsed)) {
    return parsed
  }

  if (parsed && typeof parsed === 'object' && Array.isArray(parsed?.slides)) {
    return parsed.slides
  }

  if (parsed && typeof parsed === 'object') {
    return [parsed]
  }

  return []
}

// ============ 获取各模块子项列表 ============

function getSlideElementEditableKinds(el: any): string[] {
  switch (String(el?.type || '')) {
    case 'text':
      return ['text']
    case 'shape':
      return String(el?.text?.content || '').trim() ? ['text', 'style'] : ['style']
    case 'image':
      return ['asset', 'style']
    case 'chart':
      return ['chart', 'style']
    case 'table':
      return ['table', 'style']
    case 'latex':
      return ['latex', 'style']
    case 'line':
      return ['style']
    default:
      return []
  }
}

function getSlideElementPlainText(el: any): string {
  const type = String(el?.type || '')
  const rawText = type === 'text' ? String(el?.content || '') : type === 'shape' ? String(el?.text?.content || '') : ''

  return rawText
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function isFigurePlaceholderText(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false

  const normalized = trimmed.toLowerCase().replace(/\s+/g, '')
  const placeholderTokens = [
    '插图',
    '图片',
    '插入图片',
    '插入图',
    '插入图表',
    '替换图片',
    '替换图表',
    '示意图',
    '流程图',
    '架构图',
    '结构图',
    '方法图',
    'figure',
    'image',
    'graphic',
    'placeholder',
    'replaceimage',
    'replacefigure',
    'insertimage',
    'insertfigure'
  ]

  if (placeholderTokens.some((token) => normalized.includes(token))) {
    return true
  }

  if (/^(图|图表|图片|示意图|流程图|Figure|Image)\s*[:：#-]?\s*\d*$/i.test(trimmed)) {
    return true
  }

  return (
    normalized.length <= 24 &&
    (normalized.startsWith('图') || normalized.startsWith('figure') || normalized.startsWith('image'))
  )
}

function isSlideElementFigureSlot(el: any): boolean {
  const type = String(el?.type || '')
  if (type === 'image') return true
  if (!['text', 'shape'].includes(type)) return false

  const textType = String(el?.textType || el?.text?.type || '').trim()
  if (['title', 'subtitle', 'header', 'partNumber', 'itemNumber'].includes(textType)) {
    return false
  }

  return isFigurePlaceholderText(getSlideElementPlainText(el))
}

function getSlideElementSlotRole(el: any): string {
  const type = String(el?.type || '')
  const textType = String(el?.textType || el?.text?.type || '').trim()
  if (type === 'chart') return 'chart_slot'
  if (type === 'table') return 'table_slot'
  if (type === 'latex') return 'formula_slot'
  if (isSlideElementFigureSlot(el)) return 'figure_slot'
  if (type === 'text') {
    if (['title', 'subtitle', 'header', 'partNumber', 'itemNumber'].includes(textType)) return 'title_slot'
    return 'text_slot'
  }
  if (type === 'shape') {
    return String(el?.text?.content || '').trim() ? 'text_slot' : 'decorative_shape'
  }
  if (type === 'line') return 'divider'
  return 'decorative'
}

function canSlideElementBindAsset(el: any): boolean {
  return isSlideElementFigureSlot(el)
}

function getSlideElementRecommendedAction(el: any): 'bind_asset' | 'update_element' | 'replace_slide' {
  if (canSlideElementBindAsset(el)) return 'bind_asset'
  if (getSlideElementEditableKinds(el).length > 0) return 'update_element'
  return 'replace_slide'
}

export class CrossModuleService {
  /**
   * 获取指定模块的所有子项列表（供弹窗渲染）
   */
  static async getModuleItems(moduleType: ModuleType, projectId: string): Promise<ModuleSubItem[]> {
    switch (moduleType) {
      case 'idea': {
        const maps = await db.idea_maps.where('projectId').equals(projectId).toArray()
        return maps.map((m) => ({
          id: m.id,
          name: m.title || '未命名导图',
          type: m.mode,
          moduleType: 'idea'
        }))
      }
      case 'writing': {
        const items = await db.writing_items.where('projectId').equals(projectId).toArray()
        const typeLabels: Record<string, string> = {
          main: '主文档',
          cover_letter: '求职信',
          response: '回复信',
          supplementary: '补充材料'
        }
        return items.map((i) => ({
          id: i.id,
          name: typeLabels[i.itemType] || i.itemType,
          type: i.itemType,
          moduleType: 'writing'
        }))
      }
      case 'report': {
        const items = await db.report_items.where('projectId').equals(projectId).toArray()
        return items.map((i) => ({
          id: i.id,
          name: i.title || (i.itemType === 'main' ? '主汇报PPT' : '文献PPT'),
          type: i.itemType,
          moduleType: 'report'
        }))
      }
      case 'coding': {
        // 编程模块没有子项概念，返回一个虚拟项代表整个代码目录
        return [{ id: 'coding-root', name: '代码目录', type: 'root', moduleType: 'coding' }]
      }
      case 'datahub': {
        const items = await db.datahub_items.where('projectId').equals(projectId).toArray()
        return items.map((i) => ({
          id: i.id,
          name: i.name,
          type: i.type,
          moduleType: 'datahub' as ModuleType
        }))
      }
      case 'references': {
        const refItems = await db.references.where('projectId').equals(projectId).toArray()
        return refItems.map((r) => ({
          id: r.id,
          name: r.title || '未命名文献',
          type: 'reference',
          moduleType: 'references' as ModuleType
        }))
      }
      default:
        return []
    }
  }

  // ============ 一秒灵感 读取 ============

  /** 获取项目中所有灵感导图列表 */
  static async ideaGetMaps(projectId: string) {
    const maps = await db.idea_maps.where('projectId').equals(projectId).toArray()
    return maps.map((m) => ({
      id: m.id,
      title: m.title || '未命名导图',
      mode: m.mode
    }))
  }

  /** 创建新的灵感导图 */
  static async ideaCreateMap(projectId: string, input?: { title?: string; rootLabel?: string }) {
    const project = await db.projects.get(projectId)
    const existingMaps = await db.idea_maps.where('projectId').equals(projectId).toArray()
    const mapId =
      globalThis.crypto?.randomUUID?.() || `idea-map-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const title = String(input?.title || '').trim() || `Map ${existingMaps.length + 1}`
    const initialNodes = createDefaultIdeaNodes(String(input?.rootLabel || '').trim() || project?.name)

    const newMap: IdeaMap = {
      id: mapId,
      projectId,
      title,
      nodesJson: JSON.stringify(initialNodes),
      edgesJson: '[]',
      mode: 'mindmap'
    }

    await db.idea_maps.add(newMap as any)
    try {
      await window.api.ideamap.create({
        id: mapId,
        projectId,
        title,
        initialNodes: initialNodes as any,
        initialEdges: []
      })
    } catch {
      /* ignore IPC persistence failures here; Dexie already has the map */
    }

    return {
      id: mapId,
      title,
      mode: 'mindmap' as const,
      rootNodeId: 'root',
      totalNodes: initialNodes.length
    }
  }

  /** 删除整张灵感导图 */
  static async ideaDeleteMap(mapId: string) {
    const map = await db.idea_maps.get(mapId)
    if (!map) return false

    await db.idea_maps.delete(mapId)
    try {
      await window.api.ideamap.delete(mapId)
    } catch {
      /* ignore */
    }
    return true
  }

  private static async getIdeaMapWithNormalizedNodes(mapId: string) {
    const map = await db.idea_maps.get(mapId)
    if (!map?.nodesJson) {
      return null
    }

    const parsedNodes = JSON.parse(map.nodesJson) as any[]
    const nodes = Array.isArray(parsedNodes) ? parsedNodes : []
    const rootNode = nodes.find((node: any) => node?.id === 'root')

    if (rootNode) {
      return { map, nodes }
    }

    const project = map.projectId ? await db.projects.get(map.projectId) : null
    return {
      map,
      nodes: [
        {
          id: 'root',
          data: {
            label: project?.name || map.title || '根节点',
            description: ''
          }
        },
        ...nodes
      ]
    }
  }

  /** 获取所有节点概要 */
  static async ideaGetAllNodes(mapId: string) {
    const resolved = await this.getIdeaMapWithNormalizedNodes(mapId)
    if (!resolved) return []
    const { map, nodes } = resolved
    const edges = JSON.parse(map.edgesJson || '[]') as any[]
    // 计算层级
    const parentMap = new Map<string, string>()
    for (const e of edges) {
      if (!e.data?.isSideConnection) parentMap.set(e.target, e.source)
    }
    const getLevel = (id: string): number => {
      const p = parentMap.get(id)
      return p ? getLevel(p) + 1 : 0
    }
    return nodes
      .map((n: any) => ({
        id: n.id,
        label: normalizeIdeaText(n.data?.label),
        level: getLevel(n.id),
        isMainBranch: !!n.data?.isMainBranch,
        blocks: getIdeaNodeBlocks(n.data).map(summarizeIdeaBlockForTool)
      }))
      .sort((left, right) => {
        if (left.id === 'root') return -1
        if (right.id === 'root') return 1
        return left.level - right.level
      })
  }

  /** 获取主支路节点链 */
  static async ideaGetMainBranch(mapId: string) {
    const resolved = await this.getIdeaMapWithNormalizedNodes(mapId)
    if (!resolved) return []
    const { map, nodes } = resolved
    const rootNode = nodes.find((n: any) => n.id === 'root')
    const edges = JSON.parse(map.edgesJson || '[]') as IdeaGraphEdge[]
    const validMainBranchNodeId = getValidIdeaMainBranchNodeId(nodes, map.mainBranchNodeId)
    const mainBranchNodeIds = buildIdeaMainBranchNodeIds(edges, validMainBranchNodeId)
    const mainNodes = nodes.filter((n: any) => n.data?.isMainBranch || mainBranchNodeIds.has(n.id))
    const branchNodes = rootNode && !mainNodes.some((n: any) => n.id === 'root') ? [rootNode, ...mainNodes] : mainNodes

    return branchNodes.map((n: any) => ({
      id: n.id,
      label: normalizeIdeaText(n.data?.label),
      description: normalizeIdeaText(n.data?.description),
      annotation: normalizeIdeaText(n.data?.annotation),
      blocks: getIdeaNodeBlocks(n.data).map(summarizeIdeaBlockForTool)
    }))
  }

  static async ideaGetMainBranchStatus(mapId: string) {
    const map = await db.idea_maps.get(mapId)
    const allNodes = await this.ideaGetAllNodes(mapId)
    const branchNodes = await this.ideaGetMainBranch(mapId)
    const rootNode =
      allNodes.find((node: any) => node.id === 'root') || branchNodes.find((node: any) => node.id === 'root') || null
    const nonRootNodes = allNodes.filter((node: any) => node.id !== 'root')
    const nonRootBranchNodes = branchNodes.filter((node: any) => node.id !== 'root')
    const storedMainBranchNodeId =
      typeof map?.mainBranchNodeId === 'string' && map.mainBranchNodeId.trim() ? map.mainBranchNodeId.trim() : null
    const mainBranchNodeExists = storedMainBranchNodeId
      ? allNodes.some((node: any) => node.id === storedMainBranchNodeId)
      : false
    const staleMainBranchNodeId = Boolean(storedMainBranchNodeId && !mainBranchNodeExists)
    const mainBranchState = staleMainBranchNodeId ? 'stale' : nonRootBranchNodes.length > 0 ? 'set' : 'unset'

    const message = staleMainBranchNodeId
      ? nonRootNodes.length > 0
        ? '当前导图的主支路节点ID已失效，但导图并非空图；请调用 idea_get_all_nodes 查看真实节点，并使用 idea_set_main_branch 重新选择主支路。'
        : '当前导图的主支路节点ID已失效，且当前只剩根节点。'
      : rootNode && nonRootNodes.length === 0
        ? '当前导图只有根节点，不是空图；如果要扩展导图，请以 rootNodeId 作为父节点继续新增节点。'
        : nonRootNodes.length > 0 && nonRootBranchNodes.length === 0
          ? '当前导图已有节点，但尚未设置主支路；不要说没有节点，可调用 idea_get_all_nodes 查看全部节点，或使用 idea_set_main_branch 设置主支路。'
          : undefined

    return {
      mapId,
      totalNodes: allNodes.length,
      nonRootNodeCount: nonRootNodes.length,
      hasRootNode: Boolean(rootNode),
      hasMainBranch: nonRootBranchNodes.length > 0,
      rootOnly: Boolean(rootNode) && nonRootNodes.length === 0,
      rootNodeId: rootNode?.id || null,
      rootNode,
      mainBranchNodeId: storedMainBranchNodeId,
      mainBranchNodeExists,
      staleMainBranchNodeId,
      mainBranchState,
      branchNodes,
      availableNodes: nonRootNodes.slice(0, 20),
      message
    }
  }

  /** 检查指定 idea map 是否设置了主支路 */
  static async ideaHasMainBranch(mapId: string): Promise<boolean> {
    const status = await this.ideaGetMainBranchStatus(mapId)
    return status.hasMainBranch
  }

  /** 获取子树 */
  static async ideaGetSubtree(mapId: string, nodeId: string, maxDepth = 3) {
    const map = await db.idea_maps.get(mapId)
    if (!map?.nodesJson) return null
    const nodes = JSON.parse(map.nodesJson) as any[]
    const edges = JSON.parse(map.edgesJson || '[]') as any[]
    const buildSubtree = (nid: string, depth: number): any => {
      const node = nodes.find((n: any) => n.id === nid)
      if (!node) return null
      const result: any = { id: node.id, label: normalizeIdeaText(node.data?.label) }
      const description = normalizeIdeaText(node.data?.description)
      if (description) result.description = description
      const blocks = getIdeaNodeBlocks(node.data).map(summarizeIdeaBlockForTool)
      if (blocks.length > 0) result.blocks = blocks
      if (depth < maxDepth) {
        const childEdges = edges.filter((e: any) => e.source === nid && !e.data?.isSideConnection)
        if (childEdges.length > 0) {
          result.children = childEdges.map((e: any) => buildSubtree(e.target, depth + 1)).filter(Boolean)
        }
      }
      return result
    }
    return buildSubtree(nodeId || 'root', 0)
  }

  /** 获取节点详情 */
  static async ideaGetNodeDetail(mapId: string, nodeId: string) {
    const map = await db.idea_maps.get(mapId)
    if (!map?.nodesJson) return null
    const nodes = JSON.parse(map.nodesJson) as any[]
    const node = nodes.find((n: any) => n.id === nodeId)
    if (!node) return null
    return {
      id: node.id,
      label: normalizeIdeaText(node.data?.label),
      description: normalizeIdeaText(node.data?.description),
      annotation: normalizeIdeaText(node.data?.annotation),
      isMainBranch: !!node.data?.isMainBranch,
      relatedPapers: node.data?.relatedPapers || [],
      blocks: getIdeaNodeBlocks(node.data)
    }
  }

  /** 获取节点内部块详情 */
  static async ideaGetBlockDetail(mapId: string, nodeId: string, blockId: string) {
    const map = await db.idea_maps.get(mapId)
    if (!map?.nodesJson) return null
    const nodes = JSON.parse(map.nodesJson) as any[]
    const node = nodes.find((n: any) => n.id === nodeId)
    if (!node) return null

    const blocks = getIdeaNodeBlocks(node.data)
    const blockPath = findIdeaBlockPath(blocks, blockId)
    const block = blockPath.at(-1)
    if (!block) return null

    return {
      mapId,
      nodeId,
      nodeLabel: normalizeIdeaText(node.data?.label),
      nodeDescription: normalizeIdeaText(node.data?.description),
      blockId,
      blockPath: blockPath.map((item) => ({ id: item.id, title: item.title })),
      block,
      blockNestingRule:
        '聚合节点内部块只允许一层；不要在该 block 下继续创建 children 子块。丰富内容请改写 summary/detail，或创建真实外部画布节点。'
    }
  }

  /** 获取所有批注 */
  static async ideaGetAnnotations(mapId: string) {
    const map = await db.idea_maps.get(mapId)
    if (!map?.nodesJson) return []
    const nodes = JSON.parse(map.nodesJson) as any[]
    return nodes
      .filter((n: any) => normalizeIdeaText(n.data?.annotation).trim())
      .map((n: any) => ({
        id: n.id,
        label: normalizeIdeaText(n.data?.label),
        annotation: normalizeIdeaText(n.data?.annotation)
      }))
  }

  // ============ 一秒编程 读取 ============

  /** 获取文件树结构 */
  static async codingGetFileTree(projectId: string, projectDataPath: string) {
    try {
      const workspace = await CodingWorkspaceGateway.getActiveWorkspace(projectId, projectDataPath)
      const rootPath = normalizeCodingPath(workspace.rootPath)

      if (workspace.kind === 'remote') {
        const snapshot = await getRemoteCodingWorkspaceSnapshot(projectId, projectDataPath, rootPath, 400, 120)
        return [
          `[WORKSPACE] ${workspace.kind}${workspace.name ? ` ${workspace.name}` : ''}`,
          `[ROOT] ${rootPath}`,
          ...snapshot.entries.map((entry) => (entry.isDirectory ? `[DIR] ${entry.path}` : entry.path)),
          '',
          snapshot.fallbackReason === 'timeout'
            ? '提示：remote workspace 递归目录树获取超时，当前已回退到有限目录内容；请优先读取上面列出的关键代码文件。'
            : snapshot.fallbackReason === 'error'
              ? '提示：remote workspace 递归目录树获取失败，当前回退到根目录首层内容；如需继续定位，请先读取上面目录中的关键文件。'
              : snapshot.truncated
                ? `提示：remote workspace 目录树已截断为前 ${snapshot.entries.length} 项；请优先读取上面列出的关键代码文件。`
                : '提示：remote workspace 下请优先依据上面的绝对路径继续调用 coding_read_file。'
        ]
      }

      const files = await CodingWorkspaceGateway.getDirectoryStructureAll(projectId, projectDataPath)
      const flatten = (nodes: any[]): string[] => {
        const result: string[] = []
        for (const node of nodes || []) {
          const targetPath = normalizeCodingPath(node.externalPath || node.path || node.name)
          result.push(node.type === 'folder' ? `[DIR] ${targetPath}` : targetPath)
          if (node.children) {
            result.push(...flatten(node.children))
          }
        }
        return result
      }
      return [`[WORKSPACE] ${workspace.kind}`, `[ROOT] ${rootPath}`, ...flatten(files || [])]
    } catch {
      return []
    }
  }
  /** 读取文件内容 */
  static async codingReadFile(
    projectId: string,
    projectDataPath: string,
    filePath: string,
    startLine?: number,
    endLine?: number
  ) {
    try {
      const workspace = await CodingWorkspaceGateway.getActiveWorkspace(projectId, projectDataPath)
      const content =
        workspace.kind === 'remote'
          ? await withTimeout(
              CodingWorkspaceGateway.readFile(projectId, projectDataPath, filePath),
              REMOTE_WORKSPACE_READ_TIMEOUT_MS,
              createRemoteWorkspaceTimeoutMessage('read-file')
            )
          : await CodingWorkspaceGateway.readFile(projectId, projectDataPath, filePath)
      const normalized = content ? content.replace(/\r\n/g, '\n') : ''
      if (typeof startLine === 'number' || typeof endLine === 'number') {
        const lines = normalized.split('\n')
        const safeStart = Math.max(1, Math.floor(startLine || 1))
        const safeEnd = Math.min(lines.length, Math.max(safeStart, Math.floor(endLine || safeStart + 79)))
        const slice = lines.slice(safeStart - 1, safeEnd)
        return JSON.stringify({
          filePath,
          totalLineCount: lines.length,
          returnedLineRange: {
            startLine: safeStart,
            endLine: safeEnd
          },
          hasMore: safeEnd < lines.length,
          nextWindow:
            safeEnd < lines.length
              ? {
                  startLine: safeEnd + 1,
                  endLine: Math.min(lines.length, safeEnd + 80)
                }
              : undefined,
          content: slice.map((line, index) => `${safeStart + index}: ${line}`).join('\n')
        })
      }

      return normalized.substring(0, 5000)
    } catch (error) {
      if (isRemoteWorkspaceTimeout(error)) {
        return JSON.stringify({
          filePath,
          error: 'remote workspace 文件读取超时，请确认目标文件大小或缩小读取范围后重试。'
        })
      }
      return ''
    }
  }

  /** 获取项目代码概要 */
  static async codingGetSummary(projectId: string, projectDataPath: string) {
    try {
      const workspace = await CodingWorkspaceGateway.getActiveWorkspace(projectId, projectDataPath)

      if (workspace.kind !== 'remote') {
        const graphStatus = await CodingWorkspaceGateway.codeGraphStatus(projectId, projectDataPath).catch(() => null)
        if (graphStatus?.supported && graphStatus.exists) {
          const graphResult = await CodingWorkspaceGateway.codeGraphGetGraph(projectId, projectDataPath, {
            maxNodes: 240,
            maxEdges: 420
          }).catch(() => null)
          if (graphResult?.graph?.nodes?.length) {
            return formatCodingGraphSummaryForTool(graphResult)
          }
        }
      }

      if (workspace.kind === 'remote') {
        const snapshot = await getRemoteCodingWorkspaceSnapshot(
          projectId,
          projectDataPath,
          workspace.rootPath,
          1200,
          160
        )
        const flattenedEntries = snapshot.entries
        const truncated = snapshot.truncated

        const sourceFiles = flattenedEntries
          .filter((entry) => !entry.isDirectory && isCodingSourceFilePath(entry.path))
          .sort((left, right) => scoreCodingWorkspaceEntry(right) - scoreCodingWorkspaceEntry(left))

        if (sourceFiles.length === 0) {
          const discoveryFiles = flattenedEntries
            .filter((entry) => !entry.isDirectory && isCodingDiscoveryFilePath(entry.path))
            .sort((left, right) => scoreCodingWorkspaceEntry(right) - scoreCodingWorkspaceEntry(left))
            .slice(0, 8)

          if (discoveryFiles.length > 0) {
            return [
              `当前 remote workspace（${workspace.rootPath}）里暂未发现常见源码文件，但发现以下配置/入口文件：`,
              ...discoveryFiles.map((file) => `- ${file.path}`),
              snapshot.fallbackReason === 'timeout' ? '提示：递归目录扫描超时，本结果基于有限目录内容。' : '',
              truncated ? '提示：目录树结果已截断，可能仍有更深层源码文件。' : ''
            ]
              .filter(Boolean)
              .join('\n')
          }

          return `当前 remote workspace 根目录（${workspace.rootPath}）下暂无常见代码文件`
        }

        const summaries: string[] = []
        for (const file of sourceFiles.slice(0, 10)) {
          try {
            const content = await withTimeout(
              CodingWorkspaceGateway.readFile(projectId, projectDataPath, file.path),
              REMOTE_WORKSPACE_READ_TIMEOUT_MS,
              createRemoteWorkspaceTimeoutMessage('read-file')
            )
            const classes = content.match(/class\s+(\w+)/g) || []
            const funcs = content.match(/(def|function|func|fn)\s+(\w+)/g) || []
            summaries.push(`${file.path}: ${[...classes, ...funcs].slice(0, 5).join(', ') || '代码文件'}`)
          } catch {
            summaries.push(`${file.path}: 读取失败`)
          }
        }

        if (snapshot.fallbackReason === 'timeout') {
          summaries.push('提示：remote workspace 递归目录扫描超时，本摘要基于有限目录内容。')
        }

        if (truncated) {
          summaries.push('提示：remote workspace 目录树结果已截断，本摘要优先覆盖了更像入口/源码的文件。')
        }

        return summaries.join('\n') || '无代码文件'
      }

      const files = await CodingWorkspaceGateway.getDirectoryStructureAll(projectId, projectDataPath)
      if (!files || files.length === 0) return '无代码文件'
      const flatFiles: any[] = []
      const collect = (nodes: any[]) => {
        for (const n of nodes) {
          if (n.type === 'file' && isCodingSourceFilePath(n.externalPath || n.name)) {
            flatFiles.push(n)
          }
          if (n.children) collect(n.children)
        }
      }
      collect(files)
      const summaries: string[] = []
      for (const file of flatFiles.slice(0, 10)) {
        try {
          const content = await CodingWorkspaceGateway.readFile(projectId, projectDataPath, file.externalPath)
          const classes = content.match(/class\s+(\w+)/g) || []
          const funcs = content.match(/(def|function|func|fn)\s+(\w+)/g) || []
          summaries.push(`${file.name}: ${[...classes, ...funcs].slice(0, 5).join(', ') || '代码文件'}`)
        } catch {
          /* skip */
        }
      }
      return summaries.join('\n') || '无代码文件'
    } catch {
      return '无代码文件'
    }
  }

  static async codingGraphStatus(projectId: string, projectDataPath: string) {
    return CodingWorkspaceGateway.codeGraphStatus(projectId, projectDataPath)
  }

  static async codingGraphAnalyze(projectId: string, projectDataPath: string, options?: { force?: boolean }) {
    return CodingWorkspaceGateway.codeGraphAnalyze(projectId, projectDataPath, {
      force: options?.force,
      reason: 'opencode-domain-tool'
    })
  }

  static async codingGraphSearch(
    projectId: string,
    projectDataPath: string,
    options: { query?: string; nodeTypes?: string[]; limit?: number }
  ) {
    return CodingWorkspaceGateway.codeGraphSearch(projectId, projectDataPath, {
      query: String(options.query || ''),
      nodeTypes: Array.isArray(options.nodeTypes) ? (options.nodeTypes as any) : undefined,
      limit: Number.isFinite(Number(options.limit)) ? Number(options.limit) : undefined
    })
  }

  static async codingGraphGetNode(
    projectId: string,
    projectDataPath: string,
    options: { nodeId?: string; includeNeighbors?: boolean }
  ) {
    return CodingWorkspaceGateway.codeGraphGetNode(projectId, projectDataPath, {
      nodeId: String(options.nodeId || '').trim(),
      includeNeighbors: options.includeNeighbors !== false
    })
  }

  static async codingGraphImpact(
    projectId: string,
    projectDataPath: string,
    options?: { changedFiles?: string[]; diffText?: string; maxDepth?: number }
  ) {
    return CodingWorkspaceGateway.codeGraphImpact(projectId, projectDataPath, {
      changedFiles: Array.isArray(options?.changedFiles) ? options?.changedFiles : undefined,
      diffText: typeof options?.diffText === 'string' ? options.diffText : undefined,
      maxDepth: Number.isFinite(Number(options?.maxDepth)) ? Number(options?.maxDepth) : undefined
    })
  }

  static async codingGraphPatchFiles(
    projectId: string,
    projectDataPath: string,
    options: { files?: string[]; mutation?: CodeGraphPatchMutation }
  ) {
    return CodingWorkspaceGateway.codeGraphPatchFiles(projectId, projectDataPath, {
      files: Array.isArray(options.files) ? options.files : [],
      mutation: options.mutation
    })
  }

  static async codingGraphApplySemantics(
    projectId: string,
    projectDataPath: string,
    options: {
      nodes?: CodeGraphSemanticNodePatch[]
      layers?: CodeGraphLayer[]
      tour?: CodeGraphSemanticTourStepPatch[]
      source?: 'opencode' | 'researchclaw' | 'manual'
    }
  ) {
    return CodingWorkspaceGateway.codeGraphApplySemantics(projectId, projectDataPath, {
      nodes: Array.isArray(options.nodes) ? options.nodes : undefined,
      layers: Array.isArray(options.layers) ? options.layers : undefined,
      tour: Array.isArray(options.tour) ? options.tour : undefined,
      source: options.source || 'opencode'
    })
  }

  static async codingGraphDelete(projectId: string, projectDataPath: string) {
    return CodingWorkspaceGateway.codeGraphDelete(projectId, projectDataPath)
  }

  // ============ 一秒写作 读取 ============

  /** 获取写作子项列表 */
  static async writingGetItems(projectId: string) {
    const items = await db.writing_items.where('projectId').equals(projectId).toArray()
    return items.map((i) => ({
      id: i.id,
      itemType: i.itemType,
      templateId: i.templateId,
      filePath: i.filePath,
      mainTexPath: i.filePath ? `${i.filePath}/main.tex` : ''
    }))
  }

  /** 获取LaTeX内容 */
  static async writingGetContent(itemId: string) {
    const item = await db.writing_items.get(itemId)
    if (!item?.filePath) return ''
    try {
      const mainTexPath = `${item.filePath}/main.tex`
      const content = await window.api.fs.readText(mainTexPath)
      return content?.substring(0, 8000) || ''
    } catch {
      return ''
    }
  }

  // ============ 一秒报告 读取 ============

  /** 获取报告子项列表 */
  static async reportGetItems(projectId: string) {
    const items = await db.report_items.where('projectId').equals(projectId).toArray()
    return Promise.all(
      items.map(async (i) => {
        const inventory = await this.buildReportSlideInventory(i)
        return {
          id: i.id,
          itemType: i.itemType,
          title: i.title || '',
          hasSlides: inventory.totalSlides > 0,
          slideCount: inventory.totalSlides,
          styleId: normalizeReportStyleId(i.style || i.templateId),
          hasHtmlDeck: Boolean(i.htmlFilePath),
          version: i.version
        }
      })
    )
  }

  /** 获取一秒报告风格 preset（替代旧模板读取） */
  static async reportGetStyles(itemId?: string) {
    const item = itemId ? await db.report_items.get(itemId) : null
    const currentStyleId = normalizeReportStyleId(item?.style || item?.templateId)
    const currentStyle = getReportStylePreset(currentStyleId, item?.customStylePrompt)
    return {
      success: true,
      currentStyleId,
      currentStyleName: currentStyle.name,
      customStylePrompt: item?.customStylePrompt || '',
      styles: getReportStylesForTool(),
      guidance: {
        sourceOfTruth: 'HTML deck',
        saveTool: 'report_save_html_slide / report_save_html_deck',
        validationTool: 'report_validate_html_deck',
        resyncTool: 'report_resync_html_deck_slides_json',
        exportTool: 'report_export_deck',
        note: '风格只用于提示 OpenCode 的视觉方向，不再提供固定页面模板。',
        designBrief: REPORT_DESIGN_BRIEF,
        saveInput:
          '整套多页生成首选 report_save_html_slide：第1页 mode=replace，后续逐页 mode=append；report_save_html_deck 仅用于小批量 slides 或 sourceDir 导入。',
        sequencing:
          '不要在同一轮并行调用 report_validate_html_deck 和 report_save_html_slide/report_save_html_deck；保存工具内部已执行校验。',
        editorSync:
          'report_save_html_slide / report_save_html_deck 只负责校验并落盘 HTML deck 真源；只有在需要旧编辑态 slidesJson 时，才显式调用 report_resync_html_deck_slides_json。',
        officialSaveOnly:
          '禁止直接用 OpenCode Edit/MultiEdit/Write/Bash 或 file_* 修改正式 reports/**/deck/** 文件；最终修改必须走 report_patch_html_slide / report_replace_slide / report_save_html_slide / report_save_html_deck，并再用 report_get_slides 或 report_get_slide_details 校验。小范围改颜色/文字/属性优先 report_patch_html_slide。',
        largeDeckStrategy:
          '5 页及以上不要一次提交完整 slides 数组；用 report_save_html_slide 顺序保存：replace 第1页，append 后续页。若单页 HTML 仍过大，再用 htmlFilePath 单页导入；临时文件必须再由保存工具写入正式 deck。',
        layoutQuality:
          '保存链路会校验文本重叠/溢出；页面画布推荐直接写 1280px x 720px，不要在 px/pt/in 间反复试错。需要可编辑 PPTX 或旧编辑态同步时，再由独立 resync / export 链路使用真实浏览器布局。方法、框架、流程内容页需要真实 diagram/flow，不应只有文字卡片；封面/目录/章节页不要硬塞图示。SVG 根节点应使用明确 px/pt 尺寸，图示不能覆盖标题或正文；SVG 在 PPTX 中作为图片对象导出。',
        formulaQuality:
          '公式请用 $...$、\\(...\\) 或 data-formula/data-latex 标注；data-latex 的值必须是公式本身，不要写成 block/display/inline。若来源包含公式、损失函数、训练目标或约束项，必须保留至少一个核心公式，不要为规避渲染而删除。卡片标题/正文使用兄弟级 h/p 并显式留出行距，span 只能用于段落内局部样式，避免导出 PPTX 时丢字或重叠。',
        tableQuality: '表格页优先使用语义化 <table>、固定列宽和短单元格；不要用大量绝对定位 p/div 手工伪造复杂表格。'
      }
    }
  }

  static async reportSaveHtmlDeck(request: {
    itemId: string
    styleId?: string
    customStylePrompt?: string
    suppressUiRefresh?: boolean
    mode?: 'replace' | 'append'
    slides: HtmlDeckSlideInput[]
    assets?: Array<{ path: string; source?: 'datahub' | 'reference' | 'file' | 'generated' }>
  }) {
    return reportSaveHtmlDeck(request)
  }

  static async reportValidateHtmlDeck(args: { itemId?: string; slides?: HtmlDeckSlideInput[]; strict?: boolean }) {
    return reportValidateHtmlDeck(args)
  }

  static async reportGetDeck(itemId: string, options?: { includeHtml?: boolean }) {
    return reportGetDeck(itemId, options)
  }

  static async reportResyncHtmlDeckSlidesJson(itemId: string) {
    return reportResyncHtmlDeckSlidesJson(itemId)
  }

  static async reportExportDeck(args: { itemId: string; format: 'pptx' | 'pdf' | 'html'; outputPath?: string }) {
    return reportExportDeck(args)
  }

  private static normalizePlainText(text: string): string {
    return String(text || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  }

  private static toPreviewText(text: string, maxChars = 40): string {
    const normalized = this.normalizePlainText(text)
    if (!normalized) return '(空白)'
    return normalized.length > maxChars ? `${normalized.slice(0, maxChars)}...` : normalized
  }

  private static buildReportSlidePreviewFromEditorSlide(slide: any): string {
    const elements = Array.isArray(slide?.elements) ? slide.elements : []
    const chunks: string[] = []
    for (const el of elements) {
      if (!el || typeof el !== 'object') continue
      if (el.type === 'text' && typeof el.content === 'string') {
        chunks.push(this.normalizePlainText(el.content))
        continue
      }
      if (el.type === 'latex' && typeof el.latex === 'string') {
        chunks.push(el.latex)
        continue
      }
      if (el.type === 'chart') {
        const labels = Array.isArray(el?.data?.labels) ? el.data.labels.slice(0, 3).join(', ') : ''
        chunks.push(`图表 ${el.chartType || ''} ${labels}`.trim())
        continue
      }
      if (el.type === 'table') {
        const rows = Array.isArray(el?.data) ? el.data.length : 0
        chunks.push(`表格 ${rows}行`)
        continue
      }
      if (el.type === 'image') {
        chunks.push('图片')
        continue
      }
      if (el.type === 'shape' && typeof el?.text?.content === 'string') {
        chunks.push(this.normalizePlainText(el.text.content))
      }
    }
    return this.toPreviewText(chunks.join(' '))
  }

  private static async buildReportSlideInventory(item: {
    id?: string | null
    htmlFilePath?: string | null
    slidesJson?: string | null
    slidesHtml?: string | null
  }): Promise<ReportSlideInventory> {
    const normalizedItemId = String(item.id || '').trim()
    if (normalizedItemId && item.htmlFilePath) {
      try {
        const deck = await reportGetDeck(normalizedItemId, { includeHtml: true })
        if (deck.success && Array.isArray(deck.slides) && deck.slides.length > 0) {
          const entries: ReportSlideInventoryEntry[] = deck.slides.map((slide, index) => ({
            pageNumber: index + 1,
            slideIndex: index,
            slideId: String(slide.id || `slide-${index + 1}`),
            previewText: this.toPreviewText(slide.html || slide.title || ''),
            rawHtml: String(slide.html || '')
          }))
          return { mode: 'html', totalSlides: entries.length, entries }
        }
      } catch {
        // Ignore deck read failures and continue to legacy fallback sources.
      }
    }

    if (item.slidesJson) {
      try {
        const parsed = JSON.parse(item.slidesJson)
        const slides = Array.isArray(parsed?.slides) ? parsed.slides : []
        const entries: ReportSlideInventoryEntry[] = slides.map((slide: any, index: number) => ({
          pageNumber: index + 1,
          slideIndex: index,
          slideId: String(slide?.id || `slide-${index + 1}`),
          previewText: this.buildReportSlidePreviewFromEditorSlide(slide),
          rawSlide: slide
        }))
        return { mode: 'slide_editor', totalSlides: entries.length, entries }
      } catch {
        // slidesJson 异常时继续尝试回退到 slidesHtml
      }
    }

    if (item.slidesHtml) {
      try {
        const html = String(item.slidesHtml)
        if (typeof DOMParser !== 'undefined') {
          const { slides: parsedHtmlSlides } = parseGeneratedHtml(html)
          const { slides } = htmlSlidesToSlides(parsedHtmlSlides)
          if (slides.length > 0) {
            const entries: ReportSlideInventoryEntry[] = slides.map((slide: any, index: number) => ({
              pageNumber: index + 1,
              slideIndex: index,
              slideId: String(slide?.id || `slide-${index + 1}`),
              previewText: this.buildReportSlidePreviewFromEditorSlide(slide),
              rawSlide: slide
            }))
            return { mode: 'slide_editor', totalSlides: entries.length, entries }
          }
        }

        if (typeof DOMParser === 'undefined') {
          return {
            mode: 'html',
            totalSlides: 1,
            entries: [
              {
                pageNumber: 1,
                slideIndex: 0,
                slideId: 'html-slide-1',
                previewText: this.toPreviewText(html),
                rawHtml: html
              }
            ]
          }
        }

        const parser = new DOMParser()
        const doc = parser.parseFromString(html, 'text/html')
        const slideNodes = Array.from(doc.querySelectorAll('.slide'))
        if (slideNodes.length === 0) {
          return {
            mode: 'html',
            totalSlides: 1,
            entries: [
              {
                pageNumber: 1,
                slideIndex: 0,
                slideId: 'html-slide-1',
                previewText: this.toPreviewText(doc.body?.textContent || html),
                rawHtml: html
              }
            ]
          }
        }

        const entries: ReportSlideInventoryEntry[] = slideNodes.map((node, idx) => {
          const element = node as HTMLElement
          return {
            pageNumber: idx + 1,
            slideIndex: idx,
            slideId: String(element.getAttribute('data-slide-id') || element.id || `html-slide-${idx + 1}`),
            previewText: this.toPreviewText(element.textContent || ''),
            rawHtml: element.outerHTML || ''
          }
        })
        return { mode: 'html', totalSlides: entries.length, entries }
      } catch {
        return { mode: 'html', totalSlides: 0, entries: [] }
      }
    }

    return { mode: 'none', totalSlides: 0, entries: [] }
  }
  /** 获取幻灯片目录（页号、ID、前40字预览） */
  static async reportGetSlides(itemId: string) {
    const item = await db.report_items.get(itemId)
    if (!item) {
      return {
        success: false,
        itemId,
        error: '报告不存在'
      }
    }

    const inventory = await this.buildReportSlideInventory(item)
    const slides = inventory.entries.map((entry) => ({
      pageNumber: entry.pageNumber,
      slideIndex: entry.slideIndex,
      slideId: entry.slideId,
      previewText: entry.previewText
    }))
    return {
      success: true,
      itemId,
      mode: inventory.mode,
      totalSlides: inventory.totalSlides,
      slides,
      detailTool: {
        tool: 'report_get_slide_details',
        maxPagesPerCall: 15,
        supports: ['pageNumbers', 'slideIds'],
        argsExample: { itemId, pageNumbers: [1, 2] },
        hint: '先用 report_get_slides 获取页目录，再按 pageNumbers 或 slideIds 调用 report_get_slide_details 获取具体页面内容。'
      }
    }
  }

  private static summarizeSlideEditorElement(el: any) {
    const summary: Record<string, any> = {
      id: String(el?.id || ''),
      type: String(el?.type || 'unknown'),
      bounds: {
        left: Number(el?.left || 0),
        top: Number(el?.top || 0),
        width: Number(el?.width || 0),
        height: Number(el?.height || 0)
      },
      editableKinds: getSlideElementEditableKinds(el),
      canBindAsset: canSlideElementBindAsset(el),
      recommendedAction: getSlideElementRecommendedAction(el),
      slotRole: getSlideElementSlotRole(el)
    }
    if (summary.type === 'text') {
      summary.previewText = this.toPreviewText(String(el?.content || ''), 120)
      summary.contentHtml = String(el?.content || '').slice(0, 1200)
      return summary
    }
    if (summary.type === 'chart') {
      const labels = Array.isArray(el?.data?.labels) ? el.data.labels : []
      const legends = Array.isArray(el?.data?.legends) ? el.data.legends : []
      const series = Array.isArray(el?.data?.series) ? el.data.series : []
      summary.chartType = el?.chartType || 'unknown'
      summary.labels = labels.slice(0, 30)
      summary.legends = legends.slice(0, 10)
      summary.seriesPreview = series.slice(0, 4).map((row: any) => (Array.isArray(row) ? row.slice(0, 12) : row))
      return summary
    }
    if (summary.type === 'table') {
      const tableData = Array.isArray(el?.data) ? el.data : []
      summary.rowCount = tableData.length
      summary.colCount = Array.isArray(tableData[0]) ? tableData[0].length : 0
      summary.tablePreview = tableData.slice(0, 6)
      return summary
    }
    if (summary.type === 'latex') {
      summary.latexPreview = String(el?.latex || '').slice(0, 300)
      return summary
    }
    if (summary.type === 'image') {
      const src = String(el?.src || '')
      summary.imageSource = src.startsWith('data:') ? 'data-uri' : src.slice(0, 240)
      return summary
    }
    if (summary.type === 'shape') {
      const shapeText = String(el?.text?.content || '')
      if (shapeText) {
        summary.shapeTextPreview = this.toPreviewText(shapeText, 120)
        summary.shapeTextHtml = shapeText.slice(0, 1200)
      }
      if (typeof el?.text?.align === 'string') {
        summary.shapeTextAlign = el.text.align
      }
      return summary
    }
    if (typeof el?.content === 'string') {
      summary.previewText = this.toPreviewText(el.content, 120)
    }
    return summary
  }

  /** 批量获取指定页面的详细内容（按页号或slideId，单次最多15页） */
  static async reportGetSlideDetails(itemId: string, options: { pageNumbers?: number[]; slideIds?: string[] }) {
    const item = await db.report_items.get(itemId)
    if (!item) {
      return {
        success: false,
        itemId,
        error: '报告不存在'
      }
    }

    const inventory = await this.buildReportSlideInventory(item)
    if (inventory.totalSlides === 0) {
      return {
        success: false,
        itemId,
        error: '当前报告没有可读取的幻灯片内容'
      }
    }

    const pageNumbers = Array.from(
      new Set((options.pageNumbers || []).map((n) => Math.trunc(Number(n))).filter((n) => Number.isFinite(n) && n >= 1))
    )
    const slideIds = Array.from(
      new Set((options.slideIds || []).map((id) => String(id || '').trim()).filter((id) => !!id))
    )

    if (pageNumbers.length === 0 && slideIds.length === 0) {
      return {
        success: false,
        itemId,
        error: '请至少传入 pageNumbers 或 slideIds',
        hint: '例如：{"itemId":"...","pageNumbers":[1,2,28]}'
      }
    }

    const byPage = new Map<number, ReportSlideInventoryEntry>()
    const byId = new Map<string, ReportSlideInventoryEntry>()
    for (const entry of inventory.entries) {
      byPage.set(entry.pageNumber, entry)
      byId.set(entry.slideId, entry)
    }

    const unresolvedPageNumbers: number[] = []
    const unresolvedSlideIds: string[] = []
    const selected = new Map<number, ReportSlideInventoryEntry>()
    for (const page of pageNumbers) {
      const entry = byPage.get(page)
      if (!entry) {
        unresolvedPageNumbers.push(page)
        continue
      }
      selected.set(entry.pageNumber, entry)
    }
    for (const id of slideIds) {
      const entry = byId.get(id)
      if (!entry) {
        unresolvedSlideIds.push(id)
        continue
      }
      selected.set(entry.pageNumber, entry)
    }

    const selectedEntries = Array.from(selected.values()).sort((a, b) => a.pageNumber - b.pageNumber)
    if (selectedEntries.length === 0) {
      return {
        success: false,
        itemId,
        error: '未命中任何有效页面',
        unresolvedPageNumbers,
        unresolvedSlideIds
      }
    }
    if (selectedEntries.length > 15) {
      return {
        success: false,
        itemId,
        error: `单次最多获取15页详情，当前请求${selectedEntries.length}页`,
        hint: '请分批调用 report_get_slide_details'
      }
    }

    const pages = selectedEntries.map((entry) => {
      if (inventory.mode === 'slide_editor') {
        const elements = Array.isArray(entry.rawSlide?.elements) ? entry.rawSlide.elements : []
        return {
          pageNumber: entry.pageNumber,
          slideIndex: entry.slideIndex,
          slideId: entry.slideId,
          previewText: entry.previewText,
          mode: inventory.mode,
          elementCount: elements.length,
          elementIds: elements.map((el: any) => String(el?.id || '')).filter((id: string) => !!id),
          elements: elements.map((el: any) => this.summarizeSlideEditorElement(el))
        }
      }
      const html = String(entry.rawHtml || '')
      return {
        pageNumber: entry.pageNumber,
        slideIndex: entry.slideIndex,
        slideId: entry.slideId,
        previewText: entry.previewText,
        mode: inventory.mode,
        htmlExcerpt: html.slice(0, 4000),
        textPreview: this.toPreviewText(html, 240)
      }
    })

    return {
      success: true,
      itemId,
      mode: inventory.mode,
      totalSlides: inventory.totalSlides,
      requested: {
        pageNumbers,
        slideIds
      },
      unresolvedPageNumbers,
      unresolvedSlideIds,
      pages
    }
  }

  /** 获取批注 */
  static async reportGetAnnotations(itemId: string) {
    const item = await db.report_items.get(itemId)
    if (!item?.annotationsJson) return []
    try {
      return JSON.parse(item.annotationsJson)
    } catch {
      return []
    }
  }

  /** 删除已处理的报告批注 */
  static async reportDeleteAnnotations(params: {
    itemId: string
    annotationIds?: string[]
    slideIndex?: number
    elementSelector?: string
    contentIncludes?: string
  }) {
    const itemId = String(params.itemId || '').trim()
    if (!itemId) {
      return { success: false, error: '缺少 itemId' }
    }

    const item = await db.report_items.get(itemId)
    if (!item) {
      return { success: false, error: `报告子项不存在: ${itemId}` }
    }

    let annotations: any[] = []
    try {
      const parsed = JSON.parse(item.annotationsJson || '[]')
      annotations = Array.isArray(parsed) ? parsed : []
    } catch {
      return { success: false, error: 'annotationsJson 不是有效 JSON 数组' }
    }

    const annotationIds = Array.from(
      new Set((params.annotationIds || []).map((id) => String(id || '').trim()).filter(Boolean))
    )
    const hasSlideIndex = Number.isInteger(params.slideIndex)
    const normalizedSlideIndex = hasSlideIndex ? Number(params.slideIndex) : undefined
    const elementSelector = String(params.elementSelector || '').trim()
    const contentIncludes = String(params.contentIncludes || '').trim()

    if (annotationIds.length === 0 && !hasSlideIndex && !elementSelector && !contentIncludes) {
      return {
        success: false,
        error:
          '缺少删除条件。推荐传 annotationIds；没有 id 时至少传 slideIndex / elementSelector / contentIncludes 之一。'
      }
    }

    const deletedAnnotations: any[] = []
    const nextAnnotations = annotations.filter((annotation) => {
      const annotationId = String(annotation?.id || '').trim()
      const matchesId = annotationIds.length > 0 && annotationIds.includes(annotationId)
      const matchesFallback =
        annotationIds.length === 0 &&
        (!hasSlideIndex || Number(annotation?.slideIndex) === normalizedSlideIndex) &&
        (!elementSelector || String(annotation?.elementSelector || '') === elementSelector) &&
        (!contentIncludes || String(annotation?.content || '').includes(contentIncludes))

      if (matchesId || matchesFallback) {
        deletedAnnotations.push(annotation)
        return false
      }
      return true
    })

    const deletedIds = deletedAnnotations.map((annotation) => String(annotation?.id || '').trim()).filter(Boolean)
    const missingIds = annotationIds.filter((id) => !deletedIds.includes(id))

    if (deletedAnnotations.length === 0) {
      return {
        success: false,
        error: annotationIds.length ? `未找到要删除的批注: ${annotationIds.join(', ')}` : '未找到符合条件的批注',
        remainingCount: annotations.length
      }
    }

    await db.report_items.update(itemId, { annotationsJson: JSON.stringify(nextAnnotations) })

    return {
      success: true,
      itemId,
      deletedCount: deletedAnnotations.length,
      deletedIds,
      missingIds,
      remainingCount: nextAnnotations.length
    }
  }

  /** 获取演讲稿 */
  static async reportGetSpeakerNotes(itemId: string) {
    const item = await db.report_items.get(itemId)
    if (!item?.speakerNotesJson) return []
    try {
      const parsed = JSON.parse(item.speakerNotesJson)
      const deck = await reportGetDeck(itemId, { includeHtml: false }).catch(() => null)
      const slideCount = deck?.success ? deck.slides?.length : undefined
      return normalizeReportSpeakerNotesInput(parsed, slideCount, { indexBase: 'zero' })
    } catch {
      return []
    }
  }

  // ============ 修改工具 ============

  /** 更新灵感节点 (修改label/description/annotation) */
  static async ideaEditNode(
    mapId: string,
    nodeId: string,
    updates: { label?: string; description?: string; annotation?: string; relatedPapers?: unknown; blocks?: unknown }
  ) {
    return runIdeaMapMutationLocked(
      mapId,
      async () => {
        const map = await db.idea_maps.get(mapId)
        if (!map?.nodesJson) return false
        const nodes = JSON.parse(map.nodesJson) as IdeaGraphNode[]
        const edges = JSON.parse(map.edgesJson || '[]') as IdeaGraphEdge[]
        const idx = nodes.findIndex((n: any) => n.id === nodeId)
        if (idx === -1) return false
        if (updates.label !== undefined) nodes[idx].data.label = normalizeIdeaText(updates.label)
        if (updates.description !== undefined) nodes[idx].data.description = normalizeIdeaText(updates.description)
        if (updates.annotation !== undefined) nodes[idx].data.annotation = normalizeIdeaText(updates.annotation)
        if (updates.relatedPapers !== undefined) {
          const relatedPapers = normalizeIdeaRelatedPapers(updates.relatedPapers)
          if (relatedPapers) nodes[idx].data.relatedPapers = relatedPapers
          else delete nodes[idx].data.relatedPapers
        }
        if (updates.blocks !== undefined) {
          const blocks = mergeIdeaBlocksForEdit(nodes[idx].data.blocks, updates.blocks)
          if (blocks) {
            nodes[idx].data.blocks = blocks
            nodes[idx].data.viewMode = nodes[idx].data.viewMode || 'detail'
          } else {
            delete nodes[idx].data.blocks
          }
        }
        const nodesJson = JSON.stringify(relayoutIdeaGraph(nodes, edges))
        await db.idea_maps.update(mapId, { nodesJson })
        await window.api.ideamap.update(mapId, { nodesJson }).catch(() => undefined)
        return true
      },
      'idea_edit_node'
    )
  }

  /** 设置或清除主支路 */
  static async ideaSetMainBranch(mapId: string, nodeId?: string | null) {
    return runIdeaMapMutationLocked(
      mapId,
      async () => {
        const map = await db.idea_maps.get(mapId)
        if (!map?.nodesJson) return false

        const nextMainBranchNodeId = typeof nodeId === 'string' && nodeId.trim() ? nodeId.trim() : null
        const nodes = JSON.parse(map.nodesJson) as IdeaGraphNode[]
        const edges = JSON.parse(map.edgesJson || '[]') as IdeaGraphEdge[]

        if (nextMainBranchNodeId && !nodes.some((node) => node.id === nextMainBranchNodeId)) {
          return false
        }

        const mainBranchNodeIds = buildIdeaMainBranchNodeIds(edges, nextMainBranchNodeId)
        const nextNodes = nodes.map((node) => ({
          ...node,
          data: {
            ...node.data,
            isMainBranch: mainBranchNodeIds.has(node.id)
          }
        }))
        const nodesJson = JSON.stringify(nextNodes)

        await db.idea_maps.update(mapId, {
          nodesJson,
          mainBranchNodeId: nextMainBranchNodeId || undefined
        })
        await window.api.ideamap
          .update(mapId, {
            nodesJson,
            mainBranchNodeId: nextMainBranchNodeId || null
          })
          .catch(() => undefined)

        return true
      },
      'idea_set_main_branch'
    )
  }

  /** 删除灵感节点（连同其整个子树） */
  static async ideaDeleteNode(mapId: string, nodeId: string) {
    if (!nodeId || nodeId === 'root') return false
    return runIdeaMapMutationLocked(
      mapId,
      async () => {
        const map = await db.idea_maps.get(mapId)
        if (!map?.nodesJson) return false

        const nodes = JSON.parse(map.nodesJson) as IdeaGraphNode[]
        const edges = JSON.parse(map.edgesJson || '[]') as IdeaGraphEdge[]
        if (!nodes.some((node: any) => node.id === nodeId)) {
          return false
        }

        const nodesToDelete = new Set<string>()
        const collectDescendants = (currentNodeId: string) => {
          if (nodesToDelete.has(currentNodeId)) return
          nodesToDelete.add(currentNodeId)
          for (const edge of edges) {
            if (edge.source === currentNodeId) {
              collectDescendants(edge.target)
            }
          }
        }

        collectDescendants(nodeId)

        const nextNodes = nodes.filter((node: any) => !nodesToDelete.has(node.id))
        const nextEdges = edges.filter(
          (edge: any) => !nodesToDelete.has(edge.source) && !nodesToDelete.has(edge.target)
        )
        const nodesJson = JSON.stringify(relayoutIdeaGraph(nextNodes, nextEdges))
        const edgesJson = JSON.stringify(nextEdges)

        await db.idea_maps.update(mapId, { nodesJson, edgesJson })
        await window.api.ideamap.update(mapId, { nodesJson, edgesJson }).catch(() => undefined)
        return true
      },
      'idea_delete_node'
    )
  }

  /** 将节点内部块拆成真实画布子节点 */
  static async ideaSplitBlock(mapId: string, nodeId: string, blockId: string) {
    return runIdeaMapMutationLocked(
      mapId,
      async () => {
        const map = await db.idea_maps.get(mapId)
        if (!map?.nodesJson) return { success: false, newNodeId: null, error: '未找到导图节点数据' }

        const nodes = JSON.parse(map.nodesJson) as IdeaGraphNode[]
        const edges = JSON.parse(map.edgesJson || '[]') as IdeaGraphEdge[]
        const result = splitIdeaBlockIntoNodes({
          nodes,
          edges,
          nodeId,
          blockId,
          createId: createIdeaGraphNodeId
        })

        if (!result.newNodeId) {
          return { success: false, newNodeId: null, error: '未找到可拆分的持久化内部块' }
        }

        const nodesJson = JSON.stringify(relayoutIdeaGraph(result.nodes, result.edges))
        const edgesJson = JSON.stringify(result.edges)
        await db.idea_maps.update(mapId, { nodesJson, edgesJson })
        await window.api.ideamap.update(mapId, { nodesJson, edgesJson }).catch(() => undefined)
        return { success: true, newNodeId: result.newNodeId }
      },
      'idea_split_block'
    )
  }

  /** 添加灵感节点 */
  static async ideaAddNode(
    mapId: string,
    parentId: string,
    data: { label: string; description?: string; relatedPapers?: unknown; blocks?: unknown }
  ) {
    return runIdeaMapMutationLocked(
      mapId,
      async () => {
        const startedAt = Date.now()
        const label = normalizeIdeaText(data.label)
        const description = normalizeIdeaText(data.description)
        const blocks = normalizeIdeaBlocks(data.blocks)
        if (!label.trim() && !description.trim() && !blocks?.length) {
          logger.warn('Idea map add node aborted because node content is empty', {
            mapId,
            parentId
          })
          return null
        }
        logger.info('Idea map add node started', {
          mapId,
          parentId,
          label,
          hasDescription: Boolean(description.trim()),
          hasBlocks: Boolean(blocks?.length)
        })

        const readStartedAt = Date.now()
        const map = await db.idea_maps.get(mapId)
        const readDurationMs = Date.now() - readStartedAt
        if (!map?.nodesJson) {
          logger.warn('Idea map add node aborted because map is missing nodesJson', {
            mapId,
            parentId,
            label,
            readDurationMs
          })
          return null
        }

        const parseStartedAt = Date.now()
        const nodes = JSON.parse(map.nodesJson) as IdeaGraphNode[]
        const edges = JSON.parse(map.edgesJson || '[]') as IdeaGraphEdge[]
        const parseDurationMs = Date.now() - parseStartedAt
        const newId = createIdeaGraphNodeId()
        const relatedPapers = normalizeIdeaRelatedPapers(data.relatedPapers)
        const nodeData: MindMapNodeData = { label, description }
        if (relatedPapers) nodeData.relatedPapers = relatedPapers
        if (blocks) {
          nodeData.blocks = blocks
          nodeData.viewMode = 'detail'
        }
        nodes.push({
          id: newId,
          type: 'mindMapNode',
          position: { x: 0, y: 0 },
          data: nodeData
        })
        edges.push({ id: `e_${parentId}_${newId}`, source: parentId, target: newId })

        const layoutStartedAt = Date.now()
        const nodesJson = JSON.stringify(relayoutIdeaGraph(nodes, edges))
        const layoutDurationMs = Date.now() - layoutStartedAt
        const edgesJson = JSON.stringify(edges)

        const dexieUpdateStartedAt = Date.now()
        await db.idea_maps.update(mapId, { nodesJson, edgesJson })
        const dexieUpdateDurationMs = Date.now() - dexieUpdateStartedAt

        const persistStartedAt = Date.now()
        logger.info('Idea map add node invoking main-process persistence', {
          mapId,
          newNodeId: newId,
          label,
          nodeCount: nodes.length,
          edgeCount: edges.length,
          readDurationMs,
          parseDurationMs,
          layoutDurationMs,
          dexieUpdateDurationMs,
          nodesJsonLength: nodesJson.length,
          edgesJsonLength: edgesJson.length
        })
        await window.api.ideamap.update(mapId, { nodesJson, edgesJson }).catch((error) => {
          logger.warn('Idea map add node main-process persistence rejected', {
            mapId,
            newNodeId: newId,
            label,
            persistDurationMs: Date.now() - persistStartedAt,
            error: error instanceof Error ? error.message : String(error)
          })
          return undefined
        })
        const persistDurationMs = Date.now() - persistStartedAt

        const verifyStartedAt = Date.now()
        const verifiedMap = await db.idea_maps.get(mapId)
        const verifiedNodes = verifiedMap?.nodesJson ? (JSON.parse(verifiedMap.nodesJson) as IdeaGraphNode[]) : []
        const verifyDurationMs = Date.now() - verifyStartedAt
        const success = verifiedNodes.some((node) => node.id === newId)

        logger.info('Idea map add node completed', {
          mapId,
          parentId,
          newNodeId: newId,
          label,
          success,
          nodeCount: nodes.length,
          edgeCount: edges.length,
          readDurationMs,
          parseDurationMs,
          layoutDurationMs,
          dexieUpdateDurationMs,
          persistDurationMs,
          verifyDurationMs,
          totalDurationMs: Date.now() - startedAt
        })

        return success ? newId : null
      },
      'idea_add_node'
    )
  }

  /** 更新写作内容 */
  static async writingUpdateContent(itemId: string, content: string) {
    const item = await db.writing_items.get(itemId)
    if (!item?.filePath) return false
    try {
      const mainTexPath = `${item.filePath}/main.tex`
      const nextContent = String(content || '')
      if (!nextContent.trim()) return false

      await window.api.file.write(mainTexPath, nextContent)

      const persistedContent = await window.api.fs.readText(mainTexPath).catch(() => '')
      const normalizeForCompare = (value: string) =>
        String(value || '')
          .replace(/\r\n/g, '\n')
          .trimEnd()
      return normalizeForCompare(persistedContent) === normalizeForCompare(nextContent)
    } catch {
      return false
    }
  }

  /** 更新报告幻灯片 - 智能解析HTML，同时写入DB和磁盘文件 */
  static async reportUpdateSlides(itemId: string, slidesHtml: string) {
    let processedHtml = slidesHtml

    // 检测是否是完整HTML页面（包含<html>或<body>标签）
    if (/<html|<body/i.test(slidesHtml)) {
      const parser = new DOMParser()
      const doc = parser.parseFromString(slidesHtml, 'text/html')
      let slideElements = doc.querySelectorAll('.slide')
      if (slideElements.length === 0) slideElements = doc.querySelectorAll('[class*="slide"]')
      if (slideElements.length === 0)
        slideElements = doc.querySelectorAll(
          'section.slide, section[data-slide], .presentation > section, .slides > section'
        )

      if (slideElements.length > 0) {
        const slidesArray: string[] = []
        slideElements.forEach((el, index) => {
          const slideEl = el as HTMLElement
          if (!slideEl.classList.contains('slide')) slideEl.classList.add('slide')
          if (!slideEl.getAttribute('data-slide-id')) slideEl.setAttribute('data-slide-id', `slide-${index}`)
          if (!slideEl.getAttribute('data-slide-type')) slideEl.setAttribute('data-slide-type', 'content')
          slidesArray.push(slideEl.outerHTML)
        })
        processedHtml = slidesArray.join('\n')
      } else {
        const body = doc.body
        if (body && body.innerHTML.trim()) {
          processedHtml = `<div class="slide content-slide" data-slide-type="content" data-slide-id="slide-0">${body.innerHTML}</div>`
        }
      }
    }

    await db.report_items.update(itemId, { slidesHtml: processedHtml })
    return true
  }

  /** 更新报告中单个幻灯片 */
  static async reportUpdateSingleSlide(itemId: string, slideIndex: number, slideHtml: string) {
    const item = await db.report_items.get(itemId)
    if (!item || !item.slidesHtml) return false

    // 用DOMParser解析现有幻灯片（比正则更可靠）
    const parser = new DOMParser()
    const doc = parser.parseFromString(`<div id="__wrapper">${item.slidesHtml}</div>`, 'text/html')
    const existingSlides = doc.querySelectorAll('.slide')
    if (slideIndex < 0 || slideIndex >= existingSlides.length) return false

    // 替换指定索引的幻灯片
    const tempDoc = new DOMParser().parseFromString(slideHtml.trim(), 'text/html')
    const newSlideEl = tempDoc.querySelector('.slide') || tempDoc.body.firstElementChild
    if (newSlideEl) {
      existingSlides[slideIndex].replaceWith(newSlideEl.cloneNode(true))
    }

    // 重新拼接
    const updatedSlides = doc.querySelectorAll('.slide')
    const newSlidesHtml = Array.from(updatedSlides)
      .map((el) => (el as HTMLElement).outerHTML)
      .join('\n')
    await db.report_items.update(itemId, { slidesHtml: newSlidesHtml })
    return true
  }

  /** 更新演讲稿 */
  static async reportUpdateNotes(itemId: string, speakerNotesJson: string) {
    let notes: Array<{ slideIndex: number; content: string }> = []
    try {
      const parsed = JSON.parse(speakerNotesJson || '[]')
      const deck = await reportGetDeck(itemId, { includeHtml: false }).catch(() => null)
      const slideCount = deck?.success ? deck.slides?.length : undefined
      notes = normalizeReportSpeakerNotesInput(parsed, slideCount)
    } catch {
      notes = []
    }

    if (notes.length > 0) {
      const result = await reportUpdateHtmlDeckSpeakerNotes(itemId, notes)
      return result.success
    }

    await db.report_items.update(itemId, { speakerNotesJson })
    return true
  }

  static async mapSingleReportAiSlide(rawSlideInput: unknown, templateId?: string) {
    const { mapAISlidesToSlides } = await import('@renderer/pages/project/report/slideEditor/ai/slideTemplateMapper')

    const { parsed, error } = parseReportAiSlidesPayload(rawSlideInput)
    if (error) {
      return { success: false as const, error }
    }

    const rawSlides = extractReportAiRawSlides(parsed)
    if (rawSlides.length !== 1) {
      return {
        success: false as const,
        error: `单页工具一次只接受 1 页 slides JSON，当前收到 ${rawSlides.length} 页`
      }
    }

    const { slides, droppedSlides } = normalizeReportAiSlides(rawSlides)
    if (slides.length !== 1) {
      const dropped = droppedSlides[0]
      return {
        success: false as const,
        error: dropped
          ? `单页幻灯片无法识别：第 ${dropped.index} 页 (${dropped.rawType})，${dropped.reason}`
          : '单页幻灯片无法识别，请检查 type/data 字段是否完整'
      }
    }

    const { slides: mappedSlides } = mapAISlidesToSlides({ slides }, templateId)
    if (mappedSlides.length !== 1) {
      return {
        success: false as const,
        error: '单页幻灯片模板映射失败，请检查 slide type 与 data 结构是否符合模板要求'
      }
    }

    return {
      success: true as const,
      aiSlide: slides[0],
      mappedSlide: mappedSlides[0]
    }
  }

  /**
   * 保存 AI 生成的幻灯片 JSON → 模板映射 → Slide[] JSON 存入 DB
   * 当目标 PPT 已有内容时，必须显式指定 mode: "replace" 或 "append"
   * append 仅允许追加内容页，禁止追加 cover / contents / end 等整套结构页
   * @param itemId 报告子项ID
   * @param aiSlidesJson AI 输出的结构化幻灯片数据，可为 JSON 字符串、对象或数组
   * @returns { success, slideCount, mode }
   */
  static async reportSaveAiSlides(itemId: string, aiSlidesJson: unknown) {
    try {
      const { mapAISlidesToSlides } = await import('@renderer/pages/project/report/slideEditor/ai/slideTemplateMapper')
      const { parsed, error } = parseReportAiSlidesPayload(aiSlidesJson)
      if (error) return { success: false, error }

      const normalizedItemId = String(itemId || '').trim()
      if (!normalizedItemId) return { success: false, error: 'itemId 不能为空' }

      const rawSlides = extractReportAiRawSlides(parsed)
      if (rawSlides.length === 0) return { success: false, error: '未解析到有效幻灯片数据，请检查 aiSlidesJson 格式' }

      const { slides, droppedSlides } = normalizeReportAiSlides(rawSlides)
      if (slides.length === 0) {
        return {
          success: false,
          error: '传入的幻灯片均无法识别为合法模板化页面，请检查 type/data 字段是否符合规范'
        }
      }
      if (droppedSlides.length > 0) {
        const droppedPreview = droppedSlides
          .slice(0, 5)
          .map((entry) => `第${entry.index}页(${entry.rawType}): ${entry.reason}`)
          .join('；')
        return {
          success: false,
          error: `提交了 ${rawSlides.length} 页，但有 ${droppedSlides.length} 页无法识别或字段不完整，已阻止保存以避免 PPT 被截断。${droppedPreview}`,
          inputSlideCount: rawSlides.length,
          normalizedSlideCount: slides.length,
          droppedSlides
        }
      }

      const visualSlideCount = slides.filter((slide) =>
        ['chart', 'table', 'diagram', 'figure', 'svg'].includes(String(slide?.type || ''))
      ).length
      if (slides.length >= 6 && visualSlideCount < 2) {
        return {
          success: false,
          error: `当前提交了 ${slides.length} 页，但仅包含 ${visualSlideCount} 页可视化页面。6 页及以上的整套汇报至少应包含 2 页 chart / table / diagram / figure / svg 页面，避免退化成纯文字 PPT。请先补充图表或结构图；如果需要真实图片资产，请先调用 datahub_add_item / datahub_update_item 或 references_get_images。`,
          normalizedSlideCount: slides.length,
          visualSlideCount
        }
      }

      const item = await db.report_items.get(normalizedItemId)
      if (!item) return { success: false, error: `报告子项不存在: ${normalizedItemId}` }

      const rawMode = typeof parsed?.mode === 'string' ? parsed.mode.trim() : ''
      let existingSlides: any[] = []
      if (item.slidesJson) {
        try {
          const existingData = JSON.parse(item.slidesJson)
          existingSlides = existingData?.slides ?? []
        } catch {
          existingSlides = []
        }
      }
      const existingCount = existingSlides.length
      const hasExistingSlides = existingCount > 0

      if (hasExistingSlides && rawMode !== 'replace' && rawMode !== 'append') {
        return {
          success: false,
          error:
            '当前PPT已有内容，调用 report_save_ai_slides 时必须显式传 mode: "replace" 或 "append"；整套重建请用 replace，续写尾部内容请用 append'
        }
      }

      const mode = rawMode === 'append' ? 'append' : 'replace'
      if (mode === 'append') {
        const invalidTypes = slides
          .map((slide: any) => slide?.type)
          .filter(
            (type: string | undefined): type is string =>
              typeof type === 'string' && REPORT_STRUCTURAL_AI_SLIDE_TYPES.has(type)
          )

        if (invalidTypes.length > 0) {
          return {
            success: false,
            error: `append 模式不能追加 ${Array.from(new Set(invalidTypes)).join(' / ')} 这类整套结构页；如需重建封面、目录或结束页，请改用 mode: "replace"`
          }
        }
      }

      const templateId = item.slideTemplateId || undefined
      const { slides: mappedSlides, theme } = mapAISlidesToSlides({ slides }, templateId)
      if (mappedSlides.length === 0) return { success: false, error: '模板映射后幻灯片为空，请检查slides数据格式' }
      if (mappedSlides.length !== slides.length) {
        return {
          success: false,
          error: `模板映射仅生成 ${mappedSlides.length}/${slides.length} 页，已阻止保存以避免现有 PPT 被覆盖为残缺版本。请检查 slides 的 type/data 是否符合规范。`,
          inputSlideCount: rawSlides.length,
          normalizedSlideCount: slides.length,
          mappedSlideCount: mappedSlides.length
        }
      }

      let finalSlides = mappedSlides
      if (mode === 'append' && existingCount > 0) {
        finalSlides = [...existingSlides, ...mappedSlides]
      }

      const slidesJsonStr = JSON.stringify({ slides: finalSlides, theme })
      await db.report_items.update(normalizedItemId, { slidesJson: slidesJsonStr })
      return {
        success: true,
        slideCount: finalSlides.length,
        newSlidesCount: mappedSlides.length,
        existingCount,
        mode
      }
    } catch (error) {
      return { success: false, error: String(error) }
    }
  }

  /** 创建代码文件 */
  static async codingCreateFile(
    projectId: string,
    projectDataPath: string,
    fileName: string,
    content: string
  ): Promise<CodingFileWriteResult> {
    let workspaceRoot: string | undefined
    let workspaceKind: ActiveCodingWorkspace['kind'] | undefined
    let normalizedFileName: string | undefined
    let resolvedFilePath: string | undefined

    try {
      const workspace = await CodingWorkspaceGateway.getActiveWorkspace(projectId, projectDataPath)
      workspaceRoot = workspace.rootPath
      workspaceKind = workspace.kind
      normalizedFileName = normalizeCodingWorkspaceTargetPath(workspace.rootPath, fileName)
      if (!normalizedFileName) {
        return {
          success: false,
          error: 'fileName 不能为空，且不能只重复当前 workspace 根目录名。',
          fileName: String(fileName || '').trim() || undefined,
          workspaceKind,
          workspaceRoot
        }
      }

      const filePath = resolveCodingWorkspacePath(workspace.rootPath, normalizedFileName)
      resolvedFilePath = filePath
      const dirPath = getCodingPathDirName(filePath)
      if (dirPath) {
        await CodingWorkspaceGateway.mkdir(projectId, projectDataPath, dirPath)
      }
      await CodingWorkspaceGateway.writeFile(projectId, projectDataPath, filePath, content)
      const graphPatch = await patchCodingGraphAfterWrite(projectId, projectDataPath, {
        files: [filePath],
        mutation: 'create'
      })
      return {
        success: true,
        fileName: normalizedFileName || undefined,
        filePath,
        ...graphPatch,
        workspaceKind,
        workspaceRoot
      }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
        fileName: normalizedFileName || String(fileName || '').trim() || undefined,
        filePath: resolvedFilePath,
        workspaceKind,
        workspaceRoot
      }
    }
  }
  /** 编辑代码文件 */
  static async codingEditFile(
    projectId: string,
    projectDataPath: string,
    filePath: string,
    input: CodingEditFileInput | string
  ): Promise<CodingFileWriteResult> {
    let workspaceRoot: string | undefined
    let workspaceKind: ActiveCodingWorkspace['kind'] | undefined
    try {
      const workspace = await CodingWorkspaceGateway.getActiveWorkspace(projectId, projectDataPath)
      workspaceRoot = workspace.rootPath
      workspaceKind = workspace.kind

      const editInput: CodingEditFileInput = typeof input === 'object' && input !== null ? input : { content: input }
      const oldContent = typeof editInput.oldContent === 'string' ? editInput.oldContent : ''
      const hasNewContent = typeof editInput.newContent === 'string'
      const newContent = hasNewContent
        ? String(editInput.newContent)
        : typeof editInput.content === 'string'
          ? editInput.content
          : ''
      const replaceEntireFile = editInput.replaceEntireFile === true

      if (oldContent) {
        const currentContent = await CodingWorkspaceGateway.readFile(projectId, projectDataPath, filePath)
        if (!currentContent.includes(oldContent)) {
          return {
            success: false,
            error: '未找到要替换的 oldContent；请先重新读取目标片段，或改用原生 OpenCode Edit/MultiEdit/Write 工具。',
            filePath,
            workspaceKind,
            workspaceRoot
          }
        }

        const nextContent = currentContent.replace(oldContent, newContent)
        await CodingWorkspaceGateway.writeFile(projectId, projectDataPath, filePath, nextContent)
        const persistedContent = await CodingWorkspaceGateway.readFile(projectId, projectDataPath, filePath).catch(
          () => ''
        )
        const verified =
          normalizeTextForFileVerification(persistedContent) === normalizeTextForFileVerification(nextContent)
        const graphPatch = verified
          ? await patchCodingGraphAfterWrite(projectId, projectDataPath, {
              files: [filePath],
              mutation: 'edit'
            })
          : {}
        return {
          success: verified,
          verified,
          filePath,
          newChars: newContent.length,
          replacedChars: oldContent.length,
          ...graphPatch,
          workspaceKind,
          workspaceRoot,
          ...(verified ? {} : { error: '替换后文件校验失败，请改为更小范围重试。' })
        }
      }

      if (!replaceEntireFile) {
        return {
          success: false,
          blocked: true,
          error:
            'coding_edit_file 默认只允许局部替换：请传 oldContent 和 newContent。若确实要覆盖整个文件，必须显式传 replaceEntireFile=true，并把完整文件内容放在 content 中。普通代码编辑优先使用 OpenCode 原生 Edit/MultiEdit/Write 或 Bash/PowerShell。',
          filePath,
          workspaceKind,
          workspaceRoot
        }
      }

      if (typeof editInput.content !== 'string') {
        return {
          success: false,
          error: 'replaceEntireFile=true 时必须传 content 作为完整文件内容。',
          filePath,
          replaceEntireFile: true,
          workspaceKind,
          workspaceRoot
        }
      }

      const currentContent = await CodingWorkspaceGateway.readFile(projectId, projectDataPath, filePath).catch(() => '')
      const currentLineCount = countNormalizedLines(currentContent)
      const nextLineCount = countNormalizedLines(editInput.content)
      if (currentLineCount > 20 && nextLineCount < Math.max(5, Math.floor(currentLineCount * 0.5))) {
        return {
          success: false,
          blocked: true,
          error:
            '已阻止疑似误覆盖：新 content 行数明显少于原文件。请改用 oldContent/newContent 局部替换，或用原生 OpenCode Edit/MultiEdit/Write 工具。',
          filePath,
          replaceEntireFile: true,
          workspaceKind,
          workspaceRoot
        }
      }

      await CodingWorkspaceGateway.writeFile(projectId, projectDataPath, filePath, editInput.content)
      const persistedContent = await CodingWorkspaceGateway.readFile(projectId, projectDataPath, filePath).catch(
        () => ''
      )
      const verified =
        normalizeTextForFileVerification(persistedContent) === normalizeTextForFileVerification(editInput.content)
      const graphPatch = verified
        ? await patchCodingGraphAfterWrite(projectId, projectDataPath, {
            files: [filePath],
            mutation: 'edit'
          })
        : {}
      return {
        success: verified,
        verified,
        filePath,
        replaceEntireFile: true,
        ...graphPatch,
        workspaceKind,
        workspaceRoot,
        ...(verified ? {} : { error: '文件覆盖写入后校验失败，请改为更小分块重试。' })
      }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
        filePath: String(filePath || '').trim() || undefined,
        workspaceKind,
        workspaceRoot
      }
    }
  }
  // ============ 数据Hub 读写 ============

  /** 获取数据Hub所有条目 */
  static async datahubGetItems(projectId: string) {
    const items = await db.datahub_items.where('projectId').equals(projectId).reverse().sortBy('createdAt')
    return items.map((i) => ({
      id: i.id,
      type: i.type,
      editorType: i.editorType || (i.diagramXmlPath || i.previewSvgPath ? 'drawio' : 'legacy_html'),
      name: i.name,
      description: i.description || '',
      createdAt: i.createdAt
    }))
  }

  /** 获取数据Hub单个条目详情 */
  static async datahubGetItem(itemId: string) {
    const normalizedItemId = String(itemId || '').trim()
    if (!normalizedItemId) return null

    const item = await db.datahub_items.get(normalizedItemId)
    if (!item) return null

    const assetVariants = getDatahubAssetVariants(item)

    // Read source HTML from file if path exists
    let sourceHtml = ''
    if (item.sourceHtmlPath) {
      try {
        sourceHtml = (await window.api.fs.readText(item.sourceHtmlPath))?.substring(0, 5000) || ''
      } catch {
        /* file may not exist yet */
      }
    }
    // Read data CSV files
    const dataFilePaths: string[] = item.dataFilePathsJson ? JSON.parse(item.dataFilePathsJson) : []

    let plotlyManifestPath = ''
    let plotlyCharts: Array<{
      chartId: string
      cellId: string
      title: string
      chartType?: string
      summary?: string
      specPath: string
      svgPath: string
      pngPath: string
      createdAt: string
      updatedAt: string
    }> = []

    if (item.diagramXmlPath) {
      const normalizedDiagramPath = item.diagramXmlPath.replace(/\\/g, '/').trim()
      const lastSlash = normalizedDiagramPath.lastIndexOf('/')
      if (lastSlash >= 0) {
        plotlyManifestPath = `${normalizedDiagramPath.slice(0, lastSlash)}/plotly/manifest.json`
      }
    }
    if (!plotlyManifestPath && item.previewSvgPath) {
      const normalizedPreviewPath = item.previewSvgPath.replace(/\\/g, '/').trim()
      const lastSlash = normalizedPreviewPath.lastIndexOf('/')
      if (lastSlash >= 0) {
        plotlyManifestPath = `${normalizedPreviewPath.slice(0, lastSlash)}/plotly/manifest.json`
      }
    }
    if (!plotlyManifestPath && item.renderedImagePath) {
      const normalizedImagePath = item.renderedImagePath.replace(/\\/g, '/').trim()
      const lastSlash = normalizedImagePath.lastIndexOf('/')
      if (lastSlash >= 0) {
        plotlyManifestPath = `${normalizedImagePath.slice(0, lastSlash)}/plotly/manifest.json`
      }
    }

    if (plotlyManifestPath) {
      try {
        const manifestText = (await window.api.fs.readText(plotlyManifestPath)) || ''
        if (manifestText.trim()) {
          plotlyCharts = normalizePlotlyManifest(JSON.parse(manifestText)).charts
        } else {
          plotlyManifestPath = ''
        }
      } catch {
        plotlyCharts = []
        plotlyManifestPath = ''
      }
    }

    const plotlyChartsWithAssets = plotlyCharts.map((chart) => {
      const displayBase = chart.title || chart.chartId
      const renderedAsset = createDatahubAssetReference(item, 'rendered', chart.pngPath, `${displayBase} PNG`)
      const previewAsset = createDatahubAssetReference(item, 'preview', chart.svgPath, `${displayBase} SVG`)
      const specAsset = createDatahubAssetReference(item, 'editable', chart.specPath, `${displayBase} Spec`)
      return {
        ...chart,
        renderedAsset,
        previewAsset,
        specAsset,
        preferredReportAsset: renderedAsset || previewAsset || specAsset
      }
    })
    const resourcePaths = {
      renderedImagePath: item.renderedImagePath || '',
      userReplacedImagePath: item.userReplacedImagePath || '',
      preferredImagePath: item.userReplacedImagePath || item.renderedImagePath || '',
      previewSvgPath: item.previewSvgPath || '',
      editableSourcePath: item.diagramXmlPath || item.sourceHtmlPath || '',
      diagramXmlPath: item.diagramXmlPath || '',
      sourceHtmlPath: item.sourceHtmlPath || '',
      dataFilePaths,
      plotlyManifestPath
    }

    return {
      id: item.id,
      type: item.type,
      editorType: item.editorType || (item.diagramXmlPath || item.previewSvgPath ? 'drawio' : 'legacy_html'),
      name: item.name,
      description: item.description || '',
      diagramXmlPath: item.diagramXmlPath || '',
      previewSvgPath: item.previewSvgPath || '',
      renderedImagePath: item.renderedImagePath || '',
      userReplacedImagePath: item.userReplacedImagePath || '',
      sourceHtmlPath: item.sourceHtmlPath || '',
      sourceHtml,
      dataFilePaths,
      resourcePaths,
      renderedAsset: assetVariants.renderedAsset,
      replacementAsset: assetVariants.replacementAsset,
      previewAsset: assetVariants.previewAsset,
      editableAsset: assetVariants.editableAsset,
      preferredReportAsset: assetVariants.preferredReportAsset,
      plotlyManifestPath,
      plotlyChartCount: plotlyChartsWithAssets.length,
      plotlyCharts: plotlyChartsWithAssets,
      citationsJson: item.citationsJson || '',
      createdAt: item.createdAt,
      updatedAt: item.updatedAt
    }
  }

  /** 添加数据Hub条目 */
  static async datahubAddItem(
    projectId: string,
    data: {
      type: 'chart' | 'table' | 'figure'
      name: string
      description?: string
      editorType?: 'drawio' | 'legacy_html'
      diagramXmlPath?: string
      previewSvgPath?: string
      renderedImagePath?: string
      sourceHtmlPath?: string
      dataFilePathsJson?: string
      citationsJson?: string
    }
  ) {
    const now = new Date().toISOString()
    const id = `datahub_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    const baseItem = {
      id,
      projectId,
      type: data.type,
      name: data.name,
      description: data.description || '',
      editorType: data.editorType || (data.sourceHtmlPath ? 'legacy_html' : 'drawio'),
      diagramXmlPath: data.diagramXmlPath || '',
      previewSvgPath: data.previewSvgPath || '',
      renderedImagePath: data.renderedImagePath || '',
      sourceHtmlPath: data.sourceHtmlPath || '',
      dataFilePathsJson: data.dataFilePathsJson || '[]',
      citationsJson: data.citationsJson || '[]',
      createdAt: now,
      updatedAt: now
    }
    const versionFields = data.renderedImagePath
      ? await captureDatahubImageVersionFields(
          { ...baseItem, renderedImagePath: '' },
          { renderedImagePath: data.renderedImagePath }
        )
      : null
    await db.datahub_items.add({ ...baseItem, ...versionFields })
    await EventEmitter.emit(EVENT_NAMES.DATAHUB_ITEM_CHANGED, {
      action: 'add',
      itemId: id,
      projectId
    })
    return id
  }

  /** 更新数据Hub条目 */
  static async datahubUpdateItem(
    itemId: string,
    updates: {
      name?: string
      type?: 'chart' | 'table' | 'figure'
      description?: string
      editorType?: 'drawio' | 'legacy_html'
      diagramXmlPath?: string
      previewSvgPath?: string
      renderedImagePath?: string
      userReplacedImagePath?: string
      sourceHtmlPath?: string
      dataFilePathsJson?: string
      citationsJson?: string
      canvasSyncedVersionId?: string
    },
    versionOptions?: DatahubImageVersionCaptureOptions
  ) {
    const item = await db.datahub_items.get(itemId)
    if (!item) return false

    // Ignore undefined/null/blank-string fields so partial updates won't wipe existing values.
    const sanitizedUpdates = Object.fromEntries(
      Object.entries(updates).filter(([, value]) => {
        if (value === undefined || value === null) return false
        if (typeof value === 'string' && value.trim() === '') return false
        return true
      })
    ) as typeof updates

    // 主图变化时追加版本记录（或回滚时移动版本指针）。
    const versionFields = await captureDatahubImageVersionFields(item, sanitizedUpdates, versionOptions)

    await db.datahub_items.update(itemId, {
      ...sanitizedUpdates,
      ...versionFields,
      updatedAt: new Date().toISOString()
    })
    await EventEmitter.emit(EVENT_NAMES.DATAHUB_ITEM_CHANGED, {
      action: 'update',
      itemId,
      projectId: item.projectId,
      updates: sanitizedUpdates as Record<string, unknown>
    })
    return true
  }

  /** 删除数据Hub条目 */
  static async datahubDeleteItem(itemId: string) {
    const item = await db.datahub_items.get(itemId)
    await db.datahub_items.delete(itemId)
    await EventEmitter.emit(EVENT_NAMES.DATAHUB_ITEM_CHANGED, {
      action: 'delete',
      itemId,
      projectId: item?.projectId
    })
    return true
  }

  // ============ 核心文献 读写 ============

  /** 获取所有核心文献 */
  static async referencesAdd(
    projectId: string,
    data: {
      title: string
      authorsJson?: string
      abstract?: string
      importance?: number
      bibtex?: string
      sourceUrl?: string
      aiSummary?: string
      year?: string
      venue?: string
      doi?: string
      keywords?: string[]
    }
  ) {
    const now = new Date().toISOString()
    const id = `reference_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    await db.references.add({
      id,
      projectId,
      title: String(data.title || '').trim(),
      authorsJson: normalizeAuthorsJson(data.authorsJson),
      abstract: String(data.abstract || '').trim(),
      importance: typeof data.importance === 'number' ? data.importance : 3,
      bibtex: String(data.bibtex || '').trim(),
      sourceUrl: String(data.sourceUrl || '').trim(),
      aiSummary: String(data.aiSummary || '').trim(),
      year: String(data.year || '').trim(),
      venue: String(data.venue || '').trim(),
      doi: String(data.doi || '').trim(),
      keywords: Array.isArray(data.keywords)
        ? data.keywords.map((keyword) => String(keyword || '').trim()).filter(Boolean)
        : undefined,
      createdAt: now
    })
    return id
  }

  /** 把本地已存在的 PDF 文件导入参考文献库（复用手动"导入 PDF"管线：拷贝入受管存储+提取元数据） */
  static async referencesImportLocalPdf(
    projectId: string,
    data: { filePath: string; title?: string; importance?: number }
  ) {
    const filePath = String(data.filePath || '').trim()
    if (!filePath) {
      throw new Error('references_import_local_pdf 需要 filePath（PDF 绝对路径）')
    }
    const exists = await window.api.file.exists(filePath).catch(() => false)
    if (!exists) {
      throw new Error(`PDF 文件不存在：${filePath}`)
    }
    const project = await db.projects.get(projectId)
    const { lazyImportPdfReference } = await import('./ReferenceImportService')
    const { reference } = await lazyImportPdfReference({
      projectId,
      pdfPath: filePath,
      projectDataPath: project?.dataPath,
      importance: typeof data.importance === 'number' ? data.importance : 4,
      title: data.title?.trim() || undefined
    })
    return { refId: reference.id, title: reference.title }
  }

  static async referencesUpdate(
    refId: string,
    updates: {
      title?: string
      authorsJson?: string
      abstract?: string
      importance?: number
      bibtex?: string
      sourceUrl?: string
      aiSummary?: string
      year?: string
      venue?: string
      doi?: string
      keywords?: string[]
    }
  ) {
    const current = await db.references.get(refId)
    if (!current) return false

    const sanitizedUpdates = Object.fromEntries(
      Object.entries(updates).filter(([key, value]) => {
        if (value === undefined || value === null) return false
        if (Array.isArray(value)) return key === 'keywords'
        if (typeof value === 'string' && value.trim() === '') return false
        return true
      })
    ) as typeof updates

    if (sanitizedUpdates.authorsJson !== undefined) {
      sanitizedUpdates.authorsJson = normalizeAuthorsJson(sanitizedUpdates.authorsJson)
    }

    if (Array.isArray(sanitizedUpdates.keywords)) {
      sanitizedUpdates.keywords = sanitizedUpdates.keywords
        .map((keyword) => String(keyword || '').trim())
        .filter(Boolean)
    }

    await db.references.update(refId, sanitizedUpdates)
    return true
  }

  static async referencesDelete(refId: string) {
    await db.references.delete(refId)
    return true
  }

  static async referencesDownloadPdf(
    refQuery: string,
    options?: { doi?: string; title?: string; sourceUrl?: string; pdfUrl?: string; force?: boolean },
    projectId?: string
  ) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) {
      const verificationUrls = buildReferencePdfVerificationUrls({
        options: {
          doi: options?.doi,
          title: options?.title || String(refQuery || '').trim(),
          sourceUrl: options?.sourceUrl,
          pdfUrl: options?.pdfUrl
        }
      })
      return {
        success: false,
        requestedRef: String(refQuery || '').trim(),
        resolvedRefId: '',
        resolvedFrom: 'not_found',
        downloadSucceeded: false,
        textExtractionCompleted: false,
        ocrCompleted: false,
        retryable: false,
        errorCode: 'reference_not_found',
        errorMessage: 'Reference not found.',
        verificationUrls
      }
    }

    const { ref, requestedRef, resolvedFrom } = resolved
    const result = await downloadReferencePdfForReference({
      referenceId: ref.id,
      doi: options?.doi,
      title: options?.title,
      sourceUrl: options?.sourceUrl,
      pdfUrl: options?.pdfUrl,
      force: options?.force
    })
    const refreshedRef = (await db.references.get(ref.id)) || ref
    const verificationUrls = buildReferencePdfVerificationUrls({
      reference: refreshedRef,
      options,
      result
    })
    const landingPageUrl = result.success ? '' : buildReferenceLandingPageUrl(refreshedRef, result.fetchResult)

    return {
      success: result.success,
      refId: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      downloadSucceeded: result.downloadSucceeded,
      textExtractionCompleted: result.textExtractionCompleted,
      ocrCompleted: result.ocrCompleted,
      alreadySatisfied: Boolean(result.alreadySatisfied),
      pdfPath: refreshedRef.pdfPath || result.pdfPath || '',
      parsedMarkdownPath:
        refreshedRef.parsedMarkdownPath || refreshedRef.parsedTextPath || result.parsedMarkdownPath || '',
      parsedTextPath: refreshedRef.parsedTextPath || result.parsedTextPath || '',
      retryable: result.retryable,
      errorCode: result.errorCode || '',
      errorMessage: result.errorMessage || '',
      fetchResult: result.fetchResult || null,
      webFallbackCompleted: Boolean(result.webFallbackCompleted),
      webMarkdownPath: result.webMarkdownPath || '',
      webSourceUrl: result.webSourceUrl || '',
      webFullTextLikely: Boolean(result.webFullTextLikely),
      webContentKind: result.webContentKind || '',
      webFetchResult: result.webFetchResult || null,
      verificationUrls,
      manualVerificationRequired: !result.success,
      landingPageUrl,
      manualDownloadHint: landingPageUrl
        ? '可在参考文献详情的 PDF 区域点「打开文章页」，在内置浏览器里下载 PDF，下载完成后会自动关联到这条文献；也可以用「上传PDF」挂接本地文件。'
        : ''
    }
  }

  static async referencesFetchWebMarkdown(
    refQuery: string,
    options?: { doi?: string; title?: string; sourceUrl?: string; pdfUrl?: string },
    projectId?: string
  ) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) {
      return {
        success: false,
        requestedRef: String(refQuery || '').trim(),
        resolvedRefId: '',
        resolvedFrom: 'not_found',
        textExtractionCompleted: false,
        retryable: false,
        errorCode: 'reference_not_found',
        errorMessage: 'Reference not found.'
      }
    }

    const { ref, requestedRef, resolvedFrom } = resolved
    const result = await fetchReferenceWebMarkdownForReference({
      referenceId: ref.id,
      doi: options?.doi,
      title: options?.title,
      sourceUrl: options?.sourceUrl,
      pdfUrl: options?.pdfUrl
    })
    const refreshedRef = (await db.references.get(ref.id)) || ref

    return {
      success: result.success,
      refId: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      textExtractionCompleted: result.textExtractionCompleted,
      ocrCompleted: result.ocrCompleted,
      pdfPath: refreshedRef.pdfPath || result.pdfPath || '',
      parsedMarkdownPath:
        refreshedRef.parsedMarkdownPath || refreshedRef.parsedTextPath || result.parsedMarkdownPath || '',
      parsedTextPath: refreshedRef.parsedTextPath || result.parsedTextPath || '',
      retryable: result.retryable,
      errorCode: result.errorCode || '',
      errorMessage: result.errorMessage || '',
      webFallbackCompleted: Boolean(result.webFallbackCompleted),
      webMarkdownPath: result.webMarkdownPath || '',
      webSourceUrl: result.webSourceUrl || '',
      webFullTextLikely: Boolean(result.webFullTextLikely),
      webContentKind: result.webContentKind || '',
      webFetchResult: result.webFetchResult || null
    }
  }

  static async referencesParsePdfWithPaddleOcr(refQuery: string, projectId?: string, force?: boolean) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) {
      return {
        success: false,
        requestedRef: String(refQuery || '').trim(),
        resolvedRefId: '',
        resolvedFrom: 'not_found',
        textExtractionCompleted: false,
        ocrCompleted: false,
        pdfPath: '',
        parsedMarkdownPath: '',
        parsedTextPath: '',
        retryable: false,
        errorCode: 'reference_not_found',
        errorMessage: 'Reference not found.',
        parser: 'paddleocr'
      }
    }

    const { ref, requestedRef, resolvedFrom } = resolved
    const result = await parseReferencePdfWithPaddleOcrForReference({
      referenceId: ref.id,
      force: force ?? true
    })
    const refreshedRef = (await db.references.get(ref.id)) || ref

    return {
      success: result.success,
      refId: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      downloadSucceeded: result.downloadSucceeded,
      textExtractionCompleted: result.textExtractionCompleted,
      ocrCompleted: result.ocrCompleted,
      alreadySatisfied: Boolean(result.alreadySatisfied),
      pdfPath: refreshedRef.pdfPath || result.pdfPath || '',
      parsedMarkdownPath:
        refreshedRef.parsedMarkdownPath || refreshedRef.parsedTextPath || result.parsedMarkdownPath || '',
      parsedTextPath: refreshedRef.parsedTextPath || result.parsedTextPath || '',
      retryable: result.retryable,
      errorCode: result.errorCode || '',
      errorMessage: result.errorMessage || '',
      parser: 'paddleocr',
      parseHint: result.success
        ? 'PaddleOCR Markdown 已生成，可继续调用 references_get_markdown / references_read_markdown 深读正文。'
        : 'PaddleOCR 解析未完成；请查看 errorMessage，必要时换一篇可读文献或使用 references_fetch_web_markdown。'
    }
  }

  static async referencesGetAll(projectId: string) {
    const refs = await db.references.where('projectId').equals(projectId).reverse().sortBy('createdAt')
    return refs.map((r) => ({
      id: r.id,
      title: r.title || '',
      authorsJson: r.authorsJson || '',
      abstract: r.abstract?.substring(0, 500) || '',
      importance: r.importance,
      year: r.year || '',
      venue: r.venue || '',
      doi: r.doi || '',
      sourceUrl: r.sourceUrl || '',
      keywords: Array.isArray(r.keywords) ? r.keywords : [],
      bibtex: r.bibtex || '',
      aiSummary: r.aiSummary || '',
      pdfFileName: this.getReferenceFileName(r.pdfPath),
      markdownFileName: this.getReferenceFileName(r.parsedMarkdownPath || r.parsedTextPath),
      hasMarkdown: Boolean(r.parsedMarkdownPath || r.parsedTextPath),
      createdAt: r.createdAt
    }))
  }

  private static getReferenceFileName(filePath?: string | null): string {
    const normalized = String(filePath || '').trim()
    if (!normalized) return ''
    const segments = normalized.split(/[\\/]/)
    return segments[segments.length - 1] || ''
  }

  private static normalizeReferenceLookup(value?: string | null): string {
    return String(value || '')
      .trim()
      .replaceAll('\\', '/')
      .toLowerCase()
  }

  private static async resolveReferenceRecord(refQuery: string, projectId?: string) {
    const requestedRef = String(refQuery || '').trim()
    if (!requestedRef) return null

    const direct = await db.references.get(requestedRef)
    if (direct) {
      return { ref: direct, requestedRef, resolvedFrom: 'id' as const }
    }

    const refs = projectId
      ? await db.references.where('projectId').equals(projectId).toArray()
      : await db.references.toArray()

    const normalizedQuery = this.normalizeReferenceLookup(requestedRef)
    const normalizedFileName = this.normalizeReferenceLookup(this.getReferenceFileName(requestedRef))

    const matchByPdfName = refs.find(
      (ref) => this.normalizeReferenceLookup(this.getReferenceFileName(ref.pdfPath)) === normalizedFileName
    )
    if (matchByPdfName) {
      return { ref: matchByPdfName, requestedRef, resolvedFrom: 'pdfFileName' as const }
    }

    const matchByMarkdownName = refs.find(
      (ref) =>
        this.normalizeReferenceLookup(this.getReferenceFileName(ref.parsedMarkdownPath || ref.parsedTextPath)) ===
        normalizedFileName
    )
    if (matchByMarkdownName) {
      return { ref: matchByMarkdownName, requestedRef, resolvedFrom: 'markdownFileName' as const }
    }

    const matchByTitle = refs.find((ref) => this.normalizeReferenceLookup(ref.title) === normalizedQuery)
    if (matchByTitle) {
      return { ref: matchByTitle, requestedRef, resolvedFrom: 'title' as const }
    }

    return null
  }

  /** 获取单个文献详情 */
  static async referencesGetItem(refQuery: string, projectId?: string) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return null
    const { ref, requestedRef, resolvedFrom } = resolved
    return {
      id: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      title: ref.title || '',
      authorsJson: ref.authorsJson || '',
      abstract: ref.abstract || '',
      importance: ref.importance,
      pdfPath: ref.pdfPath || '',
      parsedText: ref.parsedText?.substring(0, 5000) || '',
      parsedTextPath: ref.parsedTextPath || '',
      parsedMarkdownPath: ref.parsedMarkdownPath || ref.parsedTextPath || '',
      markdownSource: this.normalizeReferenceLookup(ref.parsedMarkdownPath || ref.parsedTextPath).includes('_web_text/')
        ? 'web'
        : ref.parsedMarkdownPath || ref.parsedTextPath
          ? 'pdf_text'
          : '',
      markdownAccessTool: 'references_get_markdown',
      markdownReadTool: 'references_read_markdown',
      markdownAccessHint:
        '如需阅读提取后的文献 Markdown，请先调用 references_get_markdown 获取 markdownPath 与预览；需要继续深读时，优先调用 references_read_markdown 分段读取正文。',
      imagesDir: ref.imagesDir || '',
      imageCount: ref.imageCount || 0,
      imageAccessTool: 'references_get_images',
      imageAccessHint:
        '如需使用文献插图，请调用 references_get_images 获取标准 asset 对象，不要直接把 imagesDir 当成图片路径。',
      year: ref.year || '',
      venue: ref.venue || '',
      doi: ref.doi || '',
      keywords: Array.isArray(ref.keywords) ? ref.keywords : [],
      sourceUrl: ref.sourceUrl || '',
      bibtex: ref.bibtex || '',
      aiSummary: ref.aiSummary || '',
      createdAt: ref.createdAt
    }
  }

  /** 获取文献提取后的 Markdown 文件信息 */
  static async referencesGetMarkdown(refQuery: string, projectId?: string) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return null
    const { ref, requestedRef, resolvedFrom } = resolved

    const markdownPath = ref.parsedMarkdownPath || ref.parsedTextPath || ''
    if (!markdownPath) {
      return {
        refId: ref.id,
        requestedRef,
        resolvedRefId: ref.id,
        resolvedFrom,
        title: ref.title || '',
        markdownPath: '',
        preview: '',
        lineCount: 0,
        totalChars: 0,
        hasMarkdown: false,
        markdownSource: '',
        webContentKind: '',
        webFullTextLikely: false,
        readerTool: 'references_read_markdown',
        readHint: '文献 Markdown 尚未生成，请先在参考文献模块执行 PDF 文本提取。'
      }
    }

    const content = await window.api.fs.readText(markdownPath).catch(() => '')
    const normalized = String(content || '')
    const lines = normalized ? normalized.split(/\r?\n/) : []
    const webContentKind = normalized.match(/^Web content coverage:\s*(.+)$/im)?.[1]?.trim() || ''
    const webFullTextLikely = /^Full text likely:\s*yes$/im.test(normalized)
    return {
      refId: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      title: ref.title || '',
      markdownPath,
      preview: normalized.slice(0, 3000),
      lineCount: lines.length,
      totalChars: normalized.length,
      hasMarkdown: Boolean(normalized),
      markdownSource: this.normalizeReferenceLookup(markdownPath).includes('_web_text/') ? 'web' : 'pdf_text',
      webContentKind,
      webFullTextLikely,
      readerTool: 'references_read_markdown',
      readHint:
        webContentKind && !webFullTextLikely
          ? '这是网页兜底 Markdown，但覆盖度不像完整正文；只能作为弱证据，必须继续寻找可读全文。'
          : '如果 preview 不够，请优先调用 references_read_markdown 分段读取全文；仅在必须读取任意文件时再使用 file_read_lines。'
    }
  }

  /** 按行范围读取文献提取后的 Markdown */
  static async referencesReadMarkdown(
    refQuery: string,
    options?: { startLine?: number; endLine?: number },
    projectId?: string
  ) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return null
    const { ref, requestedRef, resolvedFrom } = resolved

    const markdownPath = ref.parsedMarkdownPath || ref.parsedTextPath || ''
    if (!markdownPath) {
      return {
        refId: ref.id,
        requestedRef,
        resolvedRefId: ref.id,
        resolvedFrom,
        title: ref.title || '',
        markdownPath: '',
        hasMarkdown: false,
        content: '',
        lineCount: 0,
        markdownSource: '',
        webContentKind: '',
        webFullTextLikely: false,
        returnedLineRange: { startLine: 0, endLine: 0 },
        hasMore: false,
        nextWindow: null,
        readHint: '文献 Markdown 尚未生成，请先在参考文献模块执行 PDF 文本提取。'
      }
    }

    const content = await window.api.fs.readText(markdownPath).catch(() => '')
    const normalized = String(content || '')
    const lines = normalized ? normalized.split(/\r?\n/) : []
    const webContentKind = normalized.match(/^Web content coverage:\s*(.+)$/im)?.[1]?.trim() || ''
    const webFullTextLikely = /^Full text likely:\s*yes$/im.test(normalized)
    const totalLines = lines.length
    const startLine = Math.max(1, Math.trunc(Number(options?.startLine) || 1))
    const requestedEndLine = Math.trunc(Number(options?.endLine) || startLine + 79)
    const endLine = Math.max(startLine, Math.min(totalLines || startLine, requestedEndLine))
    const slice = lines.slice(startLine - 1, endLine)
    const numberedContent = slice.map((line, index) => `${startLine + index}: ${line}`).join('\n')
    const hasMore = endLine < totalLines
    const nextWindow = hasMore
      ? {
          startLine: endLine + 1,
          endLine: Math.min(totalLines, endLine + 80)
        }
      : null

    return {
      refId: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      title: ref.title || '',
      markdownPath,
      hasMarkdown: Boolean(normalized),
      lineCount: totalLines,
      markdownSource: this.normalizeReferenceLookup(markdownPath).includes('_web_text/') ? 'web' : 'pdf_text',
      webContentKind,
      webFullTextLikely,
      returnedLineRange: { startLine, endLine },
      hasMore,
      nextWindow,
      content: numberedContent,
      readHint: hasMore
        ? `如需继续，请调用 references_read_markdown 并传入 startLine=${nextWindow?.startLine}, endLine=${nextWindow?.endLine}。`
        : '当前已到文献 Markdown 末尾。'
    }
  }

  /** 获取文献提取的图片列表 */
  static async referencesGetImages(refQuery: string, projectId?: string) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return []
    const { ref } = resolved

    const absolutePaths: string[] = []
    if (ref.imagePathsJson) {
      try {
        const paths: string[] = JSON.parse(ref.imagePathsJson)
        absolutePaths.push(...paths.map((entry) => String(entry || '').trim()).filter(Boolean))
      } catch {
        /* fallback to directory scan */
      }
    }

    if (absolutePaths.length === 0 && ref.imagesDir) {
      try {
        const files = await window.api.file.getDirectoryStructureAll(ref.imagesDir)
        absolutePaths.push(
          ...(files || [])
            .filter((f: any) => f.type === 'file' && /\.(png|jpg|jpeg|webp|bmp|svg|bin)$/i.test(f.name))
            .map((f: any) => String(f.externalPath || `${ref.imagesDir}/${f.name}`).trim())
        )
      } catch {
        return []
      }
    }

    return Array.from(new Set(absolutePaths))
      .map((absolutePath) => {
        const asset = createReferenceImageAssetReference(ref.id, absolutePath)
        if (!asset) return null
        return {
          name: asset.displayName,
          path: asset.absolutePath,
          absolutePath: asset.absolutePath,
          renderUri: asset.renderUri || '',
          referenceId: ref.id,
          asset
        }
      })
      .filter(Boolean)
  }

  private static filterReferenceReaderParagraphs(
    paragraphs: ReferenceReaderParagraph[],
    options?: { pageNumber?: number; pageNumbers?: number[]; anchorIds?: string[] }
  ) {
    const requestedAnchorIds = Array.isArray(options?.anchorIds)
      ? options.anchorIds.map((anchorId) => String(anchorId || '').trim()).filter(Boolean)
      : []
    const requestedPageNumbers = Array.from(
      new Set(
        [
          ...(Array.isArray(options?.pageNumbers) ? options.pageNumbers : []),
          ...(typeof options?.pageNumber === 'number' ? [options.pageNumber] : [])
        ]
          .map((pageNumber) => Math.trunc(Number(pageNumber)))
          .filter((pageNumber) => Number.isFinite(pageNumber) && pageNumber >= 1)
      )
    )

    return paragraphs.filter((paragraph) => {
      if (requestedAnchorIds.length > 0 && !requestedAnchorIds.includes(paragraph.anchorId)) {
        return false
      }
      if (requestedPageNumbers.length > 0 && !requestedPageNumbers.includes(paragraph.pageNumber)) {
        return false
      }
      return true
    })
  }

  static async referencesReaderGetJobState(refQuery: string, projectId?: string) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return null
    const { ref, requestedRef, resolvedFrom } = resolved
    const project = await db.projects.get(ref.projectId || projectId || '')
    const state = await getReferenceReaderJobState({ reference: ref, project: project || undefined })
    return {
      success: true,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      ...state
    }
  }

  static async referencesReaderStartJob(refQuery: string, options?: { force?: boolean }, projectId?: string) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return null
    const { ref, requestedRef, resolvedFrom } = resolved
    const project = await db.projects.get(ref.projectId || projectId || '')
    if (!project?.dataPath) {
      return {
        success: false,
        error: '当前项目没有可用的数据目录，无法启动文献解读任务。',
        refId: ref.id,
        requestedRef,
        resolvedRefId: ref.id,
        resolvedFrom
      }
    }
    const result = await startReferenceReaderJob({ reference: ref, project, force: !!options?.force })
    if (result.completion) {
      await result.completion.catch(() => undefined)
    }
    const latestRef = (await db.references.get(ref.id)) || ref
    const artifacts = await loadReferenceReaderArtifacts(latestRef, project)
    return {
      success: true,
      refId: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      ...result,
      state: latestRef.readerJobState || result.state,
      readerJobStage: latestRef.readerJobStage || 'finalize',
      readerProgress: Math.max(0, Math.min(100, Math.trunc(Number(latestRef.readerProgress) || 100))),
      generatedAt: latestRef.readerGeneratedAt || artifacts?.generatedAt || '',
      outlineCount: artifacts?.outline.length || 0,
      paragraphCount: artifacts?.paragraphs.length || 0
    }
  }

  static async referencesReaderGetOutlineSeed(refQuery: string, projectId?: string) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return null
    const { ref, requestedRef, resolvedFrom } = resolved
    const project = await db.projects.get(ref.projectId || projectId || '')
    if (!project?.dataPath) {
      return {
        success: false,
        error: '当前项目没有可用的数据目录，无法读取 reader 大纲种子。',
        refId: ref.id,
        requestedRef,
        resolvedRefId: ref.id,
        resolvedFrom
      }
    }
    const outline = await getReferenceReaderOutlineSeed({ reference: ref, project })
    return {
      success: true,
      refId: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      count: outline.length,
      outline
    }
  }

  static async referencesReaderGetSectionWindow(refQuery: string, anchorId: string, projectId?: string) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return null
    const { ref, requestedRef, resolvedFrom } = resolved
    const project = await db.projects.get(ref.projectId || projectId || '')
    if (!project?.dataPath) {
      return {
        success: false,
        error: '当前项目没有可用的数据目录，无法读取章节窗口。',
        refId: ref.id,
        requestedRef,
        resolvedRefId: ref.id,
        resolvedFrom
      }
    }
    const windowPayload = await getReferenceReaderSectionWindow({ reference: ref, project, anchorId })
    return {
      success: true,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      ...windowPayload
    }
  }

  static async referencesReaderApplyOutline(refQuery: string, outline: Array<any>, projectId?: string) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return null
    const { ref, requestedRef, resolvedFrom } = resolved
    const project = await db.projects.get(ref.projectId || projectId || '')
    if (!project?.dataPath) {
      return {
        success: false,
        error: '当前项目没有可用的数据目录，无法写入 reader 大纲。',
        refId: ref.id,
        requestedRef,
        resolvedRefId: ref.id,
        resolvedFrom
      }
    }
    const artifacts = await applyReferenceReaderOutline({ reference: ref, project, outline })
    return {
      success: true,
      refId: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      outlineStatus: artifacts.outlineStatus,
      outline: artifacts.outline,
      paragraphs: artifacts.paragraphs
    }
  }

  static async referencesReaderApplySectionSummaries(refQuery: string, summaries: Array<any>, projectId?: string) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return null
    const { ref, requestedRef, resolvedFrom } = resolved
    const project = await db.projects.get(ref.projectId || projectId || '')
    if (!project?.dataPath) {
      return {
        success: false,
        error: '当前项目没有可用的数据目录，无法写入章节总结。',
        refId: ref.id,
        requestedRef,
        resolvedRefId: ref.id,
        resolvedFrom
      }
    }
    const artifacts = await applyReferenceReaderSectionSummaries({
      reference: ref,
      project,
      summaries: Array.isArray(summaries) ? summaries : []
    })
    return {
      success: true,
      refId: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      summaryStatus: artifacts.summaryStatus,
      outline: artifacts.outline,
      paragraphs: artifacts.paragraphs
    }
  }

  static async referencesReaderApplyStudyMarkdown(
    refQuery: string,
    markdown: string,
    options?: { mergeAnchors?: string[] },
    projectId?: string
  ) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return null
    const { ref, requestedRef, resolvedFrom } = resolved
    const project = await db.projects.get(ref.projectId || projectId || '')
    if (!project?.dataPath) {
      return {
        success: false,
        error: '当前项目没有可用的数据目录，无法写入 AI 精读结果。',
        refId: ref.id,
        requestedRef,
        resolvedRefId: ref.id,
        resolvedFrom
      }
    }

    const currentArtifacts =
      (await loadReferenceReaderArtifacts(ref, project)) ||
      (await ensureReferenceReaderArtifacts({ reference: ref, project }))
    const explicitMergeAnchors = normalizeAnchorIds(options?.mergeAnchors)
    const inferredMergeAnchors = extractStudyMarkdownAnchorIds(markdown)
    const targetAnchorIds = getReferenceReaderStudyTargetAnchorIds(
      currentArtifacts.sourceOutline.length ? currentArtifacts.sourceOutline : currentArtifacts.outline
    )
    const mergeAnchors =
      explicitMergeAnchors.length > 0
        ? explicitMergeAnchors
        : inferredMergeAnchors.length > 0 && !haveSameAnchorSet(inferredMergeAnchors, targetAnchorIds)
          ? inferredMergeAnchors
          : undefined

    const artifacts = await applyReferenceReaderStudyMarkdown({
      reference: ref,
      project,
      markdown,
      mergeAnchors,
      readerState: 'ready',
      jobState: 'partial',
      jobStage: 'study'
    })

    if (!(artifacts.studySections || []).length) {
      return {
        success: false,
        error: 'AI 精读 Markdown 未被解析成有效章节，未完成写回。',
        refId: ref.id,
        requestedRef,
        resolvedRefId: ref.id,
        resolvedFrom
      }
    }

    return {
      success: true,
      refId: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      generatedAt: artifacts.generatedAt,
      studyStatus: artifacts.studyStatus,
      outlineCount: artifacts.outline.length,
      paragraphCount: artifacts.paragraphs.length
    }
  }

  static async referencesReaderTranslateSegments(
    refQuery: string,
    options?: { anchorIds?: string[]; segments?: Array<{ anchorId?: string; text: string }> },
    projectId?: string
  ) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return null
    const { ref, requestedRef, resolvedFrom } = resolved
    const project = await db.projects.get(ref.projectId || projectId || '')
    if (!project?.dataPath) {
      return {
        success: false,
        error: '当前项目没有可用的数据目录，无法执行 reader 翻译。',
        refId: ref.id,
        requestedRef,
        resolvedRefId: ref.id,
        resolvedFrom
      }
    }
    const translations = await translateReferenceReaderSegments({
      reference: ref,
      project,
      anchorIds: Array.isArray(options?.anchorIds) ? options.anchorIds : undefined,
      segments: Array.isArray(options?.segments) ? options.segments : undefined
    })
    return {
      success: true,
      refId: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      count: translations.length,
      translations
    }
  }

  static async referencesReaderApplyTranslations(refQuery: string, translations: Array<any>, projectId?: string) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return null
    const { ref, requestedRef, resolvedFrom } = resolved
    const project = await db.projects.get(ref.projectId || projectId || '')
    if (!project?.dataPath) {
      return {
        success: false,
        error: '当前项目没有可用的数据目录，无法写入 reader 翻译。',
        refId: ref.id,
        requestedRef,
        resolvedRefId: ref.id,
        resolvedFrom
      }
    }
    const artifacts = await applyReferenceReaderTranslations({
      reference: ref,
      project,
      translations: Array.isArray(translations) ? translations : []
    })
    return {
      success: true,
      refId: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      translationStatus: artifacts.translationStatus,
      paragraphs: artifacts.paragraphs
    }
  }

  static async referencesReaderFinalizeJob(
    refQuery: string,
    options?: { error?: string; jobId?: string },
    projectId?: string
  ) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return null
    const { ref, requestedRef, resolvedFrom } = resolved
    const project = await db.projects.get(ref.projectId || projectId || '')
    if (!project?.dataPath) {
      return {
        success: false,
        error: '当前项目没有可用的数据目录，无法结束 reader 任务。',
        refId: ref.id,
        requestedRef,
        resolvedRefId: ref.id,
        resolvedFrom
      }
    }
    const artifacts = await finalizeReferenceReaderJob({
      reference: ref,
      project,
      error: options?.error,
      jobId: options?.jobId
    })
    const refreshedRef = (await db.references.get(ref.id)) || ref
    return {
      success: true,
      refId: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      readerJobState: refreshedRef.readerJobState || 'idle',
      readerJobStage: refreshedRef.readerJobStage || 'idle',
      readerProgress: refreshedRef.readerProgress || 0,
      artifacts
    }
  }

  static async referencesReaderGetOutline(refQuery: string, projectId?: string) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return null
    const { ref, requestedRef, resolvedFrom } = resolved
    const artifacts = await loadReferenceReaderArtifacts(ref)

    return {
      refId: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      readerState: ref.readerState || 'idle',
      hasReaderArtifacts: Boolean(artifacts),
      generatedAt: ref.readerGeneratedAt || '',
      outline: artifacts?.outline || [],
      generationHint:
        'Reader AI generation must run through the visible OpenCode assistant flow; MCP tools only read context or write deterministic artifacts.',
      contextTool: 'references_reader_get_context_payload'
    }
  }

  static async referencesReaderGetParagraphs(
    refQuery: string,
    options?: { pageNumber?: number; pageNumbers?: number[]; anchorIds?: string[] },
    projectId?: string
  ) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return null
    const { ref, requestedRef, resolvedFrom } = resolved
    const artifacts = await loadReferenceReaderArtifacts(ref)
    const paragraphs = artifacts?.paragraphs || []
    const requestedAnchorIds = Array.isArray(options?.anchorIds)
      ? options?.anchorIds.map((anchorId) => String(anchorId || '').trim()).filter(Boolean)
      : []
    const requestedPageNumbers = Array.from(
      new Set(
        [
          ...(Array.isArray(options?.pageNumbers) ? options.pageNumbers : []),
          ...(typeof options?.pageNumber === 'number' ? [options.pageNumber] : [])
        ]
          .map((pageNumber) => Math.trunc(Number(pageNumber)))
          .filter((pageNumber) => Number.isFinite(pageNumber) && pageNumber >= 1)
      )
    )

    const filteredParagraphs = paragraphs.filter((paragraph) => {
      if (requestedAnchorIds.length > 0 && !requestedAnchorIds.includes(paragraph.anchorId)) {
        return false
      }
      if (requestedPageNumbers.length > 0 && !requestedPageNumbers.includes(paragraph.pageNumber)) {
        return false
      }
      return true
    })

    return {
      refId: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      readerState: ref.readerState || 'idle',
      hasReaderArtifacts: Boolean(artifacts),
      generatedAt: ref.readerGeneratedAt || '',
      count: filteredParagraphs.length,
      paragraphs: filteredParagraphs,
      contextTool: 'references_reader_get_context_payload',
      generationHint:
        'Reader AI generation must run through the visible OpenCode assistant flow; MCP tools only read context or write deterministic artifacts.'
    }
  }

  static async referencesReaderGenerateOutline(refQuery: string, projectId?: string) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return null
    const { ref, requestedRef, resolvedFrom } = resolved
    const project = await db.projects.get(ref.projectId || projectId || '')
    if (!project?.dataPath) {
      return {
        success: false,
        error: '当前项目没有可用的数据目录，无法生成文献解读大纲。',
        refId: ref.id,
        requestedRef,
        resolvedRefId: ref.id,
        resolvedFrom
      }
    }

    const artifacts = await ensureReferenceReaderArtifacts({
      reference: ref,
      project
    })

    return {
      success: true,
      refId: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      generatedAt: artifacts.generatedAt,
      outlineCount: artifacts.outline.length,
      outline: artifacts.outline
    }
  }

  static async referencesReaderGenerateSummaries(
    refQuery: string,
    options?: { pageNumber?: number; pageNumbers?: number[]; anchorIds?: string[] },
    projectId?: string
  ) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return null
    const { ref, requestedRef, resolvedFrom } = resolved
    const project = await db.projects.get(ref.projectId || projectId || '')
    if (!project?.dataPath) {
      return {
        success: false,
        error: '当前项目没有可用的数据目录，无法生成段落总结。',
        refId: ref.id,
        requestedRef,
        resolvedRefId: ref.id,
        resolvedFrom
      }
    }

    const artifacts = await ensureReferenceReaderArtifacts({
      reference: ref,
      project
    })
    const paragraphs = this.filterReferenceReaderParagraphs(artifacts.paragraphs || [], options)

    return {
      success: true,
      refId: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      generatedAt: artifacts.generatedAt,
      count: paragraphs.length,
      summaries: paragraphs.map((paragraph) => ({
        anchorId: paragraph.anchorId,
        pageNumber: paragraph.pageNumber,
        side: paragraph.side,
        order: paragraph.order,
        sectionTitle: paragraph.sectionTitle || '',
        summary: paragraph.summary || ''
      }))
    }
  }

  static async referencesReaderGenerateTranslations(
    refQuery: string,
    options?: { pageNumber?: number; pageNumbers?: number[]; anchorIds?: string[] },
    projectId?: string
  ) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return null
    const { ref, requestedRef, resolvedFrom } = resolved
    const project = await db.projects.get(ref.projectId || projectId || '')
    if (!project?.dataPath) {
      return {
        success: false,
        error: '当前项目没有可用的数据目录，无法生成全文翻译。',
        refId: ref.id,
        requestedRef,
        resolvedRefId: ref.id,
        resolvedFrom
      }
    }

    const artifacts = await ensureReferenceReaderArtifacts({
      reference: ref,
      project
    })
    const paragraphs = this.filterReferenceReaderParagraphs(artifacts.paragraphs || [], options)

    return {
      success: true,
      refId: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      generatedAt: artifacts.generatedAt,
      count: paragraphs.length,
      translations: paragraphs.map((paragraph) => ({
        anchorId: paragraph.anchorId,
        pageNumber: paragraph.pageNumber,
        sectionTitle: paragraph.sectionTitle || '',
        translation: paragraph.translation || ''
      }))
    }
  }

  static async referencesReaderGetContextPayload(refQuery: string, anchorIds: string[], projectId?: string) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return null
    const { ref, requestedRef, resolvedFrom } = resolved
    const paragraphs = await getReferenceReaderContextPayload({ reference: ref, anchorIds })

    return {
      refId: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      count: paragraphs.length,
      paragraphs
    }
  }

  static async referencesReaderRegenerate(refQuery: string, projectId?: string) {
    const resolved = await this.resolveReferenceRecord(refQuery, projectId)
    if (!resolved) return null
    const { ref, requestedRef, resolvedFrom } = resolved
    const project = await db.projects.get(ref.projectId || projectId || '')
    if (!project?.dataPath) {
      return {
        success: false,
        error: '当前项目没有可用的数据目录，无法生成文献解读。',
        refId: ref.id,
        requestedRef,
        resolvedRefId: ref.id,
        resolvedFrom
      }
    }

    const artifacts = await generateReferenceReaderArtifacts({
      reference: ref,
      project,
      force: true
    })

    return {
      success: true,
      refId: ref.id,
      requestedRef,
      resolvedRefId: ref.id,
      resolvedFrom,
      generatedAt: artifacts.generatedAt,
      outlineCount: artifacts.outline.length,
      paragraphCount: artifacts.paragraphs.length
    }
  }

  static async notesList(options: {
    scope?: ReadingNoteCreateInput['scope']
    projectId?: string
    referenceId?: string
    includeDeleted?: boolean
  }) {
    const notes = await ReadingNotesService.list(options)
    return {
      success: true,
      count: notes.length,
      notes: notes.map((note) => ({
        ...note,
        blockLinks: parseReadingNoteBlockLinks(note)
      }))
    }
  }

  static async notesGet(noteId: string) {
    const note = await ReadingNotesService.get(noteId)
    if (!note || note.deletedAt) {
      return null
    }
    return {
      success: true,
      note: {
        ...note,
        blockLinks: parseReadingNoteBlockLinks(note)
      }
    }
  }

  static async notesCreate(input: ReadingNoteCreateInput) {
    const blockLinks = await normalizeNoteToolBlockLinks({
      blockLinks: input.blockLinks,
      projectId: input.projectId,
      referenceId: input.referenceId
    })
    const note = await ReadingNotesService.create({
      ...input,
      referenceId: input.referenceId || blockLinks[0]?.referenceId,
      blockLinks
    })
    return {
      success: true,
      note: {
        ...note,
        blockLinks: parseReadingNoteBlockLinks(note)
      }
    }
  }

  static async notesUpdate(noteId: string, updates: ReadingNoteUpdateInput) {
    const current = updates.blockLinks !== undefined ? await ReadingNotesService.get(noteId) : undefined
    const blockLinks =
      updates.blockLinks !== undefined
        ? await normalizeNoteToolBlockLinks({
            blockLinks: updates.blockLinks,
            projectId: current?.projectId,
            referenceId: current?.referenceId
          })
        : undefined
    const note = await ReadingNotesService.update(noteId, {
      ...updates,
      ...(updates.blockLinks !== undefined ? { blockLinks } : {})
    })
    return note
      ? {
          success: true,
          note: {
            ...note,
            blockLinks: parseReadingNoteBlockLinks(note)
          }
        }
      : { success: false, error: '未找到可更新的笔记。' }
  }

  static async notesDelete(noteId: string) {
    return { success: await ReadingNotesService.delete(noteId) }
  }

  static async notesLinkBlocks(noteId: string, blockLinks: ReadingNoteCreateInput['blockLinks']) {
    const current = await ReadingNotesService.get(noteId)
    const normalizedBlockLinks = await normalizeNoteToolBlockLinks({
      blockLinks,
      projectId: current?.projectId,
      referenceId: current?.referenceId
    })
    const note = await ReadingNotesService.linkBlocks(noteId, normalizedBlockLinks)
    return note
      ? {
          success: true,
          note: {
            ...note,
            blockLinks: parseReadingNoteBlockLinks(note)
          }
        }
      : { success: false, error: '未找到可绑定原文片段的笔记。' }
  }

  static async notesGetReferenceOverview(referenceId: string) {
    return {
      success: true,
      ...(await ReadingNotesService.getReferenceOverview(referenceId))
    }
  }

  /** 获取作者列表 */
  static async authorsGetAll(projectId: string) {
    const authors = await db.authors.where('projectId').equals(projectId).sortBy('orderIndex')
    return authors.map((author) => ({
      id: author.id,
      name: author.name || '',
      nameEn: author.nameEn || '',
      affiliation: author.affiliation || '',
      affiliationEn: author.affiliationEn || '',
      email: author.email || '',
      orcid: author.orcid || '',
      isCorresponding: Boolean(author.isCorresponding),
      isSelf: Boolean(author.isSelf),
      orderIndex: typeof author.orderIndex === 'number' ? author.orderIndex : 0
    }))
  }

  /** 添加作者 */
  static async authorsAdd(
    projectId: string,
    data: {
      name: string
      nameEn?: string
      affiliation?: string
      affiliationEn?: string
      email?: string
      orcid?: string
      isCorresponding?: boolean
      isSelf?: boolean
    }
  ) {
    const existingAuthors = await db.authors.where('projectId').equals(projectId).toArray()
    const maxOrderIndex = existingAuthors.reduce(
      (currentMax, author) => Math.max(currentMax, typeof author.orderIndex === 'number' ? author.orderIndex : -1),
      -1
    )
    const id = `author_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`

    await db.authors.add({
      id,
      projectId,
      name: String(data.name || '').trim(),
      nameEn: String(data.nameEn || '').trim(),
      affiliation: String(data.affiliation || '').trim(),
      affiliationEn: String(data.affiliationEn || '').trim(),
      email: String(data.email || '').trim(),
      orcid: String(data.orcid || '').trim(),
      isCorresponding: Boolean(data.isCorresponding),
      isSelf: Boolean(data.isSelf),
      orderIndex: maxOrderIndex + 1
    })

    return id
  }

  /** 更新作者 */
  static async authorsUpdate(
    authorId: string,
    updates: {
      name?: string
      nameEn?: string
      affiliation?: string
      affiliationEn?: string
      email?: string
      orcid?: string
      isCorresponding?: boolean
      isSelf?: boolean
    }
  ) {
    const current = await db.authors.get(authorId)
    if (!current) return false

    const sanitizedUpdates = Object.fromEntries(
      Object.entries(updates).filter(([, value]) => {
        if (typeof value === 'boolean') return true
        if (value === undefined || value === null) return false
        if (typeof value === 'string' && value.trim() === '') return false
        return true
      })
    ) as typeof updates

    await db.authors.update(authorId, sanitizedUpdates)
    return true
  }

  /** 删除作者 */
  static async authorsDelete(authorId: string) {
    await db.authors.delete(authorId)
    return true
  }
}
