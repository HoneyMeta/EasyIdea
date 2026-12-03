import type { CSSProperties } from 'react'
import styled from 'styled-components'

type Props = {
  /** Any CSS colour; 'green' is the app's green. */
  color: string
  /** Diameter in px (8 by default). */
  size?: number
  /** A soft glow in the same colour (on by default). */
  shadow?: boolean
  /** A slow pulse (on by default). */
  animation?: boolean
  style?: CSSProperties
}

/** A round status light. */
export default function IndicatorLight({ color, size = 8, shadow = true, animation = true, style }: Props) {
  return (
    <Dot $color={color === 'green' ? '#22c55e' : color} $size={size} $glow={shadow} $pulse={animation} style={style} />
  )
}

const Dot = styled.div<{ $color: string; $size: number; $glow: boolean; $pulse: boolean }>`
  width: ${({ $size }) => $size}px; height: ${({ $size }) => $size}px; border-radius: 50%;
  background-color: ${({ $color }) => $color}; box-shadow: ${({ $glow, $color }) => ($glow ? `0 0 6px ${$color}` : 'none')};
  animation: ${({ $pulse }) => ($pulse ? 'pulse 2s infinite' : 'none')};
  @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.6; } }
`
