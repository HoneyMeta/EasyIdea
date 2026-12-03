import type { CSSProperties } from 'react'
import styled from 'styled-components'

/** A small caption followed by a line that fills the rest of the row. */
export default function DividerWithText({ text, style }: { text: string; style?: CSSProperties }) {
  return (
    <Row style={style}>
      <Caption>{text}</Caption>
      <Rule />
    </Row>
  )
}

const Row = styled.div`
  display: flex; align-items: center; margin: 0;
`

const Caption = styled.span`
  margin-right: 8px; color: var(--color-text-2); font-size: 12px;
`

const Rule = styled.div`
  flex: 1; height: 1px; background-color: var(--color-border);
`
