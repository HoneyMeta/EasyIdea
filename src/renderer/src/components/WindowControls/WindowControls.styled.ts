import styled from 'styled-components'

export const ControlsBar = styled.div`
  z-index: 9999; display: flex; align-items: center; height: var(--navbar-height);
  user-select: none; -webkit-app-region: no-drag;
`

/** A title-bar button; the close button turns red under the pointer, like the system's. */
export const ControlKey = styled.button<{ $closes?: boolean }>`
  position: relative; display: flex; justify-content: center; align-items: center;
  width: 46px; height: var(--navbar-height); padding: 0; border: none; border-radius: 0; outline: none;
  color: var(--color-text); background: transparent; cursor: pointer; transition: background 0.15s, color 0.15s;
  &:hover { ${({ $closes }) => ($closes ? 'background: #e81123; color: #ffffff;' : 'background: rgba(128, 128, 128, 0.3);')} }
  &:active { ${({ $closes }) => ($closes ? 'background: #c50e1f; color: #ffffff;' : 'background: rgba(128, 128, 128, 0.4);')} }
  svg { pointer-events: none; }
`
