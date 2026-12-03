/**
 * What the top bar's icon buttons with a drop-down panel share (background tasks, notifications):
 * the round icon button, the panel card and its header with a title and a one-line summary.
 */
import type { DropdownProps } from 'antd'
import styled from 'styled-components'

/** The panel opens on click, under the button, aligned to its right edge. */
export const PANEL_DROPDOWN: Pick<DropdownProps, 'trigger' | 'placement'> = {
  trigger: ['click'],
  placement: 'bottomRight'
}

export const TopBarIconButton = styled.button`
  display: inline-flex; align-items: center; justify-content: center; width: 31px; height: 31px;
  border: none; border-radius: 8px; background: transparent; color: var(--color-icon);
  cursor: pointer; -webkit-app-region: none;
  &:hover { background: var(--color-list-item); color: var(--color-primary); }
`

/** The card; `$column` lays the content out as a column whose list scrolls. */
export const PanelCard = styled.div<{ $column?: boolean }>`
  width: 380px; max-height: 560px; padding: 14px; border-radius: 10px;
  background: var(--color-background); border: 1px solid var(--color-border);
  box-shadow: 0 18px 48px rgba(15, 23, 42, 0.2);
  ${({ $column }) => ($column ? 'display: flex; flex-direction: column;' : 'overflow: hidden;')}
`

export const PanelHeading = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px;
`

export const PanelName = styled.div`
  font-size: 16px; font-weight: 800; color: var(--color-text);
`

export const PanelSummary = styled.div`
  margin-top: 3px; font-size: 12px; color: var(--color-text-3);
`
