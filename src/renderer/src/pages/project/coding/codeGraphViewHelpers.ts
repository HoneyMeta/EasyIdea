import type { CodeGraphImpactResult, CodeGraphNode, CodeGraphStatus, CodeGraphViewModel } from '@shared/codeGraph'

export function getCodeGraphNodePath(node?: CodeGraphNode | null): string {
  return node?.absolutePath || node?.path || ''
}

export function findCodeGraphNode(view: CodeGraphViewModel | null | undefined, nodeId?: string | null) {
  if (!view || !nodeId) {
    return undefined
  }
  return view.graph.nodes.find((node) => node.id === nodeId)
}

type CodeGraphStatusKey = 'notGenerated' | 'unsupported' | 'analyzing' | 'ready' | 'stale' | 'failed'

function codeGraphStatusKey(status?: CodeGraphStatus | null): CodeGraphStatusKey {
  if (!status) return 'notGenerated'
  switch (status.status) {
    case 'unsupported':
      return 'unsupported'
    case 'analyzing':
      return 'analyzing'
    case 'ready':
      return status.stale ? 'stale' : 'ready'
    case 'stale':
      return 'stale'
    case 'failed':
      return 'failed'
    default:
      return 'notGenerated'
  }
}

const CODE_GRAPH_STATUS_CHINESE: Record<CodeGraphStatusKey, string> = {
  notGenerated: '未生成',
  unsupported: '不支持',
  analyzing: '生成中',
  ready: '已生成',
  stale: '需更新',
  failed: '生成失败'
}

/** The code map status in Chinese, as the AI context text states it. */
export function getCodeGraphStatusLabel(status?: CodeGraphStatus | null): string {
  return CODE_GRAPH_STATUS_CHINESE[codeGraphStatusKey(status)]
}

/** The code map status in the UI language. */
export function getCodeGraphStatusText(t: (key: string) => string, status?: CodeGraphStatus | null): string {
  switch (codeGraphStatusKey(status)) {
    case 'unsupported':
      return t('coding.codeMap.status.unsupported')
    case 'analyzing':
      return t('coding.codeMap.status.analyzing')
    case 'ready':
      return t('coding.codeMap.status.ready')
    case 'stale':
      return t('coding.codeMap.status.stale')
    case 'failed':
      return t('coding.codeMap.status.failed')
    default:
      return t('coding.codeMap.status.notGenerated')
  }
}

export function getCodeGraphStatusTone(
  status?: CodeGraphStatus | null
): 'default' | 'processing' | 'success' | 'warning' | 'error' {
  if (!status) return 'default'
  if (status.status === 'analyzing') return 'processing'
  if (status.status === 'ready') return 'success'
  if (status.status === 'stale' || status.status === 'missing') return 'warning'
  if (status.status === 'failed' || status.status === 'unsupported') return 'error'
  return 'default'
}

function summarizeNode(node: CodeGraphNode | undefined, fallback = '未找到节点'): string {
  if (!node) {
    return fallback
  }
  return [
    `${node.name}（${node.type}${node.layer ? `/${node.layer}` : ''}）`,
    node.path ? `路径：${node.path}` : '',
    node.startLine ? `行号：${node.startLine}${node.endLine ? `-${node.endLine}` : ''}` : '',
    node.summary ? `摘要：${node.summary}` : '',
    node.tags?.length ? `标签：${node.tags.slice(0, 8).join(', ')}` : ''
  ]
    .filter(Boolean)
    .join('；')
}

export function formatCodeGraphContextForPrompt(params: {
  graphView?: CodeGraphViewModel | null
  status?: CodeGraphStatus | null
  selectedNodeId?: string | null
  activeFilePath?: string | null
  impact?: CodeGraphImpactResult | null
}): string {
  const { graphView, status, selectedNodeId, activeFilePath, impact } = params
  const graph = graphView?.graph
  const selectedNode = findCodeGraphNode(graphView, selectedNodeId)
  const activeFileNode = activeFilePath
    ? graph?.nodes.find(
        (node) =>
          node.path &&
          (activeFilePath.replace(/\\/g, '/').endsWith(node.path) ||
            node.absolutePath?.replace(/\\/g, '/') === activeFilePath.replace(/\\/g, '/'))
      )
    : undefined

  const summary = graph?.summary
  const nodeById = new Map(graph?.nodes.map((node) => [node.id, node]) || [])
  const entryNodes =
    summary?.entryNodeIds
      .map((nodeId) => nodeById.get(nodeId))
      .filter(Boolean)
      .slice(0, 8) || []
  const keyNodes =
    summary?.keyNodeIds
      .map((nodeId) => nodeById.get(nodeId))
      .filter(Boolean)
      .slice(0, 12) || []
  const tour = graph?.tour.slice(0, 8) || []
  const layers = graph?.layers.filter((layer) => layer.nodeIds.length > 0).slice(0, 8) || []

  return [
    '## 一秒编程代码地图上下文',
    `- 代码地图状态：${getCodeGraphStatusLabel(status)}${summary ? `，节点 ${summary.nodeCount}，边 ${summary.edgeCount}，文件 ${summary.fileCount}` : ''}`,
    summary?.generatedAt ? `- 代码地图生成时间：${summary.generatedAt}` : '',
    status?.status === 'unsupported' ? '- 远端工作区暂不支持完整代码地图，请继续使用文件树摘要或下载到本地。' : '',
    entryNodes.length ? `- 入口/运行线索：${entryNodes.map((node) => summarizeNode(node)).join('\n  - ')}` : '',
    keyNodes.length ? `- 关键节点：${keyNodes.map((node) => summarizeNode(node)).join('\n  - ')}` : '',
    layers.length
      ? `- 架构分层：${layers
          .map(
            (layer) =>
              `${layer.title || layer.id}(${layer.nodeIds.length})${layer.description ? `：${layer.description}` : ''}`
          )
          .join('；')}`
      : '',
    tour.length
      ? `- 推荐阅读路径：${tour
          .map((step) => `${step.order + 1}. ${step.title}${step.reason ? `：${step.reason}` : ''}`)
          .join('\n  ')}`
      : '',
    selectedNode ? `- 当前选中代码地图节点：${summarizeNode(selectedNode)}` : '',
    activeFileNode ? `- 当前编辑文件对应节点：${summarizeNode(activeFileNode)}` : '',
    impact?.success
      ? `- 最近影响分析：${impact.summary}；建议文件：${impact.suggestedFiles
          .slice(0, 8)
          .map((node) => node.path || node.name)
          .join(', ')}`
      : '',
    '- OpenCode Only 规则：MCP/工具只做确定性读取和写入；研究判断、总结、规划、写作和解释必须在当前 OpenCode 会话中完成；OpenCode 自己的 Task/subtask 除外。',
    graph && graph.summary.nodeCount > graph.nodes.length
      ? '- 代码地图较大，当前上下文只注入摘要。需要更多证据时请使用 coding_graph_search / coding_graph_get_node 精确读取。'
      : ''
  ]
    .filter(Boolean)
    .join('\n')
}
