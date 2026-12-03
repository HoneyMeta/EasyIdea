import type { CodeGraphImpactResult, CodeGraphNode, CodeGraphViewModel } from '@shared/codeGraph'
import type {
  EdgeType,
  GraphEdge,
  GraphNode,
  KnowledgeGraph,
  Layer,
  NodeType,
  TourStep
} from '@understand-anything/core/types'

const NODE_TYPE_MAP: Record<CodeGraphNode['type'], NodeType | null> = {
  project: null,
  file: 'file',
  module: 'module',
  function: 'function',
  class: 'class',
  config: 'config',
  document: 'document',
  test: 'file',
  resource: 'resource'
}

const EDGE_TYPE_MAP: Record<string, EdgeType> = {
  contains: 'contains',
  imports: 'imports',
  exports: 'exports',
  calls: 'calls',
  depends_on: 'depends_on',
  configures: 'configures',
  tested_by: 'tested_by',
  related_to: 'related'
}

const LAYER_NAME_MAP: Record<string, string> = {
  app: '应用',
  application: '应用',
  architecture: '架构',
  client: '客户端',
  code: '代码',
  config: '配置',
  configuration: '配置',
  data: '数据',
  docs: '文档',
  document: '文档',
  domain: '领域',
  entry: '入口',
  infra: '基础设施',
  infrastructure: '基础设施',
  knowledge: '知识',
  module: '模块',
  other: '其他',
  resource: '资源',
  server: '服务端',
  service: '服务',
  test: '测试',
  tests: '测试',
  ui: '界面',
  view: '视图'
}

const NODE_TYPE_LABELS: Record<CodeGraphNode['type'], string> = {
  project: '项目',
  file: '文件',
  module: '模块',
  function: '函数',
  class: '类',
  config: '配置',
  document: '文档',
  test: '测试',
  resource: '资源'
}

const TOUR_TITLE_MAP: Record<string, string> = {
  'project overview': '项目概览',
  'start from entrypoints': '先看入口文件',
  'start from entry points': '先看入口文件',
  'configuration and setup': '配置与启动',
  configuration: '配置与启动',
  'core modules': '核心模块',
  'core logic': '核心逻辑',
  'tests and validation': '测试与验证',
  tests: '测试与验证',
  'running the project': '运行项目',
  'data flow': '数据流',
  'api surface': '接口入口'
}

function normalizeText(value: unknown, fallback: string): string {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  return text || fallback
}

function localizeLayerName(value: unknown): string {
  const text = normalizeText(value, '其他')
  const normalized = text.trim().toLowerCase()
  return LAYER_NAME_MAP[normalized] ?? text
}

function localizeTourTitle(value: unknown, order: number): string {
  const text = normalizeText(value, `第 ${order} 步`)
  return TOUR_TITLE_MAP[text.trim().toLowerCase()] ?? text
}

function localizeTourDescription(value: unknown, fallbackTitle: string): string {
  const text = normalizeText(value, fallbackTitle)
  if (/^high-level project overview\.$/i.test(text)) return '先从项目整体结构开始，建立对主要模块的第一印象。'
  if (/^overview of the project\.$/i.test(text)) return '先从项目整体结构开始，建立对主要模块的第一印象。'
  return text
}

function localizeLayerDescription(value: unknown, fallbackName: string, count: number): string {
  const text = normalizeText(value, '')
  const legacyMatch = text.match(/^(\d+)\s+deterministic graph node\(s\) classified as\s+(.+)\.$/i)
  if (legacyMatch) {
    const layerName = localizeLayerName(legacyMatch[2])
    return `已归入「${layerName}」的代码地图节点：${legacyMatch[1]} 个。`
  }
  return text || `已归入「${fallbackName}」的代码地图节点：${count} 个。`
}

function normalizeTags(node: CodeGraphNode): string[] {
  const tags = new Set((node.tags || []).map((tag) => String(tag).trim()).filter(Boolean))
  if (node.type === 'test') tags.add('test')
  if (node.layer) tags.add(String(node.layer))
  if (node.language) tags.add(String(node.language))
  return Array.from(tags).slice(0, 24)
}

function normalizeComplexity(node: CodeGraphNode): GraphNode['complexity'] {
  const importance = node.importance ?? 0
  if (importance >= 80) return 'complex'
  if (importance >= 45) return 'moderate'
  return 'simple'
}

function normalizeNode(node: CodeGraphNode): GraphNode | null {
  const type = NODE_TYPE_MAP[node.type]
  if (!type) return null
  const filePath = node.path || node.absolutePath
  const fallbackSummary = filePath
    ? `${node.name} 位于 ${filePath}`
    : `${NODE_TYPE_LABELS[node.type] ?? '节点'}：${node.name}`

  return {
    id: node.id,
    type,
    name: normalizeText(node.name, node.id),
    filePath,
    lineRange: node.startLine
      ? [node.startLine, node.endLine && node.endLine >= node.startLine ? node.endLine : node.startLine]
      : undefined,
    summary: normalizeText(node.summary || node.description, fallbackSummary),
    tags: normalizeTags(node),
    complexity: normalizeComplexity(node),
    languageNotes: node.language ? `语言：${node.language}` : undefined
  }
}

function detectLanguages(nodes: CodeGraphNode[]): string[] {
  return Array.from(
    new Set(nodes.map((node) => node.language).filter((language): language is string => Boolean(language)))
  )
    .sort((left, right) => left.localeCompare(right))
    .slice(0, 16)
}

function detectFrameworks(nodes: CodeGraphNode[]): string[] {
  const frameworkTags = new Set<string>()
  for (const node of nodes) {
    for (const tag of node.tags || []) {
      if (/react|vue|next|vite|electron|express|fastapi|django|spring|tailwind|antd/i.test(tag)) {
        frameworkTags.add(tag)
      }
    }
  }
  return Array.from(frameworkTags)
    .sort((left, right) => left.localeCompare(right))
    .slice(0, 16)
}

export function toUnderstandAnythingGraph(viewModel: CodeGraphViewModel): KnowledgeGraph {
  const sourceGraph = viewModel.graph
  const nodes = sourceGraph.nodes.map(normalizeNode).filter((node): node is GraphNode => Boolean(node))
  const validNodeIds = new Set(nodes.map((node) => node.id))

  const edges: GraphEdge[] = sourceGraph.edges
    .filter((edge) => validNodeIds.has(edge.source) && validNodeIds.has(edge.target))
    .map((edge) => ({
      source: edge.source,
      target: edge.target,
      type: EDGE_TYPE_MAP[edge.type] || 'related',
      direction: 'forward',
      description: edge.label,
      weight: Math.max(0.05, Math.min(1, edge.weight ?? 0.5))
    }))

  const layers: Layer[] = sourceGraph.layers
    .map((layer) => {
      const name = localizeLayerName(layer.title || layer.id)
      return {
        id: String(layer.id),
        name,
        description: localizeLayerDescription(layer.description, name, layer.nodeIds.length),
        nodeIds: layer.nodeIds.filter((nodeId) => validNodeIds.has(nodeId))
      }
    })
    .filter((layer) => layer.nodeIds.length > 0)

  const tour: TourStep[] = sourceGraph.tour
    .map((step) => {
      const title = localizeTourTitle(step.title, step.order)
      return {
        order: step.order,
        title,
        description: localizeTourDescription(step.reason, title),
        nodeIds: step.nodeIds.filter((nodeId) => validNodeIds.has(nodeId))
      }
    })
    .filter((step) => step.nodeIds.length > 0)

  return {
    version: '1.0.0',
    kind: 'codebase',
    project: {
      name: sourceGraph.summary.projectName || '一秒编程代码地图',
      languages: detectLanguages(sourceGraph.nodes),
      frameworks: detectFrameworks(sourceGraph.nodes),
      description: `EasyIdea 本地确定性解析生成的代码地图，包含 ${nodes.length} 个节点和 ${edges.length} 条关系。`,
      analyzedAt: sourceGraph.summary.generatedAt || sourceGraph.meta.generatedAt,
      gitCommitHash: sourceGraph.meta.hash || ''
    },
    nodes,
    edges,
    layers,
    tour
  }
}

export function toUnderstandAnythingDiffOverlay(impact?: CodeGraphImpactResult | null): {
  changedNodeIds: string[]
  affectedNodeIds: string[]
} {
  if (!impact?.success) {
    return { changedNodeIds: [], affectedNodeIds: [] }
  }
  const changed = new Set(impact.changedNodeIds)
  const affected = new Set<string>()
  for (const item of impact.impactedNodes) {
    if (item.direction === 'changed') {
      changed.add(item.node.id)
    } else {
      affected.add(item.node.id)
    }
  }
  return {
    changedNodeIds: Array.from(changed),
    affectedNodeIds: Array.from(affected).filter((nodeId) => !changed.has(nodeId))
  }
}
