import { TopView } from '@renderer/components/TopView'
import type { ReactNode } from 'react'
import { useState } from 'react'

/** How the settings dialogs open: centred, sliding down. */
export const MODAL = { centered: true, transitionName: 'animation-move-down' } as const

/** Whether a dialog is still open, and how to start closing it (it is removed once the animation ends). */
export function useOpen() {
  const [shown, setShown] = useState(true)
  return [shown, () => setShown(false)] as const
}

interface Settle<R> {
  /** Settles `show` with `result` and removes the popup. */
  finish: (result: R) => void
  /** Rejects `show` and removes the popup. */
  fail: () => void
}

/**
 * A popup shown through TopView under `key`. `show(props)` renders it and settles once the popup
 * finishes; `hide()` removes it at once (a dialog may replace it with its own animated close).
 */
export function popupOf<P, R = any>(key: string, render: (props: P, settle: Settle<R>) => ReactNode) {
  const remove = () => TopView.hide(key)
  const popup = {
    hide: remove,
    show: (props: P) =>
      new Promise<R>((resolve, reject) => {
        const after = (outcome: () => void) => {
          outcome()
          remove()
        }
        const settle = { finish: (result: R) => after(() => resolve(result)), fail: () => after(() => reject()) }
        TopView.show(render(props, settle), key)
      })
  }
  return popup
}
