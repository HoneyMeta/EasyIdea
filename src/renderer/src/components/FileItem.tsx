/**
 * A bordered card row: an icon, a name with an optional line of extra detail, and actions on the
 * right. Used for the models in the "manage models" list, which pass their own icon.
 */
import { File } from '@phosphor-icons/react'
import { Flex } from 'antd'
import type { CSSProperties, ReactNode } from 'react'
import { memo } from 'react'
import styled from 'styled-components'

interface Props {
  fileInfo: {
    /** Shown on the left; a file icon when missing. */
    icon?: ReactNode
    name: ReactNode
    /** The kind of entry (".model" for the models list); accepted but not shown. */
    ext?: string
    extra?: ReactNode
    actions: ReactNode
  }
  style?: CSSProperties
}

/** Name and extra share the space left by the icon and actions (width 0 lets them shrink). */
const TEXT_COLUMN = { vertical: true, justify: 'center', gap: 0, flex: 1, style: { width: '0px' } } as const

const FileItem = ({ fileInfo: { icon, name, extra, actions }, style }: Props) => (
  <Card style={style}>
    <Row>
      <IconSlot>{icon || <File weight="fill" />}</IconSlot>
      <Flex {...TEXT_COLUMN}>
        <Name>{name}</Name>
        {extra && <Extra>{extra}</Extra>}
      </Flex>
      <ActionSlot>{actions}</ActionSlot>
    </Row>
  </Card>
)

const Card = styled.div`
  --shadow-color: rgba(0, 0, 0, 0.05); flex-shrink: 0; overflow: hidden;
  border: 0.5px solid var(--color-border); border-radius: 8px;
  transition: box-shadow 0.2s ease, background-color 0.2s ease;
  &:hover { box-shadow: 0 10px 15px -3px var(--shadow-color), 0 4px 6px -4px var(--shadow-color); }
  body[theme-mode='dark'] & { --shadow-color: rgba(255, 255, 255, 0.02); }
`

const Row = styled.div`
  display: flex; align-items: stretch; gap: 16px; padding: 8px 8px 8px 16px;
`

const IconSlot = styled.div`
  display: flex; align-items: center; justify-content: center;
  max-height: 44px; font-size: 32px; color: var(--color-text-3);
`

const Name = styled.div`
  overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
  font-size: 15px; cursor: pointer; transition: color 0.2s ease;
  span { font-size: 15px; }
  &:hover { color: var(--color-primary); }
`

const Extra = styled.div`
  font-size: 13px; color: var(--color-text-2);
`

const ActionSlot = styled.div`
  display: flex; align-items: center; justify-content: center;
  max-height: 44px;
`

export default memo(FileItem)
