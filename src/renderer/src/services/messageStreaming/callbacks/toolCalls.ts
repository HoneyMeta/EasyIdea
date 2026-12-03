/**
 * Tool calls. Each call id gets one tool block; it is created when the call is announced (or
 * when its arguments start streaming), kept pending while arguments arrive and finished with
 * the result. Results of the builtin web search also get a citation block.
 */
import { loggerService } from '@logger'
import type { MCPToolResponse, NormalToolResponse } from '@renderer/types'
import { WebSearchSource } from '@renderer/types'
import type { ToolMessageBlock } from '@renderer/types/newMessage'
import { MessageBlockStatus as Status, MessageBlockType as Kind } from '@renderer/types/newMessage'
import { createCitationBlock, createToolBlock } from '@renderer/utils/messageUtils/create'

import type { ReplyContext } from './context'

const log = loggerService.withContext('StreamTools')

type ToolCallUpdate = MCPToolResponse | NormalToolResponse

/**
 * Copies a value into plain storable data: errors become `{ name, message, stack }`, dates ISO
 * strings, functions a `[Function name]` label. Shared and cyclic references are kept as
 * shared and cyclic references to the copy.
 */
function toPlainData(value: unknown, copies: WeakMap<object, unknown>): unknown {
  if (value instanceof Error) {
    return { name: value.name || null, message: value.message || null, stack: value.stack || null }
  }
  if (value === null || value === undefined) return value
  const kind = typeof value
  if (kind === 'string' || kind === 'number' || kind === 'boolean') return value
  if (kind === 'function') return `[Function ${(value as { name?: string }).name || 'anonymous'}]`
  if (kind !== 'object') return `${String(value)}`
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) return value.map((item) => toPlainData(item, copies))

  const known = copies.get(value as object)
  if (known) return known
  const copy: Record<string, unknown> = {}
  copies.set(value as object, copy)
  for (const [key, entry] of Object.entries(value as object)) copy[key] = toPlainData(entry, copies)
  return copy
}

const storable = <U extends ToolCallUpdate>(update: U): U => toPlainData(update, new WeakMap()) as U

/** Block fields that describe a tool call still waiting for its result. */
const waitingFields = (update: ToolCallUpdate) => ({
  toolName: update.tool.name,
  status: Status.PENDING,
  metadata: { rawMcpToolResponse: update }
})

/** Final call statuses; anything else is ignored when a call is reported finished. */
const OUTCOME = new Map<string, Status>([
  ['done', Status.SUCCESS],
  ['cancelled', Status.SUCCESS],
  ['error', Status.ERROR]
])

export function createToolHandlers(ctx: ReplyContext) {
  const blockByCall = new Map<string, string>()
  let searchCitationId: string | null = null

  /** Hands the placeholder to this call, or starts a new tool block for it. */
  const openBlockFor = (callId: string, update: ToolCallUpdate): string => {
    if (ctx.blocks.hasInitialPlaceholder) {
      const placeholderId = ctx.blocks.initialPlaceholderBlockId!
      ctx.blocks.smartBlockUpdate(placeholderId, { type: Kind.TOOL, ...waitingFields(update) }, Kind.TOOL)
      blockByCall.set(callId, placeholderId)
      return placeholderId
    }
    const block = createToolBlock(ctx.messageId, callId, waitingFields(update))
    void ctx.blocks.handleBlockTransition(block, Kind.TOOL)
    blockByCall.set(callId, block.id)
    return block.id
  }

  return {
    onToolCallPending(update: ToolCallUpdate) {
      const stored = storable(update)
      log.debug('onToolCallPending', update)
      if (ctx.blocks.hasInitialPlaceholder || update.status === 'pending') {
        openBlockFor(update.id, stored)
      } else {
        log.warn(`Tool call ${update.id} announced with status ${update.status}; ignored`)
      }
    },

    onToolArgumentStreaming(update: ToolCallUpdate) {
      const stored = storable(update)
      const blockId = blockByCall.get(stored.id) ?? openBlockFor(stored.id, stored)
      const waiting = { status: Status.PENDING, metadata: { rawMcpToolResponse: stored } }
      ctx.blocks.smartBlockUpdate(blockId, waiting as Partial<ToolMessageBlock>, Kind.TOOL)
    },

    onToolCallComplete(update: ToolCallUpdate) {
      const stored = storable(update)
      const blockId = blockByCall.get(stored.id)
      blockByCall.delete(stored.id)

      const outcome = OUTCOME.get(stored.status)
      if (!outcome) {
        log.warn(`Tool call ${stored.id} finished with status ${stored.status}; ignored`)
        return
      }
      if (!blockId) {
        log.error(`Tool call ${stored.id} finished but never had a block`)
        return
      }

      const result: Partial<ToolMessageBlock> = { content: stored.response, status: outcome }
      result.metadata = { rawMcpToolResponse: stored }
      if (outcome === Status.ERROR) {
        result.error = { message: 'Tool execution failed/error', details: stored.response, name: null, stack: null }
      }
      ctx.blocks.smartBlockUpdate(blockId, result, Kind.TOOL, true)

      if (stored.tool.name !== 'builtin_web_search' || !stored.response) return
      const response = { results: stored.response, source: WebSearchSource.WEBSEARCH }
      const citation = createCitationBlock(ctx.messageId, { response }, { status: Status.SUCCESS })
      searchCitationId = citation.id
      void ctx.blocks.handleBlockTransition(citation, Kind.CITATION)
    },

    /** Citation block made from the last builtin web search result. */
    citationBlockId: () => searchCitationId
  }
}
