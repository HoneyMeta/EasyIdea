/**
 * The capability tags of a model in one row. Their names are added once the row is wide enough
 * (300 px in Chinese, 350 px otherwise); the row scrolls sideways without a scrollbar.
 */
import * as caps from '@renderer/config/models'
import i18n from '@renderer/i18n'
import type { Model } from '@renderer/types'
import { isFreeModel } from '@renderer/utils/model'
import type { HTMLAttributes } from 'react'
import { memo, useLayoutEffect, useRef, useState } from 'react'
import styled from 'styled-components'

import * as Tag from './Tags/Model'

type Flag = 'showFree' | 'showReasoning' | 'showToolsCalling' | 'showLabel' | 'showTooltip'
type Props = Pick<HTMLAttributes<HTMLDivElement>, 'style'> & { model: Model; size?: number } & Partial<
    Record<Flag, boolean>
  >

/** Whether the element is at least `minWidth` wide, followed as it resizes (off when `watch` is false). */
function useWideEnough(minWidth: number, watch: boolean) {
  const row = useRef<HTMLDivElement>(null)
  const [wide, setWide] = useState(false)
  useLayoutEffect(
    function followWidth() {
      const element = row.current
      if (!watch || !element) return
      setWide(element.offsetWidth >= minWidth)
      const observer = new ResizeObserver((entries) =>
        entries.forEach((entry) => setWide(entry.contentRect.width >= minWidth))
      )
      observer.observe(element)
      return () => observer.disconnect()
    },
    [minWidth, watch]
  )
  return { row, wide }
}

function CapabilityRow({ model, size = 12, style, ...flags }: Props) {
  const { showFree = true, showReasoning = true, showToolsCalling = true, showLabel = true, showTooltip = true } = flags
  const { row, wide } = useWideEnough(i18n.language.startsWith('zh') ? 300 : 350, showLabel)
  const labelled = { size, showTooltip, showLabel: wide }
  const plain = { size }

  return (
    <Row ref={row} style={style}>
      {caps.isVisionModel(model) && <Tag.VisionTag {...labelled} />}
      {caps.isWebSearchModel(model) && <Tag.WebSearchTag {...labelled} />}
      {showReasoning && caps.isReasoningModel(model) && <Tag.ReasoningTag {...labelled} />}
      {showToolsCalling && caps.isFunctionCallingModel(model) && <Tag.ToolsCallingTag {...labelled} />}
      {caps.isEmbeddingModel(model) && <Tag.EmbeddingTag {...plain} />}
      {showFree && isFreeModel(model) && <Tag.FreeTag {...plain} />}
      {caps.isRerankModel(model) && <Tag.RerankerTag {...plain} />}
    </Row>
  )
}

const Row = styled.div`
  display: flex; flex-flow: row nowrap; align-items: center; gap: 4px; overflow-x: scroll;
  &::-webkit-scrollbar { display: none; }
`

const ModelTagsWithLabel = memo(CapabilityRow)
export default ModelTagsWithLabel
