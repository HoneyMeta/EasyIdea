import type { ReactNode } from 'react'
import styled from 'styled-components'

export type OpenCodeContextTrayTone = 'context' | 'external' | 'route' | 'slash'

export type OpenCodeContextTrayItem = {
  key: string
  label: string
  onClick?: () => void
  onRemove?: () => void
  title?: ReactNode
  tone?: OpenCodeContextTrayTone
}

type Props = {
  chipMaxWidth?: string
  items: OpenCodeContextTrayItem[]
  label?: string
  singleLine?: boolean
}

export default function OpenCodeContextTray({ items, label, chipMaxWidth, singleLine }: Props) {
  if (!items.length) {
    return null
  }

  return (
    <TrayContainer $singleLine={singleLine}>
      {label ? <TrayLabel>{label}</TrayLabel> : null}
      <TrayItems $singleLine={singleLine}>
        {items.map((item) => {
          const normalizedLabel = item.label?.trim() || '未命名'
          const content = (
            <TrayChipShell $tone={item.tone || 'context'}>
              {item.onClick ? (
                <TrayChipAction type="button" onClick={item.onClick}>
                  <span>{normalizedLabel}</span>
                </TrayChipAction>
              ) : (
                <TrayChipText>
                  <span>{normalizedLabel}</span>
                </TrayChipText>
              )}
              {item.onRemove ? (
                <TrayChipRemove
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    item.onRemove?.()
                  }}>
                  ×
                </TrayChipRemove>
              ) : null}
            </TrayChipShell>
          )

          return item.title ? (
            <TrayChipWrapper
              key={item.key}
              $chipMaxWidth={chipMaxWidth}
              $singleLine={singleLine}
              title={typeof item.title === 'string' ? item.title : undefined}>
              {content}
            </TrayChipWrapper>
          ) : (
            <TrayChipWrapper key={item.key} $chipMaxWidth={chipMaxWidth} $singleLine={singleLine}>
              {content}
            </TrayChipWrapper>
          )
        })}
      </TrayItems>
    </TrayContainer>
  )
}

const toneBackground: Record<OpenCodeContextTrayTone, string> = {
  context: 'rgba(56, 139, 253, 0.10)',
  external: 'rgba(120, 86, 255, 0.10)',
  route: 'rgba(39, 174, 96, 0.10)',
  slash: 'rgba(250, 173, 20, 0.12)'
}

const toneBorder: Record<OpenCodeContextTrayTone, string> = {
  context: 'rgba(56, 139, 253, 0.22)',
  external: 'rgba(120, 86, 255, 0.22)',
  route: 'rgba(39, 174, 96, 0.24)',
  slash: 'rgba(250, 173, 20, 0.26)'
}

const TrayContainer = styled.div<{ $singleLine?: boolean }>`
  display: flex; align-items: flex-start; gap: 10px;
  flex-wrap: ${({ $singleLine }) => ($singleLine ? 'nowrap' : 'wrap')}; min-width: 0;
  max-width: 100%; overflow: ${({ $singleLine }) => ($singleLine ? 'hidden' : 'visible')};
`

const TrayLabel = styled.span`
  color: var(--color-text-3); font-size: 12px; line-height: 28px; flex-shrink: 0;
`

const TrayItems = styled.div<{ $singleLine?: boolean }>`
  display: flex; flex: 1 1 0;
  flex-wrap: ${({ $singleLine }) => ($singleLine ? 'nowrap' : 'wrap')}; gap: 8px; min-width: 0;
  max-width: 100%; overflow: ${({ $singleLine }) => ($singleLine ? 'hidden' : 'visible')};
`

const TrayChipWrapper = styled.div<{ $chipMaxWidth?: string; $singleLine?: boolean }>`
  flex: 0 1 auto; min-width: 0; max-width: ${({ $chipMaxWidth }) => $chipMaxWidth || '100%'};
`

const TrayChipShell = styled.div<{ $tone: OpenCodeContextTrayTone }>`
  display: inline-flex; align-items: center; gap: 8px; min-width: 0; max-width: 100%;
  box-sizing: border-box; padding: 6px 10px; border-radius: 999px;
  border: 1px solid ${({ $tone }) => toneBorder[$tone]};
  background: ${({ $tone }) => toneBackground[$tone]}; color: var(--color-text-2); font-size: 12px;
  line-height: 1.3; transition: border-color 0.18s ease, background 0.18s ease, opacity 0.18s ease;

  > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  &:hover { opacity: 0.94; }
`

const TrayChipAction = styled.button`
  display: inline-flex; flex: 1 1 auto; align-items: center; min-width: 0; max-width: 100%;
  padding: 0; border: none; background: transparent; color: inherit; font: inherit; cursor: pointer;

  > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`

const TrayChipText = styled.div`
  display: inline-flex; flex: 1 1 auto; align-items: center; min-width: 0; max-width: 100%;

  > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`

const TrayChipRemove = styled.button`
  display: inline-flex; flex-shrink: 0; align-items: center; justify-content: center;
  width: 16px; height: 16px; padding: 0; border: none; background: transparent;
  color: inherit; font-size: 14px; line-height: 1; cursor: pointer;
`
