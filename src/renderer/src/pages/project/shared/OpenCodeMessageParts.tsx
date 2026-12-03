import OpenCodeUserAttachments from '@renderer/components/OpenCodeSession/OpenCodeUserAttachments'
import i18n from '@renderer/i18n'
import { extractGeneratedImageSourcesFromOpenCodeParts } from '@renderer/utils/openCodeGeneratedImages'
import styled from 'styled-components'

import {
  type OpenCodeMessagePart,
  type OpenCodeTextMessagePart,
  type OpenCodeToolMessagePart,
  resolveMissingOpenCodeFinalTextSuffix
} from '../plan-mode/openCodeMessageParts'
import { foldInternalNarrationParts } from './opencodeParts/narration'
import OpenCodeCompactEventRow from './opencodeParts/OpenCodeCompactEventRow'
import { PART_MAPPING } from './opencodeParts/partMapping'
import { stripEchoedToolTranscript } from './opencodeParts/utils'

// Read-only "context gathering" tools. When several run back-to-back, Desktop collapses
// them into one "Gathered context" accordion instead of N separate rows — do the same so
// a read/search burst doesn't drown the conversation.
const CONTEXT_TOOLS = new Set(['Read', 'Glob', 'Grep', 'List', 'LS', 'CodeSearch'])

function isContextToolPart(part: OpenCodeMessagePart): part is OpenCodeToolMessagePart {
  return part.type === 'tool' && CONTEXT_TOOLS.has((part as OpenCodeToolMessagePart).toolName)
}

type RenderItem = { kind: 'part'; part: OpenCodeMessagePart } | { kind: 'context'; parts: OpenCodeToolMessagePart[] }

function groupContextParts(parts: OpenCodeMessagePart[]): RenderItem[] {
  const items: RenderItem[] = []
  let buffer: OpenCodeToolMessagePart[] = []
  const flush = () => {
    if (buffer.length >= 2) {
      items.push({ kind: 'context', parts: buffer })
    } else {
      for (const part of buffer) items.push({ kind: 'part', part })
    }
    buffer = []
  }
  for (const part of parts) {
    if (isContextToolPart(part)) {
      buffer.push(part)
    } else {
      flush()
      items.push({ kind: 'part', part })
    }
  }
  flush()
  return items
}

function OpenCodeContextGroup({ parts }: { parts: OpenCodeToolMessagePart[] }) {
  const running = parts.some((part) => part.status === 'running')
  const reads = parts.filter((part) => part.toolName === 'Read').length
  const searches = parts.filter((part) => ['Grep', 'Glob', 'CodeSearch'].includes(part.toolName)).length
  const lists = parts.filter((part) => ['List', 'LS'].includes(part.toolName)).length
  const subtitle = [reads ? `${reads} 读取` : '', searches ? `${searches} 搜索` : '', lists ? `${lists} 列目录` : '']
    .filter(Boolean)
    .join(' · ')

  return (
    <OpenCodeCompactEventRow
      defaultCollapsed
      status={running ? 'running' : 'done'}
      title={running ? '正在收集上下文' : `已收集上下文 · ${parts.length} 项`}
      subtitle={subtitle}
      details={
        <ContextInner>
          {parts.map((part) => (
            <PART_MAPPING.tool key={part.id} part={part} />
          ))}
        </ContextInner>
      }
    />
  )
}

function createSyntheticTextPart(id: string, text: string): OpenCodeTextMessagePart {
  return {
    id,
    type: 'text',
    text
  }
}

function sanitizeParts(parts: OpenCodeMessagePart[]): OpenCodeMessagePart[] {
  const hasToolParts = parts.some((part) => part.type === 'tool')
  if (!hasToolParts) {
    return parts
  }

  return parts.flatMap((part) => {
    if (part.type !== 'text') {
      return [part] as OpenCodeMessagePart[]
    }

    const sanitizedText = stripEchoedToolTranscript(part.text)
    if (!sanitizedText) {
      return []
    }

    return [{ ...part, text: sanitizedText } satisfies OpenCodeTextMessagePart]
  })
}

function getTextPartsContent(parts: OpenCodeMessagePart[]): string {
  return parts
    .filter((part): part is OpenCodeTextMessagePart => part.type === 'text')
    .map((part) => part.text)
    .join('')
}

function renderPart(part: OpenCodeMessagePart) {
  switch (part.type) {
    case 'reasoning':
      return <PART_MAPPING.reasoning key={part.id} part={part} />
    case 'status':
      return <PART_MAPPING.status key={part.id} part={part} />
    case 'text':
      return <PART_MAPPING.text key={part.id} part={part} />
    case 'tool':
      return <PART_MAPPING.tool key={part.id} part={part} />
  }
}

export default function OpenCodeMessageParts({
  content,
  parts = []
}: {
  content?: string
  parts?: OpenCodeMessagePart[]
}) {
  if (!parts.length) {
    return content ? renderPart(createSyntheticTextPart('__content__', content)) : null
  }
  const renderParts: OpenCodeMessagePart[] = []
  const sanitizedParts = sanitizeParts(parts)
  const missingContentSuffix = resolveMissingOpenCodeFinalTextSuffix(
    stripEchoedToolTranscript(content || ''),
    getTextPartsContent(sanitizedParts)
  )
  const generatedImages = extractGeneratedImageSourcesFromOpenCodeParts(sanitizedParts)

  renderParts.push(...sanitizedParts)
  if (missingContentSuffix) {
    renderParts.push(createSyntheticTextPart('__content_tail__', missingContentSuffix))
  }

  // 模型当正文输出的英文思考过程折叠成“思考”行（只在非英文界面）；要在算完缺失尾巴之后做
  const renderItems = groupContextParts(foldInternalNarrationParts(renderParts, i18n.language))

  return (
    <PartsContainer>
      {renderItems.map((item, index) =>
        item.kind === 'context' ? (
          <OpenCodeContextGroup key={`context-${item.parts[0]?.id ?? index}`} parts={item.parts} />
        ) : (
          renderPart(item.part)
        )
      )}
      {generatedImages.length > 0 ? <GeneratedImageAttachments images={generatedImages} variant="generated" /> : null}
    </PartsContainer>
  )
}

const PartsContainer = styled.div`
  display: flex;
  flex-direction: column;
  gap: 4px;
`

const ContextInner = styled.div`
  display: flex;
  flex-direction: column;
  gap: 4px;
`

const GeneratedImageAttachments = styled(OpenCodeUserAttachments)`
  margin-top: 6px;
`
