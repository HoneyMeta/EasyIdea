/** A dashed, clickable block with an icon and a hint, standing in for an image or formula to add. */
import type { Icon } from '@phosphor-icons/react'
import { useTheme } from '@renderer/context/ThemeProvider'
import type { FC } from 'react'
import styled from 'styled-components'

type Look = { border: string; background: string; hoverBorder: string; hoverBackground: string }

const LIGHT: Look = {
  border: '#d0d7de',
  background: 'var(--color-canvas-subtle, #f6f8fa)',
  hoverBorder: '#0969da',
  hoverBackground: 'var(--color-accent-subtle, #ddf4ff)'
}
const DARK: Look = {
  border: 'var(--color-border, #ffffff19)',
  background: 'var(--color-background-soft, #222222)',
  hoverBorder: 'var(--color-primary, #2f81f7)',
  hoverBackground: 'rgba(56, 139, 253, 0.15)'
}

/** Hint and icon colour. */
const MUTED = '#656d76'

const Block = styled.div<{ $look: Look }>`
  display: flex; align-items: center; justify-content: center; gap: 8px; min-height: 80px;
  margin: 8px 0; padding: 24px; border: 2px dashed ${({ $look }) => $look.border}; border-radius: 6px;
  background: ${({ $look }) => $look.background}; text-align: center; cursor: pointer; transition: all 0.2s ease;
  &:hover { border-color: ${({ $look }) => $look.hoverBorder}; background-color: ${({ $look }) => $look.hoverBackground}; }
  span { color: ${MUTED}; font-size: 14px; }
`

const PlaceholderBlock: FC<{ icon: Icon; message: string; onClick(): void }> = ({ icon: Glyph, message, onClick }) => (
  <Block $look={useTheme().theme === 'dark' ? DARK : LIGHT} onClick={onClick}>
    <Glyph size={20} color={MUTED} />
    <span>{message}</span>
  </Block>
)

export default PlaceholderBlock
