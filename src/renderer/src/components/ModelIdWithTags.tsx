/**
 * A model's name (its id, copyable, in a tooltip) followed by its capability tags; used in the
 * provider's model lists.
 */
import type { Model } from '@renderer/types'
import { Tooltip, Typography } from 'antd'
import type { CSSProperties, RefObject } from 'react'
import { memo } from 'react'
import styled from 'styled-components'

import ModelTagsWithLabel from './ModelTagsWithLabel'

type Props = { model: Model; fontSize?: number; style?: CSSProperties; ref?: RefObject<HTMLDivElement> | null }

const TOOLTIP_STYLES = { root: { width: 'auto', maxWidth: '500px' } }
const TAGS_STYLE = { flexShrink: 0 }
const WHITE = { color: 'white' }

function NameWithTags({ ref, model, fontSize = 14, style }: Props) {
  const copyableId = (
    <Typography.Text style={WHITE} copyable={{ text: model.id }}>
      {model.id}
    </Typography.Text>
  )
  return (
    <Line ref={ref} $fontSize={fontSize} style={style}>
      <Tooltip title={copyableId} styles={TOOLTIP_STYLES} mouseEnterDelay={0.5} placement="top" destroyOnHidden>
        <Name>{model.name}</Name>
      </Tooltip>
      <ModelTagsWithLabel model={model} size={11} style={TAGS_STYLE} />
    </Line>
  )
}

const Line = styled.div<{ $fontSize: number }>`
  display: flex; flex-direction: row; align-items: center; gap: 10px;
  color: var(--color-text); font-size: ${({ $fontSize }) => $fontSize}px; font-weight: 600; line-height: 1;
`

const Name = styled.span`
  overflow: hidden; white-space: nowrap; text-overflow: ellipsis; line-height: 30px; cursor: help;
`

export default memo(NameWithTags)
