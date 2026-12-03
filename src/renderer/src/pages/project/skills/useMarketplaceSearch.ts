import { loggerService } from '@logger'
import { useRouteActivity } from '@renderer/context/RouteActivityContext'
import type { SkillMarketplaceEntry } from '@renderer/types'
import { useCallback, useEffect, useRef, useState } from 'react'

const logger = loggerService.withContext('SkillsMarketplaceSearch')

/**
 * The skills page's marketplace search. Only the latest search may change the results; an older one that
 * finishes later is ignored. A failed search is kept in `failed` so the page can say so in its market list.
 * The skills page stays mounted while the user is on other pages, and a search that failed there used to put
 * its error toast over whatever page was open, so `notifyFailure` is called only while the page is on screen.
 */
export function useMarketplaceSearch(
  fetchEntries: (query: string) => Promise<SkillMarketplaceEntry[]>,
  notifyFailure: () => void
) {
  const isRouteActive = useRouteActivity()
  const isRouteActiveRef = useRef(isRouteActive)
  const notifyFailureRef = useRef(notifyFailure)
  const latestRequestRef = useRef(0)
  const [entries, setEntries] = useState<SkillMarketplaceEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    isRouteActiveRef.current = isRouteActive
    notifyFailureRef.current = notifyFailure
  }, [isRouteActive, notifyFailure])

  const search = useCallback(
    async (query: string): Promise<SkillMarketplaceEntry[]> => {
      const requestId = ++latestRequestRef.current
      const isLatest = () => requestId === latestRequestRef.current
      setLoading(true)
      try {
        const found = await fetchEntries(query)
        if (isLatest()) {
          setEntries(found)
          setFailed(false)
        }
        return found
      } catch (error) {
        if (!isLatest()) return []
        logger.error('Failed to search skills marketplace', error as Error)
        setFailed(true)
        if (isRouteActiveRef.current) notifyFailureRef.current()
        return []
      } finally {
        if (isLatest()) setLoading(false)
      }
    },
    [fetchEntries]
  )

  return { entries, loading, failed, search }
}
