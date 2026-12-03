/**
 * Renders a message's blocks in order, each in a wrapper that slides in while the reply is still
 * coming (status pending, processing or searching), plus three pulsing dots at the end until it is done.
 *
 * Images in a row become one gallery and blocks of the same video one player (groupSimilarBlocks).
 * Block ids missing from the store are skipped. Code blocks, and types this version does not know
 * (such as the `compact` blocks of the old Claude Code sessions), render as an empty wrapper.
 */
import { loggerService } from '@logger'
import type { RootState } from '@renderer/store'
import { messageBlocksSelectors } from '@renderer/store/messageBlock'
import type { ImageMessageBlock, MainTextMessageBlock, Message, MessageBlock } from '@renderer/types/newMessage'
import { MessageBlockType } from '@renderer/types/newMessage'
import { isMessageProcessing } from '@renderer/utils/messageUtils/is'
import { AnimatePresence, motion, type Variants } from 'motion/react'
import type { ReactNode } from 'react'
import { memo } from 'react'
import { useSelector } from 'react-redux'
import styled from 'styled-components'

import CitationBlock from './CitationBlock'
import ErrorBlock from './ErrorBlock'
import FileBlock from './FileBlock'
import { groupSimilarBlocks } from './groupSimilarBlocks'
import ImageBlock from './ImageBlock'
import MainTextBlock from './MainTextBlock'
import LoadingDots from './PlaceholderBlock'
import ThinkingBlock from './ThinkingBlock'
import ToolBlock from './ToolBlock'
import TranslationBlock from './TranslationBlock'
import VideoBlock from './VideoBlock'

const log = loggerService.withContext('MessageBlockRenderer')

const ARRIVAL: Variants = {
  hidden: { opacity: 0, x: 10 },
  visible: { opacity: 1, x: 0, transition: { duration: 0.3, type: 'spring', bounce: 0 } },
  static: { opacity: 1, x: 0, transition: { duration: 0 } }
}

function Arriving({ animate, children }: { animate: boolean; children: ReactNode }) {
  return (
    <motion.div
      className="block-wrapper"
      variants={ARRIVAL}
      initial={animate ? 'hidden' : 'static'}
      animate={animate ? 'visible' : 'static'}>
      {children}
    </motion.div>
  )
}

type SingleView = (block: any, message: Message) => ReactNode

/** How each kind of block renders on its own; unknown and code blocks render nothing. */
const SINGLE_VIEWS: Partial<Record<MessageBlockType, SingleView>> = {
  [MessageBlockType.MAIN_TEXT]: (block: MainTextMessageBlock, message) => (
    <MainTextBlock block={block} citationBlockId={block.citationReferences?.[0]?.citationBlockId} role={message.role} />
  ),
  [MessageBlockType.THINKING]: (block) => <ThinkingBlock block={block} />,
  [MessageBlockType.TOOL]: (block) => <ToolBlock block={block} />,
  [MessageBlockType.FILE]: (block) => <FileBlock block={block} />,
  [MessageBlockType.CITATION]: (block) => <CitationBlock block={block} />,
  [MessageBlockType.ERROR]: (block, message) => <ErrorBlock block={block} message={message} />,
  [MessageBlockType.TRANSLATION]: (block) => <TranslationBlock block={block} />,
  [MessageBlockType.UNKNOWN]: () => null,
  [MessageBlockType.CODE]: () => null
}

function singleBlock(block: MessageBlock, message: Message): ReactNode {
  const view = SINGLE_VIEWS[block.type]
  if (view) return view(block, message)
  log.warn(`Unsupported block type in MessageBlockRenderer: ${block.type}`, block)
  return null
}

/** A gallery of images (one image is shown larger) or the player of a video's blocks. */
function groupView(group: MessageBlock[]): ReactNode {
  const [first] = group
  if (first.type === MessageBlockType.VIDEO) return <VideoBlock block={first} />
  if (first.type !== MessageBlockType.IMAGE) return null
  const images = group as ImageMessageBlock[]
  if (images.length === 1) return <ImageBlock block={images[0]} isSingle />
  return (
    <Gallery>
      {images.map((image) => (
        <ImageBlock key={image.id} block={image} isSingle={false} />
      ))}
    </Gallery>
  )
}

interface Props {
  blocks: string[]
  message: Message
}

function MessageBlockRenderer({ blocks, message }: Props) {
  const stored = useSelector((state: RootState) => messageBlocksSelectors.selectEntities(state))
  const present = blocks.map((id) => stored[id]).filter((block): block is MessageBlock => Boolean(block))
  const animate = message.status.includes('ing')
  const stillComing = isMessageProcessing(message)

  return (
    <AnimatePresence mode="sync">
      {groupSimilarBlocks(present).map((group) => {
        if (!Array.isArray(group)) {
          return (
            <Arriving key={group.id} animate={animate}>
              {singleBlock(group, message)}
            </Arriving>
          )
        }
        const view = groupView(group)
        return view ? (
          <Arriving key={group.map((block) => block.id).join('-')} animate={animate}>
            {view}
          </Arriving>
        ) : null
      })}
      {stillComing && (
        <Arriving key="message-loading-placeholder" animate>
          <LoadingDots />
        </Arriving>
      )}
    </AnimatePresence>
  )
}

const Gallery = styled.div`
  display: flex; flex-wrap: wrap; gap: 10px; max-width: 100%;
`

export default memo(MessageBlockRenderer)
