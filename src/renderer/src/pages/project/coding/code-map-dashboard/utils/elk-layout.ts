import dagre from '@dagrejs/dagre'
import type { GraphIssue } from '@understand-anything/core/schema'

import { NODE_HEIGHT, NODE_WIDTH } from './layout'

export interface ElkChild {
  id: string
  width?: number
  height?: number
  /** Set by ELK after layout; absent on input. Downstream consumers must default. */
  x?: number
  y?: number
  children?: ElkChild[]
  parentId?: string
}

export interface ElkEdge {
  id: string
  sources: string[]
  targets: string[]
}

export interface ElkInput {
  id: string
  children: ElkChild[]
  edges: ElkEdge[]
  layoutOptions?: Record<string, string>
}

// Keep ELK fallback dimensions in lockstep with the dagre/force NODE
// dimensions in utils/layout.ts so layouts stay collision-consistent
// during the migration.
const DEFAULT_NODE_WIDTH = NODE_WIDTH
const DEFAULT_NODE_HEIGHT = NODE_HEIGHT

interface RepairOptions {
  strict?: boolean
}

interface RepairResult {
  input: ElkInput
  issues: GraphIssue[]
}

function makeIssue(level: GraphIssue['level'], category: string, message: string): GraphIssue {
  return { level, category, message }
}

function maybeThrow(strict: boolean | undefined, issue: GraphIssue): void {
  if (strict) throw new Error(`[ELK repair] ${issue.level}: ${issue.message}`)
}

export function repairElkInput(input: ElkInput, opts: RepairOptions = {}): RepairResult {
  const issues: GraphIssue[] = []
  const strict = opts.strict

  // 1. ensureNodeDimensions
  let dimsAdded = 0
  const fillDims = (children: ElkChild[]): ElkChild[] =>
    children.map((c) => {
      const next: ElkChild = { ...c }
      if (next.width == null || next.height == null) {
        next.width = next.width ?? DEFAULT_NODE_WIDTH
        next.height = next.height ?? DEFAULT_NODE_HEIGHT
        dimsAdded++
      }
      if (next.children) next.children = fillDims(next.children)
      return next
    })
  const childrenA = fillDims(input.children)
  if (dimsAdded > 0) {
    const issue = makeIssue(
      'auto-corrected',
      'elk-missing-dimensions',
      `Set default dimensions on ${dimsAdded} node(s) missing width/height.`
    )
    issues.push(issue)
    maybeThrow(strict, issue)
  }

  // 2. dedupeNodeIds (per parent)
  let dupesRemoved = 0
  const dedupe = (children: ElkChild[]): ElkChild[] => {
    const seen = new Set<string>()
    const out: ElkChild[] = []
    for (const c of children) {
      if (seen.has(c.id)) {
        dupesRemoved++
        continue
      }
      seen.add(c.id)
      out.push({
        ...c,
        children: c.children ? dedupe(c.children) : undefined
      })
    }
    return out
  }
  const childrenB = dedupe(childrenA)
  if (dupesRemoved > 0) {
    const issue = makeIssue('auto-corrected', 'elk-duplicate-id', `Removed ${dupesRemoved} duplicate child id(s).`)
    issues.push(issue)
    maybeThrow(strict, issue)
  }

  // 3. dropOrphanChildren — children whose parentId references nonexistent parent
  const allIds = new Set<string>()
  const walk = (children: ElkChild[]) => {
    for (const c of children) {
      allIds.add(c.id)
      if (c.children) walk(c.children)
    }
  }
  walk(childrenB)
  let orphanChildren = 0
  const childrenC = childrenB.filter((c) => {
    if (c.parentId && !allIds.has(c.parentId)) {
      orphanChildren++
      return false
    }
    return true
  })
  if (orphanChildren > 0) {
    const issue = makeIssue(
      'dropped',
      'elk-orphan-parent',
      `Dropped ${orphanChildren} child(ren) with missing parent reference.`
    )
    issues.push(issue)
    maybeThrow(strict, issue)
  }

  // 4. dropOrphanEdges
  let orphanEdges = 0
  const edges = input.edges.filter((e) => {
    const ok = e.sources.every((s) => allIds.has(s)) && e.targets.every((t) => allIds.has(t))
    if (!ok) {
      orphanEdges++
      return false
    }
    return true
  })
  if (orphanEdges > 0) {
    const issue = makeIssue(
      'dropped',
      'elk-orphan-edge',
      `Dropped ${orphanEdges} edge(s) referencing nonexistent nodes.`
    )
    issues.push(issue)
    maybeThrow(strict, issue)
  }

  // 5. dropCircularContainment
  const parentOf = new Map<string, string>()
  const fillParents = (children: ElkChild[], parent?: string) => {
    for (const c of children) {
      if (parent) parentOf.set(c.id, parent)
      if (c.children) fillParents(c.children, c.id)
    }
  }
  fillParents(childrenC)
  let cyclesRemoved = 0
  const isCyclic = (id: string): boolean => {
    const seen = new Set<string>()
    let cur = parentOf.get(id)
    while (cur) {
      if (cur === id || seen.has(cur)) return true
      seen.add(cur)
      cur = parentOf.get(cur)
    }
    return false
  }
  const stripCycles = (children: ElkChild[]): ElkChild[] =>
    children
      .filter((c) => {
        if (isCyclic(c.id)) {
          cyclesRemoved++
          return false
        }
        return true
      })
      .map((c) => ({
        ...c,
        children: c.children ? stripCycles(c.children) : undefined
      }))
  const childrenD = stripCycles(childrenC)
  if (cyclesRemoved > 0) {
    const issue = makeIssue(
      'dropped',
      'elk-containment-cycle',
      `Dropped ${cyclesRemoved} node(s) in containment cycles.`
    )
    issues.push(issue)
    maybeThrow(strict, issue)
  }

  return {
    input: { ...input, children: childrenD, edges },
    issues
  }
}

// ---------------------------------------------------------------------------
// Layered layout (dagre)
//
// The input/output format is ELK's JSON graph (children with width/height,
// edges with sources/targets, `elk.*` layout options), which the dashboard
// views build. The layout itself runs on dagre: ELK (elkjs) is EPL-2.0, which
// is not compatible with the GPL family. Supported options: `elk.direction`,
// `elk.spacing.nodeNode`, `elk.layered.spacing.nodeNodeBetweenLayers` and
// `elk.padding`; the others are ELK tuning knobs and are ignored. Like ELK,
// node positions are top-left corners relative to the parent, offset by the
// padding, and a node with children is sized to fit its laid-out children.
// ---------------------------------------------------------------------------

interface Padding {
  top: number
  left: number
  right: number
  bottom: number
}

interface LayeredOptions {
  rankdir: 'TB' | 'BT' | 'LR' | 'RL'
  nodesep: number
  ranksep: number
  padding: Padding
}

// ELK's own defaults for the layered algorithm.
const ELK_DEFAULT_SPACING = 20
const ELK_DEFAULT_PADDING = 12

function readOption(options: Record<string, string> | undefined, key: string): string | undefined {
  if (!options) return undefined
  return options[`elk.${key}`] ?? options[`org.eclipse.elk.${key}`] ?? options[key]
}

function readNumber(options: Record<string, string> | undefined, key: string, fallback: number): number {
  const value = Number.parseFloat(readOption(options, key) ?? '')
  return Number.isFinite(value) && value >= 0 ? value : fallback
}

function readPadding(options: Record<string, string> | undefined): Padding {
  const padding: Padding = {
    top: ELK_DEFAULT_PADDING,
    left: ELK_DEFAULT_PADDING,
    right: ELK_DEFAULT_PADDING,
    bottom: ELK_DEFAULT_PADDING
  }
  const raw = readOption(options, 'padding')
  if (!raw) return padding
  for (const match of raw.matchAll(/(top|left|right|bottom)\s*=\s*(-?\d+(?:\.\d+)?)/g)) {
    padding[match[1] as keyof Padding] = Math.max(0, Number(match[2]))
  }
  return padding
}

function readLayeredOptions(options: Record<string, string> | undefined): LayeredOptions {
  const direction = (readOption(options, 'direction') ?? '').toUpperCase()
  const rankdir = direction === 'DOWN' ? 'TB' : direction === 'UP' ? 'BT' : direction === 'LEFT' ? 'RL' : 'LR'
  return {
    rankdir,
    nodesep: readNumber(options, 'spacing.nodeNode', ELK_DEFAULT_SPACING),
    ranksep: readNumber(options, 'layered.spacing.nodeNodeBetweenLayers', ELK_DEFAULT_SPACING),
    padding: readPadding(options)
  }
}

/**
 * Lays out one level of the graph (nested children first, so compound
 * nodes have their final size). Returns positioned copies of `children`
 * and the size of the area they occupy, padding included.
 */
function layoutLevel(
  children: ElkChild[],
  edges: ElkEdge[],
  options: LayeredOptions
): { children: ElkChild[]; width: number; height: number } {
  const sized = children.map((child) => {
    const next: ElkChild = { ...child }
    if (child.children && child.children.length > 0) {
      const inner = layoutLevel(child.children, edges, options)
      next.children = inner.children
      next.width = inner.width
      next.height = inner.height
    }
    return next
  })

  const { padding } = options
  if (sized.length === 0) {
    return { children: sized, width: padding.left + padding.right, height: padding.top + padding.bottom }
  }

  const g = new dagre.graphlib.Graph({ multigraph: true })
  g.setGraph({
    rankdir: options.rankdir,
    nodesep: options.nodesep,
    ranksep: options.ranksep,
    marginx: 0,
    marginy: 0
  })
  g.setDefaultEdgeLabel(() => ({}))

  const ids = new Set<string>()
  for (const child of sized) {
    ids.add(child.id)
    g.setNode(child.id, {
      width: child.width ?? DEFAULT_NODE_WIDTH,
      height: child.height ?? DEFAULT_NODE_HEIGHT
    })
  }

  // Edges between siblings of this level (hyperedges become every
  // source/target pair). Edges that leave the level do not affect it.
  for (const edge of edges) {
    if (!edge.sources.every((s) => ids.has(s)) || !edge.targets.every((t) => ids.has(t))) continue
    for (const source of edge.sources) {
      for (const target of edge.targets) {
        g.setEdge(source, target, {}, `${edge.id}:${source}->${target}`)
      }
    }
  }

  dagre.layout(g)

  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  const placed = sized.map((child) => {
    const node = g.node(child.id)
    const width = child.width ?? DEFAULT_NODE_WIDTH
    const height = child.height ?? DEFAULT_NODE_HEIGHT
    const x = (node?.x ?? width / 2) - width / 2
    const y = (node?.y ?? height / 2) - height / 2
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x + width)
    maxY = Math.max(maxY, y + height)
    return { ...child, x, y, width, height }
  })

  const shiftX = padding.left - minX
  const shiftY = padding.top - minY
  return {
    children: placed.map((child) => ({ ...child, x: child.x + shiftX, y: child.y + shiftY })),
    width: maxX - minX + padding.left + padding.right,
    height: maxY - minY + padding.top + padding.bottom
  }
}

export interface ElkLayoutOptions {
  strict?: boolean
}

export interface ElkLayoutResult {
  positioned: ElkInput
  issues: GraphIssue[]
}

export async function applyElkLayout(input: ElkInput, opts: ElkLayoutOptions = {}): Promise<ElkLayoutResult> {
  const { input: repaired, issues } = repairElkInput(input, opts)
  try {
    const { children } = layoutLevel(repaired.children, repaired.edges, readLayeredOptions(repaired.layoutOptions))
    return { positioned: { ...repaired, children }, issues }
  } catch (err) {
    const fatal: GraphIssue = {
      level: 'fatal',
      category: 'elk-layout-failed',
      message:
        `Graph layout failed: ${err instanceof Error ? err.message : String(err)}. ` +
        `This looks like a dashboard rendering bug — please file an issue with the copied error.`
    }
    if (opts.strict) throw err
    return { positioned: { ...repaired, children: [], edges: [] }, issues: [...issues, fatal] }
  }
}
