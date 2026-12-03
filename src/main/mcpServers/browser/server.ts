import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { app } from 'electron'

import { CdpBrowserController } from './controller'
import { toolDefinitions, toolHandlers } from './tools'

const identity = { name: '@easyidea/browser', version: '0.1.0' }

/** The built-in `@easyidea/browser` MCP server: a real browser window the model can open pages in. */
export default class BrowserServer {
  readonly server: Server
  private readonly browser = new CdpBrowserController()

  constructor() {
    this.server = new Server(identity, { capabilities: { resources: {}, tools: {} } })
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: toolDefinitions }))
    this.server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      const run = toolHandlers[params.name]
      if (!run) throw new Error('Tool not found')
      return run(this.browser, params.arguments)
    })
    // Browser windows would otherwise keep the app from quitting.
    app.on('before-quit', () => void this.browser.reset())
  }
}

export { BrowserServer }
