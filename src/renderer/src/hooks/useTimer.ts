import { useEffect, useMemo, useRef } from 'react'

type Kind = 'timeout' | 'interval'
type Handle = ReturnType<typeof setTimeout>

const cancel: Record<Kind, (handle: Handle | undefined) => void> = {
  timeout: (handle) => clearTimeout(handle),
  interval: (handle) => clearInterval(handle)
}

/**
 * Named timers for event handlers: starting a timer under a key first cancels the one already
 * running under that key, every start returns its own cancel function, and whatever is still
 * pending is cancelled when the component unmounts. The functions keep their identity.
 *
 *   const { setTimeoutTimer } = useTimer()
 *   const onCopy = () => setTimeoutTimer('copied', () => setCopied(false), 2000)
 */
export function useTimer() {
  const running = useRef<Record<Kind, Map<string, Handle>>>({ timeout: new Map(), interval: new Map() })

  const timers = useMemo(() => {
    const stop = (kind: Kind, key: string) => {
      cancel[kind](running.current[kind].get(key))
      running.current[kind].delete(key)
    }
    const start = (kind: Kind, key: string, launch: () => Handle) => {
      stop(kind, key)
      running.current[kind].set(key, launch())
      return () => stop(kind, key)
    }
    return {
      setTimeoutTimer: (key: string, ...args: Parameters<typeof setTimeout>) =>
        start('timeout', key, () => setTimeout(...args)),
      setIntervalTimer: (key: string, ...args: Parameters<typeof setInterval>) =>
        start('interval', key, () => setInterval(...args)),
      clearTimeoutTimer: (key: string) => stop('timeout', key),
      clearIntervalTimer: (key: string) => stop('interval', key)
    }
  }, [])

  useEffect(() => {
    const all = running.current
    return () => {
      for (const kind of ['timeout', 'interval'] as const) {
        all[kind].forEach((handle) => cancel[kind](handle))
        all[kind].clear()
      }
    }
  }, [])

  return timers
}
