import { type MessageBlock, MessageBlockType } from '@renderer/types/newMessage'

type BlockLike = Pick<MessageBlock, 'type'> & {
  content?: unknown
  error?: {
    message?: unknown
  } | null
}

export const DEFAULT_USER_VISIBLE_TEXT_BLOCK_TYPES: MessageBlockType[] = [
  MessageBlockType.MAIN_TEXT,
  MessageBlockType.THINKING,
  MessageBlockType.TRANSLATION,
  MessageBlockType.CODE,
  MessageBlockType.ERROR
]

const TOOL_USE_RESULT_PATTERN = /<tool_use_result>[\s\S]*?<\/tool_use_result>/gi
const TOOL_USE_PATTERN = /<tool_use>[\s\S]*?<\/tool_use>/gi
const TAGGED_TOOL_PROTOCOL_SECTION_PATTERN = /<\|tool_calls_section_begin\|>[\s\S]*?<\|tool_calls_section_end\|>/gi
const TRUNCATED_TAGGED_TOOL_PROTOCOL_SECTION_PATTERN = /<\|tool_calls_section_begin\|>[\s\S]*$/gi
const TAGGED_TOOL_CALL_PATTERN = /<\|tool_call_begin\|>[\s\S]*?<\|tool_call_end\|>/gi
const TRUNCATED_TAGGED_TOOL_CALL_PATTERN = /<\|tool_call_begin\|>[\s\S]*$/gi
const STRAY_TAGGED_TOOL_MARKERS_PATTERN =
  /<\|tool_calls_section_begin\|>|<\|tool_calls_section_end\|>|<\|tool_call_argument_begin\|>/gi
const LOCAL_COMMAND_TAG_PATTERN = /<local-command-(stdout|stderr)>([\s\S]*?)<\/local-command-\1>/gi
const COMMAND_TAG_PATTERN = /<command-[^>]+>[\s\S]*?<\/command-[^>]+>/gi
const ROUTED_PROTOCOL_LINE_PATTERN = /\bto=[^:\s]+:/i
const CHANNEL_LINE_PATTERN = /^\s*(analysis|commentary|assistant|final)\s+channel\b/i
const INTERNAL_CONTEXT_PARAGRAPH_PATTERN =
  /(入口来源[:：]|以下是入口提供的隐藏上下文|隐藏上下文|hidden context|内部执行上下文|系统提示词|可见内容规则|任务要求[:：]|全流程阶段[:：]|OpenCode Only|MCP 规则|不要原样展示给用户|不要复述.*隐藏上下文)/iu
const INTERNAL_CONTEXT_LINE_PATTERN =
  /^\s*(?:[-*]|\d+[.)、])?\s*(?:入口来源|任务要求|全流程阶段|可见内容规则|MCP 规则|OpenCode Only|hidden context|隐藏上下文|系统提示词|内部执行上下文)\b/iu

const collapseVisibleWhitespace = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

export const maybeSanitizeAssistantVisibleText = (raw: string, shouldSanitize: boolean): string => {
  return shouldSanitize ? sanitizeAssistantVisibleText(raw) : String(raw || '')
}

export const sanitizeAssistantVisibleText = (raw: string): string => {
  const normalized = String(raw || '')
  if (!normalized.trim()) {
    return ''
  }

  const withoutStructuredProtocol = normalized
    .replace(TAGGED_TOOL_PROTOCOL_SECTION_PATTERN, '')
    .replace(TRUNCATED_TAGGED_TOOL_PROTOCOL_SECTION_PATTERN, '')
    .replace(TAGGED_TOOL_CALL_PATTERN, '')
    .replace(TRUNCATED_TAGGED_TOOL_CALL_PATTERN, '')
    .replace(STRAY_TAGGED_TOOL_MARKERS_PATTERN, '')
    .replace(TOOL_USE_RESULT_PATTERN, '')
    .replace(TOOL_USE_PATTERN, '')
    .replace(LOCAL_COMMAND_TAG_PATTERN, '$2')
    .replace(COMMAND_TAG_PATTERN, '')
    .replace(/\(no content\)/gi, '')

  const withoutInternalContextParagraphs = withoutStructuredProtocol
    .split(/\n{2,}/)
    .filter((paragraph) => !INTERNAL_CONTEXT_PARAGRAPH_PATTERN.test(paragraph.trim()))
    .join('\n\n')

  const filteredLines = withoutInternalContextParagraphs
    .split(/\r?\n/)
    .filter((line) => {
      const trimmed = line.trim()
      if (!trimmed) {
        return true
      }

      if (ROUTED_PROTOCOL_LINE_PATTERN.test(trimmed)) {
        return false
      }

      if (CHANNEL_LINE_PATTERN.test(trimmed)) {
        return false
      }

      if (INTERNAL_CONTEXT_LINE_PATTERN.test(trimmed)) {
        return false
      }

      return true
    })
    .join('\n')

  return collapseVisibleWhitespace(filteredLines)
}

export const getUserVisibleBlockText = (
  block: BlockLike | null | undefined,
  options: {
    includeBlockTypes?: MessageBlockType[]
    sanitizeProtocolText?: boolean
  } = {}
): string => {
  if (!block) {
    return ''
  }

  const includeBlockTypes = new Set(options.includeBlockTypes || DEFAULT_USER_VISIBLE_TEXT_BLOCK_TYPES)
  if (!includeBlockTypes.has(block.type)) {
    return ''
  }

  let rawText = ''

  if (block.type === MessageBlockType.ERROR) {
    rawText = typeof block.error?.message === 'string' ? block.error.message : ''
  } else if ('content' in block && typeof block.content === 'string') {
    rawText = block.content
  }

  if (!rawText) {
    return ''
  }

  return maybeSanitizeAssistantVisibleText(rawText, !!options.sanitizeProtocolText).trim()
}

export const joinUserVisibleTextBlocks = (
  blocks: Array<BlockLike | null | undefined>,
  options: {
    includeBlockTypes?: MessageBlockType[]
    sanitizeProtocolText?: boolean
    separator?: string
  } = {}
): string => {
  const separator = options.separator || '\n\n'
  const joined = blocks
    .map((block) =>
      getUserVisibleBlockText(block, {
        includeBlockTypes: options.includeBlockTypes,
        sanitizeProtocolText: options.sanitizeProtocolText
      })
    )
    .filter(Boolean)
    .join(separator)

  return collapseVisibleWhitespace(joined)
}
