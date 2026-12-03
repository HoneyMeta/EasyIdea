/**
 * The body of a message in the OpenCode timeline and the history views: a reply that carries OpenCode
 * parts shows them, anything else its blocks (after the models it @-mentioned). Replies also get the
 * review of the files they changed, per turn and, when stored, for the whole round. A render error is
 * caught here, so one broken message does not take the list down.
 */
import { getModelUniqId } from '@renderer/services/ModelService'
import type { Message, ThinkingMessageBlock } from '@renderer/types/newMessage'
import { getMessageOpenCodeParts, getMessageOpenCodeReview } from '@renderer/utils/opencodeMessageParts'
import { extractOpenCodeReviewFromParts } from '@renderer/utils/opencodeToolMetadata'
import { Flex } from 'antd'
import { useMemo } from 'react'
import styled from 'styled-components'

import OpenCodeMessageParts from '../../project/shared/OpenCodeMessageParts'
import MessageBlockRenderer from './Blocks'
import ThinkingBlock from './Blocks/ThinkingBlock'
import MessageErrorBoundary from './MessageErrorBoundary'
import OpenCodeReviewBlock from './OpenCodeReviewBlock'

type Props = {
  forceAutoCollapseThinking?: boolean
  message: Message
  syntheticThinkingBlock?: ThinkingMessageBlock | null
}

const MENTIONS_SPACING = { marginBottom: '10px' }

/** The blocks of a message, after the models the message @-mentioned. */
function StoredBlocks({ message }: { message: Message }) {
  const mentions = message.mentions ?? []
  return (
    <>
      {mentions.length > 0 && (
        <Flex gap="8px" wrap style={MENTIONS_SPACING}>
          {mentions.map((model) => (
            <Mention key={getModelUniqId(model)}>{`@${model.name}`}</Mention>
          ))}
        </Flex>
      )}
      <MessageBlockRenderer blocks={message.blocks} message={message} />
    </>
  )
}

export default function OpenCodeAwareMessageBody({
  forceAutoCollapseThinking = false,
  message,
  syntheticThinkingBlock
}: Props) {
  const reply = message.role === 'assistant'
  const parts = useMemo(() => getMessageOpenCodeParts(message), [message])
  const turnReview = useMemo(
    () =>
      reply
        ? extractOpenCodeReviewFromParts(parts, {
            timestamp: new Date(message.updatedAt || message.createdAt).getTime()
          })
        : undefined,
    [message.createdAt, message.updatedAt, reply, parts]
  )
  const roundReview = useMemo(() => getMessageOpenCodeReview(message), [message])

  return (
    <MessageErrorBoundary>
      {syntheticThinkingBlock && (
        <ThinkingBlock block={syntheticThinkingBlock} forceAutoCollapse={forceAutoCollapseThinking} />
      )}
      {reply && parts.length > 0 ? (
        <OpenCodeMessageParts content="" parts={parts} />
      ) : (
        <StoredBlocks message={message} />
      )}
      {reply && turnReview ? <OpenCodeReviewBlock review={turnReview} variant="inline" /> : null}
      {reply && roundReview ? (
        <OpenCodeReviewBlock review={roundReview} summaryPrefix="全部文件更改" variant="summary" />
      ) : null}
    </MessageErrorBoundary>
  )
}

const Mention = styled.span`
  color: var(--color-link);
`
