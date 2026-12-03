import { useCallback, useEffect, useRef, useState } from 'react'

type TimerRef = { current: ReturnType<typeof setTimeout> | undefined }

const stop = (timer: TimerRef) => {
  clearTimeout(timer.current)
  timer.current = undefined
}

/**
 * A value that falls back to `resting` a while after it was changed, e.g. a "Copied!" flag:
 *
 *   const [copied, flashCopied] = useTemporaryValue(false)
 *   flashCopied(true) // false again after two seconds
 *
 * Each new value restarts the wait; setting `resting` itself (same reference) applies at once.
 */
export function useTemporaryValue<T>(resting: T, holdMs = 2000) {
  const [value, setValue] = useState(resting)
  const pending: TimerRef = useRef(undefined)

  const show = useCallback(
    (next: T) => {
      stop(pending)
      setValue(next)
      if (next === resting) return
      pending.current = setTimeout(() => {
        pending.current = undefined
        setValue(resting)
      }, holdMs)
    },
    [resting, holdMs]
  )

  useEffect(() => () => stop(pending), [])

  return [value, show] as const
}
