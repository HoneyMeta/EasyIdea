/**
 * macOS reports a window that the capture overlay covers completely as hidden ('hide'), and as shown again
 * ('show') a moment after the overlay closes. Until then BrowserWindow.isVisible() is false, and on that
 * 'show' WindowService hides the Research Claw. So "ask AI" and bringing the Claw back wait for it.
 * The same 'show' comes when a hidden app (Cmd+H) is shown again.
 */
interface WindowEvents {
  on(event: 'hide' | 'show', listener: () => void): unknown
  removeListener(event: 'hide' | 'show', listener: () => void): unknown
  isDestroyed(): boolean
}

export interface WindowCover {
  /** the window was reported hidden and not shown again yet */
  readonly covered: boolean
  /** Resolves when a covered window is shown again, at the latest after `timeoutMs`; at once otherwise. */
  uncovered(timeoutMs: number): Promise<void>
  stop(): void
}

const NOT_WATCHED: WindowCover = { covered: false, uncovered: () => Promise.resolve(), stop: () => undefined }

/** `covered`: start as covered, e.g. for a window that is about to be shown. */
export function watchWindowCover(
  win: WindowEvents | null | undefined,
  { covered: initially = false } = {}
): WindowCover {
  if (!win || win.isDestroyed()) return NOT_WATCHED
  let covered = initially
  const waiting = new Set<() => void>()
  const onHide = () => {
    covered = true
  }
  const onShow = () => {
    covered = false
    for (const resolve of [...waiting]) resolve()
  }
  win.on('hide', onHide)
  win.on('show', onShow)

  return {
    get covered() {
      return covered
    },
    uncovered(timeoutMs) {
      if (!covered) return Promise.resolve()
      return new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer)
          waiting.delete(done)
          resolve()
        }
        const timer = setTimeout(done, timeoutMs)
        waiting.add(done)
      })
    },
    stop() {
      for (const resolve of [...waiting]) resolve()
      if (win.isDestroyed()) return
      win.removeListener('hide', onHide)
      win.removeListener('show', onShow)
    }
  }
}
