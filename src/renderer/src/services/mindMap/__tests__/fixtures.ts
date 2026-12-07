/** Rows for the mind map tests: `node('a', '', 'Area')` is a root topic, `leaf(...)` a question. */
import type { MindMapNodeRecord } from '@renderer/types/mindMap'

export const MAP = 'daily'

export function node(
  id: string,
  parentId: string,
  title: string,
  extra: Partial<MindMapNodeRecord> = {}
): MindMapNodeRecord {
  return { id, mapId: MAP, parentId, order: 0, title, kind: 'topic', createdAt: 1, updatedAt: 1, ...extra }
}

export const leaf = (id: string, parentId: string, title: string, extra: Partial<MindMapNodeRecord> = {}) =>
  node(id, parentId, title, { kind: 'question', questionId: `question-${id}`, ...extra })

/** Ids n1, n2, … */
export function idMaker(prefix = 'n') {
  let issued = 0
  return () => `${prefix}${++issued}`
}
