/**
 * Skill search on claude-plugins.dev, one of the sources behind the skill marketplace
 * (SkillMarketplaceService). Pages stay cached for a few minutes, and identical requests made
 * while one is running share it.
 */
import { loggerService } from '@logger'
import { CacheService } from '@renderer/services/CacheService'
import * as z from 'zod'

const log = loggerService.withContext('MarketplaceService')

const SKILLS_API = 'https://claude-plugins.dev/api/skills'
const LARGEST_PAGE = 100
const TIMEOUT_MS = 60 * 1000
/** Browsing results change rarely; search results are kept shorter. */
const KEEP_MS = { browse: 5 * 60 * 1000, search: 2 * 60 * 1000 }

const optionalText = z.string().nullable().optional()

/** The fields of a listed skill that the marketplace shows; other fields are dropped. */
const listedSkill = z.object({
  name: z.string(),
  namespace: z.string().optional(),
  sourceUrl: optionalText,
  description: optionalText,
  version: optionalText,
  author: optionalText,
  stars: z.number().optional(),
  installs: z.number().optional(),
  metadata: z.object({ repoOwner: z.string().optional(), repoName: z.string().optional() }).optional()
})

const skillsReply = z.object({ skills: z.array(listedSkill), total: z.number().optional() })

export type MarketplaceSkill = z.infer<typeof listedSkill>

export interface MarketplacePage<T> {
  items: T[]
  total: number
  limit: number
  offset: number
  hasMore: boolean
}

const running = new Map<string, Promise<MarketplacePage<MarketplaceSkill>>>()

/** 1 to 100; no size (or 0) asks for the largest page. */
const pageSize = (limit?: number) => (limit ? Math.min(Math.max(limit, 1), LARGEST_PAGE) : LARGEST_PAGE)

/** One page of skills, optionally filtered by `query`. Network and HTTP errors are thrown. */
export function fetchMarketplaceSkillsPage(request: {
  limit?: number
  offset?: number
  query?: string
}): Promise<MarketplacePage<MarketplaceSkill>> {
  const limit = pageSize(request.limit)
  const offset = request.offset ?? 0
  const query = request.query ?? ''
  const key = `marketplace:skills:${JSON.stringify({ limit, offset, query })}`

  const cached = CacheService.get<MarketplacePage<MarketplaceSkill>>(key)
  if (cached) return Promise.resolve(cached)

  let page = running.get(key)
  if (!page) {
    page = loadSkills(limit, offset, query)
      .then((loaded) => {
        CacheService.set(key, loaded, query ? KEEP_MS.search : KEEP_MS.browse)
        return loaded
      })
      .finally(() => running.delete(key))
    running.set(key, page)
  }
  return page
}

async function loadSkills(limit: number, offset: number, query: string): Promise<MarketplacePage<MarketplaceSkill>> {
  const url = new URL(SKILLS_API)
  url.searchParams.set('limit', String(limit))
  url.searchParams.set('offset', String(offset))
  if (query) url.searchParams.set('q', query)

  try {
    const reply = skillsReply.safeParse(await getJson(url.toString()))
    if (!reply.success) log.error('Marketplace skills response parse failed', reply.error)
    const items = reply.success ? reply.data.skills : []
    const total = reply.success ? (reply.data.total ?? 0) : 0
    return { items, total, limit, offset, hasMore: offset + items.length < total }
  } catch (error) {
    log.error('Marketplace skills fetch failed', error as Error, { query })
    throw error
  }
}

/** GET with a time limit; a failed status becomes an Error with the server's message when it sent one. */
async function getJson(url: string): Promise<unknown> {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS)
  try {
    const response = await fetch(url, { method: 'GET', signal: abort.signal })
    if (response.ok) return await response.json()

    let serverMessage: unknown
    try {
      serverMessage = (await response.json())?.message
    } catch {
      serverMessage = 'Request failed'
    }
    throw new Error(
      typeof serverMessage === 'string'
        ? serverMessage
        : `HTTP ${response.status}: ${response.statusText || 'Request failed'}`
    )
  } catch (error) {
    if (abort.signal.aborted) throw new Error('Request timeout')
    throw error
  } finally {
    clearTimeout(timer)
  }
}
