import { createHash } from 'node:crypto'

import type {
  CodeGraph,
  CodeGraphEdge,
  CodeGraphEdgeType,
  CodeGraphFingerprint,
  CodeGraphImpactNode,
  CodeGraphImpactResult,
  CodeGraphLayer,
  CodeGraphLayerType,
  CodeGraphNode,
  CodeGraphNodeType,
  CodeGraphPatchMutation,
  CodeGraphPosition,
  CodeGraphSearchHit,
  CodeGraphSemanticNodePatch,
  CodeGraphSemanticPreserveStats,
  CodeGraphSemanticTourStepPatch,
  CodeGraphSummary,
  CodeGraphTourStep
} from '../../shared/codeGraph'
import { CODE_GRAPH_DEFAULT_IGNORE_DIR_NAMES, isCodeGraphCodeFilePath } from '../../shared/codeGraphFileRules'

export const CODE_GRAPH_VERSION = 1
export const CODE_GRAPH_ANALYZER = 'easyidea-code-intelligence/deterministic'

export const DEFAULT_IGNORE_DIR_NAMES = new Set(CODE_GRAPH_DEFAULT_IGNORE_DIR_NAMES)

const TEXT_FILE_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'py',
  'json',
  'jsonc',
  'md',
  'mdx',
  'html',
  'css',
  'scss',
  'less',
  'yml',
  'yaml',
  'toml',
  'sh',
  'bash',
  'ps1',
  'go',
  'rs',
  'java',
  'c',
  'h',
  'cpp',
  'hpp',
  'cs',
  'php',
  'rb',
  'sql',
  'env',
  'txt'
])

const CONFIG_FILE_NAMES = new Set([
  'package.json',
  'tsconfig.json',
  'vite.config.ts',
  'vitest.config.ts',
  'webpack.config.js',
  'rollup.config.js',
  'electron.vite.config.ts',
  'dockerfile',
  'makefile',
  '.env',
  '.env.example',
  'pyproject.toml',
  'requirements.txt',
  'cargo.toml',
  'go.mod',
  'pom.xml',
  'build.gradle',
  'biome.json',
  'biome.jsonc',
  'eslint.config.js',
  'eslint.config.mjs'
])

const TEST_PATH_PATTERN = /(^|[/\\])(__tests__|tests?|spec)([/\\]|$)|\.(test|spec)\.[^.]+$/i
const ENTRY_NAME_PATTERN =
  /(^|[/\\])(main|index|app|server|cli|run|train|entry|bootstrap)\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java)$/i
const SOURCE_DIR_PATTERN = /(^|[/\\])(src|app|lib|server|backend|frontend|api|scripts)([/\\]|$)/i
const DOC_PATTERN = /(^|[/\\])(readme|docs?|documentation|guide|manual)([/\\.]|$)/i

export interface CodeGraphInputFile {
  relativePath: string
  absolutePath?: string
  content: string
  size?: number
  mtimeMs?: number
}

export interface CodeGraphBuildOptions {
  projectId: string
  projectName?: string
  workspaceRoot: string
  generatedAt?: string
}

export interface CodeGraphPatchBuildOptions extends CodeGraphBuildOptions {
  previousGraph: CodeGraph
  mutation?: CodeGraphPatchMutation
  changedRelativePaths: string[]
}

export interface CodeGraphSemanticMergeResult {
  graph: CodeGraph
  stats: CodeGraphSemanticPreserveStats
}

interface ExtractedSymbol {
  type: 'function' | 'class' | 'config'
  name: string
  startLine: number
  endLine?: number
  summary?: string
  tags?: string[]
}

interface ExtractedFileFacts {
  language: string
  nodeType: CodeGraphNodeType
  tags: string[]
  imports: string[]
  calls: string[]
  symbols: ExtractedSymbol[]
  summary: string
}

export function normalizeGraphPath(value: string): string {
  return String(value || '')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .trim()
}

export function normalizeAbsolutePath(value: string): string {
  return String(value || '')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/\/+$/, '')
}

export function getPathExtension(filePath: string): string {
  const normalized = normalizeGraphPath(filePath)
  const baseName = normalized.split('/').pop() || ''
  const index = baseName.lastIndexOf('.')
  return index >= 0 ? baseName.slice(index + 1).toLowerCase() : ''
}

export function getBaseName(filePath: string): string {
  const normalized = normalizeGraphPath(filePath).replace(/\/+$/, '')
  return normalized.split('/').pop() || normalized
}

export function isIgnoredPath(filePath: string, extraIgnoreDirNames: Iterable<string> = []): boolean {
  const normalized = normalizeGraphPath(filePath).toLowerCase()
  if (!normalized) return true
  const ignoredNames = new Set([...DEFAULT_IGNORE_DIR_NAMES, ...extraIgnoreDirNames].map((item) => item.toLowerCase()))
  return normalized.split('/').some((segment) => ignoredNames.has(segment))
}

export function isSupportedTextPath(filePath: string): boolean {
  const baseName = getBaseName(filePath).toLowerCase()
  const extension = getPathExtension(filePath)
  return CONFIG_FILE_NAMES.has(baseName) || TEXT_FILE_EXTENSIONS.has(extension)
}

export function isCodeFilePath(filePath: string): boolean {
  return isCodeGraphCodeFilePath(filePath)
}

export function hashContent(content: string): string {
  return createHash('sha256').update(content).digest('hex')
}

export function createFingerprint(file: CodeGraphInputFile, nodeIds: string[] = []): CodeGraphFingerprint {
  const relativePath = normalizeGraphPath(file.relativePath)
  return {
    path: relativePath,
    hash: hashContent(file.content),
    size: file.size ?? Buffer.byteLength(file.content),
    mtimeMs: file.mtimeMs ?? 0,
    language: detectLanguage(relativePath),
    nodeIds
  }
}

export function buildCodeGraph(inputFiles: CodeGraphInputFile[], options: CodeGraphBuildOptions): CodeGraph {
  const generatedAt = options.generatedAt || new Date().toISOString()
  const files = dedupeFiles(inputFiles)
    .filter((file) => !isIgnoredPath(file.relativePath))
    .filter((file) => isSupportedTextPath(file.relativePath))
    .sort((left, right) => normalizeGraphPath(left.relativePath).localeCompare(normalizeGraphPath(right.relativePath)))

  const nodes: CodeGraphNode[] = []
  const edges: CodeGraphEdge[] = []
  const nodeById = new Map<string, CodeGraphNode>()
  const fileNodeByPath = new Map<string, CodeGraphNode>()
  const importEdgesToResolve: Array<{ sourceFileId: string; importValue: string; sourcePath: string }> = []
  const callEdgesToResolve: Array<{ sourceSymbolId: string; callName: string }> = []

  const projectName = options.projectName || getBaseName(options.workspaceRoot) || 'Coding Workspace'
  const projectNode: CodeGraphNode = {
    id: 'project:root',
    type: 'project',
    name: projectName,
    summary: 'Deterministic code graph root for the current one-second coding workspace.',
    tags: ['project'],
    importance: 100,
    position: { x: 0, y: 0 },
    metadata: {
      openCodeOnly: true
    }
  }
  pushNode(nodes, nodeById, projectNode)

  for (const file of files) {
    const relativePath = normalizeGraphPath(file.relativePath)
    const facts = extractFileFacts(relativePath, file.content)
    const fileNodeId = createFileNodeId(relativePath)
    const fileNode: CodeGraphNode = {
      id: fileNodeId,
      type: facts.nodeType,
      name: getBaseName(relativePath),
      path: relativePath,
      absolutePath: file.absolutePath,
      language: facts.language,
      summary: facts.summary,
      tags: facts.tags,
      layer: detectLayer(relativePath, facts.nodeType),
      importance: scoreFileImportance(relativePath, facts),
      metadata: {
        lineCount: countLines(file.content),
        size: file.size ?? Buffer.byteLength(file.content)
      }
    }
    pushNode(nodes, nodeById, fileNode)
    fileNodeByPath.set(relativePath.toLowerCase(), fileNode)
    pushEdge(edges, {
      id: createEdgeId(projectNode.id, fileNodeId, 'contains'),
      source: projectNode.id,
      target: fileNodeId,
      type: 'contains'
    })

    for (const symbol of facts.symbols) {
      const symbolId = createSymbolNodeId(symbol.type, relativePath, symbol.name, symbol.startLine)
      const symbolNode: CodeGraphNode = {
        id: symbolId,
        type: symbol.type,
        name: symbol.name,
        path: relativePath,
        absolutePath: file.absolutePath,
        language: facts.language,
        summary: symbol.summary || `${symbol.type} ${symbol.name} in ${relativePath}`,
        tags: symbol.tags || [],
        layer: fileNode.layer,
        startLine: symbol.startLine,
        endLine: symbol.endLine,
        symbolName: symbol.name,
        parentId: fileNodeId,
        importance: Math.max(30, Math.min(95, (fileNode.importance || 40) - 6))
      }
      pushNode(nodes, nodeById, symbolNode)
      pushEdge(edges, {
        id: createEdgeId(fileNodeId, symbolId, 'contains'),
        source: fileNodeId,
        target: symbolId,
        type: 'contains'
      })
    }

    for (const importValue of facts.imports) {
      importEdgesToResolve.push({ sourceFileId: fileNodeId, importValue, sourcePath: relativePath })
    }

    const firstSymbol = nodes.find((node) => node.parentId === fileNodeId && node.type !== 'config')
    if (firstSymbol) {
      for (const callName of facts.calls.slice(0, 80)) {
        callEdgesToResolve.push({ sourceSymbolId: firstSymbol.id, callName })
      }
    }
  }

  resolveImportEdges(importEdgesToResolve, fileNodeByPath, edges)
  resolveCallEdges(callEdgesToResolve, nodes, edges)
  addTestEdges(nodes, edges)
  addConfigEdges(nodes, edges)
  layoutGraph(nodes)

  const layers = buildLayers(nodes)
  const tour = buildTour(nodes, layers)
  const summary = buildSummary({
    projectName,
    workspaceRoot: options.workspaceRoot,
    generatedAt,
    nodes,
    edges
  })
  const graphHash = hashContent(
    nodes
      .filter((node) => node.path)
      .map((node) => `${node.id}:${node.path}:${node.startLine || 0}:${node.summary || ''}`)
      .sort()
      .join('\n')
  )

  return {
    version: CODE_GRAPH_VERSION,
    meta: {
      version: CODE_GRAPH_VERSION,
      projectId: options.projectId,
      workspaceRoot: normalizeAbsolutePath(options.workspaceRoot),
      generatedAt,
      updatedAt: generatedAt,
      analyzer: CODE_GRAPH_ANALYZER,
      status: 'ready',
      fileCount: files.length,
      hash: graphHash
    },
    summary,
    nodes,
    edges,
    layers,
    tour
  }
}

export function createFingerprints(files: CodeGraphInputFile[], graph: CodeGraph): CodeGraphFingerprint[] {
  const nodeIdsByPath = new Map<string, string[]>()
  for (const node of graph.nodes) {
    if (!node.path) continue
    const key = normalizeGraphPath(node.path).toLowerCase()
    const list = nodeIdsByPath.get(key) || []
    list.push(node.id)
    nodeIdsByPath.set(key, list)
  }

  return dedupeFiles(files)
    .filter((file) => !isIgnoredPath(file.relativePath))
    .filter((file) => isSupportedTextPath(file.relativePath))
    .map((file) =>
      createFingerprint(file, nodeIdsByPath.get(normalizeGraphPath(file.relativePath).toLowerCase()) || [])
    )
}

export function mergeCodeGraphWithPreviousSemantics(
  previousGraph: CodeGraph | null | undefined,
  nextGraph: CodeGraph,
  options: {
    changedRelativePaths?: string[]
    updatedAt?: string
  } = {}
): CodeGraphSemanticMergeResult {
  if (!previousGraph) {
    return {
      graph: nextGraph,
      stats: createEmptySemanticPreserveStats()
    }
  }

  const changedPaths = new Set(
    (options.changedRelativePaths || []).map((item) => normalizeGraphPath(item).toLowerCase())
  )
  const previousNodeById = new Map(previousGraph.nodes.map((node) => [node.id, node]))
  const nextNodeIds = new Set(nextGraph.nodes.map((node) => node.id))
  const nextPathKeys = new Set(
    nextGraph.nodes
      .map((node) => (node.path ? normalizeGraphPath(node.path).toLowerCase() : ''))
      .filter((item) => item.length > 0)
  )
  const stats = createEmptySemanticPreserveStats()

  const nodes = nextGraph.nodes.map((node) => {
    const previousNode = previousNodeById.get(node.id)
    if (!previousNode || !hasPreservableNodeSemantics(previousNode)) {
      return node
    }

    const nodePath = node.path ? normalizeGraphPath(node.path).toLowerCase() : ''
    const changed = Boolean(nodePath && changedPaths.has(nodePath))
    stats.preservedNodeCount += 1
    if (changed) stats.staleNodeCount += 1

    const previousMetadata = previousNode.metadata || {}
    const nextMetadata = node.metadata || {}
    return {
      ...node,
      summary: previousNode.summary || node.summary,
      description: previousNode.description || node.description,
      tags: mergeSemanticTags(node.tags, previousNode.tags),
      layer: previousNode.layer || node.layer,
      importance: previousNode.importance ?? node.importance,
      stale: node.stale || changed || previousNode.stale,
      metadata: {
        ...nextMetadata,
        ...previousMetadata,
        lineCount: nextMetadata.lineCount,
        size: nextMetadata.size,
        semanticPreserved: true,
        semanticStale: changed || Boolean(previousMetadata.semanticStale),
        semanticPreservedAt: options.updatedAt || new Date().toISOString()
      }
    }
  })

  stats.droppedNodeCount = previousGraph.nodes.filter((node) => {
    if (nextNodeIds.has(node.id) || !hasPreservableNodeSemantics(node)) return false
    const pathKey = node.path ? normalizeGraphPath(node.path).toLowerCase() : ''
    return !pathKey || !nextPathKeys.has(pathKey)
  }).length
  stats.archivedNodeCount = stats.droppedNodeCount

  const validNodeIds = new Set(nodes.map((node) => node.id))
  const layers = mergeSemanticLayers(nextGraph.layers, previousGraph.layers, validNodeIds, stats)
  const tour = mergeSemanticTour(nextGraph.tour, previousGraph.tour, validNodeIds, stats)
  const generatedAt = nextGraph.summary.generatedAt || nextGraph.meta.generatedAt
  const graph = {
    ...nextGraph,
    nodes,
    layers,
    tour,
    meta: {
      ...nextGraph.meta,
      semanticPreserve: stats
    },
    summary: buildSummary({
      projectName: nextGraph.summary.projectName,
      workspaceRoot: nextGraph.meta.workspaceRoot || nextGraph.summary.rootPath || '',
      generatedAt,
      nodes,
      edges: nextGraph.edges
    })
  }

  return {
    graph,
    stats
  }
}

export function searchCodeGraph(
  graph: CodeGraph,
  query: string,
  options?: { nodeTypes?: CodeGraphNodeType[]; limit?: number }
) {
  const normalizedQuery = normalizeSearchText(query)
  const limit = Math.max(1, Math.min(options?.limit || 20, 100))
  const typeSet = options?.nodeTypes?.length ? new Set(options.nodeTypes) : null

  if (!normalizedQuery) {
    return graph.nodes
      .filter((node) => !typeSet || typeSet.has(node.type))
      .sort((left, right) => (right.importance || 0) - (left.importance || 0))
      .slice(0, limit)
      .map((node) => ({ node, score: node.importance || 1, matchedFields: ['importance'] }))
  }

  return graph.nodes
    .filter((node) => !typeSet || typeSet.has(node.type))
    .map((node): CodeGraphSearchHit => {
      const fields = [
        ['name', node.name],
        ['path', node.path || ''],
        ['type', node.type],
        ['summary', node.summary || ''],
        ['description', node.description || ''],
        ['tags', (node.tags || []).join(' ')],
        ['layer', node.layer || '']
      ] as const
      let score = 0
      const matchedFields: string[] = []
      for (const [field, value] of fields) {
        const fieldScore = scoreTextMatch(normalizeSearchText(value), normalizedQuery)
        if (fieldScore > 0) {
          score += fieldScore
          matchedFields.push(field)
        }
      }
      score += Math.min(node.importance || 0, 100) / 100
      return { node, score, matchedFields }
    })
    .filter((hit) => hit.matchedFields.length > 0)
    .sort((left, right) => right.score - left.score || left.node.name.localeCompare(right.node.name))
    .slice(0, limit)
}

export function computeGraphImpact(
  graph: CodeGraph,
  changedFiles: string[],
  options?: { maxDepth?: number; source?: CodeGraphImpactResult['source'] }
): Omit<CodeGraphImpactResult, 'success' | 'status'> {
  const maxDepth = Math.max(1, Math.min(options?.maxDepth || 2, 3))
  const normalizedChangedFiles = Array.from(new Set(changedFiles.map(normalizeGraphPath).filter(Boolean)))
  const changedFileSet = new Set(normalizedChangedFiles.map((path) => path.toLowerCase()))
  const fileNodes = graph.nodes.filter(
    (node) =>
      node.path &&
      (changedFileSet.has(normalizeGraphPath(node.path).toLowerCase()) ||
        changedFileSet.has(getBaseName(node.path).toLowerCase()))
  )
  const changedNodeIds = new Set<string>()
  for (const fileNode of fileNodes) {
    changedNodeIds.add(fileNode.id)
    for (const child of graph.nodes.filter((node) => node.parentId === fileNode.id)) {
      changedNodeIds.add(child.id)
    }
  }

  const edgeBySource = new Map<string, CodeGraphEdge[]>()
  const edgeByTarget = new Map<string, CodeGraphEdge[]>()
  for (const edge of graph.edges) {
    const outgoing = edgeBySource.get(edge.source) || []
    outgoing.push(edge)
    edgeBySource.set(edge.source, outgoing)
    const incoming = edgeByTarget.get(edge.target) || []
    incoming.push(edge)
    edgeByTarget.set(edge.target, incoming)
  }

  const impacted = new Map<string, CodeGraphImpactNode>()
  const queue: Array<{
    nodeId: string
    distance: number
    direction: CodeGraphImpactNode['direction']
    viaEdgeIds: string[]
  }> = []
  for (const nodeId of changedNodeIds) {
    queue.push({ nodeId, distance: 0, direction: 'changed', viaEdgeIds: [] })
  }

  while (queue.length > 0) {
    const current = queue.shift()
    if (!current) continue
    const node = graph.nodes.find((item) => item.id === current.nodeId)
    if (!node) continue
    const existing = impacted.get(node.id)
    if (existing && existing.distance <= current.distance) continue
    impacted.set(node.id, {
      node,
      distance: current.distance,
      direction: current.direction,
      viaEdgeIds: current.viaEdgeIds
    })
    if (current.distance >= maxDepth) continue

    const outgoing = edgeBySource.get(node.id) || []
    const incoming = edgeByTarget.get(node.id) || []
    for (const edge of outgoing) {
      if (edge.type === 'contains' && current.distance > 0) continue
      queue.push({
        nodeId: edge.target,
        distance: current.distance + 1,
        direction: current.direction === 'changed' ? 'downstream' : current.direction,
        viaEdgeIds: [...current.viaEdgeIds, edge.id]
      })
    }
    for (const edge of incoming) {
      if (edge.type === 'contains' && current.distance > 0) continue
      queue.push({
        nodeId: edge.source,
        distance: current.distance + 1,
        direction: current.direction === 'changed' ? 'upstream' : current.direction,
        viaEdgeIds: [...current.viaEdgeIds, edge.id]
      })
    }
  }

  const impactedNodes = Array.from(impacted.values()).sort(
    (left, right) =>
      left.distance - right.distance ||
      (right.node.importance || 0) - (left.node.importance || 0) ||
      left.node.name.localeCompare(right.node.name)
  )
  const suggestedFiles = uniqueNodes(
    impactedNodes
      .map((item) => item.node)
      .filter((node) => node.path)
      .map((node) =>
        node.type === 'file' || node.type === 'test' || node.type === 'config' || node.type === 'document'
          ? node
          : graph.nodes.find((candidate) => candidate.id === node.parentId)
      )
      .filter((node): node is CodeGraphNode => Boolean(node))
  ).slice(0, 12)
  const suggestedTests = suggestedFiles
    .filter((node) => node.type === 'test' || TEST_PATH_PATTERN.test(node.path || ''))
    .map((node) => node.path || node.name)
    .slice(0, 8)
  const suggestedCommands = buildSuggestedCommands(graph, suggestedTests)

  return {
    changedFiles: normalizedChangedFiles,
    changedNodeIds: Array.from(changedNodeIds),
    impactedNodes,
    suggestedFiles,
    suggestedCommands,
    suggestedTests,
    summary:
      impactedNodes.length > 0
        ? `检测到 ${normalizedChangedFiles.length} 个改动文件，建议检查 ${impactedNodes.length} 个代码地图节点。`
        : '改动文件没有匹配到代码地图节点。',
    source: options?.source || (normalizedChangedFiles.length > 0 ? 'manual' : 'none')
  }
}

export function applySemanticPatches(
  graph: CodeGraph,
  params: {
    nodes?: CodeGraphSemanticNodePatch[]
    layers?: CodeGraphLayer[]
    tour?: CodeGraphSemanticTourStepPatch[]
    updatedAt?: string
  }
): {
  graph: CodeGraph
  updatedNodeIds: string[]
  updatedLayerIds: string[]
  updatedTourStepIds: string[]
  rejected: Array<{ index: number; reason: string }>
} {
  const updatedAt = params.updatedAt || new Date().toISOString()
  const nodeById = new Map(graph.nodes.map((node) => [node.id, { ...node, tags: [...(node.tags || [])] }]))
  const graphNodeIds = new Set(nodeById.keys())
  const resolveNodeReference = createSemanticNodeReferenceResolver(Array.from(nodeById.values()), graphNodeIds)
  const updatedNodeIds: string[] = []
  const rejected: Array<{ index: number; reason: string }> = []

  for (const [index, patch] of (params.nodes || []).entries()) {
    const nodeId = resolveNodeReference(patch.nodeId)
    const node = nodeId ? nodeById.get(nodeId) : undefined
    if (!node) {
      rejected.push({ index, reason: 'nodeId not found' })
      continue
    }
    const summary = sanitizeSemanticText(patch.summary, 800)
    const description = sanitizeSemanticText(patch.description, 2400)
    const tags = sanitizeSemanticTags(patch.tags)
    if (summary !== undefined) node.summary = summary
    if (description !== undefined) node.description = description
    if (tags !== undefined) node.tags = tags
    if (patch.layer) node.layer = patch.layer
    if (Number.isFinite(patch.importance)) node.importance = Math.max(0, Math.min(100, Number(patch.importance)))
    node.metadata = {
      ...node.metadata,
      semanticSource: 'ai-assistant',
      semanticUpdatedAt: updatedAt,
      semanticStale: false
    }
    updatedNodeIds.push(node.id)
  }

  const layerPatches: CodeGraphLayer[] = []
  for (const [index, layer] of (params.layers || []).entries()) {
    const layerNodeReferences = normalizeSemanticReferenceValues(layer.nodeIds)
    const resolvedNodeIds = resolveSemanticNodeReferenceList(layerNodeReferences, resolveNodeReference, 120)
    if (layerNodeReferences.length > 0 && resolvedNodeIds.length === 0) {
      rejected.push({ index, reason: 'layer nodeIds not found' })
      continue
    }
    layerPatches.push({
      ...layer,
      nodeIds: resolvedNodeIds
    })
  }
  const updatedLayers = mergeLayers(graph.layers, layerPatches)
  const updatedLayerIds = layerPatches.map((layer) => String(layer.id)).filter(Boolean)
  const tourPatches: CodeGraphTourStep[] = []
  for (const [index, step] of (params.tour || []).entries()) {
    const title = sanitizeRequiredText(step.title, 160)
    const tourNodeReferences = normalizeSemanticReferenceValues(step.nodeIds)
    const nodeIds = resolveSemanticNodeReferenceList(tourNodeReferences, resolveNodeReference, 24)
    if (!title) {
      rejected.push({ index, reason: 'tour title missing' })
      continue
    }
    if (nodeIds.length === 0) {
      rejected.push({ index, reason: 'tour nodeIds not found' })
      continue
    }
    tourPatches.push({
      id: String(step.id || `semantic-tour-${index + 1}`).trim(),
      title,
      reason: sanitizeSemanticText(step.reason, 600),
      nodeIds,
      order: Number.isFinite(step.order) ? Number(step.order) : graph.tour.length + index + 1
    })
  }
  const updatedTour = mergeTour(graph.tour, tourPatches)
  const updatedTourStepIds = tourPatches.map((step) => step.id)
  const nodes = graph.nodes.map((node) => nodeById.get(node.id) || node)

  const nextGraph = {
    ...graph,
    nodes,
    layers: updatedLayers,
    tour: updatedTour,
    meta: {
      ...graph.meta,
      updatedAt
    },
    summary: {
      ...graph.summary,
      tags: collectTopTags(nodes)
    }
  }

  return {
    graph: nextGraph,
    updatedNodeIds: Array.from(new Set(updatedNodeIds)),
    updatedLayerIds: Array.from(new Set(updatedLayerIds)),
    updatedTourStepIds: Array.from(new Set(updatedTourStepIds)),
    rejected
  }
}

function dedupeFiles(files: CodeGraphInputFile[]): CodeGraphInputFile[] {
  const byPath = new Map<string, CodeGraphInputFile>()
  for (const file of files) {
    const relativePath = normalizeGraphPath(file.relativePath)
    if (!relativePath) continue
    byPath.set(relativePath.toLowerCase(), { ...file, relativePath })
  }
  return Array.from(byPath.values())
}

function detectLanguage(filePath: string): string {
  const baseName = getBaseName(filePath).toLowerCase()
  const extension = getPathExtension(filePath)
  if (baseName === 'dockerfile') return 'dockerfile'
  if (baseName === 'makefile') return 'makefile'
  const map: Record<string, string> = {
    ts: 'typescript',
    tsx: 'typescript-react',
    js: 'javascript',
    jsx: 'javascript-react',
    mjs: 'javascript',
    cjs: 'javascript',
    py: 'python',
    json: 'json',
    jsonc: 'jsonc',
    md: 'markdown',
    mdx: 'markdown',
    html: 'html',
    css: 'css',
    scss: 'scss',
    less: 'less',
    yml: 'yaml',
    yaml: 'yaml',
    toml: 'toml',
    sh: 'shell',
    bash: 'shell',
    ps1: 'powershell',
    go: 'go',
    rs: 'rust',
    java: 'java',
    c: 'c',
    h: 'c-header',
    cpp: 'cpp',
    hpp: 'cpp-header',
    cs: 'csharp',
    php: 'php',
    rb: 'ruby',
    sql: 'sql',
    env: 'env',
    txt: 'text'
  }
  return map[extension] || extension || 'text'
}

function extractFileFacts(relativePath: string, content: string): ExtractedFileFacts {
  const language = detectLanguage(relativePath)
  const baseName = getBaseName(relativePath).toLowerCase()
  const extension = getPathExtension(relativePath)
  const nodeType = detectFileNodeType(relativePath)
  const tags = new Set<string>([language])
  if (nodeType !== 'file') tags.add(nodeType)
  if (ENTRY_NAME_PATTERN.test(relativePath)) tags.add('entry')
  if (SOURCE_DIR_PATTERN.test(relativePath)) tags.add('source')
  if (CONFIG_FILE_NAMES.has(baseName) || ['json', 'jsonc', 'yaml', 'yml', 'toml', 'env'].includes(extension))
    tags.add('config')

  const imports = extractImports(relativePath, content)
  const symbols = extractSymbols(relativePath, content, language)
  const calls = extractCalls(content, language)
  const summary = summarizeFile(relativePath, nodeType, symbols, imports)

  return {
    language,
    nodeType,
    tags: Array.from(tags),
    imports,
    calls,
    symbols,
    summary
  }
}

function detectFileNodeType(relativePath: string): CodeGraphNodeType {
  const baseName = getBaseName(relativePath).toLowerCase()
  const extension = getPathExtension(relativePath)
  if (TEST_PATH_PATTERN.test(relativePath)) return 'test'
  if (CONFIG_FILE_NAMES.has(baseName) || ['json', 'jsonc', 'yaml', 'yml', 'toml', 'env'].includes(extension))
    return 'config'
  if (['md', 'mdx', 'txt'].includes(extension) || DOC_PATTERN.test(relativePath)) return 'document'
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'mp4', 'mov'].includes(extension)) return 'resource'
  if (
    ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'go', 'rs', 'java', 'c', 'cpp', 'cs', 'php', 'rb'].includes(
      extension
    )
  )
    return 'file'
  return 'file'
}

function extractImports(relativePath: string, content: string): string[] {
  const extension = getPathExtension(relativePath)
  const imports = new Set<string>()
  const patterns: RegExp[] = []
  if (['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs'].includes(extension)) {
    patterns.push(/import\s+(?:type\s+)?(?:[^'"]+\s+from\s+)?['"]([^'"]+)['"]/g)
    patterns.push(/export\s+[^'"]*\s+from\s+['"]([^'"]+)['"]/g)
    patterns.push(/require\(\s*['"]([^'"]+)['"]\s*\)/g)
    patterns.push(/import\(\s*['"]([^'"]+)['"]\s*\)/g)
  } else if (extension === 'py') {
    patterns.push(/^\s*from\s+([A-Za-z0-9_.]+)\s+import\s+/gm)
    patterns.push(/^\s*import\s+([A-Za-z0-9_.,\s]+)/gm)
  } else if (extension === 'go') {
    patterns.push(/import\s+["`]([^"`]+)["`]/g)
  } else if (extension === 'java') {
    patterns.push(/^\s*import\s+([A-Za-z0-9_.]+);/gm)
  }

  for (const pattern of patterns) {
    for (const match of content.matchAll(pattern)) {
      const raw = String(match[1] || '').trim()
      if (!raw) continue
      for (const item of raw
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)) {
        imports.add(item)
      }
    }
  }
  return Array.from(imports).slice(0, 160)
}

function extractSymbols(relativePath: string, content: string, language: string): ExtractedSymbol[] {
  const extension = getPathExtension(relativePath)
  if (['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs'].includes(extension)) return extractJsLikeSymbols(content)
  if (extension === 'py') return extractPythonSymbols(content)
  if (
    ['json', 'jsonc', 'yaml', 'yml', 'toml', 'env'].includes(extension) ||
    CONFIG_FILE_NAMES.has(getBaseName(relativePath).toLowerCase())
  ) {
    return extractConfigSymbols(content, language)
  }
  return extractGenericSymbols(content)
}

function extractJsLikeSymbols(content: string): ExtractedSymbol[] {
  const lines = splitLines(content)
  const symbols: ExtractedSymbol[] = []
  const patterns = [
    { type: 'class' as const, regex: /\b(?:export\s+)?(?:default\s+)?class\s+([A-Za-z_$][\w$]*)/ },
    { type: 'function' as const, regex: /\b(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/ },
    {
      type: 'function' as const,
      regex: /\b(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>/
    },
    { type: 'function' as const, regex: /\b(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?function\b/ },
    { type: 'function' as const, regex: /^\s*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/ }
  ]
  lines.forEach((line, index) => {
    for (const pattern of patterns) {
      const match = pattern.regex.exec(line)
      if (!match?.[1]) continue
      if (['if', 'for', 'while', 'switch', 'catch', 'function'].includes(match[1])) continue
      symbols.push({
        type: pattern.type,
        name: match[1],
        startLine: index + 1,
        summary: `${pattern.type} ${match[1]}`,
        tags: pattern.type === 'class' ? ['class'] : ['function']
      })
      break
    }
  })
  return dedupeSymbols(symbols).slice(0, 240)
}

function extractPythonSymbols(content: string): ExtractedSymbol[] {
  const lines = splitLines(content)
  const symbols: ExtractedSymbol[] = []
  lines.forEach((line, index) => {
    const classMatch = /^\s*class\s+([A-Za-z_][\w]*)/.exec(line)
    if (classMatch?.[1]) {
      symbols.push({
        type: 'class',
        name: classMatch[1],
        startLine: index + 1,
        summary: `class ${classMatch[1]}`,
        tags: ['class']
      })
      return
    }
    const functionMatch = /^\s*(?:async\s+)?def\s+([A-Za-z_][\w]*)\s*\(/.exec(line)
    if (functionMatch?.[1]) {
      symbols.push({
        type: 'function',
        name: functionMatch[1],
        startLine: index + 1,
        summary: `function ${functionMatch[1]}`,
        tags: ['function']
      })
    }
  })
  return dedupeSymbols(symbols).slice(0, 240)
}

function extractConfigSymbols(content: string, language: string): ExtractedSymbol[] {
  const symbols: ExtractedSymbol[] = []
  if (language === 'json' || language === 'jsonc') {
    const sanitized = content.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
    try {
      const parsed = JSON.parse(sanitized)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const key of Object.keys(parsed).slice(0, 80)) {
          symbols.push({ type: 'config', name: key, startLine: findLineOfText(content, `"${key}"`), tags: ['config'] })
        }
      }
    } catch {
      for (const match of content.matchAll(/^\s*["']?([A-Za-z0-9_.-]+)["']?\s*:/gm)) {
        symbols.push({
          type: 'config',
          name: match[1],
          startLine: findLineNumberFromIndex(content, match.index || 0),
          tags: ['config']
        })
      }
    }
  } else {
    for (const match of content.matchAll(/^\s*([A-Za-z0-9_.-]+)\s*[:=]/gm)) {
      symbols.push({
        type: 'config',
        name: match[1],
        startLine: findLineNumberFromIndex(content, match.index || 0),
        tags: ['config']
      })
    }
  }
  return dedupeSymbols(symbols).slice(0, 120)
}

function extractGenericSymbols(content: string): ExtractedSymbol[] {
  const symbols: ExtractedSymbol[] = []
  for (const match of content.matchAll(/^\s*(?:function|func|fn|def)\s+([A-Za-z_$][\w$]*)/gm)) {
    symbols.push({
      type: 'function',
      name: match[1],
      startLine: findLineNumberFromIndex(content, match.index || 0),
      tags: ['function']
    })
  }
  for (const match of content.matchAll(/^\s*(?:class|struct|interface)\s+([A-Za-z_$][\w$]*)/gm)) {
    symbols.push({
      type: 'class',
      name: match[1],
      startLine: findLineNumberFromIndex(content, match.index || 0),
      tags: ['class']
    })
  }
  return dedupeSymbols(symbols).slice(0, 120)
}

function extractCalls(content: string, language: string): string[] {
  if (!['typescript', 'typescript-react', 'javascript', 'javascript-react', 'python'].includes(language)) return []
  const calls = new Set<string>()
  for (const match of content.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) {
    const name = match[1]
    if (!name || ['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'typeof', 'print'].includes(name))
      continue
    calls.add(name)
  }
  return Array.from(calls).slice(0, 180)
}

function summarizeFile(
  relativePath: string,
  nodeType: CodeGraphNodeType,
  symbols: ExtractedSymbol[],
  imports: string[]
): string {
  const parts: string[] = []
  if (ENTRY_NAME_PATTERN.test(relativePath)) parts.push('entry candidate')
  if (nodeType === 'test') parts.push('test file')
  if (nodeType === 'config') parts.push('configuration file')
  if (nodeType === 'document') parts.push('documentation file')
  if (symbols.length > 0) parts.push(`${symbols.length} symbol(s)`)
  if (imports.length > 0) parts.push(`${imports.length} import(s)`)
  return parts.length > 0
    ? `${getBaseName(relativePath)}: ${parts.join(', ')}.`
    : `${getBaseName(relativePath)} in ${relativePath}.`
}

function detectLayer(relativePath: string, nodeType: CodeGraphNodeType): CodeGraphLayerType {
  const normalized = normalizeGraphPath(relativePath).toLowerCase()
  if (ENTRY_NAME_PATTERN.test(normalized)) return 'entry'
  if (nodeType === 'config') return 'config'
  if (nodeType === 'test') return 'test'
  if (nodeType === 'document') return 'document'
  if (nodeType === 'resource') return 'resource'
  if (/(^|\/)(components?|pages?|views?|renderer|ui|frontend)(\/|$)/.test(normalized)) return 'ui'
  if (/(^|\/)(services?|controllers?|handlers?|api|server|backend)(\/|$)/.test(normalized)) return 'service'
  if (/(^|\/)(models?|stores?|db|database|repositories?|schemas?|data)(\/|$)/.test(normalized)) return 'data'
  if (/(^|\/)(scripts?|bin|cli)(\/|$)/.test(normalized)) return 'script'
  return 'unknown'
}

function scoreFileImportance(relativePath: string, facts: ExtractedFileFacts): number {
  let score = 40
  if (ENTRY_NAME_PATTERN.test(relativePath)) score += 32
  if (facts.nodeType === 'config') score += 16
  if (facts.nodeType === 'test') score += 6
  if (facts.nodeType === 'document') score += getBaseName(relativePath).toLowerCase().startsWith('readme') ? 22 : 8
  if (SOURCE_DIR_PATTERN.test(relativePath)) score += 10
  score += Math.min(facts.imports.length, 12)
  score += Math.min(facts.symbols.length, 20)
  return Math.max(1, Math.min(score, 100))
}

function createFileNodeId(relativePath: string): string {
  return `file:${normalizeGraphPath(relativePath)}`
}

function createSymbolNodeId(
  type: ExtractedSymbol['type'],
  relativePath: string,
  name: string,
  startLine: number
): string {
  return `${type}:${normalizeGraphPath(relativePath)}#${name}@${startLine}`
}

function createEdgeId(source: string, target: string, type: CodeGraphEdgeType): string {
  return `${type}:${source}->${target}`
}

function pushNode(nodes: CodeGraphNode[], nodeById: Map<string, CodeGraphNode>, node: CodeGraphNode) {
  if (nodeById.has(node.id)) return
  nodes.push(node)
  nodeById.set(node.id, node)
}

function pushEdge(edges: CodeGraphEdge[], edge: CodeGraphEdge) {
  if (edge.source === edge.target) return
  if (edges.some((existing) => existing.id === edge.id)) return
  edges.push(edge)
}

function resolveImportEdges(
  imports: Array<{ sourceFileId: string; importValue: string; sourcePath: string }>,
  fileNodeByPath: Map<string, CodeGraphNode>,
  edges: CodeGraphEdge[]
) {
  for (const item of imports) {
    const targetPath = resolveImportPath(item.sourcePath, item.importValue, fileNodeByPath)
    if (!targetPath) continue
    const targetNode = fileNodeByPath.get(targetPath.toLowerCase())
    if (!targetNode) continue
    pushEdge(edges, {
      id: createEdgeId(item.sourceFileId, targetNode.id, 'imports'),
      source: item.sourceFileId,
      target: targetNode.id,
      type: 'imports',
      label: item.importValue
    })
  }
}

function resolveImportPath(
  sourcePath: string,
  importValue: string,
  fileNodeByPath: Map<string, CodeGraphNode>
): string | null {
  const value = String(importValue || '').trim()
  if (!value || (!value.startsWith('.') && !value.startsWith('/'))) return null
  const sourceDir = normalizeGraphPath(sourcePath).split('/').slice(0, -1).join('/')
  const base = normalizeGraphPath(value.startsWith('/') ? value : `${sourceDir}/${value}`)
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    `${base}.mjs`,
    `${base}.cjs`,
    `${base}.py`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
    `${base}/index.js`,
    `${base}/index.jsx`,
    `${base}/__init__.py`
  ].map((candidate) => normalizeGraphPath(resolveDotSegments(candidate)).toLowerCase())
  return candidates.find((candidate) => fileNodeByPath.has(candidate)) || null
}

function resolveDotSegments(pathValue: string): string {
  const segments: string[] = []
  for (const segment of normalizeGraphPath(pathValue).split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      segments.pop()
      continue
    }
    segments.push(segment)
  }
  return segments.join('/')
}

function resolveCallEdges(
  callEdges: Array<{ sourceSymbolId: string; callName: string }>,
  nodes: CodeGraphNode[],
  edges: CodeGraphEdge[]
) {
  const symbolByName = new Map<string, CodeGraphNode[]>()
  for (const node of nodes) {
    if (node.type !== 'function' && node.type !== 'class') continue
    const key = node.name.toLowerCase()
    const list = symbolByName.get(key) || []
    list.push(node)
    symbolByName.set(key, list)
  }
  for (const call of callEdges) {
    const candidates = symbolByName.get(call.callName.toLowerCase()) || []
    if (candidates.length !== 1 || candidates[0].id === call.sourceSymbolId) continue
    pushEdge(edges, {
      id: createEdgeId(call.sourceSymbolId, candidates[0].id, 'calls'),
      source: call.sourceSymbolId,
      target: candidates[0].id,
      type: 'calls',
      label: call.callName,
      weight: 0.6
    })
  }
}

function addTestEdges(nodes: CodeGraphNode[], edges: CodeGraphEdge[]) {
  const fileNodes = nodes.filter((node) => (node.type === 'file' || node.type === 'test') && node.path)
  const nonTestByBase = new Map<string, CodeGraphNode>()
  for (const node of fileNodes) {
    if (node.type === 'test' || !node.path) continue
    nonTestByBase.set(stripTestSuffix(getBaseName(node.path)).toLowerCase(), node)
  }
  for (const testNode of fileNodes.filter((node) => node.type === 'test' && node.path)) {
    const base = stripTestSuffix(getBaseName(testNode.path || '')).toLowerCase()
    const target = nonTestByBase.get(base)
    if (!target) continue
    pushEdge(edges, {
      id: createEdgeId(target.id, testNode.id, 'tested_by'),
      source: target.id,
      target: testNode.id,
      type: 'tested_by'
    })
  }
}

function stripTestSuffix(fileName: string): string {
  return fileName.replace(/\.(test|spec)\.[^.]+$/i, '').replace(/\.[^.]+$/, '')
}

function addConfigEdges(nodes: CodeGraphNode[], edges: CodeGraphEdge[]) {
  const configNodes = nodes.filter((node) => node.type === 'config' && node.parentId === undefined)
  const entryNodes = nodes.filter((node) => node.layer === 'entry' && node.type !== 'project')
  for (const configNode of configNodes.slice(0, 12)) {
    for (const entryNode of entryNodes.slice(0, 12)) {
      pushEdge(edges, {
        id: createEdgeId(configNode.id, entryNode.id, 'configures'),
        source: configNode.id,
        target: entryNode.id,
        type: 'configures',
        weight: 0.35
      })
    }
  }
}

function layoutGraph(nodes: CodeGraphNode[]) {
  const groups = new Map<CodeGraphLayerType | string, CodeGraphNode[]>()
  for (const node of nodes) {
    const layer = node.layer || (node.type === 'project' ? 'entry' : 'unknown')
    const group = groups.get(layer) || []
    group.push(node)
    groups.set(layer, group)
  }
  const layerOrder: Array<CodeGraphLayerType | string> = [
    'entry',
    'config',
    'ui',
    'service',
    'data',
    'script',
    'test',
    'document',
    'resource',
    'unknown'
  ]
  let column = 0
  for (const layer of layerOrder) {
    const group = (groups.get(layer) || []).sort((left, right) => (right.importance || 0) - (left.importance || 0))
    group.forEach((node, index) => {
      const position: CodeGraphPosition = {
        x: column * 280,
        y: index * 86
      }
      node.position = position
    })
    if (group.length > 0) column += 1
  }
}

function buildLayers(nodes: CodeGraphNode[]): CodeGraphLayer[] {
  const titleByLayer: Record<CodeGraphLayerType, string> = {
    entry: '入口',
    ui: '界面',
    service: '服务',
    data: '数据',
    config: '配置',
    test: '测试',
    script: '脚本',
    document: '文档',
    resource: '资源',
    unknown: '其他'
  }
  const layers: CodeGraphLayer[] = []
  for (const layerId of Object.keys(titleByLayer) as CodeGraphLayerType[]) {
    const layerNodes = nodes
      .filter((node) => node.type !== 'project' && (node.layer || 'unknown') === layerId)
      .sort((left, right) => (right.importance || 0) - (left.importance || 0))
    if (layerNodes.length === 0) continue
    layers.push({
      id: layerId,
      title: titleByLayer[layerId],
      description: `已归入「${titleByLayer[layerId]}」的代码地图节点：${layerNodes.length} 个。`,
      nodeIds: layerNodes.map((node) => node.id)
    })
  }
  return layers
}

function buildTour(nodes: CodeGraphNode[], layers: CodeGraphLayer[]): CodeGraphTourStep[] {
  const importantByLayer = (layer: CodeGraphLayerType, limit: number) =>
    nodes
      .filter((node) => node.layer === layer && ['file', 'test', 'config', 'document'].includes(node.type))
      .sort((left, right) => (right.importance || 0) - (left.importance || 0))
      .slice(0, limit)
      .map((node) => node.id)

  const steps: CodeGraphTourStep[] = []
  const entryIds = importantByLayer('entry', 6)
  if (entryIds.length > 0) {
    steps.push({
      id: 'tour-entry',
      title: '先看入口文件',
      reason: '这些文件更像运行入口或包入口。',
      nodeIds: entryIds,
      order: 1
    })
  }
  const configIds = importantByLayer('config', 6)
  if (configIds.length > 0) {
    steps.push({
      id: 'tour-config',
      title: '检查配置',
      reason: '配置文件说明这个工作区如何构建、运行和测试。',
      nodeIds: configIds,
      order: 2
    })
  }
  const serviceIds = importantByLayer('service', 8)
  if (serviceIds.length > 0) {
    steps.push({
      id: 'tour-service',
      title: '阅读核心服务',
      reason: '服务和 API 文件通常承载主要产品行为。',
      nodeIds: serviceIds,
      order: 3
    })
  }
  const uiIds = importantByLayer('ui', 8)
  if (uiIds.length > 0) {
    steps.push({
      id: 'tour-ui',
      title: '追踪用户流程',
      reason: '界面和页面文件能说明用户如何与代码交互。',
      nodeIds: uiIds,
      order: 4
    })
  }
  const testIds = importantByLayer('test', 8)
  if (testIds.length > 0) {
    steps.push({
      id: 'tour-tests',
      title: '通过测试验证',
      reason: '测试展示预期行为，也能提示更安全的修改点。',
      nodeIds: testIds,
      order: 5
    })
  }

  if (steps.length === 0) {
    const fallbackIds = layers.flatMap((layer) => layer.nodeIds.slice(0, 3)).slice(0, 8)
    if (fallbackIds.length > 0) {
      steps.push({
        id: 'tour-overview',
        title: '项目概览',
        reason: '代码地图中信号最强、最值得先看的文件。',
        nodeIds: fallbackIds,
        order: 1
      })
    }
  }
  return steps
}

function buildSummary(params: {
  projectName: string
  workspaceRoot: string
  generatedAt: string
  nodes: CodeGraphNode[]
  edges: CodeGraphEdge[]
}): CodeGraphSummary {
  const nodes = params.nodes
  const fileNodes = nodes.filter((node) => ['file', 'test', 'config', 'document', 'resource'].includes(node.type))
  const entryNodeIds = nodes
    .filter((node) => node.layer === 'entry')
    .sort((left, right) => (right.importance || 0) - (left.importance || 0))
    .map((node) => node.id)
    .slice(0, 12)
  const keyNodeIds = nodes
    .filter((node) => node.type !== 'project')
    .sort((left, right) => (right.importance || 0) - (left.importance || 0))
    .map((node) => node.id)
    .slice(0, 24)
  return {
    projectName: params.projectName,
    rootPath: normalizeAbsolutePath(params.workspaceRoot),
    nodeCount: nodes.length,
    edgeCount: params.edges.length,
    fileCount: fileNodes.length,
    functionCount: nodes.filter((node) => node.type === 'function').length,
    classCount: nodes.filter((node) => node.type === 'class').length,
    testCount: nodes.filter((node) => node.type === 'test').length,
    configCount: nodes.filter((node) => node.type === 'config' && !node.parentId).length,
    documentCount: nodes.filter((node) => node.type === 'document').length,
    entryNodeIds,
    keyNodeIds,
    tags: collectTopTags(nodes),
    generatedAt: params.generatedAt
  }
}

function collectTopTags(nodes: CodeGraphNode[]): string[] {
  const counts = new Map<string, number>()
  for (const node of nodes) {
    for (const tag of node.tags || []) {
      counts.set(tag, (counts.get(tag) || 0) + 1)
    }
  }
  return Array.from(counts.entries())
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, 24)
    .map(([tag]) => tag)
}

function buildSuggestedCommands(graph: CodeGraph, suggestedTests: string[]): string[] {
  const paths = new Set(graph.nodes.map((node) => (node.path || '').toLowerCase()))
  const commands: string[] = []
  if (paths.has('package.json')) {
    commands.push('pnpm test', 'pnpm typecheck')
  }
  if (paths.has('pyproject.toml') || paths.has('requirements.txt')) {
    commands.push('pytest')
  }
  if (paths.has('cargo.toml')) {
    commands.push('cargo test')
  }
  if (paths.has('go.mod')) {
    commands.push('go test ./...')
  }
  if (suggestedTests.length > 0 && commands.length === 0) {
    commands.push(`Run focused tests for ${suggestedTests.slice(0, 3).join(', ')}`)
  }
  return commands.slice(0, 6)
}

function createEmptySemanticPreserveStats(): CodeGraphSemanticPreserveStats {
  return {
    preservedNodeCount: 0,
    staleNodeCount: 0,
    droppedNodeCount: 0,
    preservedLayerCount: 0,
    preservedTourStepCount: 0,
    archivedNodeCount: 0
  }
}

function hasPreservableNodeSemantics(node: CodeGraphNode): boolean {
  const metadata = node.metadata || {}
  return Boolean(
    node.description ||
      (node.summary && !isDeterministicFallbackSummary(node)) ||
      metadata.semanticPreserved ||
      metadata.semanticStale ||
      metadata.semanticSource
  )
}

function isDeterministicFallbackSummary(node: CodeGraphNode): boolean {
  const summary = String(node.summary || '').trim()
  if (!summary) return true
  if (node.path && summary === summarizeFile(node.path, node.type, [], [])) return true
  if (node.path && node.symbolName && summary === `${node.type} ${node.symbolName} in ${node.path}`) return true
  if (node.path && node.name && summary === `${node.type} ${node.name} in ${node.path}`) return true
  return false
}

function mergeSemanticTags(nextTags: string[] | undefined, previousTags: string[] | undefined): string[] | undefined {
  const tags = Array.from(
    new Set([...(previousTags || []), ...(nextTags || [])].map((tag) => tag.trim()).filter(Boolean))
  )
  return tags.length > 0 ? tags.slice(0, 32) : undefined
}

function mergeSemanticLayers(
  nextLayers: CodeGraphLayer[],
  previousLayers: CodeGraphLayer[],
  validNodeIds: Set<string>,
  stats: CodeGraphSemanticPreserveStats
): CodeGraphLayer[] {
  const nextLayerById = new Map(nextLayers.map((layer) => [String(layer.id), layer]))
  const merged = new Map<string, CodeGraphLayer>()

  for (const layer of nextLayers) {
    const previousLayer = previousLayers.find((candidate) => String(candidate.id) === String(layer.id))
    const description = previousLayer?.description || layer.description
    if (previousLayer?.description) stats.preservedLayerCount += 1
    merged.set(String(layer.id), {
      ...layer,
      description,
      nodeIds: Array.from(new Set(layer.nodeIds.filter((nodeId) => validNodeIds.has(nodeId))))
    })
  }

  for (const previousLayer of previousLayers) {
    const key = String(previousLayer.id)
    if (nextLayerById.has(key)) continue
    const nodeIds = Array.from(new Set((previousLayer.nodeIds || []).filter((nodeId) => validNodeIds.has(nodeId))))
    if (nodeIds.length === 0) continue
    stats.preservedLayerCount += 1
    merged.set(key, {
      ...previousLayer,
      nodeIds
    })
  }

  return Array.from(merged.values())
}

function mergeSemanticTour(
  nextTour: CodeGraphTourStep[],
  previousTour: CodeGraphTourStep[],
  validNodeIds: Set<string>,
  stats: CodeGraphSemanticPreserveStats
): CodeGraphTourStep[] {
  const nextTourById = new Map(nextTour.map((step) => [String(step.id), step]))
  const merged = new Map<string, CodeGraphTourStep>()

  for (const step of nextTour) {
    const previousStep = previousTour.find((candidate) => String(candidate.id) === String(step.id))
    if (previousStep?.reason || previousStep?.title) {
      stats.preservedTourStepCount += 1
      merged.set(String(step.id), {
        ...step,
        title: previousStep.title || step.title,
        reason: previousStep.reason || step.reason,
        nodeIds: Array.from(
          new Set((previousStep.nodeIds || step.nodeIds).filter((nodeId) => validNodeIds.has(nodeId)))
        )
      })
      continue
    }
    merged.set(String(step.id), {
      ...step,
      nodeIds: Array.from(new Set(step.nodeIds.filter((nodeId) => validNodeIds.has(nodeId))))
    })
  }

  for (const previousStep of previousTour) {
    const key = String(previousStep.id)
    if (nextTourById.has(key)) continue
    const nodeIds = Array.from(new Set((previousStep.nodeIds || []).filter((nodeId) => validNodeIds.has(nodeId))))
    if (nodeIds.length === 0) continue
    stats.preservedTourStepCount += 1
    merged.set(key, {
      ...previousStep,
      nodeIds
    })
  }

  return Array.from(merged.values()).sort(
    (left, right) => left.order - right.order || left.title.localeCompare(right.title)
  )
}

function mergeLayers(currentLayers: CodeGraphLayer[], patches: CodeGraphLayer[]): CodeGraphLayer[] {
  const byId = new Map(currentLayers.map((layer) => [String(layer.id), { ...layer, nodeIds: [...layer.nodeIds] }]))
  for (const patch of patches) {
    if (!patch.id) continue
    byId.set(String(patch.id), {
      id: patch.id,
      title: sanitizeRequiredText(patch.title, 120) || String(patch.id),
      description: sanitizeSemanticText(patch.description, 600),
      nodeIds: patch.nodeIds || []
    })
  }
  return Array.from(byId.values())
}

function mergeTour(currentTour: CodeGraphTourStep[], patches: CodeGraphTourStep[]): CodeGraphTourStep[] {
  const byId = new Map(currentTour.map((step) => [String(step.id), { ...step, nodeIds: [...step.nodeIds] }]))
  for (const patch of patches) {
    byId.set(String(patch.id), patch)
  }
  return Array.from(byId.values()).sort(
    (left, right) => left.order - right.order || left.title.localeCompare(right.title)
  )
}

function normalizeSemanticReferenceValues(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => String(item || '').trim()).filter(Boolean)
}

function resolveSemanticNodeReferenceList(
  references: unknown,
  resolveNodeReference: (value: unknown) => string | null,
  limit: number
): string[] {
  const resolved: string[] = []
  const seen = new Set<string>()
  for (const reference of normalizeSemanticReferenceValues(references)) {
    const nodeId = resolveNodeReference(reference)
    if (!nodeId || seen.has(nodeId)) continue
    seen.add(nodeId)
    resolved.push(nodeId)
    if (resolved.length >= limit) break
  }
  return resolved
}

function createSemanticNodeReferenceResolver(
  nodes: CodeGraphNode[],
  graphNodeIds: Set<string>
): (value: unknown) => string | null {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const lowerIdToId = new Map<string, string>()
  const pathToNodes = new Map<string, CodeGraphNode[]>()
  const baseNameToNodes = new Map<string, CodeGraphNode[]>()
  const symbolNameToNodes = new Map<string, CodeGraphNode[]>()
  const nameToNodes = new Map<string, CodeGraphNode[]>()

  for (const node of nodes) {
    lowerIdToId.set(node.id.toLowerCase(), node.id)
    if (node.path) {
      pushSemanticNodeLookup(pathToNodes, normalizeGraphPath(node.path).toLowerCase(), node)
      pushSemanticNodeLookup(baseNameToNodes, getBaseName(node.path).toLowerCase(), node)
    }
    if (node.symbolName) {
      pushSemanticNodeLookup(symbolNameToNodes, node.symbolName.toLowerCase(), node)
    }
    if (node.name) {
      pushSemanticNodeLookup(nameToNodes, node.name.toLowerCase(), node)
    }
  }

  return (value: unknown): string | null => {
    const raw = String(value || '').trim()
    if (!raw) return null
    if (graphNodeIds.has(raw)) return raw
    const lowerIdMatch = lowerIdToId.get(raw.toLowerCase())
    if (lowerIdMatch) return lowerIdMatch

    const normalizedReference = normalizeSemanticNodeReference(raw)
    if (!normalizedReference) return null
    if (graphNodeIds.has(normalizedReference)) return normalizedReference
    const normalizedLowerIdMatch = lowerIdToId.get(normalizedReference.toLowerCase())
    if (normalizedLowerIdMatch) return normalizedLowerIdMatch

    const parsed = parseSemanticNodeReference(normalizedReference)
    const candidates = new Map<string, number>()
    const addCandidates = (items: CodeGraphNode[] | undefined, score: number) => {
      for (const node of items || []) {
        candidates.set(
          node.id,
          Math.max(candidates.get(node.id) || 0, score + scoreSemanticNodePreference(node, parsed))
        )
      }
    }

    addCandidates(pathToNodes.get(parsed.path.toLowerCase()), parsed.symbol ? 120 : 115)
    addCandidates(pathToNodes.get(parsed.pathWithoutLine.toLowerCase()), parsed.symbol ? 118 : 112)
    addCandidates(baseNameToNodes.get(parsed.baseName.toLowerCase()), parsed.symbol ? 76 : 92)
    addCandidates(nameToNodes.get(parsed.path.toLowerCase()), 82)
    addCandidates(nameToNodes.get(parsed.baseName.toLowerCase()), 72)

    if (parsed.symbol) {
      addCandidates(symbolNameToNodes.get(parsed.symbol.toLowerCase()), parsed.path ? 104 : 116)
      addCandidates(nameToNodes.get(parsed.symbol.toLowerCase()), parsed.path ? 92 : 100)
      for (const node of nodes) {
        if (!node.path) continue
        const nodePath = normalizeGraphPath(node.path).toLowerCase()
        if (
          nodePath === parsed.path.toLowerCase() ||
          nodePath === parsed.pathWithoutLine.toLowerCase() ||
          getBaseName(nodePath).toLowerCase() === parsed.baseName.toLowerCase()
        ) {
          const symbolText = String(node.symbolName || node.name || '').toLowerCase()
          if (symbolText === parsed.symbol.toLowerCase()) {
            candidates.set(
              node.id,
              Math.max(candidates.get(node.id) || 0, 150 + scoreSemanticNodePreference(node, parsed))
            )
          }
        }
      }
    } else {
      addCandidates(symbolNameToNodes.get(parsed.path.toLowerCase()), 88)
      addCandidates(symbolNameToNodes.get(parsed.baseName.toLowerCase()), 70)
    }

    if (parsed.path.length >= 2) {
      const normalizedQuery = normalizeSearchText(parsed.path)
      for (const node of nodes) {
        const fields = [node.path || '', node.name || '', node.symbolName || '', node.id || '']
        const score = Math.max(...fields.map((field) => scoreTextMatch(normalizeSearchText(field), normalizedQuery)))
        if (score <= 0) continue
        candidates.set(
          node.id,
          Math.max(candidates.get(node.id) || 0, score + scoreSemanticNodePreference(node, parsed))
        )
      }
    }

    return (
      Array.from(candidates.entries())
        .sort(([leftId, leftScore], [rightId, rightScore]) => {
          if (rightScore !== leftScore) return rightScore - leftScore
          const left = byId.get(leftId)
          const right = byId.get(rightId)
          return (
            semanticNodeTypeRank(right) - semanticNodeTypeRank(left) ||
            (right?.importance || 0) - (left?.importance || 0) ||
            leftId.localeCompare(rightId)
          )
        })
        .map(([nodeId]) => nodeId)[0] || null
    )
  }
}

function pushSemanticNodeLookup(map: Map<string, CodeGraphNode[]>, key: string, node: CodeGraphNode) {
  if (!key) return
  const list = map.get(key) || []
  list.push(node)
  map.set(key, list)
}

function normalizeSemanticNodeReference(value: string): string {
  return normalizeGraphPath(
    value
      .replace(/^['"`]+|['"`]+$/g, '')
      .replace(/^\.?\//, '')
      .replace(/:\d+(?::\d+)?$/, '')
      .replace(/#L\d+(?:-L?\d+)?$/i, '')
      .replace(/\s+\(line\s+\d+\)$/i, '')
  )
}

function parseSemanticNodeReference(value: string): {
  path: string
  pathWithoutLine: string
  baseName: string
  symbol?: string
  looksLikeFile: boolean
} {
  const normalized = normalizeSemanticNodeReference(value)
  const typedNodeMatch = /^(?:file|module|function|class|config|document|test|resource):(.+)$/i.exec(normalized)
  const referenceBody = typedNodeMatch?.[1] || normalized
  const hashSymbolMatch = /^(.+?)(?:#|@|::|:)([A-Za-z_$][\w$]*)(?:@\d+)?$/i.exec(referenceBody)
  const dottedSymbolMatch = /^(.+\.[A-Za-z0-9]+)\.([A-Za-z_$][\w$]*)$/i.exec(referenceBody)
  const symbol = hashSymbolMatch?.[2] || dottedSymbolMatch?.[2]
  const path = hashSymbolMatch?.[1] || dottedSymbolMatch?.[1] || referenceBody
  const pathWithoutLine = path.replace(/@\d+$/, '').replace(/:\d+(?::\d+)?$/, '')
  const baseName = getBaseName(pathWithoutLine || path)
  return {
    path,
    pathWithoutLine,
    baseName,
    symbol,
    looksLikeFile: Boolean(getPathExtension(pathWithoutLine || path)) || path.includes('/')
  }
}

function scoreSemanticNodePreference(
  node: CodeGraphNode,
  reference: { looksLikeFile: boolean; symbol?: string; path: string; baseName: string }
): number {
  let score = 0
  const fileLikeTypes = new Set<CodeGraphNodeType>(['file', 'test', 'config', 'document', 'resource'])
  if (reference.looksLikeFile && fileLikeTypes.has(node.type)) score += 30
  if (!reference.looksLikeFile && ['function', 'class'].includes(node.type)) score += 22
  if (reference.symbol && ['function', 'class', 'config'].includes(node.type)) score += 28
  if (node.path && normalizeGraphPath(node.path).toLowerCase() === reference.path.toLowerCase()) score += 18
  if (node.path && getBaseName(node.path).toLowerCase() === reference.baseName.toLowerCase()) score += 10
  return score
}

function semanticNodeTypeRank(node?: CodeGraphNode): number {
  if (!node) return 0
  if (node.type === 'file') return 9
  if (node.type === 'config') return 8
  if (node.type === 'test') return 7
  if (node.type === 'document') return 6
  if (node.type === 'function') return 5
  if (node.type === 'class') return 4
  return 1
}

function sanitizeSemanticText(value: unknown, maxLength: number): string | undefined {
  if (value === undefined || value === null) return undefined
  return String(value).replace(/\s+/g, ' ').trim().slice(0, maxLength)
}

function sanitizeRequiredText(value: unknown, maxLength: number): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
}

function sanitizeSemanticTags(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return Array.from(
    new Set(
      value
        .map((tag) =>
          String(tag || '')
            .trim()
            .toLowerCase()
        )
        .filter((tag) => tag.length > 0 && tag.length <= 40)
    )
  ).slice(0, 24)
}

function scoreTextMatch(text: string, query: string): number {
  if (!text || !query) return 0
  if (text === query) return 100
  if (text.startsWith(query)) return 70
  if (text.includes(query)) return 48
  let cursor = 0
  let score = 0
  for (const char of query) {
    const index = text.indexOf(char, cursor)
    if (index < 0) return 0
    score += Math.max(1, 8 - (index - cursor))
    cursor = index + 1
  }
  return Math.min(score, 36)
}

function normalizeSearchText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function uniqueNodes(nodes: CodeGraphNode[]): CodeGraphNode[] {
  const seen = new Set<string>()
  const result: CodeGraphNode[] = []
  for (const node of nodes) {
    if (seen.has(node.id)) continue
    seen.add(node.id)
    result.push(node)
  }
  return result
}

function splitLines(content: string): string[] {
  return String(content || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
}

function countLines(content: string): number {
  return splitLines(content).length
}

function dedupeSymbols(symbols: ExtractedSymbol[]): ExtractedSymbol[] {
  const seen = new Set<string>()
  const result: ExtractedSymbol[] = []
  for (const symbol of symbols) {
    const key = `${symbol.type}:${symbol.name}:${symbol.startLine}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(symbol)
  }
  return result
}

function findLineOfText(content: string, text: string): number {
  const index = content.indexOf(text)
  return index >= 0 ? findLineNumberFromIndex(content, index) : 1
}

function findLineNumberFromIndex(content: string, index: number): number {
  return String(content || '')
    .slice(0, index)
    .split(/\r\n|\n|\r/).length
}
