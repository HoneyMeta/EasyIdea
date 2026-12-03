/**
 * Minimise, maximise/restore and close buttons for the frameless window on Windows and Linux (not
 * on Linux with the system title bar, which has its own). The maximise button follows the window.
 */
import { Minus, Square, X } from '@phosphor-icons/react'
import { isLinux, isWin } from '@renderer/config/constant'
import { useSettings } from '@renderer/hooks/useSettings'
import { Tooltip } from 'antd'
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ControlKey, ControlsBar } from './WindowControls.styled'

/** Line-icon drawing attributes (lucide style), and its class for styles that look for lucide icons. */
const LINE_ICON = {
  className: 'lucide lucide-square-icon lucide-square',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round'
} as const

/** The front square and the corner of the one behind it. */
const RESTORE_BACK =
  'm 8.89,2.83 c -0.5,0 -0.95,0.24 -1.23,0.62 H 18.99 c 0.87,0 1.57,0.7 1.57,1.56 v 11.33 c 0.37,-0.28 0.62,-0.72 0.62,-1.23 V 4.36 c 0,-0.85 -0.69,-1.54 -1.54,-1.54 z'

/** Two overlapping squares: "restore down". */
function RestoreIcon({ size }: { size: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} {...LINE_ICON}>
      <rect x="2.76" y="7.07" width="14.17" height="14.17" rx="1.24" strokeWidth={1.57} />
      <path d={RESTORE_BACK} strokeWidth={0.91} />
    </svg>
  )
}

function Control({
  title,
  onClick,
  closes,
  children
}: {
  title: string
  onClick: () => void
  closes?: boolean
  children: ReactNode
}) {
  return (
    <Tooltip title={title} placement="bottom" mouseEnterDelay={1}>
      <ControlKey $closes={closes} onClick={onClick} aria-label={title}>
        {children}
      </ControlKey>
    </Tooltip>
  )
}

export default function WindowControls() {
  const t = useTranslation().t
  const systemTitleBar = useSettings().useSystemTitleBar
  const [maximized, setMaximized] = useState(false)
  const controls = window.api.windowControls

  useEffect(() => {
    void controls.isMaximized().then(setMaximized)
    return controls.onMaximizedChange(setMaximized)
  }, [controls])

  if (!(isWin || isLinux) || (isLinux && systemTitleBar)) return null

  const resizeLabel = t(maximized ? 'navbar.window.restore' : 'navbar.window.maximize')
  return (
    <ControlsBar>
      <Control title={t('navbar.window.minimize')} onClick={() => controls.minimize()}>
        <Minus size={14} />
      </Control>
      <Control title={resizeLabel} onClick={() => (maximized ? controls.unmaximize() : controls.maximize())}>
        {maximized ? <RestoreIcon size={14} /> : <Square size={14} />}
      </Control>
      <Control title={t('navbar.window.close')} onClick={() => controls.close()} closes>
        <X size={17} />
      </Control>
    </ControlsBar>
  )
}
