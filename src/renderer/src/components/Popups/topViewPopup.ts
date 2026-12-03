/**
 * The plumbing shared by the modal popups shown through TopView: one TopView id per popup, a
 * promise that settles once the modal has finished closing, and a hide() that closes the shown one.
 */
import type { ReactElement } from 'react'
import { useCallback, useEffect, useState } from 'react'

import { TopView } from '../TopView'

/** What every popup modal shares: centred, sliding down as it opens. */
export const POPUP_MODAL = { centered: true, transitionName: 'animation-move-down' } as const

/** How to close each popup that is on screen, by TopView id (what hide() calls). */
const closers = new Map<string, () => void>()

/**
 * A popup under a fixed TopView id. `show(...args)` renders `render(closed, ...args)`; calling
 * `closed(result?)` (usually from the modal's afterClose) settles the promise with the result, or an
 * empty object, and drops the popup from TopView. `hide()` closes the shown one with its animation,
 * or just drops the id from TopView when none has rendered.
 */
export function topViewPopup<Args extends unknown[], Result extends object = Record<string, never>>(
  id: string,
  render: (closed: (result?: Result) => void, ...args: Args) => ReactElement
) {
  return {
    hide() {
      const close = closers.get(id)
      if (close) close()
      else TopView.hide(id)
    },
    show: (...args: Args) =>
      new Promise<Result>((resolve) => {
        const closed = (result?: Result) => {
          resolve(result ?? ({} as Result))
          TopView.hide(id)
        }
        TopView.show(render(closed, ...args), id)
      })
  }
}

/** Whether the popup's modal is open, and the function that closes it (also used by hide()). */
export function usePopupOpen(id: string): [open: boolean, close: () => void] {
  const [isOpen, setOpen] = useState(true)
  const close = useCallback(() => setOpen(false), [])
  useEffect(() => {
    closers.set(id, close)
    return () => {
      if (closers.get(id) === close) closers.delete(id)
    }
  }, [id, close])
  return [isOpen, close]
}
