/**
 * The screenshot button of a chat input's toolbar. It takes the toolbar's own button component (`as`) so
 * it looks like its neighbours; the tooltip names the configured shortcut.
 */
import { isMac } from '@renderer/config/constant'
import { useAppSelector } from '@renderer/store'
import { formatShortcut } from '@renderer/utils/shortcutKeys'
import { SCREENSHOT_SHORTCUT_KEY } from '@shared/screenshot'
import { Tooltip } from 'antd'
import { Scissors } from 'lucide-react'
import type { ElementType } from 'react'
import { useTranslation } from 'react-i18next'

interface Props {
  /** the toolbar's button component */
  as: ElementType
  /** extra props that button needs (e.g. styled-components flags) */
  buttonProps?: Record<string, unknown>
  iconSize?: number
  disabled?: boolean
  onClick: () => void
}

export default function ScreenshotAskButton({ as: Button, buttonProps, iconSize = 16, disabled, onClick }: Props) {
  const { t } = useTranslation()
  const stored = useAppSelector((state) =>
    state.shortcuts.shortcuts.find((shortcut) => shortcut.key === SCREENSHOT_SHORTCUT_KEY)
  )
  const keys = stored?.enabled && stored.shortcut.length > 0 ? formatShortcut(stored.shortcut, isMac) : null
  const label = t('screenshot.button')
  const tooltip = keys ? t('screenshot.button_with_keys', { keys }) : label

  return (
    <Tooltip title={tooltip} placement="top" mouseLeaveDelay={0}>
      <Button
        type="button"
        aria-label={label}
        data-testid="screenshot-ask-button"
        disabled={disabled}
        onClick={onClick}
        {...buttonProps}>
        <Scissors size={iconSize} strokeWidth={1.8} />
      </Button>
    </Tooltip>
  )
}
