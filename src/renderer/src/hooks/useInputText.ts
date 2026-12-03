import { useCallback, useRef, useState } from 'react'

/**
 * Text of a chat input. `setText` takes a value or an updater of the current text (the
 * updater always sees the latest text, also between renders); `replaceText` sets a value.
 */
export function useInputText({ initialValue = '' }: { initialValue?: string } = {}) {
  const [text, setTextState] = useState(initialValue)
  const latest = useRef(text)

  const replaceText = useCallback((next: string) => {
    if (next === latest.current) return
    latest.current = next
    setTextState(next)
  }, [])

  const setText = useCallback(
    (next: string | ((current: string) => string)) =>
      replaceText(typeof next === 'function' ? next(latest.current) : next),
    [replaceText]
  )

  return { text, setText, replaceText }
}
