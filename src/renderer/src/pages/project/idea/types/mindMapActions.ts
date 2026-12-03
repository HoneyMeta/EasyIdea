/**
 * Mind Map Action Types - AI action-based architecture
 */

export type MindMapAction =
  | {
      type: 'add_node'
      parentId: string
      label: string
      description?: string
      references?: string[]
      blocks?: unknown
      tempId?: string
    }
  | { type: 'edit_node'; nodeId: string; label?: string; description?: string; blocks?: unknown }
  | { type: 'delete_node'; nodeId: string }
  | { type: 'search_nodes'; query: string }
  | {
      type: 'add_side_connection'
      sourceId: string
      targetId: string
      connectionType: 'comparison' | 'reference' | 'dependency' | 'contradiction'
      label?: string
    }
  | { type: 'set_main_branch'; nodeId: string }

export interface AIActionResponse {
  actions: MindMapAction[]
  explanation: string
}

/** Serialized node info for prompt context */
export interface NodeInfo {
  id: string
  label: string
  description?: string
  annotation?: string
  isMainBranch?: boolean
  parentId?: string
  children?: string[]
}
