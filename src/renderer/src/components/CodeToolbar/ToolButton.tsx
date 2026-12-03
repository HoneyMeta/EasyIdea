import type { ActionTool } from '@renderer/components/ActionTools'
import { Dropdown, Tooltip } from 'antd'
import type { KeyboardEvent } from 'react'
import { memo } from 'react'
import styled from 'styled-components'

/** Enter and Space press a toolbar button like a click. */
export function pressOnKey(press: (() => void) | undefined) {
  return (event: KeyboardEvent) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    press?.()
  }
}

/** One toolbar button; a tool with entries opens a menu of them on click. */
const ToolButton = memo(function ToolButton({ tool }: { tool: ActionTool }) {
  const { tooltip, icon, onClick, children: entries } = tool
  const button = (
    <Tooltip title={tooltip} mouseEnterDelay={0.5} mouseLeaveDelay={0}>
      <ToolFace role="button" tabIndex={0} aria-label={tooltip} onClick={onClick} onKeyDown={pressOnKey(onClick)}>
        {icon}
      </ToolFace>
    </Tooltip>
  )
  if (!entries?.length) return button

  const items = entries.map((entry) => ({
    key: entry.id,
    label: entry.tooltip,
    icon: entry.icon,
    onClick: entry.onClick
  }))
  return (
    <Dropdown trigger={['click']} menu={{ items }}>
      {button}
    </Dropdown>
  )
})

/** A 24px square with a 14px icon (class "tool-icon"); "active" colours it like a pressed button. */
export const ToolFace = styled.div`
  display: grid; place-items: center;
  width: 24px; height: 24px; border-radius: 4px;
  color: var(--color-text-3); cursor: pointer; user-select: none; transition: all 0.2s ease;

  .tool-icon { width: 14px; height: 14px; color: var(--color-text-3); }
  &:hover { background-color: var(--color-background-soft); }
  &:hover .tool-icon { color: var(--color-text-1); }
  &.active, &.active .tool-icon { color: var(--color-primary); }
`

export default ToolButton
