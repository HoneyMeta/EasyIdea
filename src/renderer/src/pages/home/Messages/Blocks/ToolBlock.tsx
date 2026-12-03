/** A tool call's card, with the images the tool produced shown under it. */
import OpenCodeUserAttachments from '@renderer/components/OpenCodeSession/OpenCodeUserAttachments'
import type { ToolMessageBlock } from '@renderer/types/newMessage'
import { extractGeneratedImageSourcesFromToolBlocks } from '@renderer/utils/openCodeGeneratedImages'
import { memo } from 'react'
import styled from 'styled-components'

import MessageTools from '../Tools/MessageTools'

function ToolBlock({ block }: { block: ToolMessageBlock }) {
  const images = extractGeneratedImageSourcesFromToolBlocks([block])
  return (
    <>
      <MessageTools block={block} />
      {images.length > 0 && <ProducedImages images={images} variant="generated" />}
    </>
  )
}

/** Images under a tool card, spaced from it. */
export const ProducedImages = styled(OpenCodeUserAttachments)`
  margin-top: 8px;
`

export default memo(ToolBlock)
