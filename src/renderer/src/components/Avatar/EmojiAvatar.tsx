import type { HTMLAttributes, RefObject } from 'react'
import { memo } from 'react'
import styled from 'styled-components'

type Props = Pick<HTMLAttributes<HTMLDivElement>, 'onClick' | 'className' | 'style'> & {
  /** The emoji. */
  children: string
  /** Edge length in px (31 by default); the emoji is half of it unless `fontSize` says otherwise. */
  size?: number
  fontSize?: number
  ref?: RefObject<HTMLDivElement | null>
}

/** A user avatar that is an emoji on a soft rounded square. */
function EmojiSquare({ ref, children, size = 31, fontSize, ...rest }: Props) {
  return (
    <Square ref={ref} $edge={size} $glyph={fontSize ?? size / 2} {...rest}>
      {children}
    </Square>
  )
}

const Square = styled.div<{ $edge: number; $glyph: number }>`
  display: flex; justify-content: center; align-items: center;
  width: ${({ $edge }) => $edge}px; height: ${({ $edge }) => $edge}px;
  border: 0.5px solid var(--color-border); border-radius: 20%; background-color: var(--color-background-soft);
  font-size: ${({ $glyph }) => $glyph}px; cursor: pointer; transition: opacity 0.3s ease;
  &:hover { opacity: 0.8; }
`

const EmojiAvatar = memo(EmojiSquare)
export default EmojiAvatar
