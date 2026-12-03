import { useCodeStyle } from '@renderer/context/CodeStyleProvider'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ThemedToken } from 'shiki/core'

interface Options {
  rawLines: string[]
  language: string
  /** One code block; its tokenizer keeps the state between calls. */
  callerId: string
}

/**
 * Incremental Shiki highlighting of a code block that grows while a reply streams in. Each call
 * of `highlightLines` sends the code up to the requested line; the reply either replaces the
 * token lines (`recall` -1) or drops the last `recall` lines and appends the new ones.
 */
export function useCodeHighlight({ rawLines, language, callerId }: Options) {
  const { activeShikiTheme: theme, highlightStreamingCode: tokenize, cleanupTokenizers: dropTokenizer } = useCodeStyle()
  const [tokenLines, setTokenLines] = useState<ThemedToken[][]>(() => [])
  const shownCount = useRef(0)
  // calls made while a request runs leave their code here; the running loop takes the newest
  const queue = useRef<{ running: boolean; newest: string | null }>({ running: false, newest: null })
  const themeInUse = useRef(theme)

  useEffect(() => {
    shownCount.current = tokenLines.length
  }, [tokenLines])

  const highlightLines = useCallback(
    async (lineCount?: number) => {
      const upTo = lineCount === undefined ? rawLines.length : Math.min(lineCount, rawLines.length)
      // an equal count may still be an edit, which the service detects
      if (upTo < shownCount.current) return

      const work = queue.current
      work.newest = rawLines.slice(0, upTo).join('\n').trimEnd()
      if (work.running) return

      work.running = true
      try {
        while (work.newest !== null) {
          const code = work.newest
          work.newest = null
          const { lines, recall } = await tokenize(code, language, callerId)
          if (lines.length === 0 && recall === 0) continue
          setTokenLines((shown) =>
            recall === -1 ? lines : [...shown.slice(0, Math.max(0, shown.length - recall)), ...lines]
          )
        }
      } finally {
        work.running = false
      }
    },
    [rawLines, language, callerId, tokenize]
  )

  const resetHighlight = useCallback(() => {
    dropTokenizer(callerId)
    setTokenLines([])
  }, [dropTokenizer, callerId])

  // a new code theme invalidates every token colour
  useEffect(() => {
    if (themeInUse.current === theme) return
    themeInUse.current = theme
    resetHighlight()
  }, [theme, resetHighlight])

  useEffect(() => () => dropTokenizer(callerId), [dropTokenizer, callerId])

  return { tokenLines, highlightLines, resetHighlight }
}
