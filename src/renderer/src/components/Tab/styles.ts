import { isMac } from '@renderer/config/constant'
import { Button } from 'antd'
import styled, { css } from 'styled-components'

/* Declarations are grouped per line by concern: layout, box, colours, text. */

export const Shell = styled.div`
  display: grid; grid-template-rows: var(--navbar-height) minmax(0, 1fr);
  width: 100%; height: 100%; min-width: 0; min-height: 0; overflow: hidden;
`

/** The title bar: draggable, except its controls. On macOS it leaves room for the window buttons. */
export const Bar = styled.div<{ $fullscreen: boolean }>`
  position: relative; z-index: 100; display: flex; flex-direction: row; align-items: center; gap: 5px;
  height: var(--navbar-height); max-height: var(--navbar-height); overflow: hidden;
  ${({ $fullscreen }) => css`
    min-height: ${!$fullscreen && isMac ? 'env(titlebar-area-height)' : ''};
    padding-left: ${!$fullscreen && isMac ? 'calc(env(titlebar-area-x) + 4px)' : '15px'};
    padding-right: ${$fullscreen ? '12px' : '0'};
  `}
  -webkit-app-region: drag;
  > * { position: relative; z-index: 1; -webkit-app-region: no-drag; }
  .tab-scroll-container { -webkit-app-region: drag; }
  .tab-scroll-container > * { -webkit-app-region: no-drag; }
`

export const TabChip = styled.div<{ $active?: boolean }>`
  display: flex; justify-content: space-between; align-items: center;
  height: 30px; min-width: 90px; max-width: clamp(120px, 16vw, 220px); padding: 4px 8px 4px 10px;
  border-radius: var(--list-item-border-radius); background: ${({ $active }) => ($active ? 'var(--color-list-item)' : 'transparent')};
  transition: background 0.2s; user-select: none;
  .close-button { opacity: 0; transition: opacity 0.2s; }
  &:hover { background: var(--color-list-item); }
  &:hover .close-button { opacity: 1; }
`

export const ChipHead = styled.div`
  display: flex; flex: 1; align-items: center; gap: 6px; min-width: 0;
`

export const ChipIcon = styled.span`
  display: flex; flex-shrink: 0; align-items: center; color: var(--color-text-2);
`

export const ChipTitle = styled.span`
  display: block; flex: 1; min-width: 0; margin-right: 4px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
  color: var(--color-text); font-size: 13px;
`

export const ChipClose = styled.span`
  display: flex; justify-content: center; align-items: center; width: 14px; height: 14px;
`

export const Tools = styled.div`
  display: flex; flex-shrink: 0; align-items: center; gap: 6px; margin-left: auto; padding-right: ${isMac ? '12px' : '0'};
`

export const EnterpriseEntry = styled.button<{ $active: boolean }>`
  height: 28px; max-width: 180px; padding: 0 10px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
  border-radius: 999px; cursor: pointer; font-size: 12px;
  ${({ $active }) =>
    $active
      ? 'border: 1px solid var(--color-primary); background: color-mix(in srgb, var(--color-primary) 10%, transparent); color: var(--color-primary);'
      : 'border: 1px solid var(--color-border); background: transparent; color: var(--color-text);'}
  &:hover { background: color-mix(in srgb, var(--color-primary) 12%, transparent); }
`

export type ArchiveStatus = 'unknown' | 'dirty' | 'clean'

/** Colours of the archive button: amber with changes to archive, green when all is archived. */
const ARCHIVE_LOOK = {
  dirty: {
    border: '#f59e0b',
    background: 'linear-gradient(135deg, rgba(255, 247, 237, 0.98), rgba(254, 243, 199, 0.92))',
    shadow: '0 0 0 3px rgba(245, 158, 11, 0.16), 0 6px 16px rgba(245, 158, 11, 0.22)',
    color: '#92400e',
    hoverBorder: '#d97706',
    hoverBackground: 'linear-gradient(135deg, rgba(255, 251, 235, 1), rgba(253, 230, 138, 0.95))',
    hoverShadow: '0 0 0 4px rgba(245, 158, 11, 0.18), 0 8px 20px rgba(245, 158, 11, 0.26)'
  },
  clean: {
    border: '#22a06b',
    background: 'linear-gradient(135deg, rgba(240, 253, 244, 0.96), rgba(220, 252, 231, 0.86))',
    shadow: '0 0 0 2px rgba(34, 160, 107, 0.12), 0 2px 8px rgba(34, 160, 107, 0.12)',
    color: '#137a4d',
    hoverBorder: '#16a34a',
    hoverBackground: 'linear-gradient(135deg, rgba(240, 253, 244, 1), rgba(187, 247, 208, 0.92))',
    hoverShadow: '0 0 0 3px rgba(34, 160, 107, 0.14), 0 5px 14px rgba(34, 160, 107, 0.18)'
  }
}

/** Unknown state: primary-tinted, stronger while the drawer is open. */
function neutralLook(open: boolean) {
  const share = open ? [72, 18] : [42, 9]
  return {
    border: `color-mix(in srgb, var(--color-primary) ${share[0]}%, var(--color-border) ${100 - share[0]}%)`,
    background: `color-mix(in srgb, var(--color-primary) ${share[1]}%, var(--color-background) ${100 - share[1]}%)`,
    shadow: open
      ? '0 0 0 3px color-mix(in srgb, var(--color-primary) 12%, transparent)'
      : '0 1px 5px color-mix(in srgb, var(--color-primary) 14%, transparent)',
    color: 'var(--color-primary)',
    hoverBorder: 'color-mix(in srgb, var(--color-primary) 76%, var(--color-border) 24%)',
    hoverBackground: 'color-mix(in srgb, var(--color-primary) 15%, var(--color-background) 85%)',
    hoverShadow: '0 4px 12px color-mix(in srgb, var(--color-primary) 18%, transparent)'
  }
}

export const ArchiveEntry = styled.button<{ $open: boolean; $status: ArchiveStatus }>`
  position: relative; display: flex; align-items: center; gap: 6px; height: 32px; padding: 0 13px 0 12px;
  border-radius: 999px; cursor: pointer; font-size: 12px; font-weight: 800; white-space: nowrap;
  transition: background 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease, transform 0.16s ease;
  ${({ $open, $status }) => {
    const look = $status === 'unknown' ? neutralLook($open) : ARCHIVE_LOOK[$status]
    return css`
      border: 1px solid ${look.border}; background: ${look.background}; box-shadow: ${look.shadow}; color: ${look.color};
      &:hover {
        border-color: ${look.hoverBorder}; background: ${look.hoverBackground}; box-shadow: ${look.hoverShadow};
        transform: translateY(-1px);
      }
    `
  }}
`

/** The dot (pulsing while there are changes) or the check mark at the end of the archive button. */
export const ArchiveState = styled.span<{ $status: ArchiveStatus }>`
  display: inline-flex; flex-shrink: 0; justify-content: center; align-items: center; width: 13px; height: 13px; color: #16a34a;
  ${({ $status }) =>
    $status === 'dirty' &&
    css`
      width: 8px; height: 8px; border-radius: 999px; background: #f97316;
      box-shadow: 0 0 0 4px rgba(249, 115, 22, 0.18), 0 0 12px rgba(249, 115, 22, 0.68);
      animation: archive-dirty-pulse 1.4s ease-in-out infinite;
    `}
  ${({ $status }) =>
    $status === 'unknown' &&
    css`
      width: 7px; height: 7px; border-radius: 999px; background: var(--color-primary);
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary) 12%, transparent);
    `}
  @keyframes archive-dirty-pulse {
    0%, 100% { transform: scale(1); box-shadow: 0 0 0 3px rgba(249, 115, 22, 0.18), 0 0 10px rgba(249, 115, 22, 0.56); }
    50% { transform: scale(1.18); box-shadow: 0 0 0 6px rgba(249, 115, 22, 0.08), 0 0 16px rgba(249, 115, 22, 0.75); }
  }
`

const squareButton = (size: number, radius: number) => css`
  display: flex; justify-content: center; align-items: center; width: ${size}px; height: ${size}px;
  border-radius: ${radius}px; cursor: pointer;
  &:hover { background: var(--color-list-item); }
`

export const SettingsEntry = styled.div<{ $active: boolean }>`
  ${squareButton(30, 8)}
  color: var(--color-text); background: ${({ $active }) => ($active ? 'var(--color-list-item)' : 'transparent')};
`

export const UserEntry = styled.div`
  ${squareButton(42, 12)}
`

const menuRow = (gap: number, padding: string) => `display: flex; gap: ${gap}px; min-width: 300px; padding: ${padding};`

export const Identity = styled.div`
  ${menuRow(8, '4px 0 2px')} flex-direction: column;
`

export const IdentityHead = styled.div`
  display: flex; justify-content: space-between; align-items: center; gap: 12px;
`

export const UserName = styled.div`
  color: var(--color-text); font-size: 16px; font-weight: 700;
`

export const EditName = styled.button`
  display: inline-flex; justify-content: center; align-items: center; width: 28px; height: 28px;
  border: none; border-radius: 999px; background: transparent; color: var(--color-text-2); cursor: pointer;
  &:hover { background: var(--color-list-item); color: var(--color-text); }
`

export const UserContact = styled.div`
  color: var(--color-text-2); font-size: 13px;
`

export type StatusTone = 'subscription' | 'trial' | 'day_card' | 'enterprise' | 'blocked' | 'inactive'

const TONES: Record<StatusTone, [string, string]> = {
  subscription: ['#2563eb', 'rgba(37, 99, 235, 0.10)'],
  trial: ['#15803d', 'rgba(22, 163, 74, 0.12)'],
  day_card: ['#0f766e', 'rgba(20, 184, 166, 0.12)'],
  enterprise: ['#0f766e', 'rgba(13, 148, 136, 0.12)'],
  blocked: ['#b45309', 'rgba(245, 158, 11, 0.14)'],
  inactive: ['var(--color-text-2)', 'rgba(148, 163, 184, 0.12)']
}

export const UserStatus = styled.div<{ $tone: StatusTone }>`
  display: inline-flex; align-self: flex-start; align-items: center; padding: 5px 10px; border-radius: 999px;
  color: ${({ $tone }) => TONES[$tone][0]}; background: ${({ $tone }) => TONES[$tone][1]};
  font-size: 13px; font-weight: 600;
`

export const UsageCard = styled.div<{ $interactive: boolean }>`
  ${menuRow(6, '2px 0')} flex-direction: column; cursor: ${({ $interactive }) => ($interactive ? 'pointer' : 'default')};
`

export const UsageTitle = styled.div`
  color: var(--color-text); font-size: 13px; font-weight: 700;
`

export const UsageValue = styled.div`
  color: var(--color-text); font-size: 15px; font-weight: 700;
`

export const UsageHint = styled.div`
  color: var(--color-text-2); font-size: 12px; line-height: 1.6;
`

export const MenuActions = styled.div`
  ${menuRow(10, '4px 0 2px')}
`

export const PrimaryMenuButton = styled(Button)`
  flex: 1; height: 38px; border: none; border-radius: 12px;
  background: linear-gradient(135deg, #16a34a 0%, #2563eb 100%) !important; box-shadow: 0 12px 24px rgba(37, 99, 235, 0.16);
`

export const SecondaryMenuButton = styled(Button)`
  flex: 1; height: 38px; border-radius: 12px;
`

export const MenuLink = styled.div`
  ${menuRow(10, '3px 0')} align-items: center; color: var(--color-text); font-size: 14px; font-weight: 600;
  svg { color: var(--color-primary); }
`

/** Where the routed page and the kept-alive tab pools render. */
export const Content = styled.div`
  position: relative; display: flex; width: calc(100vw - 12px); min-width: 0; min-height: 0;
  margin: 0 6px 6px; overflow: hidden; overflow-anchor: none; border-radius: 8px;
`
