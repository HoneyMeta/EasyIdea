/**
 * Start, failure and end of a streamed reply: the placeholder block, the error block and the
 * final message status, usage and metrics, plus the side effects of finishing (desktop
 * notification after long runs, topic naming, usage reporting and estimation).
 */
import { loggerService } from '@logger'
import { autoRenameTopic } from '@renderer/hooks/useTopic'
import i18n from '@renderer/i18n'
import { showEasyIdeaTrialQuotaExceededDialog } from '@renderer/services/EasyIdeaAiQuotaDialogService'
import { EVENT_NAMES, EventEmitter } from '@renderer/services/EventService'
import { NotificationService } from '@renderer/services/NotificationService'
import { estimateMessagesUsage } from '@renderer/services/TokenService'
import { updateOneBlock } from '@renderer/store/messageBlock'
import { newMessagesActions, selectMessagesForTopic } from '@renderer/store/newMessage'
import type { Assistant } from '@renderer/types'
import type { Message, MessageBlock, PlaceholderMessageBlock, Response } from '@renderer/types/newMessage'
import { AssistantMessageStatus as ReplyStatus } from '@renderer/types/newMessage'
import { MessageBlockStatus as Status, MessageBlockType as Kind } from '@renderer/types/newMessage'
import { isAbortError, serializeError } from '@renderer/utils/error'
import { createBaseMessageBlock, createErrorBlock, createMainTextBlock } from '@renderer/utils/messageUtils/create'
import { uuid } from '@renderer/utils/uuid'
import { isFocused, isOnHomePage } from '@renderer/utils/window'
import { NoOutputGeneratedError } from 'ai'

import type { ReplyContext } from './context'
import { answerTextOf, currentReply, storedBlocksOf } from './context'
import type { ThinkingProgress } from './textAndThinking'

const log = loggerService.withContext('StreamLifecycle')

/** Runs longer than this get a desktop notification when the user is elsewhere. */
const NOTIFY_AFTER_MS = 30 * 1000

/** Block kinds that count as an answer even without any text. */
const STANDALONE_OUTPUT: ReadonlySet<string> = new Set([
  'translation',
  'image',
  'code',
  'file',
  'citation',
  'video',
  'compact'
])

/** Text shown when a reply finished without any visible answer, or null when none is needed. */
function silentReplyNotice(blocks: MessageBlock[]): string | null {
  if (blocks.some((block) => STANDALONE_OUTPUT.has(block.type))) return null
  const tools = blocks.filter((block) => block.type === Kind.TOOL)
  if (tools.length > 0) {
    return tools.some((block) => block.status === Status.ERROR)
      ? '部分工具已执行但存在失败项，AI 未继续返回处理说明。你可以发送“继续执行”或根据错误缩小范围后重试。'
      : '工具已执行，但 AI 未继续返回后续说明。你可以发送“继续执行”让它接着完成。'
  }
  return blocks.some((block) => block.type === Kind.THINKING)
    ? '模型返回了思考过程，但没有给出最终答复。我已保留上下文，你可以发送“继续”继续当前任务，或稍后重试。'
    : '本轮模型未返回可见正文。我已保留上下文，你可以发送“继续”继续当前任务，或稍后重试。'
}

/** Providers that report zero for part of the usage have not really reported it. */
const usageLooksIncomplete = (usage?: Response['usage']) =>
  !!usage && [usage.total_tokens, usage.prompt_tokens, usage.completion_tokens].includes(0)

/** Fills zero completion tokens in the metrics from the usage, when the usage has them. */
function withMetricsFromUsage(response?: Response): Response | undefined {
  const fromUsage = response?.usage?.completion_tokens
  if (!response?.metrics || response.metrics.completion_tokens !== 0 || !fromUsage) return response
  return { ...response, metrics: { ...response.metrics, completion_tokens: fromUsage } }
}

interface LifecycleOptions {
  readonly assistant: Assistant
  /** How long the current reasoning has run, so a stop keeps the real duration. */
  readonly thinkingProgress?: ThinkingProgress
}

export function createLifecycleHandlers(ctx: ReplyContext, { assistant, thinkingProgress }: LifecycleOptions) {
  const startedAt = Date.now()
  const notifications = NotificationService.getInstance()

  const ranLongInBackground = () => Date.now() - startedAt > NOTIFY_AFTER_MS && (!isOnHomePage() || !isFocused())

  /** Desktop notification about this reply; `extra` adds fields such as the channel. */
  const notify = (type: 'error' | 'success', message: string, extra: Record<string, string> = {}) => {
    const title = i18n.t('notification.assistant')
    return notifications.send({
      id: uuid(),
      type,
      title,
      message,
      silent: false,
      timestamp: Date.now(),
      source: 'assistant',
      ...extra
    })
  }

  const announce = (status: string, error?: { error: unknown }) =>
    EventEmitter.emit(EVENT_NAMES.MESSAGE_COMPLETE, { id: ctx.messageId, topicId: ctx.topicId, status, ...error })

  const updateReply = async (updates: Partial<Message>) => {
    ctx.dispatch(newMessagesActions.updateMessage({ topicId: ctx.topicId, messageId: ctx.messageId, updates }))
    await ctx.saveUpdates(ctx.messageId, ctx.topicId, updates, [])
  }

  const reportUsage = (usage?: Response['usage']) => {
    const provider = assistant?.model?.provider
    const model = assistant?.model?.id
    if (!usage || !provider || !model) return
    const { prompt_tokens: input, completion_tokens: output } = usage
    if (input <= 0 && output <= 0) return
    window.api?.analytics?.trackTokenUsage?.({ provider, model, input_tokens: input || 0, output_tokens: output || 0 })
  }

  /** Replaces incomplete usage with an estimate from the conversation, after the reply has finished. */
  const estimateUsageLater = async (conversation: Message[], response: Response) => {
    try {
      const usage = await estimateMessagesUsage({ assistant, messages: conversation })
      const { metrics: reported } = response
      const metrics =
        reported && reported.completion_tokens === 0 && usage.completion_tokens
          ? { ...reported, completion_tokens: usage.completion_tokens }
          : reported
      await updateReply({ metrics, usage })
      reportUsage(usage)
    } catch (error) {
      log.warn('Could not estimate the usage of the finished reply', error as Error)
    }
  }

  /** The block to finish: the active one, else the reply's last block, else the placeholder. */
  const blockToFinish = (reply?: Message) => {
    if (ctx.blocks.activeBlockInfo) return ctx.blocks.activeBlockInfo.id
    const blocks = storedBlocksOf(ctx, reply ?? currentReply(ctx))
    if (blocks.length > 0) return blocks[blocks.length - 1].id
    return ctx.blocks.initialPlaceholderBlockId
  }

  /** Thinking time to keep on block `blockId` when it is cut off, if it is the running reasoning. */
  const keptThinkingTime = (blockId: string, progress = thinkingProgress?.()) =>
    progress?.blockId === blockId && progress.millsec > 0 ? { thinking_millsec: progress.millsec } : {}

  return {
    async onLLMResponseCreated() {
      const placeholder = createBaseMessageBlock(ctx.messageId, Kind.UNKNOWN, { status: Status.PROCESSING })
      await ctx.blocks.handleBlockTransition(placeholder as PlaceholderMessageBlock, Kind.UNKNOWN)
    },

    async onError(error: any) {
      log.debug('onError', error)
      // the AI SDK reports a stream that produced nothing; the reply ends normally instead
      if (NoOutputGeneratedError.isInstance(error)) return
      await showEasyIdeaTrialQuotaExceededDialog(error)

      const stopped = isAbortError(error)
      const serialized = serializeError(error)
      if (stopped) serialized.message = 'pause_placeholder'
      const cutOff = stopped ? Status.PAUSED : Status.ERROR

      if (!stopped && ranLongInBackground()) await notify('error', serialized.message ?? '')

      const finishingId = blockToFinish()
      if (finishingId) {
        const wasThinking = ctx.blocks.lastBlockType === Kind.THINKING
        const changes = { status: cutOff, ...(wasThinking ? keptThinkingTime(finishingId) : {}) }
        ctx.blocks.smartBlockUpdate(finishingId, changes as Partial<MessageBlock>, ctx.blocks.lastBlockType!, true)
      }

      // other blocks still streaming (a reasoning timer, say) stop too
      const reply = currentReply(ctx)
      if (reply) {
        const progress = thinkingProgress?.()
        for (const block of storedBlocksOf(ctx, reply)) {
          if (block.status !== Status.STREAMING || block.id === finishingId) continue
          const timing = block.type === Kind.THINKING ? keptThinkingTime(block.id, progress) : {}
          ctx.dispatch(
            updateOneBlock({ id: block.id, changes: { status: cutOff, ...timing } as Partial<MessageBlock> })
          )
        }
      }

      const errorBlock = createErrorBlock(ctx.messageId, serialized, { status: Status.SUCCESS })
      await ctx.blocks.handleBlockTransition(errorBlock, Kind.ERROR)
      await updateReply({ status: stopped ? ReplyStatus.SUCCESS : ReplyStatus.ERROR })
      announce(stopped ? 'pause' : 'error', { error: error.message })
    },

    async onComplete(status: ReplyStatus, response?: Response) {
      let reply = currentReply(ctx)
      let conversation: Message[] = []
      let estimateUsage = false

      if (status === ReplyStatus.SUCCESS && reply) {
        const notice = answerTextOf(ctx, reply).trim() ? null : silentReplyNotice(storedBlocksOf(ctx, reply))
        if (notice) {
          const noticeBlock = createMainTextBlock(ctx.messageId, notice, { status: Status.SUCCESS })
          await ctx.blocks.handleBlockTransition(noticeBlock, Kind.MAIN_TEXT)
          reply = currentReply(ctx) || reply
        }

        // the conversation up to the question this reply answers, plus the reply
        const topicMessages = selectMessagesForTopic(ctx.getState(), ctx.topicId)
        const questionAt = topicMessages.findIndex((message) => message.id === reply!.askId)
        conversation = [...(questionAt !== -1 ? topicMessages.slice(0, questionAt + 1) : []), reply]

        const finishingId = blockToFinish(reply)
        if (finishingId)
          ctx.blocks.smartBlockUpdate(finishingId, { status: Status.SUCCESS }, ctx.blocks.lastBlockType!, true)

        if (ranLongInBackground()) {
          const answer = answerTextOf(ctx, reply)
          const preview = answer.length > 50 ? `${answer.slice(0, 47)}...` : answer
          void notify('success', preview, { channel: 'system' }).catch((failure) =>
            log.warn('Could not send the reply notification', failure as Error)
          )
        }

        autoRenameTopic(assistant, ctx.topicId)

        // OpenRouter reports exact usage; never replace it with an estimate
        estimateUsage = assistant.model?.provider !== 'openrouter' && !!response && usageLooksIncomplete(response.usage)
      }

      const finalResponse = withMetricsFromUsage(response)
      await updateReply({ status, metrics: finalResponse?.metrics, usage: finalResponse?.usage })
      if (status === ReplyStatus.SUCCESS) reportUsage(finalResponse?.usage)
      announce(status)

      if (estimateUsage && response) void estimateUsageLater(conversation, response)
      log.debug('onComplete finished')
    }
  }
}
