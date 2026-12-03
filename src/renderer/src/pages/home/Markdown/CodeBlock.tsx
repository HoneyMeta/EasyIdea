/**
 * The `code` element of rendered answers.
 *
 * Fenced code (any language, or several lines without one, which count as "text") becomes the code
 * block view with its toolbar. With "fancy code blocks" on, HTML becomes an artifact card instead,
 * which shows itself as still streaming while the block streams and its fence is not closed yet.
 * Everything else is inline code.
 *
 * An answer's code cannot be edited in place: nothing would keep the change, so neither view is given a
 * save handler and neither offers to edit or save.
 */
import { CodeBlockView, HtmlArtifactsCard } from '@renderer/components/CodeBlockView'
import { useSettings } from '@renderer/hooks/useSettings'
import store from '@renderer/store'
import { messageBlocksSelectors } from '@renderer/store/messageBlock'
import { MessageBlockStatus } from '@renderer/types/newMessage'
import { isOpenFenceBlock } from '@renderer/utils/markdown'
import { memo } from 'react'
import type { Position } from 'unist'

interface Props {
  children: string
  className?: string
  node?: { position?: Position }
  /** Id of the message block the markdown comes from. */
  blockId: string
  forceCodeImageTools?: boolean
  [key: string]: any
}

const INLINE_CODE_STYLE = { textWrap: 'wrap', fontSize: '95%', padding: '2px 4px' } as const

function CodeBlock({ children, className, node, blockId, forceCodeImageTools = false }: Props) {
  const fancyBlocks = useSettings().codeFancyBlock
  const declared = /language-([\w-+]+)/.exec(className || '')?.[1]
  const language = declared ?? (children?.includes('\n') ? 'text' : null)

  if (language === null) {
    return (
      <code className={className} style={INLINE_CODE_STYLE}>
        {children}
      </code>
    )
  }

  if (fancyBlocks && language === 'html') {
    const blockStreams =
      messageBlocksSelectors.selectById(store.getState(), blockId)?.status === MessageBlockStatus.STREAMING
    const fenceOpen = isOpenFenceBlock(children?.length, declared?.length, node?.position)
    return <HtmlArtifactsCard html={children} isStreaming={blockStreams && fenceOpen} />
  }

  return (
    <CodeBlockView language={language} forceCodeImageTools={forceCodeImageTools}>
      {children}
    </CodeBlockView>
  )
}

const MemoCodeBlock = memo(CodeBlock)
export default MemoCodeBlock
