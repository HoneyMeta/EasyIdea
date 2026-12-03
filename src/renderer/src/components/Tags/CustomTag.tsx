/**
 * A small rounded tag in one colour (text in the colour, background a light tint of it), optionally
 * clickable, closable with a cross, and explained by a tooltip. Inactive tags are grey.
 */
import { X } from '@phosphor-icons/react'
import { Tooltip } from 'antd'
import type { HTMLAttributes, ReactNode } from 'react'
import { memo } from 'react'
import styled from 'styled-components'

export type CustomTagProps = Pick<HTMLAttributes<HTMLDivElement>, 'style' | 'onClick' | 'onContextMenu'> & {
  color: string
  icon?: ReactNode
  children?: ReactNode
  /** Font size in px; the padding scales with it (12 by default). */
  size?: number
  tooltip?: string
  closable?: boolean
  onClose?(): void
  /** Ignores clicks, with a "not allowed" cursor. */
  disabled?: boolean
  /** Shown in grey. */
  inactive?: boolean
}

const GREY = '#aaaaaa'
const TOOLTIP = { placement: 'top', mouseEnterDelay: 0.3 } as const

function TagView({
  color,
  icon,
  children,
  size = 12,
  style,
  tooltip,
  closable = false,
  onClose,
  ...rest
}: CustomTagProps) {
  const { onClick, onContextMenu, disabled, inactive } = rest
  const tone = inactive ? GREY : color
  const handlers = disabled ? {} : { onClick, onContextMenu }
  const tag = (
    <Pill
      {...handlers}
      $tone={tone}
      $size={size}
      $cross={closable}
      $clickable={Boolean(onClick) && !disabled}
      style={disabled ? { cursor: 'not-allowed', ...style } : style}>
      {icon} {children}
      {closable && (
        <Cross
          $size={size}
          $tone={tone}
          onClick={(event) => {
            event.stopPropagation()
            onClose?.()
          }}
        />
      )}
    </Pill>
  )
  return tooltip ? (
    <Tooltip {...TOOLTIP} title={tooltip}>
      {tag}
    </Tooltip>
  ) : (
    tag
  )
}

type Look = { $tone: string; $size: number }

const Pill = styled.div<Look & { $cross: boolean; $clickable: boolean }>`
  position: relative; display: inline-flex; align-items: center; gap: 4px;
  ${({ $size, $cross }) => `padding: ${$size / 3}px ${$size * ($cross ? 1.8 : 0.8)}px ${$size / 3}px ${$size * 0.8}px;`}
  border-radius: 99px; color: ${({ $tone }) => $tone}; background-color: ${({ $tone }) => `${$tone}20`};
  font-size: ${({ $size }) => $size}px; line-height: 1; white-space: nowrap;
  cursor: ${({ $clickable }) => ($clickable ? 'pointer' : 'auto')}; transition: opacity 0.2s ease;
  &:hover { opacity: ${({ $clickable }) => ($clickable ? 0.8 : 1)}; }
`

/** The close cross, inside the tag's right padding. */
const Cross = styled(X)<Look>`
  position: absolute; ${({ $size }) => `top: ${$size * 0.2}px; right: ${$size * 0.2}px; bottom: ${$size * 0.2}px;`}
  display: flex; justify-content: center; align-items: center; aspect-ratio: 1;
  border-radius: 99px; color: ${({ $tone }) => $tone}; font-size: ${({ $size }) => $size * 0.8}px; line-height: 1;
  cursor: pointer; transition: all 0.2s ease;
  &:hover { background-color: #da8a8a; color: #ffffff; }
`

const CustomTag = memo(TagView)
export default CustomTag
