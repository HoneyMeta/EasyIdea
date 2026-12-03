/**
 * `@easyidea/brave-search`: web and local search through the Brave Search API (needs BRAVE_API_KEY). Modelled
 * on the brave-search server of modelcontextprotocol/servers.
 */
import type { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { net } from 'electron'

import { describeTool, toolServer } from './toolServer'

const API = 'https://api.search.brave.com/res/v1'
const MAX_COUNT = 20

const TOOLS = [
  describeTool(
    'brave_web_search',
    'Search the web with Brave Search: general questions, news, articles and other online content. Good for ' +
      'broad research, recent events and getting many different sources. At most 20 results per call; use offset ' +
      'to page.',
    {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What to search for (up to 400 characters / 50 words)' },
        count: { type: 'number', description: 'How many results, 1-20 (default 10)', default: 10 },
        offset: { type: 'number', description: 'Page offset, up to 9 (default 0)', default: 0 }
      },
      required: ['query']
    }
  ),
  describeTool(
    'brave_local_search',
    'Find businesses and places with Brave Local Search: restaurants, shops, services and the like. Returns ' +
      'names, addresses, ratings and review counts, phone numbers and opening hours. Use it when the question ' +
      "mentions a place or 'near me'. Falls back to a web search when there are no local results.",
    {
      type: 'object',
      properties: {
        query: { type: 'string', description: "What and where, e.g. 'pizza near Central Park'" },
        count: { type: 'number', description: 'How many results, 1-20 (default 5)', default: 5 }
      },
      required: ['query']
    }
  )
]

// The free plan allows one request per second and 15,000 a month. Requests wait for their slot rather than fail.
const MONTHLY_QUOTA = 15000
const quota = { used: 0, nextSlot: 0 }

async function takeSlot(): Promise<void> {
  if (quota.used >= MONTHLY_QUOTA) throw new Error('Rate limit exceeded')
  quota.used++
  const now = Date.now()
  const at = Math.max(now, quota.nextSlot)
  quota.nextSlot = at + 1000
  if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now))
}

type WebResults = {
  web?: { results?: Array<{ title?: string; description?: string; url?: string }> }
  locations?: { results?: Array<{ id?: string }> }
}

type Place = {
  id: string
  name: string
  address?: { streetAddress?: string; addressLocality?: string; addressRegion?: string; postalCode?: string }
  phone?: string
  rating?: { ratingValue?: number; ratingCount?: number }
  openingHours?: string[]
  priceRange?: string
}

/** One authenticated GET to the Brave API. */
async function brave<T>(apiKey: string, endpoint: string, params: Array<[string, string]>): Promise<T> {
  await takeSlot()
  const url = new URL(`${API}/${endpoint}`)
  for (const [key, value] of params) url.searchParams.append(key, value)
  const response = await net.fetch(url.toString(), {
    headers: { Accept: 'application/json', 'Accept-Encoding': 'gzip', 'X-Subscription-Token': apiKey }
  })
  if (!response.ok)
    throw new Error(`Brave API error: ${response.status} ${response.statusText}\n${await response.text()}`)
  return (await response.json()) as T
}

const limited = (count: number) => String(Math.min(count, MAX_COUNT))

async function webSearch(apiKey: string, query: string, count: number, offset: number): Promise<string> {
  const data = await brave<WebResults>(apiKey, 'web/search', [
    ['q', query],
    ['count', limited(count)],
    ['offset', String(offset)]
  ])
  return (data.web?.results ?? [])
    .map((hit) => `Title: ${hit.title || ''}\nDescription: ${hit.description || ''}\nURL: ${hit.url || ''}`)
    .join('\n\n')
}

function describePlace(place: Place, blurb: string | undefined): string {
  const { address = {}, rating } = place
  const where = [address.streetAddress, address.addressLocality, address.addressRegion, address.postalCode].filter(
    Boolean
  )
  return [
    `Name: ${place.name}`,
    `Address: ${where.join(', ') || 'N/A'}`,
    `Phone: ${place.phone || 'N/A'}`,
    `Rating: ${rating?.ratingValue ?? 'N/A'} (${rating?.ratingCount ?? 0} reviews)`,
    `Price Range: ${place.priceRange || 'N/A'}`,
    `Hours: ${(place.openingHours ?? []).join(', ') || 'N/A'}`,
    `Description: ${blurb || 'No description available'}`,
    ''
  ].join('\n')
}

async function localSearch(apiKey: string, query: string, count: number): Promise<string> {
  const found = await brave<WebResults>(apiKey, 'web/search', [
    ['q', query],
    ['search_lang', 'en'],
    ['result_filter', 'locations'],
    ['count', limited(count)]
  ])
  const ids = (found.locations?.results ?? []).map((place) => place.id).filter((id): id is string => !!id)
  if (ids.length === 0) return webSearch(apiKey, query, count, 0)

  const byIds = ids.map((id): [string, string] => ['ids', id])
  const [places, blurbs] = await Promise.all([
    brave<{ results?: Place[] }>(apiKey, 'local/pois', byIds),
    brave<{ descriptions?: Record<string, string> }>(apiKey, 'local/descriptions', byIds)
  ])
  const entries = (places.results ?? []).map((place) => describePlace(place, blurbs.descriptions?.[place.id]))
  return entries.join('\n---\n') || 'No local results found'
}

type SearchArgs = { query: string; count?: number; offset?: number }
const isSearchArgs = (input: unknown): input is SearchArgs =>
  !!input && typeof input === 'object' && typeof (input as SearchArgs).query === 'string'

const asReply = (text: string, isError = false) => ({ content: [{ type: 'text', text }], isError })

export default class BraveSearchServer {
  readonly server: Server

  constructor(private readonly apiKey: string) {
    if (!apiKey) throw new Error('BRAVE_API_KEY is required for Brave Search MCP server')
    this.server = toolServer('brave-search-server', '0.1.0')
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }))
    this.server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      const { name, arguments: input } = params
      try {
        if (!input) throw new Error('No arguments provided')
        if (name === 'brave_web_search' || name === 'brave_local_search') {
          if (!isSearchArgs(input)) throw new Error(`Invalid arguments for ${name}`)
          const text =
            name === 'brave_web_search'
              ? await webSearch(this.apiKey, input.query, input.count ?? 10, input.offset ?? 0)
              : await localSearch(this.apiKey, input.query, input.count ?? 5)
          return asReply(text)
        }
        return asReply(`Unknown tool: ${name}`, true)
      } catch (error) {
        return asReply(`Error: ${error instanceof Error ? error.message : String(error)}`, true)
      }
    })
  }
}
