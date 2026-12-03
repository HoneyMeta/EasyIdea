export type CodeGraphWorkspaceKind = 'local' | 'remote'

export type CodeGraphStatusValue = 'unsupported' | 'missing' | 'analyzing' | 'ready' | 'stale' | 'failed'

export type CodeGraphNodeType =
  | 'project'
  | 'file'
  | 'module'
  | 'function'
  | 'class'
  | 'config'
  | 'document'
  | 'test'
  | 'resource'

export type CodeGraphEdgeType =
  | 'contains'
  | 'imports'
  | 'exports'
  | 'calls'
  | 'depends_on'
  | 'configures'
  | 'tested_by'
  | 'related_to'

export type CodeGraphLayerType =
  | 'entry'
  | 'ui'
  | 'service'
  | 'data'
  | 'config'
  | 'test'
  | 'script'
  | 'document'
  | 'resource'
  | 'unknown'

export interface CodeGraphWorkspaceRequest {
  projectId: string
  projectDataPath: string
  workspaceRoot: string
  workspaceKind?: CodeGraphWorkspaceKind
}

export interface CodeGraphStatusRequest extends CodeGraphWorkspaceRequest {}

export interface CodeGraphAnalyzeRequest extends CodeGraphWorkspaceRequest {
  force?: boolean
  preserveSemantics?: boolean
  reason?: string
}

export interface CodeGraphGetGraphRequest extends CodeGraphWorkspaceRequest {
  includeDetails?: boolean
  maxNodes?: number
  maxEdges?: number
  /** 即使超出 maxNodes 截断，也必须包含这些文件（绝对或相对路径，后缀匹配）对应的 file 节点及其符号子节点 */
  ensureFilePaths?: string[]
}

export interface CodeGraphSearchRequest extends CodeGraphWorkspaceRequest {
  query: string
  nodeTypes?: CodeGraphNodeType[]
  limit?: number
}

export interface CodeGraphGetNodeRequest extends CodeGraphWorkspaceRequest {
  nodeId: string
  includeNeighbors?: boolean
}

export interface CodeGraphImpactRequest extends CodeGraphWorkspaceRequest {
  changedFiles?: string[]
  diffText?: string
  maxDepth?: number
  includeGitStatus?: boolean
}

export type CodeGraphPatchMutation = 'create' | 'edit' | 'delete' | 'rename' | 'save' | 'upload' | 'paste'

export interface CodeGraphPatchFileEntry {
  path: string
  previousPath?: string
  mutation?: CodeGraphPatchMutation
}

export interface CodeGraphPatchFilesRequest extends CodeGraphWorkspaceRequest {
  files: Array<string | CodeGraphPatchFileEntry>
  mutation?: CodeGraphPatchMutation
}

export interface CodeGraphSemanticNodePatch {
  nodeId: string
  summary?: string
  description?: string
  tags?: string[]
  layer?: CodeGraphLayerType
  importance?: number
}

export interface CodeGraphSemanticTourStepPatch {
  id?: string
  title: string
  nodeIds: string[]
  reason?: string
  order?: number
}

export interface CodeGraphApplySemanticsRequest extends CodeGraphWorkspaceRequest {
  nodes?: CodeGraphSemanticNodePatch[]
  layers?: CodeGraphLayer[]
  tour?: CodeGraphSemanticTourStepPatch[]
  source?: 'opencode' | 'researchclaw' | 'manual'
}

export interface CodeGraphDeleteRequest extends CodeGraphWorkspaceRequest {}

export interface CodeGraphPosition {
  x: number
  y: number
}

export interface CodeGraphNode {
  id: string
  type: CodeGraphNodeType
  name: string
  path?: string
  absolutePath?: string
  language?: string
  summary?: string
  description?: string
  tags?: string[]
  layer?: CodeGraphLayerType
  startLine?: number
  endLine?: number
  symbolName?: string
  parentId?: string
  importance?: number
  stale?: boolean
  position?: CodeGraphPosition
  metadata?: Record<string, unknown>
}

export interface CodeGraphEdge {
  id: string
  source: string
  target: string
  type: CodeGraphEdgeType
  label?: string
  weight?: number
  metadata?: Record<string, unknown>
}

export interface CodeGraphLayer {
  id: CodeGraphLayerType | string
  title: string
  description?: string
  nodeIds: string[]
}

export interface CodeGraphTourStep {
  id: string
  title: string
  reason?: string
  nodeIds: string[]
  order: number
}

export interface CodeGraphSummary {
  projectName: string
  rootPath?: string
  nodeCount: number
  edgeCount: number
  fileCount: number
  functionCount: number
  classCount: number
  testCount: number
  configCount: number
  documentCount: number
  entryNodeIds: string[]
  keyNodeIds: string[]
  tags: string[]
  generatedAt: string
  stale?: boolean
}

export interface CodeGraphMeta {
  version: number
  projectId: string
  workspaceRoot: string
  generatedAt: string
  updatedAt: string
  analyzer: string
  status: CodeGraphStatusValue
  error?: string
  fileCount: number
  hash?: string
  lastPatchFiles?: string[]
  lastMutation?: CodeGraphPatchMutation
  semanticPreserve?: CodeGraphSemanticPreserveStats
}

export interface CodeGraph {
  version: number
  meta: CodeGraphMeta
  summary: CodeGraphSummary
  nodes: CodeGraphNode[]
  edges: CodeGraphEdge[]
  layers: CodeGraphLayer[]
  tour: CodeGraphTourStep[]
}

export interface CodeGraphFingerprint {
  path: string
  hash: string
  size: number
  mtimeMs: number
  language?: string
  nodeIds: string[]
}

export interface CodeGraphStatus {
  status: CodeGraphStatusValue
  supported: boolean
  exists: boolean
  stale?: boolean
  analyzing?: boolean
  error?: string
  workspaceRoot: string
  graphDir?: string
  generatedAt?: string
  updatedAt?: string
  nodeCount?: number
  edgeCount?: number
  fileCount?: number
  summary?: CodeGraphSummary
  reason?: string
}

export interface CodeGraphAnalyzeResult {
  success: boolean
  status: CodeGraphStatus
  graph?: CodeGraphViewModel
  semanticPreserve?: CodeGraphSemanticPreserveStats
  error?: string
  durationMs?: number
}

export interface CodeGraphViewModel {
  graph: CodeGraph
  status: CodeGraphStatus
}

export interface CodeGraphSearchHit {
  node: CodeGraphNode
  score: number
  matchedFields: string[]
}

export interface CodeGraphSearchResult {
  success: boolean
  query: string
  hits: CodeGraphSearchHit[]
  status: CodeGraphStatus
  error?: string
}

export interface CodeGraphNodeDetail {
  success: boolean
  node?: CodeGraphNode
  incomingEdges?: CodeGraphEdge[]
  outgoingEdges?: CodeGraphEdge[]
  relatedNodes?: CodeGraphNode[]
  status: CodeGraphStatus
  error?: string
}

export interface CodeGraphImpactNode {
  node: CodeGraphNode
  distance: number
  direction: 'changed' | 'upstream' | 'downstream' | 'related'
  viaEdgeIds: string[]
}

export interface CodeGraphImpactResult {
  success: boolean
  status: CodeGraphStatus
  changedFiles: string[]
  changedNodeIds: string[]
  impactedNodes: CodeGraphImpactNode[]
  suggestedFiles: CodeGraphNode[]
  suggestedCommands: string[]
  suggestedTests: string[]
  summary: string
  source: 'git' | 'patch-history' | 'manual' | 'none'
  error?: string
}

export interface CodeGraphPatchResult {
  success: boolean
  status: CodeGraphStatus
  graphUpdated: boolean
  affectedNodes: string[]
  patchedFiles: string[]
  semanticPreserve?: CodeGraphSemanticPreserveStats
  fallbackAnalyze?: boolean
  error?: string
}

export interface CodeGraphApplySemanticsResult {
  success: boolean
  status: CodeGraphStatus
  updatedNodeIds: string[]
  updatedLayerIds: string[]
  updatedTourStepIds: string[]
  rejected?: Array<{ index: number; reason: string }>
  error?: string
}

export interface CodeGraphSemanticPreserveStats {
  preservedNodeCount: number
  staleNodeCount: number
  droppedNodeCount: number
  preservedLayerCount: number
  preservedTourStepCount: number
  archivedNodeCount?: number
}

export const CODE_GRAPH_OPEN_CODE_ONLY_RULE =
  'OpenCode Only: MCP/工具/IPC/图谱服务只做确定性读取、解析、搜索、写入和状态管理；研究判断、总结、规划、写作、解释和语义增强必须在可见 OpenCode 会话中完成，OpenCode 自己的 Task/subtask 除外。'
