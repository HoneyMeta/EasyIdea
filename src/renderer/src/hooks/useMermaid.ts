import { useTheme } from '@renderer/context/ThemeProvider'
import { ThemeMode } from '@renderer/types'
import { useEffect, useState } from 'react'

/** The mermaid module once loaded; shared by every caller. */
let loadedMermaid: any = null
let pendingLoad: Promise<any> | null = null

/** Loads mermaid on first use; a failed load is tried again on the next call. */
function loadMermaid(): Promise<any> {
  if (loadedMermaid) return Promise.resolve(loadedMermaid)
  pendingLoad ??= import('mermaid')
    .then((module) => (loadedMermaid = module.default || module))
    .finally(() => {
      pendingLoad = null
    })
  return pendingLoad
}

/**
 * Mermaid configured for the current light/dark theme. `forceRenderKey` goes up after every
 * (re)configuration so diagrams can render again with the new theme.
 */
export function useMermaid() {
  const { theme } = useTheme()
  const [status, setStatus] = useState({ isLoading: true, error: null as string | null, forceRenderKey: 0 })

  useEffect(() => {
    let current = true
    setStatus((now) => ({ ...now, isLoading: true }))
    loadMermaid()
      .then((mermaid) => {
        if (!current) return
        // diagrams are rendered on demand by the preview, never on page load
        mermaid.initialize({ startOnLoad: false, theme: theme === ThemeMode.dark ? 'dark' : 'default' })
        setStatus((now) => ({ isLoading: false, error: null, forceRenderKey: now.forceRenderKey + 1 }))
      })
      .catch((failure) => {
        const error = failure instanceof Error ? failure.message : 'Failed to initialize Mermaid'
        setStatus((now) => ({ ...now, error, isLoading: current ? false : now.isLoading }))
      })
    return () => {
      current = false
    }
  }, [theme])

  return { mermaid: loadedMermaid, ...status }
}
