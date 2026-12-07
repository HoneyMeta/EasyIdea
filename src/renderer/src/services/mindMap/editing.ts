/**
 * The user's own edits of a mind map. A node the user creates, renames or moves gets locked, so the
 * AI never renames, moves or deletes it afterwards. Every edit except folding can be undone.
 */
import { editMindMap } from './store'

/** Adds a topic under `parentId` ('' = a new root), after `afterId` when given; resolves with its id. */
export function addTopic(mapId: string, parentId: string, title: string, afterId?: string): Promise<string | null> {
  return editMindMap(mapId, 'edit', title, (tree) => {
    if (parentId) {
      const parent = tree.get(parentId)
      if (!parent) return 'parent is gone'
      if (parent.kind === 'question') return 'a question cannot have children'
      if (parent.collapsed) tree.setCollapsed(parentId, false)
    }
    const node = tree.add({ parentId, title, afterId, locked: true })
    return typeof node === 'string' ? node : { value: node.id }
  })
}

/** Adds a topic right after `siblingId`, under the same parent; resolves with its id. */
export function addSiblingTopic(mapId: string, siblingId: string, title: string): Promise<string | null> {
  return editMindMap(mapId, 'edit', title, (tree) => {
    const sibling = tree.get(siblingId)
    if (!sibling) return 'sibling is gone'
    const parentId = sibling.parentId && tree.has(sibling.parentId) ? sibling.parentId : ''
    const node = tree.add({ parentId, title, afterId: siblingId, locked: true })
    return typeof node === 'string' ? node : { value: node.id }
  })
}

export function renameNode(mapId: string, id: string, title: string): Promise<boolean | null> {
  return editMindMap(mapId, 'edit', title, (tree) => {
    const outcome = tree.rename(id, title, { asUser: true })
    return outcome === true ? { value: true } : outcome
  })
}

/** Moves `id` under `parentId` ('' = make it a root) and opens the new parent. */
export function moveNode(mapId: string, id: string, parentId: string): Promise<boolean | null> {
  return editMindMap(mapId, 'edit', id, (tree) => {
    const node = tree.get(id)
    if (!node) return 'node is gone'
    const outcome = tree.move(id, parentId, { asUser: true })
    if (outcome !== true) return outcome
    if (parentId) tree.setCollapsed(parentId, false)
    return { value: true }
  })
}

export function deleteNode(mapId: string, id: string): Promise<boolean | null> {
  return editMindMap(mapId, 'edit', id, (tree) => {
    const outcome = tree.remove(id, { asUser: true })
    return outcome === true ? { value: true } : outcome
  })
}

/** Folds or unfolds a node (a view setting: not undoable, does not lock). */
export function setFolded(mapId: string, id: string, collapsed: boolean): Promise<boolean | null> {
  return editMindMap(mapId, null, '', (tree) => {
    const outcome = tree.setCollapsed(id, collapsed)
    return outcome === true ? { value: true } : outcome
  })
}
