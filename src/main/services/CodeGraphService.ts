import fs from 'node:fs/promises'
import path from 'node:path'

import {
  applySemanticPatches,
  buildCodeGraph,
  type CodeGraphInputFile,
  computeGraphImpact,
  createFingerprints,
  isCodeFilePath,
  isIgnoredPath,
  isSupportedTextPath,
  mergeCodeGraphWithPreviousSemantics,
  normalizeAbsolutePath,
  normalizeGraphPath,
  searchCodeGraph
} from '@easyidea/code-intelligence'
import { loggerService } from '@logger'
import type {
  CodeGraph,
  CodeGraphAnalyzeRequest,
  CodeGraphAnalyzeResult,
  CodeGraphApplySemanticsRequest,
  CodeGraphApplySemanticsResult,
  CodeGraphDeleteRequest,
  CodeGraphFingerprint,
  CodeGraphGetGraphRequest,
  CodeGraphGetNodeRequest,
  CodeGraphImpactRequest,
  CodeGraphImpactResult,
  CodeGraphPatchFileEntry,
  CodeGraphPatchFilesRequest,
  CodeGraphPatchResult,
  CodeGraphSearchRequest,
  CodeGraphSearchResult,
  CodeGraphStatus,
  CodeGraphStatusRequest,
  CodeGraphViewModel,
  CodeGraphWorkspaceRequest
} from '@shared/codeGraph'
import { CODE_GRAPH_NO_CODE_FILES_MESSAGE } from '@shared/codeGraphFileRules'

const logger = loggerService.withContext('CodeGraphService')

const GRAPH_DIR = path.join('.easyidea', 'code-graph')
const GRAPH_FILE = 'knowledge-graph.json'
const FINGERPRINTS_FILE = 'fingerprints.json'
const META_FILE = 'meta.json'
const DIFF_OVERLAY_FILE = 'diff-overlay.json'
const MAX_ANALYZE_FILES = 5000
const MAX_FILE_BYTES = 512 * 1024
const PATCH_FALLBACK_FILE_LIMIT = 80

interface CodeGraphPaths {
  graphDir: string
  graphFile: string
  fingerprintsFile: string
  metaFile: string
  diffOverlayFile: string
}

interface DiffOverlay {
  updatedAt: string
  mutation?: string
  files: string[]
}

function normalizeErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function getRequestWorkspaceRoot(request: CodeGraphWorkspaceRequest): string {
  return normalizeAbsolutePath(request.workspaceRoot || '')
}

function unsupportedStatus(
  request: CodeGraphWorkspaceRequest,
  reason = 'remote workspace unsupported'
): CodeGraphStatus {
  return {
    status: 'unsupported',
    supported: false,
    exists: false,
    workspaceRoot: getRequestWorkspaceRoot(request),
    reason
  }
}

function createMissingStatus(request: CodeGraphWorkspaceRequest, graphDir?: string): CodeGraphStatus {
  return {
    status: 'missing',
    supported: true,
    exists: false,
    workspaceRoot: getRequestWorkspaceRoot(request),
    graphDir
  }
}

function createExistingStatus(workspaceRoot: string, paths: CodeGraphPaths, graph: CodeGraph): CodeGraphStatus {
  const hydrated = hydrateGraphPaths(graph, workspaceRoot)
  return {
    status: graph.meta.status === 'failed' ? 'failed' : graph.summary.stale ? 'stale' : 'ready',
    supported: true,
    exists: true,
    stale: Boolean(graph.summary.stale),
    error: graph.meta.error,
    workspaceRoot,
    graphDir: paths.graphDir,
    generatedAt: graph.meta.generatedAt,
    updatedAt: graph.meta.updatedAt,
    nodeCount: graph.nodes.length,
    edgeCount: graph.edges.length,
    fileCount: graph.meta.fileCount,
    summary: hydrated.summary
  }
}

function isRemoteRequest(request: CodeGraphWorkspaceRequest): boolean {
  return request.workspaceKind === 'remote'
}

function resolveGraphPaths(workspaceRoot: string): CodeGraphPaths {
  const graphDir = path.join(workspaceRoot, GRAPH_DIR)
  return {
    graphDir,
    graphFile: path.join(graphDir, GRAPH_FILE),
    fingerprintsFile: path.join(graphDir, FINGERPRINTS_FILE),
    metaFile: path.join(graphDir, META_FILE),
    diffOverlayFile: path.join(graphDir, DIFF_OVERLAY_FILE)
  }
}

function ensureWorkspaceRoot(request: CodeGraphWorkspaceRequest): string {
  const root = getRequestWorkspaceRoot(request)
  if (!root) {
    throw new Error('workspaceRoot is required')
  }
  return root
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath)
    return true
  } catch {
    return false
  }
}

async function readJsonFile<T>(filePath: string): Promise<T | null> {
  try {
    const text = await fs.readFile(filePath, 'utf8')
    return JSON.parse(text) as T
  } catch {
    return null
  }
}

async function writeJsonFile(filePath: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function toWorkspaceRelativePath(workspaceRoot: string, targetPath: string): string {
  const normalizedRoot = normalizeAbsolutePath(workspaceRoot)
  const normalizedTarget = normalizeAbsolutePath(targetPath)
  if (!normalizedTarget) return ''
  if (normalizedTarget.toLowerCase() === normalizedRoot.toLowerCase()) return ''
  const relative = path.relative(normalizedRoot, normalizedTarget)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    return normalizeGraphPath(targetPath)
  }
  return normalizeGraphPath(relative)
}

function toWorkspaceAbsolutePath(workspaceRoot: string, relativePath: string): string {
  return normalizeAbsolutePath(path.join(workspaceRoot, normalizeGraphPath(relativePath)))
}

function hydrateGraphPaths(graph: CodeGraph, workspaceRoot: string): CodeGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => ({
      ...node,
      absolutePath: node.path ? toWorkspaceAbsolutePath(workspaceRoot, node.path) : node.absolutePath
    })),
    summary: {
      ...graph.summary,
      rootPath: workspaceRoot
    },
    meta: {
      ...graph.meta,
      workspaceRoot
    }
  }
}

function dehydrateGraphPaths(graph: CodeGraph): CodeGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      const next = { ...node }
      delete next.absolutePath
      return next
    }),
    summary: {
      ...graph.summary,
      rootPath: undefined
    }
  }
}

async function collectWorkspaceFiles(workspaceRoot: string): Promise<CodeGraphInputFile[]> {
  const files: CodeGraphInputFile[] = []

  async function walk(currentDir: string): Promise<void> {
    if (files.length >= MAX_ANALYZE_FILES) {
      return
    }

    let entries: Array<{ name: string; isDirectory: () => boolean; isFile: () => boolean }>
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true })
    } catch (error) {
      logger.warn('Failed to read directory while building code graph', {
        currentDir,
        error: normalizeErrorMessage(error)
      })
      return
    }

    for (const entry of entries) {
      if (files.length >= MAX_ANALYZE_FILES) {
        break
      }
      const absolutePath = path.join(currentDir, entry.name)
      const relativePath = toWorkspaceRelativePath(workspaceRoot, absolutePath)
      if (!relativePath || isIgnoredPath(relativePath)) {
        continue
      }
      if (entry.isDirectory()) {
        await walk(absolutePath)
        continue
      }
      if (!entry.isFile() || !isSupportedTextPath(relativePath)) {
        continue
      }

      try {
        const stat = await fs.stat(absolutePath)
        if (stat.size > MAX_FILE_BYTES) {
          continue
        }
        const content = await fs.readFile(absolutePath, 'utf8')
        files.push({
          relativePath,
          absolutePath: normalizeAbsolutePath(absolutePath),
          content,
          size: stat.size,
          mtimeMs: stat.mtimeMs
        })
      } catch (error) {
        logger.warn('Failed to read file while building code graph', {
          relativePath,
          error: normalizeErrorMessage(error)
        })
      }
    }
  }

  await walk(workspaceRoot)
  return files
}

function normalizePatchEntries(workspaceRoot: string, request: CodeGraphPatchFilesRequest): CodeGraphPatchFileEntry[] {
  return (request.files || [])
    .map((entry) =>
      typeof entry === 'string'
        ? { path: entry, mutation: request.mutation }
        : { ...entry, mutation: entry.mutation || request.mutation }
    )
    .map((entry) => ({
      ...entry,
      path: path.isAbsolute(entry.path)
        ? toWorkspaceRelativePath(workspaceRoot, entry.path)
        : normalizeGraphPath(entry.path),
      previousPath: entry.previousPath
        ? path.isAbsolute(entry.previousPath)
          ? toWorkspaceRelativePath(workspaceRoot, entry.previousPath)
          : normalizeGraphPath(entry.previousPath)
        : undefined
    }))
    .filter((entry) => Boolean(entry.path))
}

function extractChangedFilesFromDiff(diffText?: string): string[] {
  if (!diffText) return []
  const files = new Set<string>()
  for (const line of diffText.replace(/\r\n/g, '\n').split('\n')) {
    const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line)
    if (match?.[2]) {
      files.add(normalizeGraphPath(match[2]))
      continue
    }
    const fileMatch = /^\+\+\+ b\/(.+)$/.exec(line)
    if (fileMatch?.[1] && fileMatch[1] !== '/dev/null') {
      files.add(normalizeGraphPath(fileMatch[1]))
    }
  }
  return Array.from(files)
}

class CodeGraphService {
  private analyzingWorkspaces = new Set<string>()

  async status(request: CodeGraphStatusRequest): Promise<CodeGraphStatus> {
    if (isRemoteRequest(request)) {
      return unsupportedStatus(request, '远端工作区暂不支持完整代码地图，可下载到本地或继续使用文件树摘要。')
    }

    const workspaceRoot = ensureWorkspaceRoot(request)
    const paths = resolveGraphPaths(workspaceRoot)
    const analyzing = this.analyzingWorkspaces.has(workspaceRoot)
    if (analyzing) {
      return {
        status: 'analyzing',
        supported: true,
        exists: await pathExists(paths.graphFile),
        analyzing: true,
        workspaceRoot,
        graphDir: paths.graphDir
      }
    }

    const graph = await readJsonFile<CodeGraph>(paths.graphFile)
    if (!graph) {
      return createMissingStatus(request, paths.graphDir)
    }

    return createExistingStatus(workspaceRoot, paths, graph)
  }

  async analyze(request: CodeGraphAnalyzeRequest): Promise<CodeGraphAnalyzeResult> {
    const startedAt = Date.now()
    if (isRemoteRequest(request)) {
      return {
        success: false,
        status: unsupportedStatus(request, '远端工作区暂不支持完整代码地图，可下载到本地或继续使用文件树摘要。'),
        error: 'remote workspace unsupported'
      }
    }

    const workspaceRoot = ensureWorkspaceRoot(request)
    const paths = resolveGraphPaths(workspaceRoot)
    this.analyzingWorkspaces.add(workspaceRoot)

    try {
      const previousGraph = request.preserveSemantics === false ? null : await readJsonFile<CodeGraph>(paths.graphFile)
      const files = await collectWorkspaceFiles(workspaceRoot)
      if (!files.some((file) => isCodeFilePath(file.relativePath))) {
        const existingGraph =
          previousGraph || (request.preserveSemantics === false ? await readJsonFile<CodeGraph>(paths.graphFile) : null)
        return {
          success: false,
          status: existingGraph
            ? createExistingStatus(workspaceRoot, paths, existingGraph)
            : createMissingStatus(request, paths.graphDir),
          error: CODE_GRAPH_NO_CODE_FILES_MESSAGE,
          durationMs: Date.now() - startedAt
        }
      }
      const builtGraph = buildCodeGraph(files, {
        projectId: request.projectId,
        projectName: path.basename(workspaceRoot),
        workspaceRoot
      })
      const merged = mergeCodeGraphWithPreviousSemantics(previousGraph, builtGraph, {
        updatedAt: new Date().toISOString()
      })
      const graph = merged.graph
      const fingerprints = createFingerprints(files, graph)
      await writeJsonFile(paths.graphFile, dehydrateGraphPaths(graph))
      await writeJsonFile(paths.fingerprintsFile, fingerprints)
      await writeJsonFile(paths.metaFile, graph.meta)

      const status = await this.status(request)
      return {
        success: true,
        status,
        graph: {
          graph: hydrateGraphPaths(graph, workspaceRoot),
          status
        },
        semanticPreserve: merged.stats,
        durationMs: Date.now() - startedAt
      }
    } catch (error) {
      const message = normalizeErrorMessage(error)
      logger.error('Failed to analyze code graph', error as Error, { workspaceRoot })
      await fs.mkdir(paths.graphDir, { recursive: true }).catch(() => undefined)
      await writeJsonFile(paths.metaFile, {
        version: 1,
        projectId: request.projectId,
        workspaceRoot,
        generatedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        analyzer: 'easyidea-code-intelligence/deterministic',
        status: 'failed',
        error: message,
        fileCount: 0
      }).catch(() => undefined)
      return {
        success: false,
        status: {
          status: 'failed',
          supported: true,
          exists: false,
          workspaceRoot,
          graphDir: paths.graphDir,
          error: message
        },
        error: message,
        durationMs: Date.now() - startedAt
      }
    } finally {
      this.analyzingWorkspaces.delete(workspaceRoot)
    }
  }

  async getGraph(request: CodeGraphGetGraphRequest): Promise<CodeGraphViewModel> {
    if (isRemoteRequest(request)) {
      const status = unsupportedStatus(request, '远端工作区暂不支持完整代码地图，可下载到本地或继续使用文件树摘要。')
      throw new Error(status.reason)
    }
    const workspaceRoot = ensureWorkspaceRoot(request)
    const paths = resolveGraphPaths(workspaceRoot)
    const graph = await readJsonFile<CodeGraph>(paths.graphFile)
    if (!graph) {
      const status = createMissingStatus(request, paths.graphDir)
      return {
        status,
        graph: {
          version: 1,
          meta: {
            version: 1,
            projectId: request.projectId,
            workspaceRoot,
            generatedAt: '',
            updatedAt: '',
            analyzer: 'easyidea-code-intelligence/deterministic',
            status: 'missing',
            fileCount: 0
          },
          summary: {
            projectName: path.basename(workspaceRoot),
            rootPath: workspaceRoot,
            nodeCount: 0,
            edgeCount: 0,
            fileCount: 0,
            functionCount: 0,
            classCount: 0,
            testCount: 0,
            configCount: 0,
            documentCount: 0,
            entryNodeIds: [],
            keyNodeIds: [],
            tags: [],
            generatedAt: ''
          },
          nodes: [],
          edges: [],
          layers: [],
          tour: []
        }
      }
    }

    const maxNodes = request.maxNodes ? Math.max(1, request.maxNodes) : undefined
    const maxEdges = request.maxEdges ? Math.max(1, request.maxEdges) : undefined
    const hydrated = hydrateGraphPaths(graph, workspaceRoot)
    let clippedNodes = maxNodes ? hydrated.nodes.slice(0, maxNodes) : hydrated.nodes

    // 截断保护：ensureFilePaths 指定的文件节点（及其符号子节点）必须出现在结果里，
    // 否则"代码地图定位当前文件"会因目标节点被截掉而毫无反应
    const ensurePaths = (request.ensureFilePaths || [])
      .map((value) =>
        String(value || '')
          .replace(/\\/g, '/')
          .toLowerCase()
      )
      .filter(Boolean)
    if (maxNodes && ensurePaths.length > 0 && clippedNodes.length < hydrated.nodes.length) {
      const included = new Set(clippedNodes.map((node) => node.id))
      const matchesEnsure = (node: (typeof hydrated.nodes)[number]) => {
        const candidates = [node.absolutePath, node.path]
          .map((value) =>
            String(value || '')
              .replace(/\\/g, '/')
              .toLowerCase()
          )
          .filter(Boolean)
        return candidates.some((candidate) =>
          ensurePaths.some(
            (wanted) => wanted === candidate || wanted.endsWith(`/${candidate}`) || candidate.endsWith(`/${wanted}`)
          )
        )
      }
      const extras = hydrated.nodes.filter((node) => !included.has(node.id) && matchesEnsure(node)).slice(0, 60)
      if (extras.length > 0) {
        clippedNodes = [...clippedNodes, ...extras]
      }
    }

    const clippedNodeIds = new Set(clippedNodes.map((node) => node.id))
    const clippedEdges = maxEdges ? hydrated.edges.slice(0, maxEdges) : hydrated.edges
    const clipped: CodeGraph = {
      ...hydrated,
      nodes: clippedNodes,
      edges:
        ensurePaths.length > 0
          ? // 把补进来的节点与已含节点之间的边一并带上（含 contains），保证容器/连线完整
            Array.from(
              new Set([
                ...clippedEdges,
                ...hydrated.edges.filter((edge) => clippedNodeIds.has(edge.source) && clippedNodeIds.has(edge.target))
              ])
            ).slice(0, (maxEdges || clippedEdges.length) + 200)
          : clippedEdges
    }
    return {
      graph: clipped,
      status: await this.status(request)
    }
  }

  async search(request: CodeGraphSearchRequest): Promise<CodeGraphSearchResult> {
    const status = await this.status(request)
    if (!status.supported || !status.exists) {
      return {
        success: false,
        query: request.query,
        hits: [],
        status,
        error: status.reason || status.error || 'code graph missing'
      }
    }
    const view = await this.getGraph(request)
    return {
      success: true,
      query: request.query,
      hits: searchCodeGraph(view.graph, request.query, {
        nodeTypes: request.nodeTypes,
        limit: request.limit
      }),
      status: view.status
    }
  }

  async getNode(request: CodeGraphGetNodeRequest) {
    const view = await this.getGraph(request)
    const node = view.graph.nodes.find((item) => item.id === request.nodeId)
    if (!node) {
      return { success: false, status: view.status, error: 'node not found' }
    }
    const incomingEdges = view.graph.edges.filter((edge) => edge.target === node.id)
    const outgoingEdges = view.graph.edges.filter((edge) => edge.source === node.id)
    const relatedIds = new Set([
      ...incomingEdges.map((edge) => edge.source),
      ...outgoingEdges.map((edge) => edge.target)
    ])
    const relatedNodes = request.includeNeighbors
      ? view.graph.nodes.filter((candidate) => relatedIds.has(candidate.id)).slice(0, 80)
      : []
    return {
      success: true,
      node,
      incomingEdges,
      outgoingEdges,
      relatedNodes,
      status: view.status
    }
  }

  async impact(request: CodeGraphImpactRequest): Promise<CodeGraphImpactResult> {
    const status = await this.status(request)
    if (!status.supported || !status.exists) {
      return {
        success: false,
        status,
        changedFiles: [],
        changedNodeIds: [],
        impactedNodes: [],
        suggestedFiles: [],
        suggestedCommands: [],
        suggestedTests: [],
        summary: status.reason || status.error || 'code graph missing',
        source: 'none',
        error: status.reason || status.error || 'code graph missing'
      }
    }
    const view = await this.getGraph(request)
    const workspaceRoot = ensureWorkspaceRoot(request)
    const overlay = await readJsonFile<DiffOverlay>(resolveGraphPaths(workspaceRoot).diffOverlayFile)
    const changedFiles = Array.from(
      new Set([
        ...(request.changedFiles || []).map((item) =>
          path.isAbsolute(item) ? toWorkspaceRelativePath(workspaceRoot, item) : normalizeGraphPath(item)
        ),
        ...extractChangedFilesFromDiff(request.diffText),
        ...(!request.changedFiles?.length && !request.diffText ? overlay?.files || [] : [])
      ])
    ).filter(Boolean)
    const source =
      request.changedFiles?.length || request.diffText
        ? request.diffText
          ? 'git'
          : 'manual'
        : overlay?.files?.length
          ? 'patch-history'
          : 'none'
    const result = computeGraphImpact(view.graph, changedFiles, {
      maxDepth: request.maxDepth,
      source
    })
    return {
      success: true,
      status: view.status,
      ...result
    }
  }

  async patchFiles(request: CodeGraphPatchFilesRequest): Promise<CodeGraphPatchResult> {
    const status = await this.status(request)
    if (!status.supported) {
      return {
        success: false,
        status,
        graphUpdated: false,
        affectedNodes: [],
        patchedFiles: [],
        error: status.reason || 'unsupported'
      }
    }

    if (!status.exists) {
      return {
        success: true,
        status,
        graphUpdated: false,
        affectedNodes: [],
        patchedFiles: [],
        error: 'code graph missing; full analyze is required first'
      }
    }

    const workspaceRoot = ensureWorkspaceRoot(request)
    const paths = resolveGraphPaths(workspaceRoot)
    const entries = normalizePatchEntries(workspaceRoot, request)
    const patchedFiles = Array.from(new Set(entries.map((entry) => entry.path).filter(Boolean)))
    if (patchedFiles.length === 0) {
      return { success: true, status, graphUpdated: false, affectedNodes: [], patchedFiles: [] }
    }

    if (patchedFiles.length > PATCH_FALLBACK_FILE_LIMIT) {
      const analyzeResult = await this.analyze({ ...request, reason: 'patch fallback: too many files' })
      return {
        success: analyzeResult.success,
        status: analyzeResult.status,
        graphUpdated: analyzeResult.success,
        affectedNodes: analyzeResult.graph?.graph.summary.keyNodeIds || [],
        patchedFiles,
        fallbackAnalyze: true,
        semanticPreserve: analyzeResult.semanticPreserve,
        error: analyzeResult.error
      }
    }

    try {
      const previousGraph = await readJsonFile<CodeGraph>(paths.graphFile)
      if (!previousGraph) {
        throw new Error('code graph missing')
      }
      const files = await collectWorkspaceFiles(workspaceRoot)
      const builtGraph = buildCodeGraph(files, {
        projectId: request.projectId,
        projectName: path.basename(workspaceRoot),
        workspaceRoot
      })
      const now = new Date().toISOString()
      const merged = mergeCodeGraphWithPreviousSemantics(previousGraph, builtGraph, {
        changedRelativePaths: patchedFiles,
        updatedAt: now
      })
      const graph = merged.graph
      graph.meta.generatedAt = previousGraph.meta.generatedAt || graph.meta.generatedAt
      graph.meta.updatedAt = now
      graph.meta.lastPatchFiles = patchedFiles
      graph.meta.lastMutation = request.mutation
      graph.meta.semanticPreserve = merged.stats
      const affectedNodes = graph.nodes
        .filter((node) => node.path && patchedFiles.includes(normalizeGraphPath(node.path)))
        .map((node) => node.id)
      const fingerprints = createFingerprints(files, graph)
      await writeJsonFile(paths.graphFile, dehydrateGraphPaths(graph))
      await writeJsonFile(paths.fingerprintsFile, fingerprints)
      await writeJsonFile(paths.metaFile, graph.meta)
      await writeJsonFile(paths.diffOverlayFile, {
        updatedAt: now,
        mutation: request.mutation,
        files: patchedFiles
      } satisfies DiffOverlay)
      return {
        success: true,
        status: await this.status(request),
        graphUpdated: true,
        affectedNodes,
        patchedFiles,
        semanticPreserve: merged.stats
      }
    } catch (error) {
      const message = normalizeErrorMessage(error)
      logger.warn('Code graph patch failed; falling back to full analyze', { workspaceRoot, error: message })
      const analyzeResult = await this.analyze({ ...request, reason: 'patch fallback: graph damaged' })
      return {
        success: analyzeResult.success,
        status: analyzeResult.status,
        graphUpdated: analyzeResult.success,
        affectedNodes: analyzeResult.graph?.graph.summary.keyNodeIds || [],
        patchedFiles,
        fallbackAnalyze: true,
        semanticPreserve: analyzeResult.semanticPreserve,
        error: analyzeResult.success ? undefined : message
      }
    }
  }

  async applySemantics(request: CodeGraphApplySemanticsRequest): Promise<CodeGraphApplySemanticsResult> {
    const status = await this.status(request)
    if (!status.supported || !status.exists) {
      return {
        success: false,
        status,
        updatedNodeIds: [],
        updatedLayerIds: [],
        updatedTourStepIds: [],
        error: status.reason || status.error || 'code graph missing'
      }
    }
    const workspaceRoot = ensureWorkspaceRoot(request)
    const paths = resolveGraphPaths(workspaceRoot)
    const graph = await readJsonFile<CodeGraph>(paths.graphFile)
    if (!graph) {
      return {
        success: false,
        status,
        updatedNodeIds: [],
        updatedLayerIds: [],
        updatedTourStepIds: [],
        error: 'code graph missing'
      }
    }
    const applied = applySemanticPatches(hydrateGraphPaths(graph, workspaceRoot), {
      nodes: request.nodes,
      layers: request.layers,
      tour: request.tour
    })
    await writeJsonFile(paths.graphFile, dehydrateGraphPaths(applied.graph))
    await writeJsonFile(paths.metaFile, applied.graph.meta)
    return {
      success: true,
      status: await this.status(request),
      updatedNodeIds: applied.updatedNodeIds,
      updatedLayerIds: applied.updatedLayerIds,
      updatedTourStepIds: applied.updatedTourStepIds,
      rejected: applied.rejected
    }
  }

  async delete(request: CodeGraphDeleteRequest): Promise<{ success: boolean }> {
    if (isRemoteRequest(request)) {
      return { success: false }
    }
    const workspaceRoot = ensureWorkspaceRoot(request)
    const paths = resolveGraphPaths(workspaceRoot)
    await fs.rm(paths.graphDir, { recursive: true, force: true })
    return { success: true }
  }

  async readFingerprints(request: CodeGraphWorkspaceRequest): Promise<CodeGraphFingerprint[]> {
    if (isRemoteRequest(request)) return []
    const workspaceRoot = ensureWorkspaceRoot(request)
    return (await readJsonFile<CodeGraphFingerprint[]>(resolveGraphPaths(workspaceRoot).fingerprintsFile)) || []
  }
}

export const codeGraphService = new CodeGraphService()
