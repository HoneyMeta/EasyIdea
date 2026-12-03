import { Server } from '@modelcontextprotocol/sdk/server/index.js'

/** An MCP server that offers tools (and, when asked, an empty resource list) under `name`/`version`. */
export function toolServer(name: string, version: string, options: { resources?: boolean } = {}): Server {
  const capabilities = options.resources ? { tools: {}, resources: {} } : { tools: {} }
  return new Server({ name, version }, { capabilities })
}

/** A tool listing entry. */
export const describeTool = (name: string, description: string, inputSchema: Record<string, unknown>) => ({
  name,
  description,
  inputSchema
})
