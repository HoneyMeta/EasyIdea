import { loggerService } from '@logger'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'
import { net } from 'electron'

const logger = loggerService.withContext('MCPServer:CitationQA')
const CROSSREF_API = 'https://api.crossref.org/works'
const DATACITE_API = 'https://api.datacite.org/dois'
const OPENALEX_API = 'https://api.openalex.org/works'

type CitationRecord = {
  title?: string
  doi?: string
  year?: number | string
  venue?: string
  url?: string
  bibtex?: string
}

function normalizeText(value?: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/https?:\/\/doi\.org\//g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * A DOI as Crossref, DataCite and OpenAlex take it ("10.1109/wacv57701.2024.00020"): without a doi.org link or
 * "doi:" prefix, lower case (DOIs ignore case). Dots and slashes are part of the DOI and stay.
 */
function normalizeDoi(value?: string): string {
  return String(value || '')
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .trim()
    .toLowerCase()
}

function buildBibtex(record: CitationRecord & { authors?: string[]; entryType?: string }) {
  const year = String(record.year || new Date().getFullYear())
  const title = String(record.title || 'Untitled Reference').replace(/[{}]/g, '')
  const slug = normalizeText(title).replace(/\s+/g, '_') || 'reference'
  const authors = (record.authors || []).join(' and ') || 'Unknown Author'
  const entryType = record.entryType || 'article'
  return [
    `@${entryType}{${slug}_${year},`,
    `  title = {${title}},`,
    `  author = {${authors}},`,
    record.venue ? `  journal = {${String(record.venue).replace(/[{}]/g, '')}},` : '',
    `  year = {${year}},`,
    record.doi ? `  doi = {${record.doi}},` : '',
    record.url ? `  url = {${record.url}},` : '',
    '}'
  ]
    .filter(Boolean)
    .join('\n')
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

async function lookupDoi(doi: string) {
  const normalizedDoi = normalizeDoi(doi)
  const providers = [
    async () => {
      const data = await requestJson<{ message?: any }>(`${CROSSREF_API}/${encodeURIComponent(normalizedDoi)}`)
      const item = data.message || {}
      return {
        provider: 'crossref',
        title: item.title?.[0] || null,
        authors: (item.author || [])
          .map((entry: any) => [entry.given, entry.family].filter(Boolean).join(' '))
          .filter(Boolean),
        year: item.issued?.['date-parts']?.[0]?.[0] || null,
        venue: item['container-title']?.[0] || null,
        doi: item.DOI || normalizedDoi,
        url: item.URL || `https://doi.org/${normalizedDoi}`
      }
    },
    async () => {
      const data = await requestJson<{ data?: { attributes?: any } }>(
        `${DATACITE_API}/${encodeURIComponent(normalizedDoi)}`
      )
      const attributes = data.data?.attributes || {}
      return {
        provider: 'datacite',
        title: attributes.titles?.[0]?.title || null,
        authors: (attributes.creators || []).map((entry: any) => entry.name).filter(Boolean),
        year: attributes.publicationYear || null,
        venue: attributes.publisher || null,
        doi: attributes.doi || normalizedDoi,
        url: attributes.url || `https://doi.org/${normalizedDoi}`
      }
    },
    async () => {
      const url = new URL(OPENALEX_API)
      url.searchParams.set('filter', `doi:${normalizedDoi}`)
      url.searchParams.set('per-page', '1')
      const data = await requestJson<{ results?: Array<any> }>(url.toString())
      const item = data.results?.[0]
      return {
        provider: 'openalex',
        title: item?.title || null,
        authors: (item?.authorships || []).map((entry: any) => entry.author?.display_name).filter(Boolean),
        year: item?.publication_year || null,
        venue: item?.primary_location?.source?.display_name || null,
        doi: normalizedDoi,
        url: item?.primary_location?.landing_page_url || `https://doi.org/${normalizedDoi}`
      }
    }
  ]

  for (const provider of providers) {
    try {
      const record = await provider()
      if (record.title || record.authors.length > 0) {
        return record
      }
    } catch {
      continue
    }
  }

  throw new Error(`No citation metadata found for DOI ${normalizedDoi}`)
}

class CitationQaServer {
  public server: Server

  constructor() {
    this.server = new Server(
      {
        name: 'citation-qa-server',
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
          name: 'citation_lookup_doi',
          description: 'Resolve DOI metadata using Crossref, DataCite, and OpenAlex.',
          inputSchema: {
            type: 'object',
            properties: {
              doi: {
                type: 'string',
                description: 'DOI string, with or without https://doi.org/ prefix'
              }
            },
            required: ['doi']
          }
        },
        {
          name: 'citation_build_bibtex',
          description: 'Build a BibTeX entry from structured citation fields.',
          inputSchema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              authors: { type: 'array', items: { type: 'string' } },
              year: { type: 'string' },
              venue: { type: 'string' },
              doi: { type: 'string' },
              url: { type: 'string' },
              entryType: { type: 'string' }
            },
            required: ['title']
          }
        },
        {
          name: 'citation_verify_bundle',
          description: 'Verify a bundle of references for missing DOI, metadata conflicts, and BibTeX gaps.',
          inputSchema: {
            type: 'object',
            properties: {
              references: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    doi: { type: 'string' },
                    year: { type: 'string' },
                    venue: { type: 'string' },
                    url: { type: 'string' },
                    bibtex: { type: 'string' }
                  }
                }
              }
            },
            required: ['references']
          }
        }
      ]
    }))

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      try {
        switch (request.params.name) {
          case 'citation_lookup_doi': {
            const doi = String((request.params.arguments as { doi?: string })?.doi || '').trim()
            if (!doi) {
              throw new McpError(ErrorCode.InvalidParams, 'doi is required')
            }
            const record = await lookupDoi(doi)
            return {
              content: [{ type: 'text', text: JSON.stringify(record, null, 2) }]
            }
          }
          case 'citation_build_bibtex': {
            const args = (request.params.arguments || {}) as CitationRecord & { authors?: string[]; entryType?: string }
            return {
              content: [{ type: 'text', text: buildBibtex(args) }]
            }
          }
          case 'citation_verify_bundle': {
            const references = (
              (request.params.arguments as { references?: CitationRecord[] })?.references || []
            ).slice(0, 50)
            const findings: Array<Record<string, unknown>> = []
            for (const reference of references) {
              const finding: Record<string, unknown> = {
                title: reference.title || null,
                doi: reference.doi || null,
                missingBibtex: !reference.bibtex,
                issues: [] as string[]
              }
              if (!reference.doi) {
                ;(finding.issues as string[]).push('missing_doi')
              }
              if (reference.doi) {
                try {
                  const resolved = await lookupDoi(reference.doi)
                  if (
                    reference.title &&
                    normalizeText(reference.title) !== normalizeText(String(resolved.title || ''))
                  ) {
                    ;(finding.issues as string[]).push('title_mismatch')
                  }
                  if (reference.year && String(reference.year) !== String(resolved.year || '')) {
                    ;(finding.issues as string[]).push('year_mismatch')
                  }
                  if (
                    reference.venue &&
                    normalizeText(reference.venue) !== normalizeText(String(resolved.venue || ''))
                  ) {
                    ;(finding.issues as string[]).push('venue_mismatch')
                  }
                  finding.resolved = resolved
                } catch (error) {
                  ;(finding.issues as string[]).push('doi_lookup_failed')
                  finding.lookupError = error instanceof Error ? error.message : String(error)
                }
              }
              findings.push(finding)
            }
            return {
              content: [{ type: 'text', text: JSON.stringify({ total: findings.length, findings }, null, 2) }]
            }
          }
          default:
            throw new McpError(ErrorCode.MethodNotFound, `Tool ${request.params.name} not found`)
        }
      } catch (error) {
        logger.error('Citation QA tool failed', error as Error, { tool: request.params.name })
        if (error instanceof McpError) {
          throw error
        }
        throw new McpError(ErrorCode.InternalError, `Citation QA failed: ${(error as Error).message}`)
      }
    })
  }
}

export default CitationQaServer
