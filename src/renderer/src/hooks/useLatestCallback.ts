import { useCallback, useRef } from 'react'

/**
 * A function whose identity never changes but which always runs the `callback` of the latest render.
 * For libraries that keep the first handler they were given (react-drawio registers its message
 * listener once), so the handler still sees current state and props.
 */
export function useLatestCallback<Args extends unknown[], Result>(
  callback: (...args: Args) => Result
): (...args: Args) => Result {
  const latest = useRef(callback)
  latest.current = callback
  return useCallback((...args: Args) => latest.current(...args), [])
}
