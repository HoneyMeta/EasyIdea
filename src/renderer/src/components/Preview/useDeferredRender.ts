import { loggerService } from '@logger'
import { startTransition, useCallback, useEffect, useRef, useState } from 'react'

const logger = loggerService.withContext('useDeferredRender')

/** Quiet time after the last change of the source before it is drawn; streamed diagrams change constantly. */
const QUIET_MS = 300

export type DrawFunction = (source: string, host: HTMLDivElement) => Promise<void>

/**
 * Draws `source` into the host element once it has stopped changing for 300 ms.
 *
 * - `busy` is true from the change until the drawing has finished.
 * - `error` holds the message of the last failed drawing until a drawing succeeds (emptying the source keeps
 *   it). A new `draw` or `ready` function counts as a change and draws again.
 * - While `ready()` is false nothing is drawn and `busy` stays on: the drawing happens with the next change.
 */
export function useDeferredRender(source: string, draw: DrawFunction, ready?: () => boolean) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(() => null)
  const [busy, setBusy] = useState(false)

  const attempt = useCallback(
    async (pending: string) => {
      if (!pending || (ready && !ready())) return
      const host = hostRef.current
      if (!host) {
        logger.warn('No element to draw into')
        return
      }
      setBusy(true)
      try {
        await draw(pending, host)
        setError(null)
      } catch (failure) {
        const message = failure instanceof Error ? failure.message : 'Unknown rendering error'
        logger.error(`Drawing failed: ${message}`)
        setError(message)
      } finally {
        setBusy(false)
      }
    },
    [draw, ready]
  )

  useEffect(() => {
    if (!source) {
      setBusy(false)
      return
    }
    setBusy(true)
    const timer = setTimeout(() => startTransition(() => void attempt(source)), QUIET_MS)
    return () => {
      clearTimeout(timer)
      setBusy(false)
    }
  }, [source, attempt])

  return { hostRef, error, busy }
}
