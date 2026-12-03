/**
 * Action Executor - applies MindMapActions to nodes/edges
 */
import type { Edge, Node } from '@xyflow/react'
import { v4 as uuid } from 'uuid'

import type { MindMapNodeData } from '../components/MindMapNode'
import type { MindMapAction } from '../types/mindMapActions'
import { mergeIdeaBlocksForEdit, normalizeIdeaBlocks } from './ideaBlocks'
import { layoutTree } from './layoutTree'
import { normalizeIdeaText } from './normalizeIdeaText'

export interface ExecuteResult {
  nodes: Node<MindMapNodeData>[]
  edges: Edge[]
  searchResults?: Array<{ id: string; label: string; description?: string }>
}

/**
 * Execute a list of actions against current nodes/edges.
 * Returns new nodes/edges with layout applied.
 */
export function executeActions(
  currentNodes: Node<MindMapNodeData>[],
  currentEdges: Edge[],
  actions: MindMapAction[]
): ExecuteResult {
  let nodes = [...currentNodes]
  let edges = [...currentEdges]
  let searchResults: ExecuteResult['searchResults']

  // tempId → realId mapping for multi-level node creation
  const tempIdMap = new Map<string, string>()

  const resolveId = (id: string): string | undefined => {
    if (tempIdMap.has(id)) return tempIdMap.get(id)!
    if (nodes.find((n) => n.id === id)) return id
    return undefined
  }

  for (const action of actions) {
    switch (action.type) {
      case 'add_node': {
        const realParentId = resolveId(action.parentId)
        if (!realParentId) break
        const newId = uuid()
        const blocks = normalizeIdeaBlocks(action.blocks)
        // Record tempId mapping if provided
        if (action.tempId) {
          tempIdMap.set(action.tempId, newId)
        }
        nodes.push({
          id: newId,
          type: 'mindMapNode',
          position: { x: 0, y: 0 },
          data: {
            label: normalizeIdeaText(action.label),
            description: normalizeIdeaText(action.description),
            relatedPapers: action.references,
            ...(blocks ? { blocks, viewMode: 'detail' as const } : {})
          }
        })
        edges.push({
          id: `e-${realParentId}-${newId}`,
          source: realParentId,
          target: newId
        })
        break
      }

      case 'edit_node': {
        const idx = nodes.findIndex((n) => n.id === action.nodeId)
        if (idx === -1) break
        const node = nodes[idx]
        const originalLabel = node.data.originalLabel ?? node.data.label
        const originalDescription = node.data.originalDescription ?? node.data.description
        const blocks = action.blocks !== undefined ? mergeIdeaBlocksForEdit(node.data.blocks, action.blocks) : undefined
        nodes[idx] = {
          ...node,
          data: {
            ...node.data,
            label: action.label !== undefined ? normalizeIdeaText(action.label) : node.data.label,
            description:
              action.description !== undefined ? normalizeIdeaText(action.description) : node.data.description,
            ...(action.blocks !== undefined
              ? { blocks, viewMode: blocks?.length ? ('detail' as const) : node.data.viewMode }
              : {}),
            originalLabel,
            originalDescription
          }
        }
        break
      }

      case 'delete_node': {
        if (action.nodeId === 'root') break
        const collectDescendants = (nid: string): string[] => {
          const childEdges = edges.filter((e) => e.source === nid)
          return [nid, ...childEdges.flatMap((e) => collectDescendants(e.target))]
        }
        const toDelete = new Set(collectDescendants(action.nodeId))
        nodes = nodes.filter((n) => !toDelete.has(n.id))
        edges = edges.filter((e) => !toDelete.has(e.source) && !toDelete.has(e.target))
        break
      }

      case 'search_nodes': {
        const query = action.query.toLowerCase()
        searchResults = nodes
          .filter(
            (n) =>
              n.data.label.toLowerCase().includes(query) ||
              (n.data.description && n.data.description.toLowerCase().includes(query))
          )
          .map((n) => ({ id: n.id, label: n.data.label, description: n.data.description }))
        break
      }

      case 'add_side_connection': {
        const realSourceId = resolveId(action.sourceId)
        const realTargetId = resolveId(action.targetId)
        if (!realSourceId || !realTargetId) break
        const sideEdgeId = `side-${realSourceId}-${realTargetId}`
        if (edges.find((e) => e.id === sideEdgeId)) break
        edges.push({
          id: sideEdgeId,
          source: realSourceId,
          target: realTargetId,
          type: 'sideConnection',
          data: {
            isSideConnection: true,
            connectionType: action.connectionType,
            label: action.label !== undefined ? normalizeIdeaText(action.label) : undefined
          }
        })
        break
      }

      case 'set_main_branch': {
        // Just mark the node — IdeaPage handles path computation
        const mbIdx = nodes.findIndex((n) => n.id === action.nodeId)
        if (mbIdx !== -1) {
          nodes[mbIdx] = {
            ...nodes[mbIdx],
            data: { ...nodes[mbIdx].data }
          }
        }
        break
      }
    }
  }

  // Apply layout
  nodes = layoutTree(nodes, edges)
  return { nodes, edges, searchResults }
}
