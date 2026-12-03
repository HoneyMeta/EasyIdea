import type { FC, HTMLAttributes } from 'react'
import { useMemo } from 'react'
import styled from 'styled-components'

/** `percent` of the context window in use; size and ring thickness in px. */
type Props = { percent: number; size?: number; strokeWidth?: number } & HTMLAttributes<HTMLSpanElement>

const getProgressColor = (percent: number) => {
  if (percent >= 90) {
    return 'var(--color-error, #ff4d4f)'
  }

  if (percent >= 75) {
    return 'var(--color-warning, #faad14)'
  }

  return 'var(--color-primary, #1677ff)'
}

const ContextUsageRing: FC<Props> = ({ percent, size = 18, strokeWidth = 2.5, ...rest }) => {
  const clampedPercent = Math.max(0, Math.min(percent, 100))
  const progressColor = useMemo(() => getProgressColor(clampedPercent), [clampedPercent])

  return (
    <Ring
      aria-hidden
      $percent={clampedPercent}
      $progressColor={progressColor}
      $size={size}
      $strokeWidth={strokeWidth}
      {...rest}>
      <RingCore $strokeWidth={strokeWidth} />
    </Ring>
  )
}

type RingLook = { $percent: number; $progressColor: string; $size: number; $strokeWidth: number }

/** The filled arc: `percent` of the turn in the progress colour, the rest a faint track. */
const arc = ({ $percent, $progressColor }: RingLook) =>
  `conic-gradient(${$progressColor} 0deg ${$percent * 3.6}deg, rgba(148, 163, 184, 0.22) ${$percent * 3.6}deg 360deg)`

const Ring = styled.span<RingLook>`
  position: relative; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
  width: ${({ $size }) => `${$size}px`}; height: ${({ $size }) => `${$size}px`}; border-radius: 999px;
  background: ${arc}; box-shadow: inset 0 0 0 1px rgba(148, 163, 184, 0.08);
`

const RingCore = styled.span<{ $strokeWidth: number }>`
  width: calc(100% - ${({ $strokeWidth }) => `${$strokeWidth * 2}px`});
  height: calc(100% - ${({ $strokeWidth }) => `${$strokeWidth * 2}px`}); border-radius: 999px;
  background: var(--color-background, #fff); box-shadow: inset 0 0 0 1px rgba(148, 163, 184, 0.12);
`

export default ContextUsageRing
