/**
 * Diagram Renderer
 * Converts structured DiagramData JSON into a self-contained SVG string.
 * Uses a simplified layered (Sugiyama-style) layout algorithm.
 */
import type { DiagramData, DiagramEdge, DiagramGroup, DiagramNode } from './aiSlideTypes'

// ============ Constants ============
const BASE_SVG_WIDTH = 800
const BASE_SVG_HEIGHT = 400
const MARGIN = 30
const ARROW_SIZE = 6

// Adaptive sizing thresholds
const SMALL_GRAPH = 6 // ≤6 nodes: full size
const MEDIUM_GRAPH = 12 // ≤12 nodes: medium size

interface LayoutConfig {
  nodeHeight: number
  nodeMinWidth: number
  nodeMaxWidth: number
  nodePaddingX: number
  fontSizeNode: number
  fontSizeEdge: number
  fontSizeGroup: number
  groupPadding: number
  groupLabelHeight: number
  minLayerGap: number
  minNodeGap: number
}

function getLayoutConfig(nodeCount: number): LayoutConfig {
  if (nodeCount <= SMALL_GRAPH) {
    return {
      nodeHeight: 40,
      nodeMinWidth: 90,
      nodeMaxWidth: 180,
      nodePaddingX: 18,
      fontSizeNode: 14,
      fontSizeEdge: 11,
      fontSizeGroup: 12,
      groupPadding: 22,
      groupLabelHeight: 18,
      minLayerGap: 70,
      minNodeGap: 24
    }
  }
  if (nodeCount <= MEDIUM_GRAPH) {
    return {
      nodeHeight: 36,
      nodeMinWidth: 76,
      nodeMaxWidth: 150,
      nodePaddingX: 14,
      fontSizeNode: 13,
      fontSizeEdge: 10,
      fontSizeGroup: 11,
      groupPadding: 18,
      groupLabelHeight: 16,
      minLayerGap: 56,
      minNodeGap: 18
    }
  }
  // Large graph (>12 nodes)
  return {
    nodeHeight: 32,
    nodeMinWidth: 64,
    nodeMaxWidth: 130,
    nodePaddingX: 12,
    fontSizeNode: 12,
    fontSizeEdge: 9,
    fontSizeGroup: 10,
    groupPadding: 14,
    groupLabelHeight: 14,
    minLayerGap: 46,
    minNodeGap: 14
  }
}

// ============ Color Palettes ============
const NODE_COLORS: Record<string, { fill: string; text: string; stroke: string }> = {
  default: { fill: '#546e7a', text: '#ffffff', stroke: '#455a64' },
  primary: { fill: '#4361ee', text: '#ffffff', stroke: '#3a56d4' },
  secondary: { fill: '#7209b7', text: '#ffffff', stroke: '#6008a0' },
  accent: { fill: '#f72585', text: '#ffffff', stroke: '#d91e73' },
  muted: { fill: '#eceff1', text: '#37474f', stroke: '#b0bec5' }
}

const GROUP_COLORS: Record<string, { fill: string; stroke: string }> = {
  default: { fill: '#f5f7fa', stroke: '#b0bec5' },
  primary: { fill: '#e8eaf6', stroke: '#7986cb' },
  secondary: { fill: '#f3e5f5', stroke: '#ba68c8' },
  accent: { fill: '#fce4ec', stroke: '#f48fb1' }
}

// ============ Layout Types ============
interface LayoutNode {
  id: string
  x: number
  y: number
  width: number
  height: number
  layer: number
  node: DiagramNode
}

interface LayoutEdge {
  fromNode: LayoutNode
  toNode: LayoutNode
  edge: DiagramEdge
}

interface LayoutGroup {
  id: string
  label: string
  x: number
  y: number
  width: number
  height: number
  style: string
}

// ============ Text Measurement ============
function measureTextWidth(text: string, fontSize: number): number {
  let width = 0
  for (const ch of text) {
    // CJK characters are wider
    if (ch.charCodeAt(0) > 0x2e80) {
      width += fontSize * 0.95
    } else {
      width += fontSize * 0.58
    }
  }
  return width
}

function computeNodeWidth(label: string, cfg: LayoutConfig): number {
  const lines = label.split('\n')
  let maxW = 0
  for (const line of lines) {
    const w = measureTextWidth(line, cfg.fontSizeNode)
    if (w > maxW) maxW = w
  }
  const width = maxW + cfg.nodePaddingX * 2
  return Math.max(cfg.nodeMinWidth, Math.min(cfg.nodeMaxWidth, width))
}

function computeNodeHeight(label: string, cfg: LayoutConfig): number {
  const lines = label.split('\n')
  return Math.max(cfg.nodeHeight, lines.length * (cfg.fontSizeNode + 3) + 12)
}

// ============ Layout Algorithm ============

/** Phase 1: Assign layers via BFS from root nodes */
function assignLayers(nodes: DiagramNode[], edges: DiagramEdge[]): Map<string, number> {
  const layers = new Map<string, number>()
  const adj = new Map<string, string[]>()
  const inDegree = new Map<string, number>()

  for (const n of nodes) {
    adj.set(n.id, [])
    inDegree.set(n.id, 0)
  }
  for (const e of edges) {
    const dir = e.direction || 'forward'
    if (dir === 'forward' || dir === 'both') {
      adj.get(e.from)?.push(e.to)
      inDegree.set(e.to, (inDegree.get(e.to) || 0) + 1)
    }
    if (dir === 'back' || dir === 'both') {
      adj.get(e.to)?.push(e.from)
      inDegree.set(e.from, (inDegree.get(e.from) || 0) + 1)
    }
    if (dir === 'none') {
      // Treat as forward for layout purposes
      adj.get(e.from)?.push(e.to)
      inDegree.set(e.to, (inDegree.get(e.to) || 0) + 1)
    }
  }

  // Find roots (no incoming edges)
  const roots = nodes.filter((n) => (inDegree.get(n.id) || 0) === 0)
  if (roots.length === 0 && nodes.length > 0) {
    // Cycle or all connected: pick first node as root
    roots.push(nodes[0])
  }

  // BFS
  const queue: { id: string; layer: number }[] = roots.map((r) => ({ id: r.id, layer: 0 }))
  for (const r of roots) layers.set(r.id, 0)

  while (queue.length > 0) {
    const { id, layer } = queue.shift()!
    for (const next of adj.get(id) || []) {
      const existing = layers.get(next)
      if (existing === undefined || existing < layer + 1) {
        layers.set(next, layer + 1)
        queue.push({ id: next, layer: layer + 1 })
      }
    }
  }

  // Assign unvisited nodes to layer 0
  for (const n of nodes) {
    if (!layers.has(n.id)) layers.set(n.id, 0)
  }

  return layers
}

/** Phase 2: Order nodes within each layer using barycenter heuristic */
function orderWithinLayers(
  nodes: DiagramNode[],
  layerMap: Map<string, number>,
  edges: DiagramEdge[]
): Map<number, string[]> {
  // Group nodes by layer
  const layerNodes = new Map<number, string[]>()
  for (const n of nodes) {
    const layer = layerMap.get(n.id) || 0
    if (!layerNodes.has(layer)) layerNodes.set(layer, [])
    layerNodes.get(layer)!.push(n.id)
  }

  // Build adjacency for barycenter
  const neighbors = new Map<string, string[]>()
  for (const n of nodes) neighbors.set(n.id, [])
  for (const e of edges) {
    neighbors.get(e.from)?.push(e.to)
    neighbors.get(e.to)?.push(e.from)
  }

  const maxLayer = Math.max(...layerNodes.keys(), 0)

  // Barycenter ordering: sweep from layer 0 to maxLayer
  for (let layer = 1; layer <= maxLayer; layer++) {
    const nodesInLayer = layerNodes.get(layer)
    if (!nodesInLayer || nodesInLayer.length <= 1) continue

    const prevLayer = layerNodes.get(layer - 1)
    if (!prevLayer) continue

    // Position index in previous layer
    const prevPos = new Map<string, number>()
    prevLayer.forEach((id, idx) => prevPos.set(id, idx))

    // Compute barycenter for each node
    const barycenters = nodesInLayer.map((id) => {
      const nbrs = (neighbors.get(id) || []).filter((n) => prevPos.has(n))
      if (nbrs.length === 0) return { id, bc: 0 }
      const sum = nbrs.reduce((s, n) => s + (prevPos.get(n) || 0), 0)
      return { id, bc: sum / nbrs.length }
    })

    barycenters.sort((a, b) => a.bc - b.bc)
    layerNodes.set(
      layer,
      barycenters.map((b) => b.id)
    )
  }

  return layerNodes
}

/**
 * Phase 3: Group-aware position computation.
 *
 * Strategy (TB direction, LR is analogous with axes swapped):
 *   1. For each layer, partition node IDs into "segments":
 *      - A segment is either a group (containing its member nodes in this layer)
 *        or a single ungrouped node.
 *      - Segments are ordered: ungrouped nodes keep their barycenter order,
 *        groups are placed at the position of their first member.
 *   2. Compute the width each segment needs:
 *      - Ungrouped node: its own width
 *      - Group segment: sum of member widths + inner gaps + group padding
 *   3. Distribute segments across the usable width with gaps between them.
 *   4. Within each group segment, distribute member nodes inside the group region.
 *   5. After all layers are positioned, compute group bounding boxes as the
 *      union of their allocated regions across all layers — guaranteeing containment.
 */

interface Segment {
  kind: 'node' | 'group'
  id: string // node id or group id
  nodeIds: string[] // member node ids (1 for ungrouped, N for group)
  width: number // total width needed
  height: number // max height of members
}

function computePositionsAndGroups(
  nodes: DiagramNode[],
  layerNodes: Map<number, string[]>,
  direction: 'TB' | 'LR',
  groups: DiagramGroup[],
  cfg: LayoutConfig
): { layoutNodes: LayoutNode[]; layoutGroups: LayoutGroup[] } {
  const nodeMap = new Map<string, DiagramNode>()
  for (const n of nodes) nodeMap.set(n.id, n)

  const nodeDims = new Map<string, { w: number; h: number }>()
  for (const n of nodes) {
    nodeDims.set(n.id, { w: computeNodeWidth(n.label, cfg), h: computeNodeHeight(n.label, cfg) })
  }

  const groupSet = new Set(groups.map((g) => g.id))
  const maxLayer = Math.max(...layerNodes.keys(), 0)
  const layerCount = maxLayer + 1

  // We'll work in a "main axis" (layers) and "cross axis" (within layer).
  // For TB: main = Y, cross = X.  For LR: main = X, cross = Y.
  const crossSize = direction === 'TB' ? BASE_SVG_WIDTH - MARGIN * 2 : BASE_SVG_HEIGHT - MARGIN * 2
  const mainSize = direction === 'TB' ? BASE_SVG_HEIGHT - MARGIN * 2 : BASE_SVG_WIDTH - MARGIN * 2

  // --- Build segments per layer ---
  const layerSegments = new Map<number, Segment[]>()
  const innerGap = cfg.minNodeGap * 0.6 // gap between nodes inside a group

  for (let layer = 0; layer <= maxLayer; layer++) {
    const ids = layerNodes.get(layer) || []
    const segments: Segment[] = []
    const visitedGroups = new Set<string>()

    for (const id of ids) {
      const node = nodeMap.get(id)!
      const gid = node.group
      if (gid && groupSet.has(gid)) {
        if (visitedGroups.has(gid)) continue
        visitedGroups.add(gid)
        // Collect all members of this group in this layer, preserving order
        const memberIds = ids.filter((nid) => nodeMap.get(nid)?.group === gid)
        const memberWidths = memberIds.map((nid) => (direction === 'TB' ? nodeDims.get(nid)!.w : nodeDims.get(nid)!.h))
        const memberHeights = memberIds.map((nid) => (direction === 'TB' ? nodeDims.get(nid)!.h : nodeDims.get(nid)!.w))
        const totalMemberCross = memberWidths.reduce((a, b) => a + b, 0) + innerGap * (memberIds.length - 1)
        const segWidth = totalMemberCross + cfg.groupPadding * 2
        const maxMemberMain = Math.max(...memberHeights)
        segments.push({
          kind: 'group',
          id: gid,
          nodeIds: memberIds,
          width: segWidth,
          height: maxMemberMain
        })
      } else {
        const dim = nodeDims.get(id)!
        segments.push({
          kind: 'node',
          id,
          nodeIds: [id],
          width: direction === 'TB' ? dim.w : dim.h,
          height: direction === 'TB' ? dim.h : dim.w
        })
      }
    }
    layerSegments.set(layer, segments)
  }

  // --- Compute main-axis (layer) positions ---
  const maxSegMain = new Array(layerCount).fill(0)
  for (let layer = 0; layer <= maxLayer; layer++) {
    const segs = layerSegments.get(layer) || []
    // The main-axis size for this layer is the max height of its segments
    // For groups, add group label height + padding
    for (const seg of segs) {
      let h = seg.height
      if (seg.kind === 'group') h += cfg.groupLabelHeight + cfg.groupPadding * 2
      maxSegMain[layer] = Math.max(maxSegMain[layer], h)
    }
    if (maxSegMain[layer] === 0) maxSegMain[layer] = cfg.nodeHeight
  }

  const totalMainNeeded = maxSegMain.reduce((a, b) => a + b, 0)
  // Cap the gap: use at most 1.8x the minimum, less for deep graphs
  const depthFactor = layerCount > 5 ? 1.2 : layerCount > 3 ? 1.5 : 1.8
  const maxMainGap = cfg.minLayerGap * depthFactor
  const mainGap =
    layerCount > 1
      ? Math.min(maxMainGap, Math.max(cfg.minLayerGap, (mainSize - totalMainNeeded) / (layerCount - 1)))
      : 0

  // Cumulative main-axis positions (center of each layer's band)
  const layerMainStart: number[] = []
  let cumMain = MARGIN
  for (let layer = 0; layer <= maxLayer; layer++) {
    layerMainStart.push(cumMain)
    cumMain += maxSegMain[layer] + mainGap
  }

  // --- Compute cross-axis positions per layer ---
  const layoutNodes: LayoutNode[] = []
  // Track group regions across layers for bounding box
  const groupRegions = new Map<string, { minCross: number; maxCross: number; minMain: number; maxMain: number }>()

  for (let layer = 0; layer <= maxLayer; layer++) {
    const segs = layerSegments.get(layer) || []
    if (segs.length === 0) continue

    const totalSegWidth = segs.reduce((s, seg) => s + seg.width, 0)
    // Cap segment gap to keep layout compact
    const maxSegGap = cfg.minNodeGap * 2
    const segGap =
      segs.length > 1
        ? Math.min(maxSegGap, Math.max(cfg.minNodeGap, (crossSize - totalSegWidth) / (segs.length - 1)))
        : 0
    const rowWidth = totalSegWidth + segGap * (segs.length - 1)
    let crossCursor = MARGIN + (crossSize - rowWidth) / 2

    const mainPos = layerMainStart[layer]

    for (const seg of segs) {
      if (seg.kind === 'group') {
        // Group segment: position member nodes inside the group region
        const groupCrossStart = crossCursor
        const groupMainStart = mainPos
        const groupMainSize = maxSegMain[layer]

        // Node area inside group: after padding and label
        const innerCrossStart = groupCrossStart + cfg.groupPadding
        const innerMainStart = groupMainStart + cfg.groupLabelHeight + cfg.groupPadding
        const innerCrossEnd = groupCrossStart + seg.width - cfg.groupPadding

        // Distribute member nodes within the inner area
        const memberIds = seg.nodeIds
        const memberCrossSizes = memberIds.map((nid) =>
          direction === 'TB' ? nodeDims.get(nid)!.w : nodeDims.get(nid)!.h
        )
        const totalMemberCross = memberCrossSizes.reduce((a, b) => a + b, 0)
        const innerAvailable = innerCrossEnd - innerCrossStart
        const memberGap =
          memberIds.length > 1 ? Math.max(innerGap, (innerAvailable - totalMemberCross) / (memberIds.length - 1)) : 0
        const memberRowWidth = totalMemberCross + memberGap * (memberIds.length - 1)
        let memberCross = innerCrossStart + (innerAvailable - memberRowWidth) / 2

        for (let i = 0; i < memberIds.length; i++) {
          const nid = memberIds[i]
          const dim = nodeDims.get(nid)!
          const nw = direction === 'TB' ? dim.w : dim.h
          const nh = direction === 'TB' ? dim.h : dim.w
          // Center node vertically within the layer band (inside group)
          const nodeMain = innerMainStart + (groupMainSize - cfg.groupLabelHeight - cfg.groupPadding * 2 - nh) / 2

          if (direction === 'TB') {
            layoutNodes.push({
              id: nid,
              x: memberCross,
              y: nodeMain,
              width: dim.w,
              height: dim.h,
              layer,
              node: nodeMap.get(nid)!
            })
          } else {
            layoutNodes.push({
              id: nid,
              x: nodeMain,
              y: memberCross,
              width: dim.w,
              height: dim.h,
              layer,
              node: nodeMap.get(nid)!
            })
          }
          memberCross += nw + memberGap
        }

        // Update group region tracking
        const gCrossEnd = groupCrossStart + seg.width
        const gMainEnd = groupMainStart + groupMainSize
        const prev = groupRegions.get(seg.id)
        if (prev) {
          prev.minCross = Math.min(prev.minCross, groupCrossStart)
          prev.maxCross = Math.max(prev.maxCross, gCrossEnd)
          prev.minMain = Math.min(prev.minMain, groupMainStart)
          prev.maxMain = Math.max(prev.maxMain, gMainEnd)
        } else {
          groupRegions.set(seg.id, {
            minCross: groupCrossStart,
            maxCross: gCrossEnd,
            minMain: groupMainStart,
            maxMain: gMainEnd
          })
        }
      } else {
        // Ungrouped node
        const nid = seg.nodeIds[0]
        const dim = nodeDims.get(nid)!
        const nh = direction === 'TB' ? dim.h : dim.w
        const nodeMain = mainPos + (maxSegMain[layer] - nh) / 2

        if (direction === 'TB') {
          layoutNodes.push({
            id: nid,
            x: crossCursor,
            y: nodeMain,
            width: dim.w,
            height: dim.h,
            layer,
            node: nodeMap.get(nid)!
          })
        } else {
          layoutNodes.push({
            id: nid,
            x: nodeMain,
            y: crossCursor,
            width: dim.w,
            height: dim.h,
            layer,
            node: nodeMap.get(nid)!
          })
        }
      }

      crossCursor += seg.width + segGap
    }
  }

  // --- Build layout groups from tracked regions ---
  const layoutGroups: LayoutGroup[] = []
  for (const group of groups) {
    const region = groupRegions.get(group.id)
    if (!region) continue
    if (direction === 'TB') {
      layoutGroups.push({
        id: group.id,
        label: group.label,
        x: region.minCross,
        y: region.minMain,
        width: region.maxCross - region.minCross,
        height: region.maxMain - region.minMain,
        style: group.style || 'default'
      })
    } else {
      layoutGroups.push({
        id: group.id,
        label: group.label,
        x: region.minMain,
        y: region.minCross,
        width: region.maxMain - region.minMain,
        height: region.maxCross - region.minCross,
        style: group.style || 'default'
      })
    }
  }

  // --- Overlap prevention pass ---
  resolveOverlaps(layoutNodes, layoutGroups, direction, cfg)

  return { layoutNodes, layoutGroups }
}

/** Post-layout overlap resolution: nudge overlapping nodes apart */
function resolveOverlaps(
  layoutNodes: LayoutNode[],
  layoutGroups: LayoutGroup[],
  direction: 'TB' | 'LR',
  cfg: LayoutConfig
): void {
  const gap = cfg.minNodeGap * 0.5

  // Sort nodes by layer, then by cross-axis position
  const sorted = [...layoutNodes].sort((a, b) => {
    if (a.layer !== b.layer) return a.layer - b.layer
    return direction === 'TB' ? a.x - b.x : a.y - b.y
  })

  // Within each layer, check adjacent nodes for overlap and push apart
  let i = 0
  while (i < sorted.length) {
    // Find range of nodes in same layer
    const layer = sorted[i].layer
    let j = i
    while (j < sorted.length && sorted[j].layer === layer) j++

    // Check pairs within this layer
    for (let k = i; k < j - 1; k++) {
      const a = sorted[k]
      const b = sorted[k + 1]
      if (direction === 'TB') {
        const overlap = a.x + a.width + gap - b.x
        if (overlap > 0) {
          // Push b to the right
          const shift = overlap / 2
          a.x -= shift
          b.x += shift
          // Propagate: push subsequent nodes if needed
          for (let m = k + 1; m < j - 1; m++) {
            const c = sorted[m]
            const d = sorted[m + 1]
            const ov = c.x + c.width + gap - d.x
            if (ov > 0) d.x += ov
          }
        }
      } else {
        const overlap = a.y + a.height + gap - b.y
        if (overlap > 0) {
          const shift = overlap / 2
          a.y -= shift
          b.y += shift
          for (let m = k + 1; m < j - 1; m++) {
            const c = sorted[m]
            const d = sorted[m + 1]
            const ov = c.y + c.height + gap - d.y
            if (ov > 0) d.y += ov
          }
        }
      }
    }
    i = j
  }

  // After nudging nodes, re-expand group bounds to still contain their members
  for (const group of layoutGroups) {
    const members = layoutNodes.filter((n) => n.node.group === group.id)
    if (members.length === 0) continue
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity
    for (const m of members) {
      minX = Math.min(minX, m.x)
      minY = Math.min(minY, m.y)
      maxX = Math.max(maxX, m.x + m.width)
      maxY = Math.max(maxY, m.y + m.height)
    }
    // Expand group to contain all members with padding
    group.x = Math.min(group.x, minX - cfg.groupPadding)
    group.y = Math.min(group.y, minY - cfg.groupPadding - cfg.groupLabelHeight)
    const newRight = Math.max(group.x + group.width, maxX + cfg.groupPadding)
    const newBottom = Math.max(group.y + group.height, maxY + cfg.groupPadding)
    group.width = newRight - group.x
    group.height = newBottom - group.y
  }
}

/** Phase 5: Build layout edges with node references */
function buildLayoutEdges(edges: DiagramEdge[], layoutNodes: LayoutNode[]): LayoutEdge[] {
  const nodeMap = new Map<string, LayoutNode>()
  for (const n of layoutNodes) nodeMap.set(n.id, n)

  return edges
    .filter((e) => nodeMap.has(e.from) && nodeMap.has(e.to))
    .map((e) => ({
      fromNode: nodeMap.get(e.from)!,
      toNode: nodeMap.get(e.to)!,
      edge: e
    }))
}

// ============ SVG Generation ============

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function renderDefs(): string {
  return `<defs>
    <marker id="arrow-default" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="${ARROW_SIZE}" markerHeight="${ARROW_SIZE}" orient="auto-start-reverse">
      <path d="M 0 0 L 10 5 L 0 10 z" fill="#78909c"/>
    </marker>
    <marker id="arrow-primary" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="${ARROW_SIZE}" markerHeight="${ARROW_SIZE}" orient="auto-start-reverse">
      <path d="M 0 0 L 10 5 L 0 10 z" fill="#4361ee"/>
    </marker>
  </defs>`
}

function renderNodeSvg(node: LayoutNode, cfg: LayoutConfig): string {
  const colors = NODE_COLORS[node.node.style || 'default'] || NODE_COLORS.default
  const shape = node.node.shape || 'rounded'
  const cx = node.x + node.width / 2
  const cy = node.y + node.height / 2
  const lines = node.node.label.split('\n')

  let shapeSvg = ''
  switch (shape) {
    case 'rect':
      shapeSvg = `<rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="2" ry="2" fill="${colors.fill}" stroke="${colors.stroke}" stroke-width="1.5"/>`
      break
    case 'diamond': {
      shapeSvg = `<polygon points="${cx},${node.y - 4} ${node.x + node.width + 4},${cy} ${cx},${node.y + node.height + 4} ${node.x - 4},${cy}" fill="${colors.fill}" stroke="${colors.stroke}" stroke-width="1.5"/>`
      break
    }
    case 'ellipse':
      shapeSvg = `<ellipse cx="${cx}" cy="${cy}" rx="${node.width / 2}" ry="${node.height / 2}" fill="${colors.fill}" stroke="${colors.stroke}" stroke-width="1.5"/>`
      break
    case 'cylinder': {
      const ry = 6
      shapeSvg = [
        `<rect x="${node.x}" y="${node.y + ry}" width="${node.width}" height="${node.height - ry * 2}" fill="${colors.fill}" stroke="none"/>`,
        `<ellipse cx="${cx}" cy="${node.y + ry}" rx="${node.width / 2}" ry="${ry}" fill="${colors.fill}" stroke="${colors.stroke}" stroke-width="1.5"/>`,
        `<ellipse cx="${cx}" cy="${node.y + node.height - ry}" rx="${node.width / 2}" ry="${ry}" fill="${colors.fill}" stroke="${colors.stroke}" stroke-width="1.5"/>`,
        `<line x1="${node.x}" y1="${node.y + ry}" x2="${node.x}" y2="${node.y + node.height - ry}" stroke="${colors.stroke}" stroke-width="1.5"/>`,
        `<line x1="${node.x + node.width}" y1="${node.y + ry}" x2="${node.x + node.width}" y2="${node.y + node.height - ry}" stroke="${colors.stroke}" stroke-width="1.5"/>`,
        `<ellipse cx="${cx}" cy="${node.y + ry}" rx="${node.width / 2}" ry="${ry}" fill="${colors.fill}" stroke="${colors.stroke}" stroke-width="1.5"/>`
      ].join('\n')
      break
    }
    default:
      shapeSvg = `<rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="6" ry="6" fill="${colors.fill}" stroke="${colors.stroke}" stroke-width="1.5"/>`
  }

  // Text
  const lineHeight = cfg.fontSizeNode + 3
  const textY = cy - ((lines.length - 1) * lineHeight) / 2
  const textSvg = lines
    .map(
      (line, i) =>
        `<text x="${cx}" y="${textY + i * lineHeight}" text-anchor="middle" dominant-baseline="central" fill="${colors.text}" font-size="${cfg.fontSizeNode}" font-weight="500">${escapeXml(line)}</text>`
    )
    .join('\n')

  return `<g>${shapeSvg}\n${textSvg}</g>`
}

/** Compute edge connection points on node boundaries */
function getConnectionPoint(from: LayoutNode, to: LayoutNode): { x1: number; y1: number; x2: number; y2: number } {
  const fcx = from.x + from.width / 2
  const fcy = from.y + from.height / 2
  const tcx = to.x + to.width / 2
  const tcy = to.y + to.height / 2

  // Determine exit/entry points based on relative position
  let x1: number, y1: number, x2: number, y2: number

  const dx = tcx - fcx
  const dy = tcy - fcy

  if (Math.abs(dy) > Math.abs(dx)) {
    // Primarily vertical
    if (dy > 0) {
      // to is below from
      x1 = fcx
      y1 = from.y + from.height
      x2 = tcx
      y2 = to.y
    } else {
      x1 = fcx
      y1 = from.y
      x2 = tcx
      y2 = to.y + to.height
    }
  } else {
    // Primarily horizontal
    if (dx > 0) {
      x1 = from.x + from.width
      y1 = fcy
      x2 = to.x
      y2 = tcy
    } else {
      x1 = from.x
      y1 = fcy
      x2 = to.x + to.width
      y2 = tcy
    }
  }

  return { x1, y1, x2, y2 }
}

function renderEdgeSvg(layoutEdge: LayoutEdge, cfg: LayoutConfig): string {
  const { fromNode, toNode, edge } = layoutEdge
  const { x1, y1, x2, y2 } = getConnectionPoint(fromNode, toNode)

  const dir = edge.direction || 'forward'
  const strokeStyle = edge.style || 'solid'

  let dashArray = ''
  if (strokeStyle === 'dashed') dashArray = ' stroke-dasharray="6,4"'
  else if (strokeStyle === 'dotted') dashArray = ' stroke-dasharray="2,3"'

  let markerEnd = ''
  let markerStart = ''
  if (dir === 'forward' || dir === 'both') markerEnd = ' marker-end="url(#arrow-default)"'
  if (dir === 'back' || dir === 'both') markerStart = ' marker-start="url(#arrow-default)"'

  const parts: string[] = []
  parts.push(
    `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#78909c" stroke-width="1.5"${dashArray}${markerEnd}${markerStart}/>`
  )

  // Edge label
  if (edge.label) {
    const mx = (x1 + x2) / 2
    const my = (y1 + y2) / 2
    const labelW = measureTextWidth(edge.label, cfg.fontSizeEdge) + 8
    parts.push(
      `<rect x="${mx - labelW / 2}" y="${my - cfg.fontSizeEdge / 2 - 3}" width="${labelW}" height="${cfg.fontSizeEdge + 6}" rx="3" fill="white" fill-opacity="0.9"/>`
    )
    parts.push(
      `<text x="${mx}" y="${my}" text-anchor="middle" dominant-baseline="central" fill="#546e7a" font-size="${cfg.fontSizeEdge}">${escapeXml(edge.label)}</text>`
    )
  }

  return parts.join('\n')
}

function renderGroupSvg(group: LayoutGroup, cfg: LayoutConfig): string {
  const colors = GROUP_COLORS[group.style] || GROUP_COLORS.default
  const parts: string[] = []
  parts.push(
    `<rect x="${group.x}" y="${group.y}" width="${group.width}" height="${group.height}" rx="8" ry="8" fill="${colors.fill}" stroke="${colors.stroke}" stroke-width="1.5" stroke-dasharray="6,3"/>`
  )
  parts.push(
    `<text x="${group.x + 8}" y="${group.y + 12}" fill="${colors.stroke}" font-size="${cfg.fontSizeGroup}" font-weight="600">${escapeXml(group.label)}</text>`
  )
  return parts.join('\n')
}

// ============ Layer Wrapping ============

/**
 * When a layout has too many layers in one direction, wrap them into
 * multiple rows/columns to produce a more balanced aspect ratio.
 *
 * - TB with too many layers (too tall) → wrap into side-by-side columns
 * - LR with too many layers (too wide) → wrap into stacked rows
 *
 * Works as a post-processing step: detects bad aspect ratio, splits layers
 * into groups, and repositions nodes accordingly.
 */
function wrapLayersForBalance(
  layoutNodes: LayoutNode[],
  layoutGroups: LayoutGroup[],
  direction: 'TB' | 'LR',
  layerCount: number,
  cfg: LayoutConfig
): void {
  if (layerCount <= 3) return

  // Measure current content bounds
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  for (const n of layoutNodes) {
    minX = Math.min(minX, n.x)
    minY = Math.min(minY, n.y)
    maxX = Math.max(maxX, n.x + n.width)
    maxY = Math.max(maxY, n.y + n.height)
  }
  for (const g of layoutGroups) {
    minX = Math.min(minX, g.x)
    minY = Math.min(minY, g.y)
    maxX = Math.max(maxX, g.x + g.width)
    maxY = Math.max(maxY, g.y + g.height)
  }

  const contentW = maxX - minX
  const contentH = maxY - minY
  if (contentW <= 0 || contentH <= 0) return

  // For TB: main axis is Y (height), cross axis is X (width)
  // For LR: main axis is X (width), cross axis is Y (height)
  const mainSize = direction === 'TB' ? contentH : contentW
  const crossSize = direction === 'TB' ? contentW : contentH
  const ratio = mainSize / crossSize

  // Only wrap if aspect ratio is worse than 1.6:1 along the main axis
  if (ratio <= 1.6) return

  // Calculate how many "rows" (wrap groups) we need
  const targetRatio = 1.3
  const numWraps = Math.min(Math.ceil(Math.sqrt(ratio / targetRatio)), Math.ceil(layerCount / 2))
  if (numWraps <= 1) return

  const layersPerWrap = Math.ceil(layerCount / numWraps)

  // Group nodes by layer
  const nodesByLayer = new Map<number, LayoutNode[]>()
  for (const n of layoutNodes) {
    if (!nodesByLayer.has(n.layer)) nodesByLayer.set(n.layer, [])
    nodesByLayer.get(n.layer)!.push(n)
  }

  // Compute per-layer bounds in original layout
  const layerBounds = new Map<number, { minX: number; maxX: number; minY: number; maxY: number }>()
  for (let layer = 0; layer < layerCount; layer++) {
    const nodes = nodesByLayer.get(layer) || []
    if (nodes.length === 0) continue
    let lMinX = Infinity,
      lMaxX = -Infinity,
      lMinY = Infinity,
      lMaxY = -Infinity
    for (const n of nodes) {
      lMinX = Math.min(lMinX, n.x)
      lMaxX = Math.max(lMaxX, n.x + n.width)
      lMinY = Math.min(lMinY, n.y)
      lMaxY = Math.max(lMaxY, n.y + n.height)
    }
    layerBounds.set(layer, { minX: lMinX, maxX: lMaxX, minY: lMinY, maxY: lMaxY })
  }

  // Compute wrap-group sizes along the cross axis
  // TB wraps into columns (cross = X), LR wraps into rows (cross = Y)
  const wrapCrossSizes: number[] = []
  for (let w = 0; w < numWraps; w++) {
    const startLayer = w * layersPerWrap
    const endLayer = Math.min(startLayer + layersPerWrap, layerCount)
    let size = 0
    for (let layer = startLayer; layer < endLayer; layer++) {
      const bounds = layerBounds.get(layer)
      if (!bounds) continue
      if (direction === 'TB') {
        size = Math.max(size, bounds.maxX - bounds.minX)
      } else {
        size = Math.max(size, bounds.maxY - bounds.minY)
      }
    }
    wrapCrossSizes.push(size)
  }

  // Compute cross-axis offsets for each wrap group
  const wrapGap = cfg.minNodeGap * 3
  const wrapOffsets: number[] = []
  let cursor = MARGIN
  for (let w = 0; w < numWraps; w++) {
    wrapOffsets.push(cursor)
    cursor += wrapCrossSizes[w] + wrapGap
  }

  // Shift nodes into their wrap group positions
  for (let w = 0; w < numWraps; w++) {
    const startLayer = w * layersPerWrap
    const endLayer = Math.min(startLayer + layersPerWrap, layerCount)

    // Find the original bounds for this wrap group
    let wMinMain = Infinity,
      wMinCross = Infinity
    for (let layer = startLayer; layer < endLayer; layer++) {
      const bounds = layerBounds.get(layer)
      if (!bounds) continue
      if (direction === 'TB') {
        wMinMain = Math.min(wMinMain, bounds.minY)
        wMinCross = Math.min(wMinCross, bounds.minX)
      } else {
        wMinMain = Math.min(wMinMain, bounds.minX)
        wMinCross = Math.min(wMinCross, bounds.minY)
      }
    }

    for (let layer = startLayer; layer < endLayer; layer++) {
      const nodes = nodesByLayer.get(layer) || []
      for (const n of nodes) {
        if (direction === 'TB') {
          // TB: wrap into columns — reset Y (main), shift X (cross)
          n.y = n.y - wMinMain + MARGIN
          n.x = n.x - wMinCross + wrapOffsets[w]
        } else {
          // LR: wrap into rows — reset X (main), shift Y (cross)
          n.x = n.x - wMinMain + MARGIN
          n.y = n.y - wMinCross + wrapOffsets[w]
        }
      }
    }
  }

  // Re-compute group bounds from shifted nodes
  for (const group of layoutGroups) {
    const members = layoutNodes.filter((n) => n.node.group === group.id)
    if (members.length === 0) continue
    let gMinX = Infinity,
      gMinY = Infinity,
      gMaxX = -Infinity,
      gMaxY = -Infinity
    for (const m of members) {
      gMinX = Math.min(gMinX, m.x)
      gMinY = Math.min(gMinY, m.y)
      gMaxX = Math.max(gMaxX, m.x + m.width)
      gMaxY = Math.max(gMaxY, m.y + m.height)
    }
    group.x = gMinX - cfg.groupPadding
    group.y = gMinY - cfg.groupPadding - cfg.groupLabelHeight
    group.width = gMaxX - gMinX + cfg.groupPadding * 2
    group.height = gMaxY - gMinY + cfg.groupPadding * 2 + cfg.groupLabelHeight
  }
}

// ============ Main Export ============

export function renderDiagramToSvg(diagram: DiagramData): string {
  const direction = diagram.direction || 'TB'
  const nodes = diagram.nodes || []
  const edges = diagram.edges || []
  const groups = diagram.groups || []

  if (nodes.length === 0) {
    return `<svg viewBox="0 0 ${BASE_SVG_WIDTH} ${BASE_SVG_HEIGHT}" xmlns="http://www.w3.org/2000/svg"><text x="400" y="200" text-anchor="middle" fill="#999" font-size="14">No diagram data</text></svg>`
  }

  // Get adaptive config based on node count
  const cfg = getLayoutConfig(nodes.length)

  // Layout pipeline
  const layerMap = assignLayers(nodes, edges)
  const layerNodes = orderWithinLayers(nodes, layerMap, edges)
  const maxLayer = Math.max(...layerNodes.keys(), 0)
  const layerCount = maxLayer + 1
  const { layoutNodes, layoutGroups } = computePositionsAndGroups(nodes, layerNodes, direction, groups, cfg)
  const layoutEdges = buildLayoutEdges(edges, layoutNodes)

  // Wrap layers into columns if the diagram is too tall/narrow
  wrapLayersForBalance(layoutNodes, layoutGroups, direction, layerCount, cfg)

  // Compute actual bounding box of all content
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity

  for (const n of layoutNodes) {
    minX = Math.min(minX, n.x)
    minY = Math.min(minY, n.y)
    maxX = Math.max(maxX, n.x + n.width)
    maxY = Math.max(maxY, n.y + n.height)
  }
  for (const g of layoutGroups) {
    minX = Math.min(minX, g.x)
    minY = Math.min(minY, g.y)
    maxX = Math.max(maxX, g.x + g.width)
    maxY = Math.max(maxY, g.y + g.height)
  }

  // Shift all elements so content starts at (pad, pad) — no transform needed
  const pad = 20
  const shiftX = -minX + pad
  const shiftY = -minY + pad
  for (const n of layoutNodes) {
    n.x += shiftX
    n.y += shiftY
  }
  for (const g of layoutGroups) {
    g.x += shiftX
    g.y += shiftY
  }

  // Compute viewBox from shifted content
  const contentW = maxX - minX + pad * 2
  const contentH = maxY - minY + pad * 2

  // Target ~1.45:1 aspect ratio (matching the 580x400 container)
  const targetRatio = 1.45
  let svgW: number, svgH: number
  if (contentW / contentH > targetRatio) {
    // Content is wider than target — expand height
    svgW = contentW
    svgH = contentW / targetRatio
  } else {
    // Content is taller than target — expand width
    svgH = contentH
    svgW = contentH * targetRatio
  }

  // Ensure minimum dimensions
  svgW = Math.max(svgW, 580)
  svgH = Math.max(svgH, 400)

  // Center content within the viewBox
  const extraX = (svgW - contentW) / 2
  const extraY = (svgH - contentH) / 2
  if (extraX > 0 || extraY > 0) {
    for (const n of layoutNodes) {
      n.x += extraX
      n.y += extraY
    }
    for (const g of layoutGroups) {
      g.x += extraX
      g.y += extraY
    }
  }

  // Round all coordinates to avoid floating-point artifacts in SVG
  for (const n of layoutNodes) {
    n.x = Math.round(n.x * 10) / 10
    n.y = Math.round(n.y * 10) / 10
    n.width = Math.round(n.width * 10) / 10
    n.height = Math.round(n.height * 10) / 10
  }
  for (const g of layoutGroups) {
    g.x = Math.round(g.x * 10) / 10
    g.y = Math.round(g.y * 10) / 10
    g.width = Math.round(g.width * 10) / 10
    g.height = Math.round(g.height * 10) / 10
  }

  // Build SVG — all coordinates are absolute, no transform needed
  const parts: string[] = []
  parts.push(
    `<svg viewBox="0 0 ${Math.round(svgW)} ${Math.round(svgH)}" xmlns="http://www.w3.org/2000/svg" font-family="Arial, 'Microsoft YaHei', sans-serif" style="background: white">`
  )
  parts.push(renderDefs())

  // Groups first (background)
  for (const g of layoutGroups) parts.push(renderGroupSvg(g, cfg))

  // Edges
  for (const e of layoutEdges) parts.push(renderEdgeSvg(e, cfg))

  // Nodes on top
  for (const n of layoutNodes) parts.push(renderNodeSvg(n, cfg))

  parts.push('</svg>')
  return parts.join('\n')
}
