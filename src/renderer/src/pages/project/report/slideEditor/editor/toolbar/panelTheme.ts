import type React from 'react'

export const panelTitleStyle: React.CSSProperties = {
  fontWeight: 600,
  marginBottom: 8,
  color: 'var(--color-text)'
}

export const panelLabelStyle: React.CSSProperties = {
  fontSize: 12,
  color: 'var(--color-text-2)',
  marginBottom: 4
}

export const panelSubtleTextStyle: React.CSSProperties = {
  fontSize: 10,
  color: 'var(--color-text-3)'
}

export const panelRowStyle: React.CSSProperties = { marginBottom: 10 }

export const panelInputStyle: React.CSSProperties = {
  width: '100%',
  padding: '4px 6px',
  border: '1px solid var(--color-border)',
  borderRadius: 3,
  fontSize: 12,
  backgroundColor: 'var(--color-background-soft)',
  color: 'var(--color-text)'
}

export const panelCompactInputStyle: React.CSSProperties = {
  ...panelInputStyle,
  padding: '3px 6px',
  fontSize: 11
}

export const panelCenteredInputStyle: React.CSSProperties = {
  ...panelInputStyle,
  width: 60,
  padding: '2px 4px',
  textAlign: 'center'
}

export const panelSelectStyle: React.CSSProperties = {
  ...panelInputStyle
}

export const panelColorInputStyle: React.CSSProperties = {
  width: 32,
  height: 24,
  border: '1px solid var(--color-border)',
  borderRadius: 3,
  cursor: 'pointer',
  padding: 0,
  backgroundColor: 'var(--color-background-soft)'
}

export const panelSmallButtonStyle: React.CSSProperties = {
  padding: '3px 8px',
  border: '1px solid var(--color-border)',
  borderRadius: 3,
  backgroundColor: 'var(--color-background-soft)',
  cursor: 'pointer',
  fontSize: 11,
  color: 'var(--color-text)'
}

export const panelPrimaryButtonStyle: React.CSSProperties = {
  ...panelSmallButtonStyle,
  backgroundColor: 'var(--color-primary)',
  border: '1px solid var(--color-primary)',
  color: '#fff'
}

export const panelDangerButtonStyle: React.CSSProperties = {
  ...panelSmallButtonStyle,
  color: 'var(--color-error)'
}

export const panelCheckboxLabelStyle: React.CSSProperties = {
  fontSize: 12,
  color: 'var(--color-text)',
  display: 'flex',
  alignItems: 'center',
  gap: 4,
  cursor: 'pointer'
}

export const panelCardStyle: React.CSSProperties = {
  border: '1px solid var(--color-border)',
  borderRadius: 4,
  padding: 8,
  marginBottom: 8,
  backgroundColor: 'var(--color-background-soft)'
}

export const panelDividerStyle: React.CSSProperties = {
  borderTop: '1px solid var(--color-border)',
  margin: '12px 0'
}
