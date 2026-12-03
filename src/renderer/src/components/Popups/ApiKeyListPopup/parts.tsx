import type { PopconfirmProps, TooltipProps } from 'antd'
import { Button, Tooltip } from 'antd'
import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'

/** Texts and the red OK button of the "really delete?" confirmations. */
export const deleteConfirmation = (
  t: TFunction
): Pick<PopconfirmProps, 'title' | 'okText' | 'cancelText' | 'okButtonProps'> => ({
  title: t('common.delete_confirm'),
  okText: t('common.confirm'),
  cancelText: t('common.cancel'),
  okButtonProps: { danger: true }
})

/** The tooltips of the row and toolbar buttons close as soon as the pointer leaves. */
export const quickTip = (title: ReactNode, extra: Partial<TooltipProps> = {}): TooltipProps => ({
  title,
  mouseLeaveDelay: 0,
  ...extra
})

interface IconActionProps {
  tip: TooltipProps
  icon: ReactNode
  onClick?: () => void
  disabled?: boolean
  primary?: boolean
  danger?: boolean
}

/** An icon-only text button with a tooltip. */
export function IconAction({ tip, icon, onClick, disabled, primary, danger }: IconActionProps) {
  return (
    <Tooltip {...tip}>
      <Button type={primary ? 'primary' : 'text'} danger={danger} icon={icon} onClick={onClick} disabled={disabled} />
    </Tooltip>
  )
}
