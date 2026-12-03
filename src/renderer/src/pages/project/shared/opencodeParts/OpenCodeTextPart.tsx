import Markdown from '@renderer/pages/home/Markdown/Markdown'
import type { MainTextMessageBlock } from '@renderer/types/newMessage'
import { MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { sanitizeAssistantVisibleText } from '@renderer/utils/assistantVisibleText'
import { useEffect, useRef, useState } from 'react'
import styled from 'styled-components'

import { cleanToolCallsFromText } from '../../cross-generate/crossGenerateToolCallLoop'
import type { OpenCodeTextMessagePart } from '../../plan-mode/openCodeMessageParts'

const TEXT_RENDER_THROTTLE_MS = 100

/**
 * `text`, shown at most once per throttle window while it streams: a change inside the window waits
 * for the window to end, and a newer change replaces the waiting one.
 */
function useThrottledText(text: string) {
  const [shown, setShown] = useState(text)
  const shownAt = useRef(0)

  useEffect(() => {
    const show = () => {
      shownAt.current = Date.now()
      setShown(text)
    }
    const wait = TEXT_RENDER_THROTTLE_MS - (Date.now() - shownAt.current)
    if (wait <= 0) {
      show()
      return undefined
    }
    const pending = setTimeout(show, wait)
    return () => clearTimeout(pending)
  }, [text])

  return shown
}

function createSyntheticMainTextBlock(partId: string, content: string): MainTextMessageBlock {
  return {
    id: `open-code-text-${partId}`,
    messageId: `open-code-message-${partId}`,
    type: MessageBlockType.MAIN_TEXT,
    status: MessageBlockStatus.SUCCESS,
    createdAt: new Date(0).toISOString(),
    content
  }
}

export default function OpenCodeTextPart({ part }: { part: OpenCodeTextMessagePart }) {
  const renderedText = useThrottledText(sanitizeAssistantVisibleText(cleanToolCallsFromText(part.text)))

  if (!renderedText.trim()) {
    return null
  }

  return (
    <MarkdownBlock>
      <Markdown block={createSyntheticMainTextBlock(part.id, renderedText)} />
    </MarkdownBlock>
  )
}

const MarkdownBlock = styled.div`
  font-size: 13px; line-height: 1.6; word-break: break-word; user-select: text;
`
