import { loggerService } from '@logger'
import { paperFetchService } from '@main/services/PaperFetchService'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'
import { net } from 'electron'

const logger = loggerService.withContext('MCPServer:AcademicSearch')
const OPENALEX_API = 'https://api.openalex.org/works'
const SEMANTIC_SCHOLAR_API = 'https://api.semanticscholar.org/graph/v1/paper/search'
const ARXIV_API = 'https://export.arxiv.org/api/query'
const CROSSREF_API = 'https://api.crossref.org/works'
const DATACITE_API = 'https://api.datacite.org/dois'
const EUROPEPMC_API = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search'
const DBLP_API = 'https://dblp.org/search/publ/api'

type AcademicSource = 'openalex' | 'semanticscholar' | 'arxiv' | 'crossref' | 'datacite' | 'europepmc' | 'dblp'

type AcademicPaper = {
  title: string
  authors: string[]
  year: number | null
  venue: string | null
  abstract: string | null
  doi: string | null
  url: string
  source: AcademicSource
}

type SearchArgs = {
  query: string
  limit?: number
  yearFrom?: number
  yearTo?: number
  sources?: AcademicSource[]
}

type PaperFetchArgs = {
  refId?: string
  doi?: string
  title?: string
  sourceUrl?: string
  pdfUrl?: string
  outputDir?: string
  projectDataPath?: string
  force?: boolean
  timeoutSeconds?: number
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/https?:\/\/doi\.org\//g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function uniquePapers(papers: AcademicPaper[]): AcademicPaper[] {
  const byKey = new Map<string, AcademicPaper>()
  for (const paper of papers) {
    const key = paper.doi ? `doi:${normalizeText(paper.doi)}` : `title:${normalizeText(paper.title)}`
    const existing = byKey.get(key)
    if (!existing || (paper.abstract && !existing.abstract)) {
      byKey.set(key, paper)
    }
  }
  return Array.from(byKey.values())
}

async function requestJson<T>(url: string): Promise<T> {
  const response = await net.fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'EasyIdea/ResearchClaw'
    }
  })
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`)
  }
  return (await response.json()) as T
}

async function requestText(url: string): Promise<string> {
  const response = await net.fetch(url, {
    headers: {
      Accept: 'application/atom+xml,text/xml,*/*',
      'User-Agent': 'EasyIdea/ResearchClaw'
    }
  })
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`)
  }
  return response.text()
}

function filterByYear(papers: AcademicPaper[], yearFrom?: number, yearTo?: number): AcademicPaper[] {
  return papers.filter((paper) => {
    if (paper.year == null) return true
    if (typeof yearFrom === 'number' && paper.year < yearFrom) return false
    if (typeof yearTo === 'number' && paper.year > yearTo) return false
    return true
  })
}

async function searchOpenAlex(args: SearchArgs): Promise<AcademicPaper[]> {
  const url = new URL(OPENALEX_API)
  url.searchParams.set('search', args.query)
  url.searchParams.set('per-page', String(Math.min(args.limit || 5, 10)))
  const data = await requestJson<{ results?: Array<any> }>(url.toString())
  return filterByYear(
    (data.results || []).map((item) => ({
      title: item.title || 'Untitled',
      authors: (item.authorships || []).map((entry: any) => entry.author?.display_name).filter(Boolean),
      year: typeof item.publication_year === 'number' ? item.publication_year : null,
      venue: item.primary_location?.source?.display_name || null,
      abstract: null,
      doi: typeof item.doi === 'string' ? item.doi.replace('https://doi.org/', '') : null,
      url: item.primary_location?.landing_page_url || item.id || '',
      source: 'openalex' as const
    })),
    args.yearFrom,
    args.yearTo
  )
}

async function searchSemanticScholar(args: SearchArgs): Promise<AcademicPaper[]> {
  const url = new URL(SEMANTIC_SCHOLAR_API)
  url.searchParams.set('query', args.query)
  url.searchParams.set('limit', String(Math.min(args.limit || 5, 10)))
  url.searchParams.set('fields', 'title,authors,year,abstract,venue,externalIds,url')
  const data = await requestJson<{ data?: Array<any> }>(url.toString())
  return filterByYear(
    (data.data || []).map((item) => ({
      title: item.title || 'Untitled',
      authors: (item.authors || []).map((entry: any) => entry.name).filter(Boolean),
      year: typeof item.year === 'number' ? item.year : null,
      venue: item.venue || null,
      abstract: item.abstract || null,
      doi: item.externalIds?.DOI || null,
      url: item.url || `https://www.semanticscholar.org/search?q=${encodeURIComponent(item.title || args.query)}`,
      source: 'semanticscholar' as const
    })),
    args.yearFrom,
    args.yearTo
  )
}

async function searchCrossref(args: SearchArgs): Promise<AcademicPaper[]> {
  const url = new URL(CROSSREF_API)
  url.searchParams.set('query.title', args.query)
  url.searchParams.set('rows', String(Math.min(args.limit || 5, 10)))
  const data = await requestJson<{ message?: { items?: Array<any> } }>(url.toString())
  return filterByYear(
    (data.message?.items || []).map((item) => ({
      title: item.title?.[0] || 'Untitled',
      authors: (item.author || [])
        .map((entry: any) => [entry.given, entry.family].filter(Boolean).join(' '))
        .filter(Boolean),
      year: item.issued?.['date-parts']?.[0]?.[0] || null,
      venue: item['container-title']?.[0] || null,
      abstract: typeof item.abstract === 'string' ? item.abstract.replace(/<[^>]+>/g, ' ') : null,
      doi: item.DOI || null,
      url: item.URL || (item.DOI ? `https://doi.org/${item.DOI}` : ''),
      source: 'crossref' as const
    })),
    args.yearFrom,
    args.yearTo
  )
}

async function searchDataCite(args: SearchArgs): Promise<AcademicPaper[]> {
  const url = new URL(DATACITE_API)
  url.searchParams.set('query', args.query)
  url.searchParams.set('page[size]', String(Math.min(args.limit || 5, 10)))
  const data = await requestJson<{ data?: Array<any> }>(url.toString())
  return filterByYear(
    (data.data || []).map((item) => {
      const attributes = item.attributes || {}
      return {
        title: attributes.titles?.[0]?.title || 'Untitled',
        authors: (attributes.creators || []).map((entry: any) => entry.name).filter(Boolean),
        year: attributes.publicationYear || null,
        venue: attributes.publisher || null,
        abstract: null,
        doi: attributes.doi || item.id || null,
        url: attributes.url || (attributes.doi ? `https://doi.org/${attributes.doi}` : ''),
        source: 'datacite' as const
      }
    }),
    args.yearFrom,
    args.yearTo
  )
}

async function searchArxiv(args: SearchArgs): Promise<AcademicPaper[]> {
  const url = new URL(ARXIV_API)
  const searchQuery = args.query
    .split(/\s+/)
    .filter((token) => token.length > 2)
    .join('+AND+')
  url.searchParams.set('search_query', `all:${searchQuery}`)
  url.searchParams.set('start', '0')
  url.searchParams.set('max_results', String(Math.min(args.limit || 5, 10)))
  const xml = await requestText(url.toString())
  const papers: AcademicPaper[] = []
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/g
  let match: RegExpExecArray | null = null
  while ((match = entryRegex.exec(xml)) !== null) {
    const entry = match[1]
    const title =
      entry
        .match(/<title>([\s\S]*?)<\/title>/)?.[1]
        ?.replace(/\s+/g, ' ')
        .trim() || 'Untitled'
    const summary =
      entry
        .match(/<summary>([\s\S]*?)<\/summary>/)?.[1]
        ?.replace(/\s+/g, ' ')
        .trim() || null
    const published = entry.match(/<published>([\s\S]*?)<\/published>/)?.[1] || ''
    const year = published ? Number.parseInt(published.slice(0, 4), 10) : null
    const id = entry.match(/<id>([\s\S]*?)<\/id>/)?.[1]?.trim() || ''
    const authorRegex = /<author>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/g
    const authors: string[] = []
    let authorMatch: RegExpExecArray | null = null
    while ((authorMatch = authorRegex.exec(entry)) !== null) {
      authors.push(authorMatch[1].trim())
    }
    papers.push({
      title,
      authors,
      year,
      venue: 'arXiv',
      abstract: summary,
      doi: null,
      url: id,
      source: 'arxiv'
    })
  }
  return filterByYear(papers, args.yearFrom, args.yearTo)
}

async function searchEuropePmc(args: SearchArgs): Promise<AcademicPaper[]> {
  const url = new URL(EUROPEPMC_API)
  url.searchParams.set('query', args.query)
  url.searchParams.set('format', 'json')
  url.searchParams.set('resultType', 'core')
  url.searchParams.set('pageSize', String(Math.min(args.limit || 5, 10)))
  const data = await requestJson<{ resultList?: { result?: Array<any> } }>(url.toString())
  return filterByYear(
    (data.resultList?.result || []).map((item) => {
      const doi = typeof item.doi === 'string' && item.doi ? item.doi : null
      const authorList: any[] = Array.isArray(item.authorList?.author) ? item.authorList.author : []
      const authors = authorList.length
        ? authorList
            .map((entry: any) => entry.fullName || [entry.firstName, entry.lastName].filter(Boolean).join(' '))
            .filter(Boolean)
        : typeof item.authorString === 'string'
          ? item.authorString
              .split(',')
              .map((name: string) => name.trim().replace(/\.$/, ''))
              .filter(Boolean)
          : []
      const fullTextUrl = (item.fullTextUrlList?.fullTextUrl || []).find((entry: any) => entry?.url)?.url
      const europePmcUrl = item.source && item.id ? `https://europepmc.org/article/${item.source}/${item.id}` : ''
      const yearValue = item.pubYear || item.journalInfo?.yearOfPublication
      return {
        title: item.title || 'Untitled',
        authors,
        year: yearValue ? Number.parseInt(String(yearValue), 10) || null : null,
        venue: item.journalInfo?.journal?.title || item.bookOrReportDetails?.publisher || null,
        abstract:
          typeof item.abstractText === 'string'
            ? item.abstractText
                .replace(/<[^>]+>/g, ' ')
                .replace(/\s+/g, ' ')
                .trim()
            : null,
        doi,
        url: doi ? `https://doi.org/${doi}` : fullTextUrl || europePmcUrl,
        source: 'europepmc' as const
      }
    }),
    args.yearFrom,
    args.yearTo
  )
}

async function searchDblp(args: SearchArgs): Promise<AcademicPaper[]> {
  const url = new URL(DBLP_API)
  url.searchParams.set('q', args.query)
  url.searchParams.set('format', 'json')
  url.searchParams.set('h', String(Math.min(args.limit || 5, 10)))
  const data = await requestJson<{ result?: { hits?: { hit?: Array<any> | any } } }>(url.toString())
  const rawHits = data.result?.hits?.hit
  const hits: any[] = Array.isArray(rawHits) ? rawHits : rawHits ? [rawHits] : []
  return filterByYear(
    hits.map((hit) => {
      const info = hit.info || {}
      const rawAuthors = info.authors?.author
      const authorEntries: any[] = Array.isArray(rawAuthors) ? rawAuthors : rawAuthors ? [rawAuthors] : []
      const authors = authorEntries
        .map((entry: any) => (typeof entry === 'string' ? entry : entry?.text))
        .filter(Boolean)
        .map((name: string) => name.replace(/\s+\d{4}$/, '').trim())
      const doi = typeof info.doi === 'string' && info.doi ? info.doi : null
      const venue = Array.isArray(info.venue) ? info.venue.filter(Boolean).join(', ') : info.venue || null
      return {
        title: typeof info.title === 'string' ? info.title.replace(/\.$/, '').trim() : 'Untitled',
        authors,
        year: info.year ? Number.parseInt(String(info.year), 10) || null : null,
        venue,
        abstract: null,
        doi,
        url: doi ? `https://doi.org/${doi}` : info.ee || info.url || '',
        source: 'dblp' as const
      }
    }),
    args.yearFrom,
    args.yearTo
  )
}

class AcademicSearchServer {
  public server: Server

  constructor() {
    this.server = new Server(
      {
        name: 'academic-search-server',
        version: '1.0.0'
      },
      {
        capabilities: {
          tools: {}
        }
      }
    )

    this.setupRequestHandlers()
  }

  private setupRequestHandlers() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: 'academic_search',
          description:
            'Aggregate literature search across OpenAlex, Semantic Scholar, arXiv, Crossref, DataCite, Europe PMC (biomedical & life sciences, incl. PubMed/MEDLINE and preprints), and DBLP (computer science). Returns deduplicated paper candidates for research discovery and screening.',
          inputSchema: {
            type: 'object',
            properties: {
              query: {
                type: 'string',
                description: 'Research topic or literature query'
              },
              limit: {
                type: 'number',
                description: 'Maximum number of merged results to return',
                default: 8
              },
              yearFrom: {
                type: 'number',
                description: 'Optional lower publication year bound'
              },
              yearTo: {
                type: 'number',
                description: 'Optional upper publication year bound'
              },
              sources: {
                type: 'array',
                items: {
                  type: 'string',
                  enum: ['openalex', 'semanticscholar', 'arxiv', 'crossref', 'datacite', 'europepmc', 'dblp']
                },
                description: 'Optional subset of academic providers'
              }
            },
            required: ['query']
          }
        },
        {
          name: 'paper_fetch_pdf',
          description:
            'Resolve, download, and return a legal open-access PDF using DOI-first lookup with title / URL fallback and idempotent retries.',
          inputSchema: {
            type: 'object',
            properties: {
              refId: { type: 'string', description: 'Optional stable reference id for idempotency' },
              doi: { type: 'string', description: 'DOI or DOI URL' },
              title: { type: 'string', description: 'Paper title fallback for DOI resolution' },
              sourceUrl: { type: 'string', description: 'Landing page URL fallback' },
              pdfUrl: { type: 'string', description: 'Direct PDF URL hint when known' },
              outputDir: { type: 'string', description: 'Optional output directory override' },
              projectDataPath: {
                type: 'string',
                description: 'Optional project data path used to derive cache output dirs'
              },
              force: { type: 'boolean', description: 'Force re-download even if a cached file exists' },
              timeoutSeconds: { type: 'number', description: 'Per-request timeout in seconds', default: 30 }
            }
          }
        }
      ]
    }))

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      switch (request.params.name) {
        case 'academic_search': {
          const args = (request.params.arguments || {}) as SearchArgs
          if (!args.query?.trim()) {
            throw new McpError(ErrorCode.InvalidParams, 'query is required')
          }

          const sources = args.sources?.length
            ? args.sources
            : ([
                'openalex',
                'semanticscholar',
                'arxiv',
                'crossref',
                'datacite',
                'europepmc',
                'dblp'
              ] satisfies AcademicSource[])
          const tasks: Array<Promise<AcademicPaper[]>> = []

          for (const source of sources) {
            switch (source) {
              case 'openalex':
                tasks.push(searchOpenAlex(args).catch(() => []))
                break
              case 'semanticscholar':
                tasks.push(searchSemanticScholar(args).catch(() => []))
                break
              case 'arxiv':
                tasks.push(searchArxiv(args).catch(() => []))
                break
              case 'crossref':
                tasks.push(searchCrossref(args).catch(() => []))
                break
              case 'datacite':
                tasks.push(searchDataCite(args).catch(() => []))
                break
              case 'europepmc':
                tasks.push(searchEuropePmc(args).catch(() => []))
                break
              case 'dblp':
                tasks.push(searchDblp(args).catch(() => []))
                break
            }
          }

          try {
            const merged = uniquePapers((await Promise.all(tasks)).flat()).slice(
              0,
              Math.max(1, Math.min(args.limit || 8, 20))
            )
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      query: args.query,
                      total: merged.length,
                      results: merged
                    },
                    null,
                    2
                  )
                }
              ]
            }
          } catch (error) {
            logger.error('Academic search failed', error as Error, { query: args.query })
            throw new McpError(ErrorCode.InternalError, `Academic search failed: ${(error as Error).message}`)
          }
        }
        case 'paper_fetch_pdf': {
          const args = (request.params.arguments || {}) as PaperFetchArgs
          if (!args.doi?.trim() && !args.title?.trim() && !args.sourceUrl?.trim() && !args.pdfUrl?.trim()) {
            throw new McpError(ErrorCode.InvalidParams, 'doi, title, sourceUrl, or pdfUrl is required')
          }

          try {
            const result = await paperFetchService.fetchPaperPdf({
              refId: args.refId,
              doi: args.doi,
              title: args.title,
              sourceUrl: args.sourceUrl,
              pdfUrl: args.pdfUrl,
              outputDir: args.outputDir,
              projectDataPath: args.projectDataPath,
              force: args.force,
              timeoutSeconds: args.timeoutSeconds
            })
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(result, null, 2)
                }
              ]
            }
          } catch (error) {
            logger.error('Paper fetch failed', error as Error, {
              doi: args.doi,
              title: args.title,
              sourceUrl: args.sourceUrl
            })
            throw new McpError(ErrorCode.InternalError, `Paper fetch failed: ${(error as Error).message}`)
          }
        }
        default:
          throw new McpError(ErrorCode.MethodNotFound, `Tool ${request.params.name} not found`)
      }
    })
  }
}

export default AcademicSearchServer
