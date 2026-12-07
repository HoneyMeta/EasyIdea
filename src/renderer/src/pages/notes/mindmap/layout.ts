/**
 * Left-to-right layout of a mind map forest: each tree gets its own band (stacked top to bottom,
 * with its own colour), each depth its own column, and a parent sits centred on its children.
 * Folded nodes hide their children unless they are forced open (search hits, a node to focus).
 * Pure: sizes are estimated from the text, so it can run before anything is rendered.
 */
import type { MindMapIndex } from '@renderer/services/mindMap/tree'
import { childrenOf, rootsOf } from '@renderer/services/mindMap/tree'
import type { MindMapNodeRecord } from '@renderer/types/mindMap'

export interface LaidOutNode {
  id: string
  x: number
  y: number
  width: number
  height: number
  depth: number
  tree: number
  /** children hidden because the node is folded */
  hidden: number
}

export interface TreeArea {
  rootId: string
  tree: number
  x: number
  y: number
  width: number
  height: number
}

export interface MindMapLayout {
  nodes: LaidOutNode[]
  edges: Array<{ id: string; source: string; target: string; tree: number }>
  areas: TreeArea[]
}

const COLUMN_GAP = 56
const ROW_GAP = 8
const TREE_GAP = 36
export const AREA_PADDING = 18

const CJK = /[　-鿿豈-﫿가-힯]/

/** Room the lock mark of a locked topic takes, when the view shows locks. */
const LOCK_ROOM = 18

/** Width and height a node needs for its title (one line; long titles are cut by the view). */
export function estimateNodeSize(
  node: Pick<MindMapNodeRecord, 'title' | 'kind' | 'locked'>,
  depth: number,
  showLocks = false
) {
  const isRoot = depth === 0
  const isQuestion = node.kind === 'question'
  let textWidth = 0
  for (const char of node.title) textWidth += CJK.test(char) ? (isRoot ? 15 : 13) : isRoot ? 8.5 : 7.2
  const lock = showLocks && node.locked && !isQuestion ? LOCK_ROOM : 0
  // padding, border and, on a question, the hover-only jump button that still takes its room
  const padding = (isQuestion ? 46 : 40) + lock
  const max = (isQuestion ? 280 : 260) + lock
  const width = Math.round(Math.min(max, Math.max(isQuestion ? 72 : 64, textWidth + padding)))
  const height = isRoot ? 40 : isQuestion ? 28 : 32
  return { width, height }
}

/**
 * Lays out every tree of the map; `forcedOpen` ids show their children even when folded, `showLocks`
 * leaves room for the lock mark of locked topics.
 */
export function layoutMindMap(
  index: MindMapIndex,
  forcedOpen: ReadonlySet<string> = new Set(),
  showLocks = false
): MindMapLayout {
  const layout: MindMapLayout = { nodes: [], edges: [], areas: [] }
  let top = 0
  rootsOf(index).forEach((root, tree) => {
    const visibleChildren = (node: MindMapNodeRecord) =>
      node.collapsed && !forcedOpen.has(node.id) ? [] : childrenOf(index, node.id)

    // sizes and column widths of this tree
    const sizes = new Map<string, { width: number; height: number; depth: number }>()
    const columnWidth: number[] = []
    const measure = (node: MindMapNodeRecord, depth: number) => {
      const size = estimateNodeSize(node, depth, showLocks)
      sizes.set(node.id, { ...size, depth })
      columnWidth[depth] = Math.max(columnWidth[depth] ?? 0, size.width)
      for (const child of visibleChildren(node)) measure(child, depth + 1)
    }
    measure(root, 0)
    const columnX: number[] = []
    for (let depth = 0; depth < columnWidth.length; depth += 1) {
      columnX[depth] = depth === 0 ? AREA_PADDING : columnX[depth - 1] + columnWidth[depth - 1] + COLUMN_GAP
    }

    // heights of the subtrees
    const block = new Map<string, number>()
    const blockHeight = (node: MindMapNodeRecord): number => {
      const children = visibleChildren(node)
      const own = sizes.get(node.id)!.height
      const span = children.reduce((sum, child, at) => sum + blockHeight(child) + (at > 0 ? ROW_GAP : 0), 0)
      const height = Math.max(own, span)
      block.set(node.id, height)
      return height
    }
    blockHeight(root)

    let bottom = top
    const place = (node: MindMapNodeRecord, blockTop: number) => {
      const size = sizes.get(node.id)!
      const children = visibleChildren(node)
      const height = block.get(node.id)!
      let y: number
      if (children.length === 0) {
        y = blockTop + (height - size.height) / 2
      } else {
        const span = children.reduce((sum, child, at) => sum + block.get(child.id)! + (at > 0 ? ROW_GAP : 0), 0)
        let cursor = blockTop + (height - span) / 2
        const centres: number[] = []
        for (const child of children) {
          place(child, cursor)
          // a node is pushed after its subtree, so the last one is the child itself
          const placed = layout.nodes[layout.nodes.length - 1]
          centres.push(placed.y + placed.height / 2)
          cursor += block.get(child.id)! + ROW_GAP
          layout.edges.push({ id: `${node.id}->${child.id}`, source: node.id, target: child.id, tree })
        }
        y = (centres[0] + centres[centres.length - 1]) / 2 - size.height / 2
      }
      const hidden = node.collapsed && !forcedOpen.has(node.id) ? childrenOf(index, node.id).length : 0
      layout.nodes.push({
        id: node.id,
        x: columnX[size.depth],
        y,
        width: size.width,
        height: size.height,
        depth: size.depth,
        tree,
        hidden
      })
      bottom = Math.max(bottom, y + size.height)
    }
    place(root, top + AREA_PADDING)

    const width = columnX[columnX.length - 1] + columnWidth[columnWidth.length - 1] + AREA_PADDING
    const height = bottom - top + AREA_PADDING
    layout.areas.push({ rootId: root.id, tree, x: 0, y: top, width, height })
    top += height + TREE_GAP
  })
  return layout
}
