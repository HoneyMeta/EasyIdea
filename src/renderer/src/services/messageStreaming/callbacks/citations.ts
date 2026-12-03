/**
 * Search results that arrive as their own stream events: the provider's own web search
 * (`LLM_WEB_SEARCH_*`) and results of external tools (`EXTERNEL_TOOL_*`). Both fill one citation
 * block per reply; provider results are also referenced from the first answer text block.
 */
import { loggerService } from '@logger'
import type { ExternalToolResult, WebSearchResponse } from '@renderer/types'
import type { CitationMessageBlock } from '@renderer/types/newMessage'
import { MessageBlockStatus as Status, MessageBlockType as Kind } from '@renderer/types/newMessage'
import { createCitationBlock } from '@renderer/utils/messageUtils/create'

import type { ReplyContext } from './context'
import { currentReply, mainTextBlocksOf } from './context'

const log = loggerService.withContext('StreamCitations')

export function createCitationHandlers(ctx: ReplyContext) {
  let ownId: string | null = null

  /** Adds `reference` to the citation references of the reply's first text block, if it has one. */
  const referenceFromFirstText = (reference: Record<string, unknown>) => {
    const [firstText] = mainTextBlocksOf(ctx, currentReply(ctx))
    if (!firstText) return
    const citationReferences = [...(firstText.citationReferences || []), reference] as any
    ctx.blocks.smartBlockUpdate(firstText.id, { citationReferences }, Kind.MAIN_TEXT, true)
  }

  const startPendingCitation = async () => {
    const block = createCitationBlock(ctx.messageId, {}, { status: Status.PROCESSING })
    ownId = block.id
    await ctx.blocks.handleBlockTransition(block, Kind.CITATION)
  }

  /** True (and logged) when the reply already has its citation block. */
  const alreadyOpen = () => {
    if (ownId) log.warn(`The reply already has citation block ${ownId}`)
    return !!ownId
  }

  return {
    async onExternalToolInProgress() {
      if (!alreadyOpen()) await startPendingCitation()
    },

    onExternalToolComplete(result: ExternalToolResult) {
      if (!ownId) {
        log.error('External tool results arrived without a citation block')
        return
      }
      const filled: Partial<CitationMessageBlock> = { response: result.webSearch, status: Status.SUCCESS }
      ctx.blocks.smartBlockUpdate(ownId, filled, Kind.CITATION, true)
    },

    async onLLMWebSearchInProgress() {
      if (alreadyOpen()) return
      if (!ctx.blocks.hasInitialPlaceholder) {
        await startPendingCitation()
        return
      }
      ownId = ctx.blocks.initialPlaceholderBlockId!
      ctx.blocks.smartBlockUpdate(ownId, { type: Kind.CITATION, status: Status.PROCESSING }, Kind.CITATION)
    },

    async onLLMWebSearchComplete(result: WebSearchResponse) {
      const targetId = ownId || ctx.blocks.initialPlaceholderBlockId
      if (targetId) {
        const filled: Partial<CitationMessageBlock> = { type: Kind.CITATION, response: result, status: Status.SUCCESS }
        ctx.blocks.smartBlockUpdate(targetId, filled, Kind.CITATION, true)
        // references of this kind are stored under `blockId`; older replies depend on that name
        referenceFromFirstText({ blockId: targetId, citationBlockSource: result.source })
        if (ctx.blocks.hasInitialPlaceholder) ownId = ctx.blocks.initialPlaceholderBlockId
        return
      }

      const block = createCitationBlock(ctx.messageId, { response: result }, { status: Status.SUCCESS })
      ownId = block.id
      referenceFromFirstText({ citationBlockId: block.id, citationBlockSource: result.source })
      await ctx.blocks.handleBlockTransition(block, Kind.CITATION)
    },

    citationBlockId: () => ownId,

    setCitationBlockId(id: string) {
      ownId = id
    }
  }
}
