import ThinkingBlock from '@renderer/pages/home/Messages/Blocks/ThinkingBlock'
import ToolBlockGroup from '@renderer/pages/home/Messages/Blocks/ToolBlockGroup'
import type { BaseTool } from '@renderer/types'
import type { ThinkingMessageBlock, ToolMessageBlock } from '@renderer/types/newMessage'
import { MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import MarkdownIt from 'markdown-it'
import { memo, useMemo, useRef } from 'react'
import styled from 'styled-components'

import { renderMarkdownWithKatex } from './renderMarkdownWithKatex'

const md = new MarkdownIt({ html: true, breaks: true, linkify: true })
const STATIC_BLOCK_TIME = new Date(0).toISOString()
const TOOL_HTML_PATTERN =
  /<div class="tool-status\s+([^"]+)">[\s\S]*?<span class="tool-label">([\s\S]*?)<\/span>(?:\s*<code>([\s\S]*?)<\/code>)?<\/div>/gi
const TOOL_PROGRESS_PATTERN =
  /(^|\n)(\u23F3\s*\u6b63\u5728(?:\u8c03\u7528\u5de5\u5177|\u6267\u884c\u5de5\u5177\u8c03\u7528)\s*[\uff1a:][^\n]+)(?=\n|$)/g
const TOOL_COMPLETE_PATTERN = /(^|\n)(\u23F3\s*\u5de5\u5177\u6267\u884c\u5b8c\u6210[^\n]*)(?=\n|$)/g
const TOOL_EXECUTING_TEXT = '\u6267\u884c\u5de5\u5177\u8c03\u7528'

type ToolHtmlStatus = 'running' | 'done' | 'cancelled' | 'error'

type ParsedToken =
  | {
      type: 'tool-html'
      start: number
      end: number
      status: ToolHtmlStatus
      label: string
      detail: string
    }
  | {
      type: 'tool-progress'
      start: number
      end: number
      phase: 'pending' | 'invoking'
      toolNames: string[]
    }
  | { type: 'tool-complete'; start: number; end: number }

type PendingToolDraft = {
  block: ToolMessageBlock
  completed: boolean
}

type RenderSegment =
  | { kind: 'tool'; block: ToolMessageBlock }
  | { kind: 'thinking'; block: ThinkingMessageBlock }
  | { kind: 'markdown'; id: string; content: string }
  | { kind: 'text'; content: string }

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

function normalizeWhitespace(value: string): string {
  return value
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function looksLikeToolIdentifier(value: string): boolean {
  const normalized = value.trim()
  if (!normalized || normalized.length > 80) {
    return false
  }

  if (/\s/.test(normalized)) {
    return false
  }

  return /^[a-zA-Z0-9_.:-]+$/.test(normalized) && /[_:.]/.test(normalized)
}

function extractToolNames(line: string): string[] {
  const summary = line.replace(/^.*?[\uff1a:]/, '').trim()
  if (!summary) {
    return []
  }

  const simplified = summary
    .replace(/\uff08[^\uff09]*\uff09/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\u7b49\s*\d+\s*\u4e2a\u5de5\u5177.*$/g, '')
    .replace(/\u7b49\s*\d+\s*\u4e2a.*$/g, '')
    .replace(/\u7b49\s*\d+\s*\u4e2a?$/g, '')
    .replace(/\u7b49\s*\u5de5\u5177.*$/g, '')
    .trim()

  return simplified
    .split(/[\u3001,\uff0c]/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function statusToBlockStatus(status: 'pending' | 'invoking' | 'running' | 'done' | 'cancelled' | 'error') {
  switch (status) {
    case 'done':
    case 'cancelled':
      return MessageBlockStatus.SUCCESS
    case 'error':
      return MessageBlockStatus.ERROR
    default:
      return MessageBlockStatus.PROCESSING
  }
}

function buildFakeToolResponse(
  messageId: string,
  blockIndex: number,
  toolName: string,
  status: 'pending' | 'invoking' | 'done' | 'cancelled' | 'error',
  detail?: string,
  label?: string
) {
  const tool: BaseTool = {
    id: toolName,
    name: toolName,
    description: label || undefined,
    type: 'builtin'
  }

  return {
    id: `${messageId}:tool-response:${blockIndex}`,
    tool,
    arguments: detail ? { description: detail } : undefined,
    status,
    toolCallId: `${messageId}:tool-call:${blockIndex}`,
    response:
      status === 'error'
        ? {
            isError: true,
            content: detail || label || toolName
          }
        : undefined
  }
}

function createToolBlockDraft(
  messageId: string,
  blockIndex: number,
  toolName: string,
  status: 'pending' | 'invoking' | 'done' | 'cancelled' | 'error',
  detail?: string,
  label?: string
): PendingToolDraft {
  const rawResponse = buildFakeToolResponse(messageId, blockIndex, toolName, status, detail, label)

  return {
    completed: status === 'done' || status === 'cancelled' || status === 'error',
    block: {
      id: `${messageId}:tool:${blockIndex}`,
      messageId,
      type: MessageBlockType.TOOL,
      createdAt: STATIC_BLOCK_TIME,
      status: statusToBlockStatus(status),
      toolId: rawResponse.id,
      toolName,
      arguments: (rawResponse.arguments || undefined) as Record<string, any> | undefined,
      metadata: {
        rawMcpToolResponse: rawResponse
      },
      error:
        status === 'error'
          ? {
              name: null,
              stack: null,
              message: label || toolName,
              details: detail || null
            }
          : undefined
    }
  }
}

function createThinkingSegment(
  messageId: string,
  blockIndex: number,
  content: string,
  isStreaming: boolean
): RenderSegment | null {
  const normalized = normalizeWhitespace(content)
  if (!normalized) {
    return null
  }

  return {
    kind: 'thinking',
    block: {
      id: `${messageId}:thinking:${blockIndex}`,
      messageId,
      type: MessageBlockType.THINKING,
      createdAt: STATIC_BLOCK_TIME,
      status: isStreaming ? MessageBlockStatus.STREAMING : MessageBlockStatus.SUCCESS,
      content: normalized,
      thinking_millsec: 0
    }
  }
}

function collectTokens(content: string): ParsedToken[] {
  const tokens: ParsedToken[] = []

  for (const match of content.matchAll(TOOL_HTML_PATTERN)) {
    const classes = (match[1] || '').trim()
    const status: ToolHtmlStatus = classes.includes('tool-done')
      ? 'done'
      : classes.includes('tool-cancelled')
        ? 'cancelled'
        : classes.includes('tool-error')
          ? 'error'
          : 'running'
    tokens.push({
      type: 'tool-html',
      start: match.index || 0,
      end: (match.index || 0) + match[0].length,
      status,
      label: decodeHtmlEntities((match[2] || '').trim()),
      detail: decodeHtmlEntities((match[3] || '').trim())
    })
  }

  for (const match of content.matchAll(TOOL_PROGRESS_PATTERN)) {
    const line = (match[2] || '').trim()
    tokens.push({
      type: 'tool-progress',
      start: (match.index || 0) + (match[1] ? match[1].length : 0),
      end: (match.index || 0) + match[0].length,
      phase: line.includes(TOOL_EXECUTING_TEXT) ? 'invoking' : 'pending',
      toolNames: extractToolNames(line)
    })
  }

  for (const match of content.matchAll(TOOL_COMPLETE_PATTERN)) {
    tokens.push({
      type: 'tool-complete',
      start: (match.index || 0) + (match[1] ? match[1].length : 0),
      end: (match.index || 0) + match[0].length
    })
  }

  return tokens.sort((left, right) => left.start - right.start)
}

function parseModuleAssistantContent(messageId: string, content: string, isStreaming: boolean): RenderSegment[] {
  const normalizedContent = content.replace(/\r\n/g, '\n')
  const tokens = collectTokens(normalizedContent)
  if (!tokens.length) {
    return [
      {
        kind: 'markdown',
        id: `${messageId}:markdown:0`,
        content: normalizedContent
      }
    ]
  }

  const drafts: PendingToolDraft[] = []
  const segments: RenderSegment[] = []
  let toolBlockIndex = 0
  let cursor = 0

  const appendTextSegment = (text: string) => {
    if (!text) {
      return
    }
    segments.push({ kind: 'text', content: text })
  }

  const updateDraft = (
    draft: PendingToolDraft,
    status: 'pending' | 'invoking' | 'done' | 'cancelled' | 'error',
    detail?: string,
    label?: string
  ) => {
    draft.block.status = statusToBlockStatus(status)
    draft.block.toolName = draft.block.toolName || label || undefined
    if (detail) {
      draft.block.arguments = { description: detail }
    }
    if (draft.block.metadata?.rawMcpToolResponse) {
      draft.block.metadata.rawMcpToolResponse.status = status
      draft.block.metadata.rawMcpToolResponse.arguments = detail ? { description: detail } : undefined
      if (status === 'error') {
        draft.block.metadata.rawMcpToolResponse.response = {
          isError: true,
          content: detail || label || draft.block.toolName || ''
        }
        draft.block.error = {
          name: null,
          stack: null,
          message: label || draft.block.toolName || 'Tool error',
          details: detail || null
        }
      }
    }
    draft.completed = status === 'done' || status === 'cancelled' || status === 'error'
  }

  const createAndAppendDraft = (
    toolName: string,
    status: 'pending' | 'invoking' | 'done' | 'cancelled' | 'error',
    detail?: string,
    label?: string
  ) => {
    const normalizedToolName = toolName || label || `tool_${toolBlockIndex + 1}`
    const draft = createToolBlockDraft(messageId, toolBlockIndex++, normalizedToolName, status, detail, label)
    drafts.push(draft)
    segments.push({ kind: 'tool', block: draft.block })
    return draft
  }

  for (const token of tokens) {
    appendTextSegment(normalizedContent.slice(cursor, token.start))
    cursor = token.end

    if (token.type === 'tool-progress') {
      const unfinishedDrafts = drafts.filter((draft) => !draft.completed)
      const matchingTail = unfinishedDrafts.slice(-token.toolNames.length)
      const canReuseTail =
        token.toolNames.length > 0 &&
        matchingTail.length === token.toolNames.length &&
        matchingTail.every((draft, index) => draft.block.toolName === token.toolNames[index])

      if (canReuseTail) {
        matchingTail.forEach((draft) => updateDraft(draft, token.phase))
        continue
      }

      token.toolNames.forEach((toolName) => {
        createAndAppendDraft(toolName, token.phase)
      })
      continue
    }

    if (token.type === 'tool-html') {
      const inferredToolName = looksLikeToolIdentifier(token.detail) ? token.detail : token.label
      const targetDraft =
        drafts.find((draft) => !draft.completed) ||
        createAndAppendDraft(inferredToolName, 'pending', token.detail, token.label)
      const nextStatus =
        token.status === 'running'
          ? 'invoking'
          : token.status === 'cancelled'
            ? 'cancelled'
            : token.status === 'error'
              ? 'error'
              : 'done'
      updateDraft(targetDraft, nextStatus, token.detail, token.label)
    }
  }

  appendTextSegment(normalizedContent.slice(cursor))

  if (isStreaming) {
    drafts.filter((draft) => !draft.completed).forEach((draft) => updateDraft(draft, 'invoking'))
  } else {
    const unfinishedDrafts = drafts.filter((draft) => !draft.completed)
    if (unfinishedDrafts.length > 0) {
      const lastToolSegmentIndex = segments.map((segment) => segment.kind).lastIndexOf('tool')
      const hasMeaningfulTextAfterLastTool =
        lastToolSegmentIndex >= 0 &&
        segments.slice(lastToolSegmentIndex + 1).some((segment) => {
          if (segment.kind !== 'text') {
            return false
          }
          return Boolean(normalizeWhitespace(segment.content.replace(TOOL_COMPLETE_PATTERN, '').trim()))
        })
      const hasTerminalToolSignal = tokens.some((token) => {
        if (token.type === 'tool-complete') {
          return true
        }
        return token.type === 'tool-html' && token.status !== 'running'
      })
      const normalizedFinalStatus = hasTerminalToolSignal || hasMeaningfulTextAfterLastTool ? 'done' : 'cancelled'
      unfinishedDrafts.forEach((draft) => updateDraft(draft, normalizedFinalStatus))
    }
  }

  const hasToolBlock = segments.some((segment) => segment.kind === 'tool')
  const lastToolIndex = segments.map((segment) => segment.kind).lastIndexOf('tool')
  let textBlockIndex = 0

  if (!hasToolBlock) {
    const mergedContent = normalizeWhitespace(
      segments
        .filter((segment): segment is Extract<RenderSegment, { kind: 'text' }> => segment.kind === 'text')
        .map((segment) => segment.content)
        .join('\n\n')
    )
    return [
      {
        kind: 'markdown',
        id: `${messageId}:markdown:0`,
        content: mergedContent
      }
    ]
  }

  const structuredSegments: RenderSegment[] = []
  segments.forEach((segment, index) => {
    if (segment.kind !== 'text') {
      structuredSegments.push(segment)
      return
    }

    const cleaned = normalizeWhitespace(segment.content.replace(TOOL_COMPLETE_PATTERN, '').trim())
    if (!cleaned) {
      return
    }

    const afterLastTool = index > lastToolIndex
    if (!afterLastTool || isStreaming) {
      const thinkingSegment = createThinkingSegment(messageId, textBlockIndex++, cleaned, isStreaming && afterLastTool)
      if (thinkingSegment) {
        structuredSegments.push(thinkingSegment)
      }
      return
    }

    structuredSegments.push({
      kind: 'markdown',
      id: `${messageId}:markdown:${textBlockIndex++}`,
      content: cleaned
    })
  })

  return structuredSegments
}

function isActiveStructuredToolStatus(status: unknown) {
  return status === 'pending' || status === 'waiting' || status === 'invoking' || status === 'streaming'
}

function applyStableBlockTimestamps(
  segments: RenderSegment[],
  cache: Record<string, { createdAt: string; updatedAt?: string }>
) {
  const now = new Date().toISOString()

  segments.forEach((segment) => {
    if (segment.kind !== 'tool' && segment.kind !== 'thinking') {
      return
    }

    const block = segment.block
    const cached = cache[block.id] || { createdAt: now }
    cache[block.id] = cached
    block.createdAt = cached.createdAt

    const isActive =
      segment.kind === 'thinking'
        ? block.status === MessageBlockStatus.STREAMING
        : isActiveStructuredToolStatus(block.metadata?.rawMcpToolResponse?.status)

    if (isActive) {
      cached.updatedAt = undefined
      delete block.updatedAt
      return
    }

    cached.updatedAt ||= now
    block.updatedAt = cached.updatedAt
  })

  return segments
}

function groupAdjacentToolSegments(segments: RenderSegment[]) {
  const grouped: Array<RenderSegment | { kind: 'tool-group'; id: string; blocks: ToolMessageBlock[] }> = []
  let currentToolGroup: ToolMessageBlock[] = []

  const flushToolGroup = () => {
    if (currentToolGroup.length === 0) {
      return
    }
    grouped.push({
      kind: 'tool-group',
      id: currentToolGroup.map((block) => block.id).join('::'),
      blocks: currentToolGroup
    })
    currentToolGroup = []
  }

  segments.forEach((segment) => {
    if (segment.kind === 'tool') {
      currentToolGroup.push(segment.block)
      return
    }
    flushToolGroup()
    grouped.push(segment)
  })

  flushToolGroup()
  return grouped
}

interface ModuleAssistantStructuredContentProps {
  messageId: string
  content: string
  isStreaming?: boolean
}

const ModuleAssistantStructuredContent = memo(
  ({ messageId, content, isStreaming = false }: ModuleAssistantStructuredContentProps) => {
    const blockTimeCacheRef = useRef<Record<string, { createdAt: string; updatedAt?: string }>>({})

    const groupedSegments = useMemo(() => {
      const parsed = parseModuleAssistantContent(messageId, content, isStreaming)
      const timestamped = applyStableBlockTimestamps(parsed, blockTimeCacheRef.current)
      return groupAdjacentToolSegments(timestamped)
    }, [content, isStreaming, messageId])

    return (
      <StructuredContentContainer>
        {groupedSegments.map((segment) => {
          if (segment.kind === 'tool-group') {
            return <ToolBlockGroup key={segment.id} blocks={segment.blocks} />
          }

          if (segment.kind === 'thinking') {
            return <ThinkingBlock key={segment.block.id} block={segment.block} />
          }

          if (segment.kind === 'markdown') {
            return (
              <MarkdownBlock
                key={segment.id}
                dangerouslySetInnerHTML={{ __html: renderMarkdownWithKatex(md, segment.content || '') }}
              />
            )
          }

          return null
        })}
      </StructuredContentContainer>
    )
  }
)

const StructuredContentContainer = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  user-select: text;
  -webkit-user-select: text;

  --researchclaw-thinking-card-bg: rgba(247, 249, 252, 0.96);
  --researchclaw-thinking-card-border: rgba(148, 163, 184, 0.24);
  --researchclaw-thinking-body-bg: rgba(252, 253, 255, 0.98);
  --researchclaw-thinking-spacing: 8px;
  --researchclaw-tool-card-bg: rgba(247, 249, 252, 0.96);
  --researchclaw-tool-card-border: rgba(148, 163, 184, 0.24);
  --researchclaw-tool-card-body-bg: rgba(252, 253, 255, 0.98);

  body[theme-mode='dark'] & {
    --researchclaw-thinking-card-bg: rgba(30, 41, 59, 0.88);
    --researchclaw-thinking-card-border: rgba(100, 116, 139, 0.42);
    --researchclaw-thinking-body-bg: rgba(15, 23, 42, 0.92);
    --researchclaw-tool-card-bg: rgba(30, 41, 59, 0.9);
    --researchclaw-tool-card-border: rgba(100, 116, 139, 0.42);
    --researchclaw-tool-card-body-bg: rgba(15, 23, 42, 0.92);
  }
`

const MarkdownBlock = styled.div`
  line-height: 1.75;
  user-select: text;
  -webkit-user-select: text;
  color: var(--color-text);
  word-break: break-word;

  p {
    margin: 8px 0;
  }

  h1,
  h2,
  h3,
  h4,
  h5,
  h6 {
    margin: 12px 0 8px;
  }

  ul,
  ol {
    padding-left: 20px;
    margin: 8px 0;
  }

  .katex-display {
    margin: 8px 0;
    overflow-x: auto;
    overflow-y: hidden;
  }

  .katex {
    font-size: 1em;
    white-space: normal;
  }

  code {
    background: rgba(0, 0, 0, 0.06);
    padding: 1px 4px;
    border-radius: 3px;
    font-size: 12px;
  }

  pre {
    background: rgba(0, 0, 0, 0.06);
    padding: 8px;
    border-radius: 6px;
    overflow-x: auto;
    margin: 8px 0;
  }

  pre code {
    background: none;
    padding: 0;
  }

  table {
    border-collapse: collapse;
    width: 100%;
    margin: 8px 0;
  }

  th,
  td {
    border: 1px solid var(--color-border);
    padding: 4px 8px;
    font-size: 12px;
  }

  th {
    background: rgba(0, 0, 0, 0.04);
  }

  blockquote {
    margin: 4px 0;
    padding-left: 12px;
    border-left: 3px solid var(--color-border);
    color: var(--color-text-2);
  }

  strong {
    font-weight: 600;
  }

  a {
    color: var(--color-primary);
  }
`

function shouldUseStructuredModuleAssistantContent(content: string): boolean {
  return (
    /<div class="tool-status\s+[^"]+">/.test(content) ||
    /\u23F3\s*\u6b63\u5728(?:\u8c03\u7528\u5de5\u5177|\u6267\u884c\u5de5\u5177\u8c03\u7528)\s*[\uff1a:]/.test(content)
  )
}

export { ModuleAssistantStructuredContent, shouldUseStructuredModuleAssistantContent }
