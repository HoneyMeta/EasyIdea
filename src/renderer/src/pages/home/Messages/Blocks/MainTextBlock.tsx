/**
 * The text of a message. Replies (and user text when "render input as markdown" is on) render as
 * Markdown; replies are cleaned of leaked tool-call protocol. When the text refers to a citation
 * block, its `[n]` marks become citation tags with a hover card.
 */
import { useSettings } from '@renderer/hooks/useSettings'
import type { RootState } from '@renderer/store'
import { selectFormattedCitationsByBlockId } from '@renderer/store/messageBlock'
import type { MainTextMessageBlock, Message } from '@renderer/types/newMessage'
import { determineCitationSource, withCitationTags } from '@renderer/utils/citation'
import { memo, useCallback } from 'react'
import { useSelector } from 'react-redux'

import Markdown from '../../Markdown/Markdown'

const PLAIN_TEXT = { whiteSpace: 'pre-wrap' } as const

/** `citationBlockId` names the citation block whose sources the text cites. */
type Props = { block: MainTextMessageBlock; citationBlockId?: string; role: Message['role'] }

function MainTextBlock({ block, citationBlockId, role }: Props) {
  const asMarkdown = useSettings().renderInputMessageAsMarkdown
  const sources = useSelector((state: RootState) => selectFormattedCitationsByBlockId(state, citationBlockId))
  const references = block.citationReferences

  const addCitationTags = useCallback(
    (text: string) => {
      const cites = Boolean(references?.length && citationBlockId && sources.length > 0)
      return cites ? withCitationTags(text, sources, determineCitationSource(references)) : text
    },
    [references, citationBlockId, sources]
  )

  if (role === 'user' && !asMarkdown) {
    return (
      <p className="markdown" style={PLAIN_TEXT}>
        {block.content}
      </p>
    )
  }
  return <Markdown block={block} postProcess={addCitationTags} sanitizeProtocolText={role === 'assistant'} />
}

export default memo(MainTextBlock)
