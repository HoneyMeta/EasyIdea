import type { Edge, Node } from '@xyflow/react'

import type { MindMapNodeData } from '../components/MindMapNode'
import type { IdeaBlockHandleKind, IdeaNodeBlock, IdeaRelatedPaper, IdeaSelectionTarget } from '../types/ideaBlocks'
import { normalizeIdeaText } from './normalizeIdeaText'

export const IDEA_BLOCK_COLORS = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2']

const BLOCK_HANDLE_PREFIX = 'idea-block'
const LEGACY_BLOCK_ID = '__legacy_description__'
const LEAKED_OBJECT_TEXT = '[object Object]'
const OBJECT_LIST_LEAK_PATTERN = /^(?:\[object Object\]\s*,?\s*)+\??$/i
const RELATED_PAPERS_OBJECT_LEAK_PATTERN = /^relatedPapers\s*:\s*(?:\[object Object\]\s*,?\s*)+\??$/i
const RELATED_PAPERS_JSON_BRACKETED_FORMAT_LEAK_PATTERN =
  /^relatedPapersJsonBracketedFormatErrorHintNeedsAvoidingLegacyFormattingThenEscapedJsonStringShouldBeUsedInsteadOfRawArray\b/i
const BLOCK_TEXT_KEYS = [
  'text',
  'value',
  'content',
  'description',
  'body',
  'summary',
  'abstract',
  'preview',
  'title',
  'label',
  'name'
]
const PAPER_RECORD_KEYS = [
  'authors',
  'venue',
  'journal',
  'conference',
  'sourceUrl',
  'pdfUrl',
  'doi',
  'arxiv',
  'arxivId',
  'citationCount'
]

function isLeakedObjectText(value: string): boolean {
  const text = value.trim()
  return (
    text === LEAKED_OBJECT_TEXT ||
    OBJECT_LIST_LEAK_PATTERN.test(text) ||
    RELATED_PAPERS_OBJECT_LEAK_PATTERN.test(text) ||
    RELATED_PAPERS_JSON_BRACKETED_FORMAT_LEAK_PATTERN.test(text)
  )
}

function isLeakedIdeaBlock(record: Pick<IdeaNodeBlock, 'detail' | 'summary' | 'title'>): boolean {
  return [record.title, record.summary, record.detail]
    .map((value) => normalizeIdeaText(value).trim())
    .filter(Boolean)
    .every(isLeakedObjectText)
}

function isPaperRecord(record: Record<string, unknown>): boolean {
  return PAPER_RECORD_KEYS.some((key) => key in record)
}

function parseIdeaRelatedPaperJson(value: string): unknown {
  const text = value.trim()
  if (!text.startsWith('[') && !text.startsWith('{')) return value

  try {
    return JSON.parse(text)
  } catch {
    return value
  }
}

export function normalizeIdeaRelatedPapers(value: unknown): MindMapNodeData['relatedPapers'] | undefined {
  const input = typeof value === 'string' ? parseIdeaRelatedPaperJson(value) : value
  if (!Array.isArray(input)) return undefined

  const papers = input
    .flatMap((item): Array<string | IdeaRelatedPaper> => {
      if (typeof item === 'string') {
        const parsedItem = parseIdeaRelatedPaperJson(item)
        if (Array.isArray(parsedItem)) return normalizeIdeaRelatedPapers(parsedItem) || []
        if (parsedItem && typeof parsedItem === 'object') return normalizeIdeaRelatedPapers([parsedItem]) || []

        const text = normalizeIdeaText(parsedItem).trim()
        return text && !isLeakedObjectText(text) ? [text] : []
      }

      if (!item || typeof item !== 'object') return []

      const record = item as Record<string, unknown>
      const title = normalizeIdeaText(record.title || record.name || record.paperTitle).trim()
      const sourceUrl = String(record.sourceUrl || record.url || record.link || record.openAlexUrl || '').trim()
      const doi = String(record.doi || record.DOI || '').trim()
      const pdfUrl = String(record.pdfUrl || record.pdf || '').trim()
      const abstract = normalizeIdeaText(record.abstract || record.summary).trim()
      const venue = normalizeIdeaText(record.venue || record.journal || record.conference).trim()
      const source = normalizeIdeaText(record.source).trim()
      const arxiv = String(record.arxiv || record.arxivId || '').trim()
      const authors = Array.isArray(record.authors)
        ? record.authors.map((author) => normalizeIdeaText(author).trim()).filter(Boolean)
        : normalizeIdeaText(record.authors)
            .split(/[;,]/)
            .map((author) => author.trim())
            .filter(Boolean)
      const year =
        typeof record.year === 'number' && Number.isFinite(record.year) ? record.year : String(record.year || '').trim()
      const citationCount =
        typeof record.citationCount === 'number' && Number.isFinite(record.citationCount)
          ? record.citationCount
          : undefined

      if (!title && !sourceUrl && !doi && !pdfUrl) return []

      return [
        {
          title,
          authors,
          year,
          venue,
          abstract,
          source,
          sourceUrl,
          url: sourceUrl,
          pdfUrl,
          doi,
          arxiv,
          arxivId: arxiv,
          citationCount
        }
      ]
    })
    .filter(Boolean) as NonNullable<MindMapNodeData['relatedPapers']>

  return papers.length > 0 ? papers : undefined
}

function normalizeIdeaVisibleText(value: unknown, depth = 0): string {
  if (value === null || value === undefined) return ''

  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    const text = normalizeIdeaText(value)
    return isLeakedObjectText(text) ? '' : text
  }

  if (Array.isArray(value)) {
    if (!value.every((item) => item === null || ['string', 'number', 'boolean'].includes(typeof item))) return ''
    const text = value
      .map((item) => normalizeIdeaVisibleText(item, depth + 1))
      .filter(Boolean)
      .join('\n')
    return isLeakedObjectText(text) ? '' : text
  }

  if (typeof value !== 'object' || depth >= 2) return ''

  const record = value as Record<string, unknown>
  if (isPaperRecord(record)) return ''

  for (const key of BLOCK_TEXT_KEYS) {
    if (!(key in record)) continue
    const text = normalizeIdeaVisibleText(record[key], depth + 1)
    if (text.trim()) return text
  }

  return ''
}

function normalizeColor(value: unknown, index: number): string {
  const text = String(value || '').trim()
  return text || IDEA_BLOCK_COLORS[index % IDEA_BLOCK_COLORS.length]
}

function normalizeBlockPosition(value: unknown): IdeaNodeBlock['position'] {
  if (!value || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  const x = Number(record.x)
  const y = Number(record.y)
  if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined
  return {
    x: Math.max(0, Math.min(2400, x)),
    y: Math.max(0, Math.min(1600, y))
  }
}

function firstMeaningfulLine(value: string): string {
  return (
    normalizeIdeaVisibleText(value)
      .split('\n')
      .map((line) => line.trim())
      .find(Boolean) || ''
  )
}

export function summarizeIdeaBlockText(value: unknown, maxLength = 120): string {
  const text = normalizeIdeaVisibleText(value).replace(/\s+/g, ' ').trim()
  if (!text) return ''
  return text.length > maxLength ? `${text.slice(0, maxLength).trim()}...` : text
}

function serializeNestedBlockIntoDetail(block: IdeaNodeBlock, level = 3): string {
  const heading = `${'#'.repeat(Math.max(3, Math.min(level, 6)))} ${normalizeIdeaText(block.title)}`
  const lines = [
    heading,
    block.summary ? normalizeIdeaText(block.summary) : '',
    block.detail ? normalizeIdeaText(block.detail) : '',
    block.annotation ? `> 批注：${normalizeIdeaText(block.annotation)}` : '',
    ...(block.children || []).map((child) => serializeNestedBlockIntoDetail(child, level + 1))
  ].filter(Boolean)

  return lines.join('\n\n')
}

export function createIdeaBlockId(): string {
  return globalThis.crypto?.randomUUID?.() || `block_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

function parseIdeaBlocksJson(value: string): unknown {
  const text = String(value || '').trim()
  if (!text.startsWith('[')) return value

  try {
    return JSON.parse(text)
  } catch {
    return value
  }
}

export function normalizeIdeaBlocks(value: unknown): IdeaNodeBlock[] | undefined {
  const input = typeof value === 'string' ? parseIdeaBlocksJson(value) : value
  if (!Array.isArray(input)) return undefined

  const blocks = input
    .map((item, index): IdeaNodeBlock | null => {
      if (typeof item === 'string') {
        const text = normalizeIdeaVisibleText(item)
        const title = firstMeaningfulLine(text)
        if (!title) return null
        return {
          id: createIdeaBlockId(),
          title,
          summary: summarizeIdeaBlockText(text),
          detail: text,
          color: normalizeColor(undefined, index)
        }
      }

      if (!item || typeof item !== 'object') return null
      const record = item as Record<string, unknown>
      const detail = normalizeIdeaVisibleText(record.detail ?? record.body ?? record.content ?? record.description)
      const summary = normalizeIdeaVisibleText(record.summary ?? record.abstract ?? record.preview)
      const rawTitle = normalizeIdeaVisibleText(record.title ?? record.label ?? record.name)
      const title = rawTitle.trim() || firstMeaningfulLine(summary) || firstMeaningfulLine(detail)
      if (!title) return null

      const children = normalizeIdeaBlocks(record.children ?? record.blocks)
      const nestedDetail = children?.map((child) => serializeNestedBlockIntoDetail(child)).join('\n\n')
      const mergedDetail = [detail, nestedDetail].filter(Boolean).join('\n\n')
      const relatedPapers = normalizeIdeaRelatedPapers(record.relatedPapers)
      const normalizedBlock: IdeaNodeBlock = {
        id: String(record.id || createIdeaBlockId()),
        title,
        summary: summary.trim() || summarizeIdeaBlockText(mergedDetail),
        detail: mergedDetail,
        color: normalizeColor(record.color, index),
        position: normalizeBlockPosition(record.position),
        collapsed: Boolean(record.collapsed),
        annotation: normalizeIdeaVisibleText(record.annotation).trim() || undefined,
        relatedPapers,
        synthetic: Boolean(record.synthetic)
      }
      return isLeakedIdeaBlock(normalizedBlock) ? null : normalizedBlock
    })
    .filter((item): item is IdeaNodeBlock => !!item)

  return blocks.length > 0 ? blocks : undefined
}

type IdeaBlockPatch = {
  block: IdeaNodeBlock
  hasExplicitTitle: boolean
  hasExplicitSummary: boolean
  hasExplicitDetail: boolean
  hasExplicitColor: boolean
  hasExplicitPosition: boolean
  hasExplicitCollapsed: boolean
  hasExplicitAnnotation: boolean
  hasExplicitRelatedPapers: boolean
}

function hasAnyKey(record: Record<string, unknown>, keys: string[]): boolean {
  return keys.some((key) => key in record)
}

function hasAnyMeaningfulKey(record: Record<string, unknown>, keys: string[]): boolean {
  return keys.some((key) => key in record && normalizeIdeaVisibleText(record[key]).trim())
}

function normalizeIdeaBlockPatches(value: unknown): { patches: IdeaBlockPatch[]; shouldClear: boolean } | undefined {
  const input = typeof value === 'string' ? parseIdeaBlocksJson(value) : value
  if (!Array.isArray(input)) return undefined
  if (input.length === 0) return { patches: [], shouldClear: true }

  const patches = input
    .map((item): IdeaBlockPatch | null => {
      const block = normalizeIdeaBlocks([item])?.[0]
      if (!block) return null

      const record = item && typeof item === 'object' && !Array.isArray(item) ? (item as Record<string, unknown>) : {}
      return {
        block,
        hasExplicitTitle: typeof item === 'string' || hasAnyMeaningfulKey(record, ['title', 'label', 'name']),
        hasExplicitSummary: hasAnyKey(record, ['summary', 'abstract', 'preview']),
        hasExplicitDetail: typeof item === 'string' || hasAnyKey(record, ['detail', 'body', 'content', 'description']),
        hasExplicitColor: hasAnyMeaningfulKey(record, ['color']),
        hasExplicitPosition: 'position' in record,
        hasExplicitCollapsed: 'collapsed' in record,
        hasExplicitAnnotation: 'annotation' in record,
        hasExplicitRelatedPapers: 'relatedPapers' in record
      }
    })
    .filter((item): item is IdeaBlockPatch => !!item)

  return { patches, shouldClear: false }
}

function mergeIdeaBlockForEdit(current: IdeaNodeBlock, patch: IdeaBlockPatch): IdeaNodeBlock {
  const next: IdeaNodeBlock = { ...current }
  const block = patch.block
  const summary = normalizeIdeaText(block.summary).trim()
  const detail = normalizeIdeaText(block.detail).trim()

  if (patch.hasExplicitTitle && normalizeIdeaText(block.title).trim()) {
    next.title = block.title
  }
  if ((patch.hasExplicitSummary || patch.hasExplicitDetail) && summary) {
    next.summary = block.summary
  }
  if (patch.hasExplicitDetail && detail) {
    next.detail = block.detail
  }
  if (patch.hasExplicitColor && block.color) {
    next.color = block.color
  }
  if (patch.hasExplicitPosition && block.position) {
    next.position = block.position
  }
  if (patch.hasExplicitCollapsed) {
    next.collapsed = block.collapsed
  }
  if (patch.hasExplicitAnnotation) {
    if (block.annotation !== undefined) next.annotation = block.annotation
    else delete next.annotation
  }
  if (patch.hasExplicitRelatedPapers) {
    if (block.relatedPapers !== undefined) next.relatedPapers = block.relatedPapers
    else delete next.relatedPapers
  }

  return next
}

export function mergeIdeaBlocksForEdit(currentValue: unknown, updateValue: unknown): IdeaNodeBlock[] | undefined {
  const patchResult = normalizeIdeaBlockPatches(updateValue)
  if (!patchResult) return normalizeIdeaBlocks(currentValue)
  if (patchResult.shouldClear) return undefined

  const currentBlocks = normalizeIdeaBlocks(currentValue) || []
  if (currentBlocks.length === 0) {
    return patchResult.patches.length > 0 ? patchResult.patches.map((patch) => patch.block) : undefined
  }

  const patchById = new Map(patchResult.patches.map((patch) => [patch.block.id, patch]))
  const appliedPatchIds = new Set<string>()
  const mergedBlocks = currentBlocks.map((block) => {
    const patch = patchById.get(block.id)
    if (!patch) return block
    appliedPatchIds.add(block.id)
    return mergeIdeaBlockForEdit(block, patch)
  })

  for (const patch of patchResult.patches) {
    if (!appliedPatchIds.has(patch.block.id)) {
      mergedBlocks.push(patch.block)
    }
  }

  return mergedBlocks.length > 0 ? mergedBlocks : undefined
}

export function getIdeaNodeBlocks(data?: Partial<MindMapNodeData> | null): IdeaNodeBlock[] {
  const normalized = normalizeIdeaBlocks(data?.blocks)
  if (normalized?.length) return normalized

  const description = normalizeIdeaText(data?.description)
  if (!description.trim()) return []

  return [
    {
      id: LEGACY_BLOCK_ID,
      title: '节点说明',
      summary: summarizeIdeaBlockText(description),
      detail: description,
      color: '#64748b',
      synthetic: true
    }
  ]
}

export function findIdeaBlockPath(blocks: IdeaNodeBlock[] | undefined, blockId: string): IdeaNodeBlock[] {
  if (!blocks?.length) return []

  for (const block of blocks) {
    if (block.id === blockId) return [block]
    const childPath = findIdeaBlockPath(block.children, blockId)
    if (childPath.length > 0) return [block, ...childPath]
  }

  return []
}

export function findIdeaBlock(blocks: IdeaNodeBlock[] | undefined, blockId: string): IdeaNodeBlock | null {
  return findIdeaBlockPath(blocks, blockId).at(-1) || null
}

export function updateIdeaBlockTree(
  blocks: IdeaNodeBlock[] | undefined,
  blockId: string,
  updater: (block: IdeaNodeBlock) => IdeaNodeBlock
): IdeaNodeBlock[] | undefined {
  if (!blocks?.length) return blocks
  let changed = false
  const next = blocks.map((block) => {
    if (block.id === blockId) {
      changed = true
      return updater(block)
    }
    const children = updateIdeaBlockTree(block.children, blockId, updater)
    if (children !== block.children) {
      changed = true
      return { ...block, children }
    }
    return block
  })
  return changed ? next : blocks
}

export function removeIdeaBlockFromTree(
  blocks: IdeaNodeBlock[] | undefined,
  blockId: string
): { blocks: IdeaNodeBlock[] | undefined; removed: IdeaNodeBlock | null } {
  if (!blocks?.length) return { blocks, removed: null }

  let removed: IdeaNodeBlock | null = null
  const next: IdeaNodeBlock[] = []

  for (const block of blocks) {
    if (block.id === blockId) {
      removed = block
      continue
    }
    const childResult = removeIdeaBlockFromTree(block.children, blockId)
    if (childResult.removed) removed = childResult.removed
    next.push(childResult.blocks !== block.children ? { ...block, children: childResult.blocks } : block)
  }

  return { blocks: next.length > 0 ? next : undefined, removed }
}

export function appendIdeaBlockChild(
  blocks: IdeaNodeBlock[] | undefined,
  parentBlockId: string | undefined,
  child: IdeaNodeBlock
): IdeaNodeBlock[] {
  void parentBlockId
  return [...(blocks || []), child]
}

export function buildIdeaBlockHandleId(blockId: string, kind: IdeaBlockHandleKind): string {
  return `${BLOCK_HANDLE_PREFIX}:${encodeURIComponent(blockId)}:${kind}`
}

export function parseIdeaBlockHandleId(
  handleId?: string | null
): { blockId: string; kind: IdeaBlockHandleKind } | null {
  if (!handleId) return null
  const parts = handleId.split(':')
  if (parts.length !== 3 || parts[0] !== BLOCK_HANDLE_PREFIX) return null
  const kind = parts[2] as IdeaBlockHandleKind
  if (kind !== 'source' && kind !== 'target') return null
  return { blockId: decodeURIComponent(parts[1]), kind }
}

function serializeRelatedPapers(papers: Array<string | IdeaRelatedPaper> | undefined): string[] {
  if (!papers?.length) return []
  return [
    '',
    '相关论文：',
    ...papers.map((paper) => {
      if (typeof paper === 'string') return `- ${paper}`
      const title = normalizeIdeaText(paper.title || '未命名论文')
      const authors = Array.isArray(paper.authors) ? paper.authors.join(', ') : normalizeIdeaText(paper.authors || '')
      const year = paper.year ? ` (${paper.year})` : ''
      const venue = paper.venue ? `，${paper.venue}` : ''
      const url = paper.sourceUrl || paper.url || paper.pdfUrl || ''
      const doi = paper.doi ? `，DOI: ${paper.doi}` : ''
      const citationCount = typeof paper.citationCount === 'number' ? `，引用 ${paper.citationCount}` : ''
      const abstract = paper.abstract ? `\n  - 摘要：${summarizeIdeaBlockText(paper.abstract, 260)}` : ''
      return `- ${title}${year}${venue}${authors ? `，${authors}` : ''}${doi}${citationCount}${url ? `: ${url}` : ''}${abstract}`
    })
  ]
}

export function serializeIdeaBlockToMarkdown(block: IdeaNodeBlock, level = 2): string {
  const heading = `${'#'.repeat(Math.max(1, Math.min(level, 6)))} ${normalizeIdeaText(block.title)}`
  const lines = [
    heading,
    block.summary ? `\n${normalizeIdeaText(block.summary)}` : '',
    block.detail ? `\n${normalizeIdeaText(block.detail)}` : '',
    block.annotation ? `\n> 批注：${normalizeIdeaText(block.annotation)}` : '',
    ...serializeRelatedPapers(block.relatedPapers)
  ].filter(Boolean)

  if (block.children?.length) {
    lines.push('', ...block.children.map((child) => serializeIdeaBlockToMarkdown(child, level + 1)))
  }

  return lines.join('\n')
}

export function serializeIdeaTargetToMarkdown(params: {
  nodes: Node<MindMapNodeData>[]
  edges: Edge[]
  target: IdeaSelectionTarget | null
  mapTitle?: string
}): string {
  const { nodes, edges, target, mapTitle } = params
  const nodeId = target?.nodeId || nodes.find((node) => node.selected)?.id || nodes[0]?.id
  const node = nodeId ? nodes.find((candidate) => candidate.id === nodeId) : undefined
  if (!node) return ''

  const blocks = getIdeaNodeBlocks(node.data)
  if (target?.kind === 'block') {
    const blockPath = findIdeaBlockPath(blocks, target.blockId)
    const block = blockPath.at(-1)
    if (!block) return ''
    return [
      `# ${normalizeIdeaText(block.title)}`,
      mapTitle ? `\n导图：${mapTitle}` : '',
      `\n节点：${normalizeIdeaText(node.data.label)}`,
      blockPath.length > 1 ? `块路径：${blockPath.map((item) => item.title).join(' / ')}` : '',
      '',
      serializeIdeaBlockToMarkdown(block, 2)
    ]
      .filter(Boolean)
      .join('\n')
  }

  const childNodes = edges
    .filter((edge) => edge.source === node.id && !edge.data?.isSideConnection)
    .map((edge) => nodes.find((candidate) => candidate.id === edge.target))
    .filter((item): item is Node<MindMapNodeData> => !!item)

  return [
    `# ${normalizeIdeaText(node.data.label)}`,
    mapTitle ? `\n导图：${mapTitle}` : '',
    node.data.description ? `\n${normalizeIdeaText(node.data.description)}` : '',
    node.data.annotation ? `\n> 批注：${normalizeIdeaText(node.data.annotation)}` : '',
    ...serializeRelatedPapers(node.data.relatedPapers as Array<string | IdeaRelatedPaper> | undefined),
    blocks.length > 0 ? '\n## 内部块' : '',
    ...blocks.map((block) => serializeIdeaBlockToMarkdown(block, 3)),
    childNodes.length > 0 ? '\n## 直接子节点' : '',
    ...childNodes.map((child) => `- ${normalizeIdeaText(child.data.label)}`)
  ]
    .filter(Boolean)
    .join('\n')
}

function collectBlockIds(block: IdeaNodeBlock, ids = new Set<string>()): Set<string> {
  ids.add(block.id)
  for (const child of block.children || []) collectBlockIds(child, ids)
  return ids
}

export function splitIdeaBlockIntoNodes(params: {
  nodes: Node<MindMapNodeData>[]
  edges: Edge[]
  nodeId: string
  blockId: string
  createId?: () => string
}): { nodes: Node<MindMapNodeData>[]; edges: Edge[]; newNodeId: string | null } {
  const sourceNode = params.nodes.find((node) => node.id === params.nodeId)
  const persistedBlocks = normalizeIdeaBlocks(sourceNode?.data.blocks)
  if (!sourceNode || !persistedBlocks?.length) {
    return { nodes: params.nodes, edges: params.edges, newNodeId: null }
  }

  const removeResult = removeIdeaBlockFromTree(persistedBlocks, params.blockId)
  if (!removeResult.removed) {
    return { nodes: params.nodes, edges: params.edges, newNodeId: null }
  }

  const createId = params.createId || (() => `node_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`)
  const blockToNodeId = new Map<string, string>()
  const nextNodes: Node<MindMapNodeData>[] = params.nodes.map((node) =>
    node.id === params.nodeId
      ? {
          ...node,
          data: {
            ...node.data,
            blocks: removeResult.blocks
          }
        }
      : node
  )
  const nextEdges: Edge[] = []

  const createNodeFromBlock = (block: IdeaNodeBlock, parentNodeId: string): string => {
    const newNodeId = createId()
    blockToNodeId.set(block.id, newNodeId)
    nextNodes.push({
      id: newNodeId,
      type: 'mindMapNode',
      position: { x: 0, y: 0 },
      data: {
        label: normalizeIdeaText(block.title),
        description: normalizeIdeaText(block.detail || block.summary),
        annotation: normalizeIdeaText(block.annotation) || undefined,
        relatedPapers: block.relatedPapers
      }
    })
    nextEdges.push({ id: `e-${parentNodeId}-${newNodeId}`, source: parentNodeId, target: newNodeId })
    for (const child of block.children || []) createNodeFromBlock(child, newNodeId)
    return newNodeId
  }

  const newRootNodeId = createNodeFromBlock(removeResult.removed, params.nodeId)
  const splitBlockIds = collectBlockIds(removeResult.removed)

  for (const edge of params.edges) {
    let nextEdge = { ...edge }
    const sourceHandle = parseIdeaBlockHandleId(edge.sourceHandle)
    const targetHandle = parseIdeaBlockHandleId(edge.targetHandle)

    if (edge.source === params.nodeId && sourceHandle && splitBlockIds.has(sourceHandle.blockId)) {
      nextEdge = {
        ...nextEdge,
        source: blockToNodeId.get(sourceHandle.blockId) || newRootNodeId,
        sourceHandle: undefined
      }
    }

    if (edge.target === params.nodeId && targetHandle && splitBlockIds.has(targetHandle.blockId)) {
      nextEdge = {
        ...nextEdge,
        target: blockToNodeId.get(targetHandle.blockId) || newRootNodeId,
        targetHandle: undefined
      }
    }

    nextEdges.push(nextEdge)
  }

  return { nodes: nextNodes, edges: nextEdges, newNodeId: newRootNodeId }
}
