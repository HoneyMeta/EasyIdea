/**
 * The icon of a cited website. Several favicon services are asked at once (HEAD requests); the
 * first that answers is used, and after two seconds the first service is used anyway. Sources that
 * answer with an error, or whose image does not load, are skipped for a day (remembered in
 * localStorage). When the image fails, the site's first letter is shown instead.
 */
import { loggerService } from '@logger'
import { useEffect, useState } from 'react'
import styled from 'styled-components'

const log = loggerService.withContext('FallbackFavicon')

/** localStorage key of a failed source: this prefix and the URL; the value is when it failed. */
const FAILED_PREFIX = 'failed_favicon_'
const FORGET_FAILURE_MS = 24 * 60 * 60 * 1000
const GIVE_UP_MS = 2000

const sourcesFor = (host: string) => [
  `https://icon.horse/icon/${host}`,
  `https://favicon.splitbee.io/?url=${host}`,
  `https://favicon.im/${host}`,
  `https://${host}/favicon.ico`
]

const failures = {
  remember: (url: string) => localStorage.setItem(FAILED_PREFIX + url, String(Date.now())),
  /** Whether the source failed in the last day (older entries are dropped). */
  recent(url: string) {
    const at = localStorage.getItem(FAILED_PREFIX + url)
    if (!at) return false
    if (Date.now() - Number.parseInt(at, 10) < FORGET_FAILURE_MS) return true
    localStorage.removeItem(FAILED_PREFIX + url)
    return false
  }
}

/** Resolves with the URL when the source answers OK; rejects otherwise (aborts included). */
async function probe(url: string, signal: AbortSignal): Promise<string> {
  const response = await fetch(url, { method: 'HEAD', signal, credentials: 'omit' })
  if (response.ok) return url
  if (response.status >= 400) failures.remember(url)
  throw new Error(`Failed to fetch ${url}`)
}

type Shown = { kind: 'waiting' } | { kind: 'image'; src: string } | { kind: 'letter' }

export default function FallbackFavicon({ hostname, alt }: { hostname: string; alt: string }) {
  const [shown, setShown] = useState<Shown>({ kind: 'waiting' })

  useEffect(() => {
    setShown({ kind: 'waiting' })
    const sources = sourcesFor(hostname)
    const candidates = sources.filter((url) => !failures.recent(url))
    if (candidates.length === 0) return setShown({ kind: 'image', src: sources[0] })

    const requests = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const giveUp = new Promise<string>((resolve) => {
      timer = setTimeout(() => resolve(sources[0]), GIVE_UP_MS)
    })
    const firstAnswer = Promise.any(candidates.map((url) => probe(url, requests.signal))).catch(() => sources[0])
    Promise.race([firstAnswer, giveUp])
      .then((src) => !requests.signal.aborted && setShown({ kind: 'image', src }))
      .catch((error) => log.error('All favicon requests failed:', error))
    return () => {
      clearTimeout(timer)
      requests.abort()
    }
  }, [hostname])

  if (shown.kind === 'letter') return <Letter>{hostname.charAt(0).toUpperCase()}</Letter>
  if (shown.kind === 'waiting') return <Placeholder />
  const broken = () => {
    failures.remember(shown.src)
    setShown({ kind: 'letter' })
  }
  return <Picture src={shown.src} alt={alt} onError={broken} />
}

const square = 'width: 16px; height: 16px; border-radius: 4px;'

const Placeholder = styled.div`
  ${square} background-color: var(--color-background-mute);
`

const Letter = styled.div`
  ${square} display: flex; justify-content: center; align-items: center;
  color: var(--color-primary-6); background-color: var(--color-primary-1); font-size: 10px; font-weight: bold;
`

const Picture = styled.img`
  ${square} background-color: var(--color-background-mute);
`
