/**
 * Small icons that explain a setting in a tooltip: help (question mark), info and warning. They
 * take every Tooltip prop, plus the icon's colour, size and style.
 */
import type { Icon } from '@phosphor-icons/react'
import { Info, Question, Warning } from '@phosphor-icons/react'
import type { TooltipProps } from 'antd'
import { Tooltip } from 'antd'
import type { CSSProperties } from 'react'

type Props = Omit<TooltipProps, 'children'> & {
  iconColor?: string
  iconSize?: string | number
  iconStyle?: CSSProperties
}

function tooltipIcon(Glyph: Icon, label: string, defaultColor: string) {
  return function TooltipIcon({ iconColor = defaultColor, iconSize = 14, iconStyle, ...tooltip }: Props) {
    return (
      <Tooltip {...tooltip}>
        <Glyph size={iconSize} color={iconColor} style={{ ...iconStyle }} role="img" aria-label={label} />
      </Tooltip>
    )
  }
}

export const HelpTooltip = tooltipIcon(Question, 'Help', 'var(--color-text-2)')
export const InfoTooltip = tooltipIcon(Info, 'Information', 'var(--color-text-2)')
// the warning icon is announced as information too, as it always was
export const WarnTooltip = tooltipIcon(Warning, 'Information', 'var(--color-status-warning)')
