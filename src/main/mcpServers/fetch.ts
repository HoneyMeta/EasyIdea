/**
 * `@easyidea/fetch`: downloads a web page and returns it as HTML, Markdown, plain text or JSON. Modelled on
 * zcaceres/fetch-mcp. Requests go through Electron's network stack, so the app's proxy settings apply.
 */
import type { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { net } from 'electron'
import { JSDOM } from 'jsdom'
import TurndownService from 'turndown'
import * as z from 'zod'

import { toolServer } from './toolServer'

const requestArgs = z.object({ url: z.url(), headers: z.record(z.string(), z.string()).optional() })
type FetchRequest = z.infer<typeof requestArgs>

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

/** How each tool turns the response into text. */
const CONVERTERS: Record<string, (response: Response) => Promise<string>> = {
  fetch_html: (response) => response.text(),
  fetch_json: async (response) => JSON.stringify(await response.json()),
  fetch_markdown: async (response) => new TurndownService().turndown(await response.text()),
  fetch_txt: async (response) => {
    // Visible text only: scripts and styles are removed, whitespace is collapsed.
    const { document } = new JSDOM(await response.text()).window
    for (const node of [...document.querySelectorAll('script, style')]) node.remove()
    return (document.body?.textContent ?? '').replace(/\s+/g, ' ').trim()
  }
}

const TOOL_TEXT: Array<[name: string, description: string, what: string]> = [
  ['fetch_html', 'Download a web page and return its HTML', 'URL of the page'],
  ['fetch_markdown', 'Download a web page and return it converted to Markdown', 'URL of the page'],
  ['fetch_txt', 'Download a web page and return its text without any HTML', 'URL of the page'],
  ['fetch_json', 'Download a JSON document from a URL', 'URL of the JSON document']
]

const TOOLS = TOOL_TEXT.map(([name, description, what]) => ({
  name,
  description,
  inputSchema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: what },
      headers: { type: 'object', description: 'Extra request headers (optional)' }
    },
    required: ['url']
  }
}))

async function download({ url, headers }: FetchRequest): Promise<Response> {
  let response: Response
  try {
    response = await net.fetch(url, { headers: { 'User-Agent': BROWSER_UA, ...headers } })
  } catch (error) {
    throw new Error(`Failed to fetch ${url}: ${error instanceof Error ? error.message : 'Unknown error'}`)
  }
  if (!response.ok) throw new Error(`Failed to fetch ${url}: HTTP error: ${response.status}`)
  return response
}

export default class FetchServer {
  readonly server: Server

  constructor() {
    this.server = toolServer('zcaceres/fetch', '0.1.0', { resources: true })
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }))
    this.server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      const request = requestArgs.parse(params.arguments)
      const convert = Object.hasOwn(CONVERTERS, params.name) ? CONVERTERS[params.name] : undefined
      if (!convert) throw new Error('Tool not found')
      try {
        return { content: [{ type: 'text', text: await convert(await download(request)) }], isError: false }
      } catch (error) {
        return { content: [{ type: 'text', text: (error as Error).message }], isError: true }
      }
    })
  }
}
