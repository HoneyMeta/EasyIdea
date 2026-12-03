import axios from 'axios'
import { Parser } from 'htmlparser2'
import { useCallback, useEffect, useRef, useState } from 'react'

/** The `content` of the `<meta>` tags whose `name` (or `property`) is one of `wanted`. */
function readMetaTags<T extends string>(html: string, wanted: readonly T[]): Record<T, string> {
  const found = {} as Record<T, string>
  new Parser({
    onopentag(tag, attributes) {
      if (tag !== 'meta') return
      const key = (attributes.name || attributes.property) as T
      if (key && wanted.includes(key)) found[key] = attributes.content
    }
  }).parseComplete(html)
  return found
}

const isCancellation = (error: unknown) =>
  axios.isCancel(error) || (error instanceof Error && error.name === 'AbortError')

/**
 * Meta tags (e.g. Open Graph) of a linked page, fetched when `parseMetadata` is first called.
 * The page is fetched once: after a result or an error, further calls do nothing. Unmounting
 * cancels a fetch still running.
 */
export function useMetaDataParser<T extends string>(
  link: string,
  wanted: readonly T[],
  { timeout = 5000 }: { timeout?: number } = {}
) {
  const [page, setPage] = useState({ metadata: {} as Record<T, string>, isLoading: true, error: null as Error | null })
  const request = useRef<AbortController | null>(null)
  const pending = page.isLoading

  const parseMetadata = useCallback(async () => {
    if (!link || !pending) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setPage((now) => ({ ...now, isLoading: true, error: null }))
    try {
      const { data } = await axios.get(link, { timeout, signal: controller.signal })
      setPage({ metadata: readMetaTags(data, wanted), isLoading: false, error: null })
    } catch (failure) {
      const error = isCancellation(failure)
        ? null
        : failure instanceof Error
          ? failure
          : new Error('Failed to fetch HTML')
      setPage((now) => ({ ...now, isLoading: false, error }))
    }
  }, [link, pending, timeout, wanted])

  useEffect(() => () => request.current?.abort(), [])

  return { ...page, parseMetadata }
}
