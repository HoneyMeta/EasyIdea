/**
 * layoutTree - dagre-based automatic hierarchical layout for mind map
 */
import type { Edge, Node } from '@xyflow/react'
import dagre from 'dagre'

import type { MindMapNodeData } from '../components/MindMapNode'
import type { IdeaNodeBlock } from '../types/ideaBlocks'
import { normalizeIdeaBlocks } from './ideaBlocks'

export interface LayoutOptions {
  direction?: 'TB' | 'LR'
  nodeWidth?: number
  nodeHeight?: number
  rankSep?: number
  nodeSep?: number
}

const DEFAULT_OPTIONS: Required<LayoutOptions> = {
  direction: 'TB',
  nodeWidth: 240,
  nodeHeight: 80,
  rankSep: 140,
  nodeSep: 80
}

/**
 * Estimate node dimensions based on content length
 */
function collectBlockTextLengths(blocks: IdeaNodeBlock[] | undefined, lengths: number[] = []): number[] {
  for (const block of blocks || []) {
    lengths.push(block.title.length, block.summary?.length || 0, Math.min(block.detail?.length || 0, 180))
    collectBlockTextLengths(block.children, lengths)
  }
  return lengths
}

function countBlockTree(blocks: IdeaNodeBlock[] | undefined): number {
  return (blocks || []).reduce((total, block) => total + 1 + countBlockTree(block.children), 0)
}

function estimateNodeSize(node: Node<MindMapNodeData>): { width: number; height: number } {
  const label = node.data.label || ''
  const desc = node.data.description || ''
  const isRoot = node.type === 'rootNode'
  const blocks = normalizeIdeaBlocks(node.data.blocks) || []
  const viewMode = node.data.viewMode || 'detail'

  // Width: based on longest text line
  const maxLineLen = Math.max(
    ...label.split('\n').map((l) => l.length),
    ...desc.split('\n').map((l) => l.length),
    ...collectBlockTextLengths(blocks),
    10
  )
  const charWidth = 8 // approximate px per char
  const baseWidth = isRoot ? 180 : blocks.length > 0 ? (viewMode === 'detail' ? 1120 : 680) : 230
  const maxWidth = blocks.length > 0 ? (viewMode === 'detail' ? 1240 : 760) : 400
  const width = Math.min(maxWidth, Math.max(baseWidth, maxLineLen * charWidth + 56))

  // Height: based on content lines
  const labelLines = Math.ceil(label.length / 30) || 1
  const descLines = desc ? Math.ceil(desc.length / 40) + 1 : 0
  const lineHeight = 20
  const padding = isRoot ? 40 : 36
  const contentHeight = (labelLines + descLines) * lineHeight + padding
  const blockHeight =
    blocks.length === 0
      ? 0
      : viewMode === 'detail'
        ? 180 + Math.ceil(blocks.length / 4) * 180 + Math.max(0, countBlockTree(blocks) - blocks.length) * 12
        : Math.ceil(blocks.length / 2) * 150 + Math.max(0, countBlockTree(blocks) - blocks.length) * 22
  const maxHeight = blocks.length > 0 ? (viewMode === 'detail' ? 680 : 680) : 220
  const height = Math.min(maxHeight, Math.max(70, contentHeight + blockHeight))

  return { width, height }
}

/**
 * Apply dagre layout to nodes/edges.
 * Filters out side-connection edges (non-tree edges) before layout.
 */
export function layoutTree(
  nodes: Node<MindMapNodeData>[],
  edges: Edge[],
  options?: LayoutOptions
): Node<MindMapNodeData>[] {
  if (nodes.length === 0) return nodes

  const opts = { ...DEFAULT_OPTIONS, ...options }

  // Only layout tree edges (exclude side connections)
  const treeEdges = edges.filter((e) => !e.data?.isSideConnection)

  const g = new dagre.graphlib.Graph()
  g.setDefaultEdgeLabel(() => ({}))
  g.setGraph({
    rankdir: opts.direction,
    ranksep: opts.rankSep,
    nodesep: opts.nodeSep
  })

  // Add nodes with dynamic sizes
  const nodeSizes = new Map<string, { width: number; height: number }>()
  for (const node of nodes) {
    const size = estimateNodeSize(node)
    nodeSizes.set(node.id, size)
    g.setNode(node.id, { width: size.width, height: size.height })
  }

  // Add tree edges
  for (const edge of treeEdges) {
    g.setEdge(edge.source, edge.target)
  }

  dagre.layout(g)

  // Map new positions back to nodes (using per-node sizes)
  return nodes.map((node) => {
    const dagreNode = g.node(node.id)
    if (!dagreNode) return node
    const size = nodeSizes.get(node.id) || { width: opts.nodeWidth, height: opts.nodeHeight }
    return {
      ...node,
      position: {
        x: dagreNode.x - size.width / 2,
        y: dagreNode.y - size.height / 2
      }
    }
  })
}
