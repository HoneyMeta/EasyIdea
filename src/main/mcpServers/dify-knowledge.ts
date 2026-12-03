/**
 * `@easyidea/dify-knowledge`: lists and searches the knowledge bases of a Dify instance. The first server
 * argument is the Dify API base URL; DIFY_KEY is the dataset API key. The idea comes from
 * https://dify.ai/blog/turn-your-dify-app-into-an-mcp-server.
 */
import { loggerService } from '@logger'
import type { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { net } from 'electron'
import * as z from 'zod'

import { describeTool, toolServer } from './toolServer'

const log = loggerService.withContext('DifyKnowledgeServer')

const searchArgs = z.object({
  id: z.string().describe('ID of the knowledge base'),
  query: z.string().describe('What to look for'),
  topK: z.number().optional().describe('How many passages to return (default 6)')
})

type Reply = { content: Array<{ type: 'text'; text: string }>; isError?: boolean }
const reply = (text: string, isError?: boolean): Reply => ({
  content: [{ type: 'text', text }],
  ...(isError ? { isError } : {})
})

type Dataset = { id: string; name: string; description?: string }
type Retrieval = {
  records: Array<{ score: number; segment: { content: string; keywords?: string[]; document?: { name?: string } } }>
}

export default class DifyKnowledgeServer {
  readonly server: Server
  private readonly base: string

  constructor(
    private readonly apiKey: string,
    args: string[]
  ) {
    if (args.length === 0) throw new Error('DifyKnowledgeServer requires at least one argument')
    this.base = args[0].replace(/\/$/, '')
    const server = toolServer('@easyidea/dify-knowledge-server', '0.1.0')
    this.server = server

    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        describeTool('list_knowledges', 'List the available knowledge bases', {
          type: 'object',
          properties: {},
          required: []
        }),
        describeTool(
          'search_knowledge',
          'Search one knowledge base (by id) for passages matching a query',
          z.toJSONSchema(searchArgs)
        )
      ]
    }))

    server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      try {
        if (params.name === 'list_knowledges') return await this.listDatasets()
        if (params.name !== 'search_knowledge') throw new Error(`Unknown tool: ${params.name}`)
        const parsed = searchArgs.safeParse(params.arguments)
        if (!parsed.success) throw new Error(`Invalid arguments:\n${JSON.stringify(parsed.error.format(), null, 2)}`)
        const { id, query, topK } = parsed.data
        return await this.search(id, query, topK || 6)
      } catch (error) {
        return reply(`Error: ${error instanceof Error ? error.message : String(error)}`, true)
      }
    })
  }

  private async request(path: string, init: { method: 'GET' | 'POST'; body?: unknown }) {
    const response = await net.fetch(`${this.base}${path}`, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' })
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body)
    })
    if (!response.ok) throw new Error(`API request failed, status code ${response.status}: ${await response.text()}`)
    return response.json()
  }

  private async listDatasets(): Promise<Reply> {
    try {
      const { data } = (await this.request('/datasets', { method: 'GET' })) ?? {}
      const datasets: Dataset[] = Array.isArray(data) ? data : []
      const lines = datasets.map((set) => `- **${set.name}** (ID: ${set.id})\n  ${set.description || 'No Description'}`)
      return reply(`### Available Knowledge Bases:\n\n${lines.join('\n') || '- No knowledges found.'}`)
    } catch (error) {
      log.error('Error fetching knowledge list:', error as Error)
      return reply(`Accessing Knowledge Error: ${error instanceof Error ? error.message : String(error)}`, true)
    }
  }

  private async search(id: string, query: string, topK: number): Promise<Reply> {
    try {
      // Dify rejects the request unless both switches are present, even when null.
      const retrieval_model = { top_k: topK, reranking_enable: null, score_threshold_enabled: null }
      const found = (await this.request(`/datasets/${id}/retrieve`, {
        method: 'POST',
        body: { query, retrieval_model }
      })) as Retrieval
      if (!found || !Array.isArray(found.records)) {
        throw new Error(`Invalid response format from Dify API: ${JSON.stringify(found)}`)
      }
      const passages = found.records.map(({ score, segment }, index) => {
        const title = `#### ${index + 1}. ${segment.document?.name || 'Unknown Document'} (Relevant Score: ${(score * 100).toFixed(1)}%)`
        const keywords = segment.keywords?.length ? `\n*Keywords: ${segment.keywords.join(', ')}*` : ''
        return `${title}\n${segment.content.trim()}${keywords}`
      })
      const body = passages.length
        ? `Found ${passages.length} results:\n\n${passages.join('\n\n')}`
        : 'No results found.'
      return reply(`### Query: ${query}\n\n${body}`)
    } catch (error) {
      log.error('Error searching knowledge:', error as Error)
      return reply(`Search Knowledge Error: ${error instanceof Error ? error.message : String(error)}`, true)
    }
  }
}
