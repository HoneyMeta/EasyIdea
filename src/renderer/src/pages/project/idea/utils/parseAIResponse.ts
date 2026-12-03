/**
 * Parse AI Response - extract action JSON from AI text output
 */
import type { AIActionResponse, MindMapAction } from '../types/mindMapActions'

/**
 * Parse AI response text into AIActionResponse.
 * Tries multiple strategies:
 * 1. Extract {"actions":[...], "explanation":"..."} block
 * 2. Extract bare [...] array and wrap as add_node actions
 * 3. Fallback to empty
 */
export function parseAIResponse(text: string, existingNodeIds: Set<string>): AIActionResponse {
  const balancedActionObject = extractBalancedJsonCandidates(text, '{', '}')
    .map((candidate) => safeParseJson(candidate))
    .find((candidate) => candidate && Array.isArray(candidate.actions))
  if (balancedActionObject) {
    const validActions = validateActions(balancedActionObject.actions, existingNodeIds)
    return { actions: validActions, explanation: balancedActionObject.explanation || '' }
  }

  // Strategy 1: Full action response format
  const actionBlockMatch = text.match(
    /\{[\s\S]*?"actions"\s*:\s*\[[\s\S]*?\][\s\S]*?"explanation"\s*:\s*"[\s\S]*?"\s*\}/
  )
  if (actionBlockMatch) {
    try {
      const parsed = JSON.parse(actionBlockMatch[0])
      if (Array.isArray(parsed.actions)) {
        const validActions = validateActions(parsed.actions, existingNodeIds)
        return { actions: validActions, explanation: parsed.explanation || '' }
      }
    } catch {
      /* fall through */
    }
  }

  // Strategy 1b: actions array without explanation
  const actionsOnlyMatch = text.match(/\{\s*"actions"\s*:\s*(\[[\s\S]*?\])\s*\}/)
  if (actionsOnlyMatch) {
    try {
      const actions = JSON.parse(actionsOnlyMatch[1])
      if (Array.isArray(actions)) {
        const validActions = validateActions(actions, existingNodeIds)
        return { actions: validActions, explanation: '' }
      }
    } catch {
      /* fall through */
    }
  }

  // Strategy 2: Bare JSON array (old format) → convert to add_node actions
  const balancedArray = extractBalancedJsonCandidates(text, '[', ']')[0]
  if (balancedArray) {
    try {
      const items = JSON.parse(balancedArray)
      if (Array.isArray(items) && items.length > 0) {
        // Check if these are already action objects
        if (items[0].type && typeof items[0].type === 'string') {
          const validActions = validateActions(items, existingNodeIds)
          return { actions: validActions, explanation: '' }
        }
        // Old format: {label, description} → convert
        // Cannot convert without parentId context, return as-is for caller to handle
        return { actions: [], explanation: '__LEGACY_FORMAT__' }
      }
    } catch {
      /* fall through */
    }
  }

  return { actions: [], explanation: '' }
}

function safeParseJson(value: string): any | null {
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

function extractBalancedJsonCandidates(text: string, open: '{' | '[', close: '}' | ']'): string[] {
  const candidates: string[] = []
  for (let start = text.indexOf(open); start !== -1; start = text.indexOf(open, start + 1)) {
    const candidate = extractBalancedJson(text, start, open, close)
    if (candidate) candidates.push(candidate)
  }
  return candidates
}

function extractBalancedJson(text: string, startIndex: number, open: string, close: string): string | null {
  let depth = 0
  let inString = false
  let escape = false

  for (let index = startIndex; index < text.length; index++) {
    const char = text[index]
    if (escape) {
      escape = false
      continue
    }
    if (char === '\\') {
      escape = true
      continue
    }
    if (char === '"') {
      inString = !inString
      continue
    }
    if (inString) continue
    if (char === open) depth++
    if (char === close) depth--
    if (depth === 0) return text.slice(startIndex, index + 1)
  }

  return null
}

const VALID_ACTION_TYPES = new Set([
  'add_node',
  'edit_node',
  'delete_node',
  'search_nodes',
  'add_side_connection',
  'set_main_branch'
])

const VALID_CONNECTION_TYPES = new Set(['comparison', 'reference', 'dependency', 'contradiction'])

function validateActions(actions: any[], existingNodeIds: Set<string>): MindMapAction[] {
  // Collect tempIds declared in earlier add_node actions for forward reference
  const declaredTempIds = new Set<string>()

  return actions.filter((a) => {
    if (!a || typeof a.type !== 'string' || !VALID_ACTION_TYPES.has(a.type)) return false
    switch (a.type) {
      case 'add_node': {
        const parentValid =
          typeof a.parentId === 'string' && (existingNodeIds.has(a.parentId) || declaredTempIds.has(a.parentId))
        if (!parentValid || typeof a.label !== 'string') return false
        // Register tempId for subsequent actions
        if (a.tempId && typeof a.tempId === 'string') {
          declaredTempIds.add(a.tempId)
        }
        return true
      }
      case 'edit_node':
        return typeof a.nodeId === 'string' && existingNodeIds.has(a.nodeId)
      case 'delete_node':
        return typeof a.nodeId === 'string' && existingNodeIds.has(a.nodeId) && a.nodeId !== 'root'
      case 'search_nodes':
        return typeof a.query === 'string'
      case 'add_side_connection':
        return (
          typeof a.sourceId === 'string' &&
          typeof a.targetId === 'string' &&
          (existingNodeIds.has(a.sourceId) || declaredTempIds.has(a.sourceId)) &&
          (existingNodeIds.has(a.targetId) || declaredTempIds.has(a.targetId)) &&
          VALID_CONNECTION_TYPES.has(a.connectionType)
        )
      case 'set_main_branch':
        return typeof a.nodeId === 'string' && existingNodeIds.has(a.nodeId)
      default:
        return false
    }
  }) as MindMapAction[]
}

/**
 * Extract action blocks from chat messages.
 * Supports multiple formats:
 * 1. ```actions [...] ```
 * 2. ```json {"actions": [...]} ```
 * 3. {"actions": [...]} JSON block in text
 * 4. Bare action array [{"type": "add_node", ...}]
 */
export function extractActionsFromChat(text: string): MindMapAction[] | null {
  // Strategy 1: ```actions [...] ``` block
  const blockMatch = text.match(/```actions\s*\n?([\s\S]*?)```/)
  if (blockMatch) {
    try {
      const parsed = JSON.parse(blockMatch[1].trim())
      if (Array.isArray(parsed)) return parsed as MindMapAction[]
      if (parsed.actions && Array.isArray(parsed.actions)) return parsed.actions as MindMapAction[]
    } catch {
      /* fall through */
    }
  }

  // Strategy 2: ```json {...} ``` block containing actions
  const jsonBlockMatch = text.match(/```json\s*\n?([\s\S]*?)```/)
  if (jsonBlockMatch) {
    try {
      const parsed = JSON.parse(jsonBlockMatch[1].trim())
      if (parsed.actions && Array.isArray(parsed.actions)) return parsed.actions as MindMapAction[]
      if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].type) return parsed as MindMapAction[]
    } catch {
      /* fall through */
    }
  }

  // Strategy 3: {"actions": [...]} JSON in plain text
  const actionsJsonMatch = text.match(/\{\s*"actions"\s*:\s*(\[[\s\S]*?\])\s*\}/)
  if (actionsJsonMatch) {
    try {
      const actions = JSON.parse(actionsJsonMatch[1])
      if (Array.isArray(actions) && actions.length > 0 && actions[0].type) {
        return actions as MindMapAction[]
      }
    } catch {
      /* fall through */
    }
  }

  // Strategy 4: Bare array [{"type": "add_node", ...}]
  const bareMatch = text.match(
    /\[\s*\{\s*"type"\s*:\s*"(?:add_node|edit_node|delete_node|set_main_branch|add_side_connection)"[\s\S]*?\}\s*\]/
  )
  if (bareMatch) {
    try {
      const actions = JSON.parse(bareMatch[0])
      if (Array.isArray(actions)) return actions as MindMapAction[]
    } catch {
      /* fall through */
    }
  }

  return null
}
