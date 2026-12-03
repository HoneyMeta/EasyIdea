/**
 * Answer text and reasoning. Each opens a block (taking over the reply's placeholder when it is
 * still unused), streams the accumulated content into it and finishes it. Reasoning blocks also
 * record how long the model thought.
 */
import { loggerService } from '@logger'
import type { CitationMessageBlock, MessageBlock } from '@renderer/types/newMessage'
import { MessageBlockStatus as Status, MessageBlockType as Kind } from '@renderer/types/newMessage'
import { createMainTextBlock, createThinkingBlock } from '@renderer/utils/messageUtils/create'

import type { ReplyContext } from './context'

const log = loggerService.withContext('StreamText')

/** Elapsed reasoning time so far, for keeping it when a reply is stopped mid-thought. */
export type ThinkingProgress = () => { blockId: string | null; millsec: number }

const asBlockChanges = (fields: Record<string, unknown>) => fields as Partial<MessageBlock>

export function createThinkingHandlers(ctx: ReplyContext) {
  let openId: string | null = null
  /** performance.now() when the current reasoning began; 0 when none is running. */
  let since = 0

  const progress: ThinkingProgress = () => ({ blockId: openId, millsec: since > 0 ? performance.now() - since : 0 })

  return {
    progress,

    async onThinkingStart() {
      if (ctx.blocks.hasInitialPlaceholder) {
        openId = ctx.blocks.initialPlaceholderBlockId!
        const fresh = asBlockChanges({
          type: Kind.THINKING,
          content: '',
          status: Status.STREAMING,
          thinking_millsec: 0
        })
        ctx.blocks.smartBlockUpdate(openId, fresh, Kind.THINKING, true)
      } else if (!openId) {
        const block = createThinkingBlock(ctx.messageId, '', { status: Status.STREAMING, thinking_millsec: 0 })
        openId = block.id
        await ctx.blocks.handleBlockTransition(block, Kind.THINKING)
      }
      since = performance.now()
    },

    async onThinkingChunk(text: string) {
      if (openId)
        ctx.blocks.smartBlockUpdate(openId, asBlockChanges({ content: text, status: Status.STREAMING }), Kind.THINKING)
    },

    onThinkingComplete(finalText: string) {
      if (!openId) {
        log.warn(`Reasoning finished without an open reasoning block (last block: ${ctx.blocks.lastBlockType})`)
        return
      }
      const elapsed = performance.now() - since
      const done = asBlockChanges({ content: finalText, status: Status.SUCCESS, thinking_millsec: elapsed })
      ctx.blocks.smartBlockUpdate(openId, done, Kind.THINKING, true)
      openId = null
      since = 0
    }
  }
}

interface TextHandlerLinks {
  /** Citation block of model-side search results, if one exists. */
  citationFromSearch: () => string | null
  /** Citation block made from a builtin web search tool result, if one exists. */
  citationFromTool: () => string | null
}

export function createTextHandlers(ctx: ReplyContext, links: TextHandlerLinks) {
  let openId: string | null = null

  /** References to the citation block the text may cite, as stored on main-text blocks. */
  const citationLinks = () => {
    const citedId = links.citationFromSearch() || links.citationFromTool()
    if (!citedId) return []
    const cited = ctx.getState().messageBlocks.entities[citedId] as CitationMessageBlock
    return [{ citationBlockId: citedId, citationBlockSource: cited.response?.source }]
  }

  return {
    async onTextStart() {
      if (ctx.blocks.hasInitialPlaceholder) {
        openId = ctx.blocks.initialPlaceholderBlockId!
        ctx.blocks.smartBlockUpdate(
          openId,
          { type: Kind.MAIN_TEXT, content: '', status: Status.STREAMING },
          Kind.MAIN_TEXT,
          true
        )
      } else if (!openId) {
        const block = createMainTextBlock(ctx.messageId, '', { status: Status.STREAMING })
        openId = block.id
        await ctx.blocks.handleBlockTransition(block, Kind.MAIN_TEXT)
      }
    },

    async onTextChunk(text: string) {
      const citationReferences = citationLinks()
      if (!text) return
      ctx.blocks.smartBlockUpdate(
        openId!,
        asBlockChanges({ content: text, status: Status.STREAMING, citationReferences }),
        Kind.MAIN_TEXT
      )
    },

    async onTextComplete(finalText: string) {
      if (!openId) {
        log.warn(`Text finished without an open text block (last block: ${ctx.blocks.lastBlockType})`)
        return
      }
      ctx.blocks.smartBlockUpdate(
        openId,
        asBlockChanges({ content: finalText, status: Status.SUCCESS }),
        Kind.MAIN_TEXT,
        true
      )
      openId = null
    }
  }
}
