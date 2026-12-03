import { Typography } from 'antd'
import type { CSSProperties, HTMLAttributes, ReactNode } from 'react'
import styled from 'styled-components'

type Props = Pick<HTMLAttributes<HTMLDivElement>, 'style'> & {
  title: ReactNode
  subtitle?: string
  /** Shown before the title, and (rightContent) at the right end of the row. */
  icon?: ReactNode
  rightContent?: ReactNode
  active?: boolean
  onClick?(): void
  titleStyle?: CSSProperties
}

/** A clickable row of a settings side list: icon, one-line title (full text in a tooltip), subtitle. */
export default function ListItem({ title, subtitle, icon, rightContent, active, onClick, titleStyle, style }: Props) {
  return (
    <Row className={active ? 'active' : ''} onClick={onClick} style={style}>
      <Line>
        {icon && <Icon>{icon}</Icon>}
        <Texts>
          <Typography.Text style={titleStyle} ellipsis={{ tooltip: title, expanded: false }}>
            {title}
          </Typography.Text>
          {subtitle && <Subtitle>{subtitle}</Subtitle>}
        </Texts>
        {rightContent && <End>{rightContent}</End>}
      </Line>
    </Row>
  )
}

const Row = styled.div`
  position: relative; display: flex; flex-direction: column; justify-content: space-between; padding: 7px 12px;
  border: 1px solid transparent; border-radius: var(--list-item-border-radius); font-size: 13px; cursor: pointer;
  &:hover { background-color: var(--color-background-soft); }
  &.active { border: 1px solid var(--color-border-soft); background-color: var(--color-background-soft); }
`

const Line = styled.div`
  display: flex; align-items: center; gap: 2px; overflow: hidden; font-size: 13px;
`

const Icon = styled.span`
  display: flex; justify-content: center; align-items: center; margin-right: 8px;
`

const Texts = styled.div`
  display: flex; flex: 1; flex-direction: column; overflow: hidden;
`

/** One line, clipped. */
const Subtitle = styled.div`
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1; overflow: hidden;
  margin-top: 2px; color: var(--color-text-3); font-size: 10px;
`

const End = styled.div`
  margin-left: auto;
`
