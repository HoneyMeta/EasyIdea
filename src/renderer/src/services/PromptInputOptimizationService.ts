import { loggerService } from '@logger'
import type { ModernAiProviderConfig } from '@renderer/aiCore/index_new'
import AiProviderNew from '@renderer/aiCore/index_new'
import { isSupportTemperatureModel, isValidModel } from '@renderer/config/models'
import { supportsIncrementalTextDelta } from '@renderer/config/models/utils'
import type { Assistant, Model } from '@renderer/types'
import type { StreamTextParams } from '@renderer/types/aiCoreTypes'
import type { Chunk } from '@renderer/types/chunk'
import { ChunkType } from '@renderer/types/chunk'

import { getDefaultAssistant, getDefaultModel, getProviderByModel, getQuickModel } from './AssistantService'

const logger = loggerService.withContext('PromptInputOptimizationService')

const DEFAULT_OPTIMIZATION_TIMEOUT_MS = 45000
const MAX_CONTEXT_ITEMS = 8
const MAX_CONTEXT_TEXT_CHARS = 260

export interface PromptInputOptimizationAttachment {
  ext?: string
  name: string
  type?: string
}

export interface PromptInputOptimizationContextItem {
  comment?: string
  description?: string
  filePath?: string
  kind?: string
  label: string
  moduleName?: string
  preview?: string
  route?: string
  selection?: {
    endLine: number
    startLine: number
  }
  text?: string
  type?: string
}

export interface PromptInputOptimizationReference {
  contextText?: string
  description?: string
  excerpt?: string
  moduleName?: string
  pageNumber?: number
  sourceType?: string
  subtitle?: string
  title: string
}

export interface PromptInputOptimizationContext {
  assistantName?: string
  attachments?: PromptInputOptimizationAttachment[]
  chatMode?: string
  contextScope?: 'currentStay' | 'global' | 'system' | string
  currentStay?: string
  externalReferences?: PromptInputOptimizationReference[]
  mentionedModelNames?: string[]
  moduleName?: string
  projectName?: string
  researchClawMode?: string
  selectedContextTitle?: string
  selectedContexts?: PromptInputOptimizationContextItem[]
  selectedContextLabels?: string[]
  selectedSkillNames?: string[]
  slashReferences?: PromptInputOptimizationReference[]
  slashReferenceTitles?: string[]
  surface: 'assistant' | 'research-claw'
  topicName?: string
}

export interface OptimizePromptInputOptions {
  context: PromptInputOptimizationContext
  signal?: AbortSignal
  text: string
  timeoutMs?: number
}

const normalizeLineValue = (value?: string | null) => String(value || '').trim()

const uniqueNonEmpty = (values?: Array<string | undefined | null>) =>
  Array.from(new Set((values || []).map(normalizeLineValue).filter(Boolean))).slice(0, MAX_CONTEXT_ITEMS)

const truncateContextText = (value?: string | null, maxChars = MAX_CONTEXT_TEXT_CHARS) => {
  const normalized = String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!normalized) return ''
  return normalized.length > maxChars ? `${normalized.slice(0, maxChars)}...` : normalized
}

const summarizeAttachments = (attachments?: PromptInputOptimizationAttachment[]) =>
  (attachments || [])
    .map((file) => {
      const name = normalizeLineValue(file.name)
      if (!name) return ''
      const details = [normalizeLineValue(file.ext), normalizeLineValue(file.type)].filter(Boolean)
      return details.length > 0 ? `${name} (${details.join(', ')})` : name
    })
    .filter(Boolean)
    .slice(0, MAX_CONTEXT_ITEMS)

function summarizeContextItems(items?: PromptInputOptimizationContextItem[]) {
  return (items || [])
    .map((item, index) => {
      const label = normalizeLineValue(item.label)
      if (!label) return ''

      const kindParts = [normalizeLineValue(item.moduleName), normalizeLineValue(item.kind || item.type)].filter(
        Boolean
      )
      const details = [
        item.filePath ? `path=${truncateContextText(item.filePath, 160)}` : '',
        item.selection ? `lines=L${item.selection.startLine}-L${item.selection.endLine}` : '',
        item.route ? `route=${truncateContextText(item.route, 160)}` : '',
        item.description ? `description=${truncateContextText(item.description)}` : '',
        item.comment ? `comment=${truncateContextText(item.comment)}` : '',
        item.preview ? `preview=${truncateContextText(item.preview)}` : '',
        item.text ? `text=${truncateContextText(item.text)}` : ''
      ].filter(Boolean)
      const kind = kindParts.length > 0 ? ` [${kindParts.join(' / ')}]` : ''
      return `${index + 1}. ${label}${kind}${details.length > 0 ? ` - ${details.join('; ')}` : ''}`
    })
    .filter(Boolean)
    .slice(0, MAX_CONTEXT_ITEMS)
}

function summarizeReferences(references?: PromptInputOptimizationReference[]) {
  return (references || [])
    .map((reference, index) => {
      const title = normalizeLineValue(reference.title)
      if (!title) return ''

      const kindParts = [
        normalizeLineValue(reference.moduleName),
        normalizeLineValue(reference.sourceType),
        reference.pageNumber ? `P${reference.pageNumber}` : ''
      ].filter(Boolean)
      const details = [
        reference.subtitle ? `subtitle=${truncateContextText(reference.subtitle, 120)}` : '',
        reference.description ? `description=${truncateContextText(reference.description)}` : '',
        reference.excerpt ? `excerpt=${truncateContextText(reference.excerpt)}` : '',
        reference.contextText ? `context=${truncateContextText(reference.contextText)}` : ''
      ].filter(Boolean)
      const kind = kindParts.length > 0 ? ` [${kindParts.join(' / ')}]` : ''
      return `${index + 1}. ${title}${kind}${details.length > 0 ? ` - ${details.join('; ')}` : ''}`
    })
    .filter(Boolean)
    .slice(0, MAX_CONTEXT_ITEMS)
}

export function buildPromptInputOptimizationContextLines(context: PromptInputOptimizationContext): string[] {
  const lines: string[] = [`Surface: ${context.surface}`]

  const pushLine = (label: string, value?: string | null) => {
    const normalized = normalizeLineValue(value)
    if (normalized) {
      lines.push(`${label}: ${normalized}`)
    }
  }

  const pushList = (label: string, values?: Array<string | undefined | null>) => {
    const normalizedValues = uniqueNonEmpty(values)
    if (normalizedValues.length > 0) {
      lines.push(`${label}: ${normalizedValues.join(', ')}`)
    }
  }

  if (context.surface === 'assistant') {
    pushLine('Assistant', context.assistantName)
    pushLine('Project', context.projectName)
    pushLine('Module', context.moduleName)
    pushLine('Topic', context.topicName)
    pushLine('Chat mode', context.chatMode)
    pushLine('Current stay', context.currentStay)
    pushLine('Selected context title', context.selectedContextTitle)
    pushList('Selected context labels', context.selectedContextLabels)
    const selectedContexts = summarizeContextItems(context.selectedContexts)
    if (selectedContexts.length > 0) {
      lines.push(`Selected context count: ${selectedContexts.length}`)
      lines.push('Selected context details:')
      lines.push(...selectedContexts)
    }
    pushList('Selected skills', context.selectedSkillNames)
    pushList('Referenced project resources', context.slashReferenceTitles)
    const slashReferences = summarizeReferences(context.slashReferences)
    if (slashReferences.length > 0) {
      lines.push('Referenced project resource details:')
      lines.push(...slashReferences)
    }
    const externalReferences = summarizeReferences(context.externalReferences)
    if (externalReferences.length > 0) {
      lines.push('External reference context:')
      lines.push(...externalReferences)
    }
    pushList('Mentioned models', context.mentionedModelNames)
  } else {
    pushLine('Bound project', context.projectName)
    pushLine('Current stay', context.currentStay)
    pushLine(
      'Context scope',
      context.contextScope === 'global' ? 'global' : context.contextScope === 'system' ? 'system' : 'current stay'
    )
    pushLine('ResearchClaw mode', context.researchClawMode)
    pushList('Referenced project resources', context.slashReferenceTitles)
    const slashReferences = summarizeReferences(context.slashReferences)
    if (slashReferences.length > 0) {
      lines.push('Referenced project resource details:')
      lines.push(...slashReferences)
    }
  }

  const attachments = summarizeAttachments(context.attachments)
  if (attachments.length > 0) {
    lines.push(`Attachments: ${attachments.join(', ')}`)
  }

  lines.push(
    'EasyIdea input anchors: selected context chips, slash references, Add to Chat paths/text, literature context blocks, attachments, and @model mentions may already be attached to this message.',
    'EasyIdea terms: ResearchClaw, one-click inspiration, one-click coding, one-click writing, one-click report, DataHub, references, MCP, slash references.'
  )

  return lines
}

export function buildPromptInputOptimizationSystemPrompt() {
  return [
    'You are EasyIdea input optimization assistant.',
    'Rewrite the user draft into a clearer request that the user can read, confirm, edit, and then send.',
    'This is for human confirmation before sending. It is not a system prompt and must not look like prompt-engineering boilerplate.',
    '',
    'Rules:',
    '1. Preserve the original intent. Do not add facts, data, filenames, conclusions, or experimental details the user did not provide.',
    '2. You may use the lightweight EasyIdea context only to make the request less ambiguous.',
    '3. Keep the same language as the user draft.',
    '4. For simple drafts, output one concise sentence. For complex drafts, use short Markdown with clear sections.',
    '5. For short action commands, keep the action direct. Do not invent clarification questions just because details are missing.',
    '6. If required details are missing, ask the assistant to guide the next step or use the current context, instead of asking the user to confirm unrelated possibilities.',
    '7. If the draft is extremely short or ambiguous, do not guess a concrete task. Rewrite it as a request to continue from the current context and ask for confirmation only when the next action is genuinely unclear.',
    '8. If the draft says this/current/here/this node/this paragraph and there is exactly one selected context or reference, bind the request to that item by name. Do not turn one selected item into multiple possible targets.',
    '9. If multiple visible contexts are attached, refer to them as the selected/current contexts as a group unless the user clearly asks to choose one.',
    '10. Preserve visible anchors exactly: file paths, line ranges, attachment markers, reference labels, slash-reference targets, and @model mentions.',
    '11. Do not include role-play, flattery, threats, chain-of-thought instructions, tool-call JSON, explanations, or wrappers.',
    '12. Return only the optimized input text.',
    '',
    'Examples:',
    'User draft: 开始新项目',
    'Output: 我想开始一个新项目，请根据当前流程引导我完成项目创建。',
    'Context: Selected context title: 选中节点; Selected context details: 1. 潜在改进点：开放集拒识机制 [一秒灵感 / node]',
    'User draft: 这个节点什么意思？',
    'Output: 请解释当前选中节点「潜在改进点：开放集拒识机制」的含义，并结合它在导图中的上下文说明它想表达什么。',
    'User draft: 111',
    'Output: 请根据当前上下文判断我想继续处理的内容；如果无法确定，请先向我确认。'
  ].join('\n')
}

export function buildPromptInputOptimizationPrompt(text: string, context: PromptInputOptimizationContext) {
  return [
    'Optimize this draft input for the user to review before sending.',
    '',
    '<easyidea_context>',
    ...buildPromptInputOptimizationContextLines(context),
    '</easyidea_context>',
    '',
    '<user_draft>',
    text,
    '</user_draft>',
    '',
    'Return only the optimized input text.'
  ].join('\n')
}

function stripMarkdownFence(text: string) {
  const trimmed = text.trim()
  const match = trimmed.match(/^```(?:json|markdown|md|text)?\s*([\s\S]*?)\s*```$/i)
  return match?.[1]?.trim() || trimmed
}

function extractStructuredText(text: string) {
  const tagged = text.match(/<easyidea_input_optimization>([\s\S]*?)<\/easyidea_input_optimization>/i)
  if (tagged?.[1]?.trim()) {
    return tagged[1].trim()
  }

  const genericTag = text.match(/^<([a-z][\w-]*)>\s*([\s\S]*?)\s*<\/\1>$/i)
  if (genericTag?.[2]?.trim()) {
    return genericTag[2].trim()
  }

  try {
    const parsed = JSON.parse(text) as Record<string, unknown>
    const value = parsed.content || parsed.result || parsed.final || parsed.optimizedText || parsed.text
    return typeof value === 'string' ? value.trim() : ''
  } catch {
    return ''
  }
}

export function sanitizeOptimizedPromptInput(rawText: string) {
  const stripped = stripMarkdownFence(rawText)
  const structured = extractStructuredText(stripped)
  const text = (structured || stripped)
    .replace(/^\s*(优化后的输入内容|优化后的输入|optimized input|optimized draft)\s*[:：]\s*/i, '')
    .trim()

  if (!text) {
    return ''
  }

  if (
    /<\/?(easyidea_context|user_draft)>/i.test(text) ||
    text.includes('Return only the optimized input text') ||
    text.includes('Optimize this draft input')
  ) {
    return ''
  }

  return text
}

/** A signal that aborts when `outer` does or when `timeoutMs` has passed; dispose it when done. */
function createAbortController(outer?: AbortSignal, timeoutMs = DEFAULT_OPTIMIZATION_TIMEOUT_MS) {
  const own = new AbortController()
  const stop = () => own.abort()
  const timer = setTimeout(stop, timeoutMs)
  if (outer?.aborted) stop()
  else outer?.addEventListener('abort', stop, { once: true })

  return {
    signal: own.signal,
    dispose() {
      clearTimeout(timer)
      outer?.removeEventListener('abort', stop)
    }
  }
}

/** Optimizing is a plain text request: no image generation, URL context, web search or tools. */
const NO_EXTRAS = { enableGenerateImage: false, enableUrlContext: false, enableWebSearch: false } as const
const PLAIN_TEXT_CALL = { isImageGenerationEndpoint: false, isPromptToolUse: false, isSupportedToolUse: false } as const

function buildTemporaryAssistant(model: Model): Assistant {
  const baseAssistant = getDefaultAssistant()
  return {
    ...baseAssistant,
    ...NO_EXTRAS,
    mcpServers: undefined,
    model,
    prompt: buildPromptInputOptimizationSystemPrompt(),
    settings: {
      ...baseAssistant.settings,
      enableMaxTokens: true,
      maxTokens: 512,
      streamOutput: true
    }
  }
}

function isNoOutputGeneratedError(error: unknown) {
  return (
    error instanceof Error &&
    (error.name === 'AI_NoOutputGeneratedError' || error.message.includes('No output generated'))
  )
}

function isRetryableEmptyOutputError(error: unknown) {
  return (
    isNoOutputGeneratedError(error) ||
    (error instanceof Error && error.message.includes('Input optimization returned empty output'))
  )
}

export async function optimizePromptInput(options: OptimizePromptInputOptions): Promise<string> {
  const text = options.text.trim()
  if (!text) {
    return ''
  }

  // the quick model when one is chosen, else the default model
  const model = getQuickModel() || getDefaultModel()
  if (!isValidModel(model)) {
    throw new Error('No valid model configured. Please configure a model in Settings.')
  }

  const assistant = buildTemporaryAssistant(model)
  const ai = new AiProviderNew(model, getProviderByModel(model))
  const abortController = createAbortController(options.signal, options.timeoutMs)
  // models that send the whole text so far in each delta, rather than only the new part
  const deltasAreCumulative = supportsIncrementalTextDelta(model)

  const request: StreamTextParams = {
    prompt: buildPromptInputOptimizationPrompt(text, options.context),
    system: assistant.prompt,
    maxOutputTokens: 512,
    ...(isSupportTemperatureModel(model, assistant) ? { temperature: 0.2 } : {})
  }

  const runAttempt = async () => {
    let streamedText = ''
    let streamError: Error | null = null

    const callConfig: ModernAiProviderConfig = {
      abortSignal: abortController.signal,
      assistant,
      callType: 'input-optimize',
      ...NO_EXTRAS,
      ...PLAIN_TEXT_CALL,
      enableReasoning: false,
      onChunk(chunk: Chunk) {
        switch (chunk.type) {
          case ChunkType.TEXT_DELTA:
            streamedText = deltasAreCumulative ? chunk.text || '' : streamedText + (chunk.text || '')
            break
          case ChunkType.TEXT_COMPLETE:
            streamedText = chunk.text || streamedText
            break
          case ChunkType.LLM_RESPONSE_COMPLETE:
          case ChunkType.BLOCK_COMPLETE:
            streamedText = chunk.response?.text || streamedText
            break
          case ChunkType.ERROR:
            streamError = chunk.error instanceof Error ? chunk.error : new Error(String(chunk.error))
            break
        }
      },
      streamOutput: true,
      surface: options.context.surface
    }

    try {
      const result = await ai.completions(model.id, request, callConfig)
      if (streamError) {
        throw streamError
      }

      const optimized = sanitizeOptimizedPromptInput(result.getText?.() || streamedText)
      if (!optimized) {
        throw new Error('Input optimization returned empty output.')
      }
      return optimized
    } catch (error) {
      const streamedFallback = sanitizeOptimizedPromptInput(streamedText)
      if (isNoOutputGeneratedError(error) && streamedFallback) {
        logger.warn('Prompt input optimization recovered from no-output flush with streamed text', error as Error)
        return streamedFallback
      }
      throw error
    }
  }

  try {
    let lastError: unknown
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        return await runAttempt()
      } catch (error) {
        lastError = error
        if (!isRetryableEmptyOutputError(error) || abortController.signal.aborted || attempt >= 2) {
          throw error
        }

        logger.warn('Prompt input optimization got no output; retrying once', error as Error, {
          attempt,
          modelId: model.id,
          surface: options.context.surface
        })
      }
    }

    throw lastError instanceof Error ? lastError : new Error(String(lastError))
  } catch (error) {
    logger.warn('Prompt input optimization failed', error as Error)
    throw error
  } finally {
    abortController.dispose()
  }
}
