import { Button } from 'antd'
import type { CSSProperties, RefObject } from 'react'
import { memo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

type Props = { text: string; style?: CSSProperties; ref?: RefObject<HTMLParagraphElement> | null }

/** Text cut to one line with an "expand" link; expanded, it wraps and the link folds it again. */
function FoldedText({ ref, text, style }: Props) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <Box ref={ref} style={style} $open={open}>
      <Body $open={open}>{text}</Body>
      <Button type="link" onClick={() => setOpen((now) => !now)} style={{ alignSelf: 'flex-end' }}>
        {t(open ? 'common.collapse' : 'common.expand')}
      </Button>
    </Box>
  )
}

const Box = styled.div<{ $open: boolean }>`
  display: flex; flex-direction: ${({ $open }) => ($open ? 'column' : 'row')};
`

const Body = styled.div<{ $open: boolean }>`
  overflow: hidden;
  ${({ $open }) =>
    $open
      ? 'text-overflow: unset; white-space: normal; line-height: unset;'
      : 'text-overflow: ellipsis; white-space: nowrap; line-height: 30px;'}
`

export default memo(FoldedText)
