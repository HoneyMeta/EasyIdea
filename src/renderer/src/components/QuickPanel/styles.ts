import styled from 'styled-components'

/** Height of one row, including its 1 px gap. */
export const ROW_HEIGHT = 31

/*
 * Declarations are grouped per line by concern: layout, box, colours, text.
 */

/** Slides up above the composer; folds away when a search matches nothing. */
export const Frame = styled.div<{ $rows: number; $folded: boolean; $tint: string; $tintStrong: string }>`
  --focused-color: rgba(0, 0, 0, 0.06);
  --selected-color: ${({ $tint }) => $tint};
  --selected-color-dark: ${({ $tintStrong }) => $tintStrong};
  position: absolute; top: 1px; left: 0; right: 0; width: 100%; max-height: 0; overflow: hidden;
  padding: 0 35px; transform: translateY(-100%); transform-origin: bottom;
  transition: max-height 0.2s ease; pointer-events: none;
  &.visible {
    max-height: ${({ $rows, $folded }) => ($folded ? 0 : $rows * ROW_HEIGHT + 100)}px;
    pointer-events: ${({ $folded }) => ($folded ? 'none' : 'auto')};
  }
  body[theme-mode='dark'] & { --focused-color: rgba(255, 255, 255, 0.1); }
`

/** Frosted sheet with the rows and the footer. */
export const Body = styled.div`
  position: relative; padding: 5px 0;
  border: solid var(--color-border); border-width: 0.5px 0.5px 0 0.5px; border-radius: 8px 8px 0 0;
  &::before {
    content: ''; position: absolute; inset: 0; z-index: -1; border-radius: inherit;
    background-color: rgba(240, 240, 240, 0.5); backdrop-filter: blur(35px) saturate(150%);
  }
  body[theme-mode='dark'] &::before { background-color: rgba(40, 40, 40, 0.4); }
  ::-webkit-scrollbar { width: 3px; }
`

export const Empty = styled.div`
  padding: 16px; text-align: center; color: var(--color-text-3); font-size: 13px;
`

export const Footer = styled.div`
  display: flex; width: 100%; justify-content: space-between; align-items: center; gap: 16px;
  padding: 8px 12px 5px;
`

export const FooterTitle = styled.div`
  overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--color-text-3); font-size: 12px;
`

export const FooterHints = styled.div`
  display: flex; flex-shrink: 0; justify-content: flex-end; align-items: center; gap: 16px;
  color: var(--color-text-3); font-size: 12px;
`

export const Row = styled.div`
  display: flex; justify-content: space-between; align-items: center; gap: 20px;
  height: 30px; margin: 0 5px 1px; padding: 5px; border-radius: 6px;
  cursor: pointer; transition: background-color 0.1s ease;
  &:hover:not(.disabled), &.focused { background-color: var(--focused-color); }
  &.selected { background-color: var(--selected-color); }
  &.selected.focused, &.selected:hover:not(.disabled) { background-color: var(--selected-color-dark); }
  &.disabled { --selected-color: rgba(0, 0, 0, 0.02); opacity: 0.4; cursor: not-allowed; }
`

export const RowStart = styled.div`
  display: flex; flex: 1; flex-shrink: 0; align-items: center; gap: 5px; max-width: 60%;
`

export const RowIcon = styled.span`
  display: flex; justify-content: center; align-items: center; color: var(--color-text-3); font-size: 13px;
  > svg { width: 1em; height: 1em; color: var(--color-text-3); }
`

export const RowLabel = styled.span`
  flex: 1; flex-shrink: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
  font-size: 13px; line-height: 16px;
`

export const RowEnd = styled.div`
  display: flex; justify-content: flex-end; align-items: center; gap: 2px; min-width: 20%;
  color: var(--color-text-3); font-size: 11px;
`

export const RowDescription = styled.span`
  overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
`

/** Check mark, submenu arrow or the row's own suffix. */
export const RowMark = styled.span`
  display: flex; flex-shrink: 0; justify-content: flex-end; align-items: center; gap: 3px; min-width: 12px;
  > svg { width: 1em; height: 1em; color: var(--color-text-3); }
`
