/**
 * Read-only views of a mind map's node rows: children by parent, ancestors, subtrees, the
 * Markdown outline and search. Everything here is pure.
 */
import type { MindMapNodeRecord } from '@renderer/types/mindMap'

export interface MindMapIndex {
  byId: ReadonlyMap<string, MindMapNodeRecord>
  /** children of each parent id ('' = the roots), in sibling order */
  children: ReadonlyMap<string, MindMapNodeRecord[]>
}

const bySiblingOrder = (left: MindMapNodeRecord, right: MindMapNodeRecord) =>
  left.order - right.order || left.createdAt - right.createdAt || left.id.localeCompare(right.id)

/**
 * Indexes the rows of one map. A row whose parent is missing (or that would close a cycle) is
 * treated as a root, so every row stays reachable.
 */
export function indexMindMap(nodes: readonly MindMapNodeRecord[]): MindMapIndex {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const children = new Map<string, MindMapNodeRecord[]>()
  for (const node of nodes) {
    const parentId = node.parentId && byId.has(node.parentId) && !closesCycle(byId, node) ? node.parentId : ''
    const list = children.get(parentId)
    if (list) list.push(node)
    else children.set(parentId, [node])
  }
  for (const list of children.values()) list.sort(bySiblingOrder)
  return { byId, children }
}

/** True when walking up from `node` comes back to it. */
function closesCycle(byId: ReadonlyMap<string, MindMapNodeRecord>, node: MindMapNodeRecord): boolean {
  const seen = new Set([node.id])
  let parentId = node.parentId
  while (parentId) {
    if (seen.has(parentId)) return true
    seen.add(parentId)
    parentId = byId.get(parentId)?.parentId || ''
  }
  return false
}

export const rootsOf = (index: MindMapIndex) => index.children.get('') ?? []

export const childrenOf = (index: MindMapIndex, id: string) => index.children.get(id) ?? []

/** The effective parent id: '' for roots and for rows whose parent is gone. */
export function parentOf(index: MindMapIndex, id: string): string {
  const node = index.byId.get(id)
  if (!node?.parentId || !index.byId.has(node.parentId)) return ''
  return childrenOf(index, node.parentId).some((child) => child.id === id) ? node.parentId : ''
}

/** Ancestors of `id` from its root down to its parent. */
export function ancestorsOf(index: MindMapIndex, id: string): MindMapNodeRecord[] {
  const chain: MindMapNodeRecord[] = []
  let parentId = parentOf(index, id)
  while (parentId) {
    const parent = index.byId.get(parentId)
    if (!parent) break
    chain.unshift(parent)
    parentId = parentOf(index, parentId)
  }
  return chain
}

/** The root of the tree `id` belongs to. */
export function rootOf(index: MindMapIndex, id: string): MindMapNodeRecord | undefined {
  return ancestorsOf(index, id)[0] ?? index.byId.get(id)
}

/** Ids of `id` and everything below it. */
export function subtreeIds(index: MindMapIndex, id: string): string[] {
  const ids: string[] = []
  const stack = [id]
  while (stack.length > 0) {
    const current = stack.pop()!
    ids.push(current)
    for (const child of childrenOf(index, current)) stack.push(child.id)
  }
  return ids
}

/** True when `nodeId` is `ancestorId` or lies below it. */
export function isWithin(index: MindMapIndex, ancestorId: string, nodeId: string): boolean {
  if (ancestorId === nodeId) return true
  return ancestorsOf(index, nodeId).some((node) => node.id === ancestorId)
}

/** Question leaves at or below `id`. */
export function countQuestions(index: MindMapIndex, id: string): number {
  return subtreeIds(index, id).filter((nodeId) => index.byId.get(nodeId)?.kind === 'question').length
}

/** Titles from the root down to `id`. */
export const pathTitles = (index: MindMapIndex, id: string): string[] =>
  [...ancestorsOf(index, id), index.byId.get(id)]
    .filter((node): node is MindMapNodeRecord => !!node)
    .map((node) => node.title)

/** An order value after every sibling under `parentId`. */
export function orderAfterLast(index: MindMapIndex, parentId: string): number {
  const siblings = childrenOf(index, parentId)
  return siblings.length ? siblings[siblings.length - 1].order + 1 : 0
}

/** An order value right after `siblingId` (between it and the next sibling). */
export function orderAfter(index: MindMapIndex, siblingId: string): number {
  const siblings = childrenOf(index, parentOf(index, siblingId))
  const at = siblings.findIndex((node) => node.id === siblingId)
  if (at < 0) return orderAfterLast(index, parentOf(index, siblingId))
  const next = siblings[at + 1]
  return next ? (siblings[at].order + next.order) / 2 : siblings[at].order + 1
}

/** Every node in depth-first order with its depth (roots are depth 0). */
export function walk(index: MindMapIndex): Array<{ node: MindMapNodeRecord; depth: number }> {
  const out: Array<{ node: MindMapNodeRecord; depth: number }> = []
  const visit = (node: MindMapNodeRecord, depth: number) => {
    out.push({ node, depth })
    for (const child of childrenOf(index, node.id)) visit(child, depth + 1)
  }
  for (const root of rootsOf(index)) visit(root, 0)
  return out
}

/** The whole map as a Markdown outline: a heading, then one nested bullet per node. */
export function outlineMarkdown(index: MindMapIndex, title: string, options: { maxChars?: number } = {}): string {
  const lines = [`# ${title}`, '']
  let size = lines[0].length
  let cut = 0
  for (const { node, depth } of walk(index)) {
    const line = `${'  '.repeat(depth)}- ${node.title.replace(/\s+/g, ' ').trim()}`
    if (options.maxChars && size + line.length + 1 > options.maxChars) {
      cut += 1
      continue
    }
    size += line.length + 1
    lines.push(line)
  }
  if (cut > 0) lines.push('', `(… ${cut} more)`)
  return lines.join('\n')
}

const normalise = (text: string) => text.toLocaleLowerCase().replace(/\s+/g, ' ').trim()

/** Ids of the nodes whose title contains `query` (case and spacing ignored); none for a blank query. */
export function searchNodes(index: MindMapIndex, query: string): string[] {
  const wanted = normalise(query)
  if (!wanted) return []
  return walk(index)
    .filter(({ node }) => normalise(node.title).includes(wanted))
    .map(({ node }) => node.id)
}

/** The ancestors of `ids` (not the ids themselves): the nodes that must be open to show them. */
export function ancestorIdsOf(index: MindMapIndex, ids: readonly string[]): Set<string> {
  const open = new Set<string>()
  for (const id of ids) for (const ancestor of ancestorsOf(index, id)) open.add(ancestor.id)
  return open
}
