import type { ActionTool, ToolGroup } from './types'

/** Group and position of every code-block tool. */
const SLOTS = {
  expand: ['core', 20],
  'view-source': ['core', 12],
  copy: ['core', 11],
  download: ['core', 10],
  'download-png': ['quick', 32],
  'download-svg': ['quick', 31],
  'copy-image': ['quick', 30],
  wrap: ['quick', 20],
  run: ['quick', 11],
  'split-view': ['quick', 10]
} as const satisfies Record<string, readonly [ToolGroup, number]>

export type ToolId = keyof typeof SLOTS

/** The id, group and order of a tool, to spread into its definition. */
export function slot(id: ToolId): Pick<ActionTool, 'id' | 'type' | 'order'> {
  const [type, order] = SLOTS[id]
  return { id, type, order }
}

/** Left to right as the toolbar shows them. */
export const byPosition = (tools: ActionTool[]) => [...tools].sort((a, b) => b.order - a.order)
