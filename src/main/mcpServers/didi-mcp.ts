/**
 * `@easyidea/didi-mcp`: DiDi ride hailing (place search, fare estimates, orders, driver location), Mainland
 * China only. Every tool is forwarded as a JSON-RPC `tools/call` to DiDi's hosted MCP endpoint
 * (https://mcp.didichuxing.com/api?tap=api), authenticated by DIDI_API_KEY.
 */
import { loggerService } from '@logger'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'

const log = loggerService.withContext('DiDiMCPServer')

const ENDPOINT = 'http://mcp.didichuxing.com/mcp-servers'

/** A parameter of a DiDi tool. Optional parameters are only sent when they have a value. */
type Param = { name: string; description: string; required?: boolean }

type DidiTool = { name: string; description: string; params: Param[] }

const need = (name: string, description: string): Param => ({ name, description, required: true })
const maybe = (name: string, description: string): Param => ({ name, description })

const FROM_MAP = 'taken from the map tools'

const tool = (name: string, description: string, params: Param[]): DidiTool => ({ name, description, params })

const DIDI_TOOLS: DidiTool[] = [
  tool('maps_textsearch', 'Find places (POIs) in a city by keyword', [
    need('keywords', 'Search keywords'),
    need('city', 'City to search in'),
    maybe('location', 'Coordinates to search around, as longitude,latitude')
  ]),
  tool('taxi_cancel_order', 'Cancel a ride order', [
    need('order_id', 'Order ID, from creating or querying the order'),
    maybe('reason', 'Why the ride is cancelled (optional), e.g. no longer needed, waited too long, something came up')
  ]),
  tool('taxi_create_order', 'Book a ride directly through the API, without opening any app', [
    need('product_category', 'Vehicle category ID from the estimate; several are separated by commas'),
    need('estimate_trace_id', 'Trace ID returned by the estimate'),
    maybe('caller_car_phone', 'Phone number of the passenger (optional)')
  ]),
  tool('taxi_estimate', 'List the ride types available for a trip with their estimated fares', [
    need('from_lng', `Departure longitude, ${FROM_MAP}`),
    need('from_lat', `Departure latitude, ${FROM_MAP}`),
    need('from_name', 'Name of the departure point'),
    need('to_lng', `Destination longitude, ${FROM_MAP}`),
    need('to_lat', `Destination latitude, ${FROM_MAP}`),
    need('to_name', 'Name of the destination')
  ]),
  tool('taxi_generate_ride_app_link', 'Make a link that opens the ride-hailing app for this trip and vehicle type', [
    need('from_lng', `Departure longitude, ${FROM_MAP}`),
    need('from_lat', `Departure latitude, ${FROM_MAP}`),
    need('to_lng', `Destination longitude, ${FROM_MAP}`),
    need('to_lat', `Destination latitude, ${FROM_MAP}`),
    maybe('product_category', 'Vehicle category IDs from the estimate; several are separated by commas')
  ]),
  tool('taxi_get_driver_location', 'Where the driver of an order is right now', [need('order_id', 'Ride order ID')]),
  tool('taxi_query_order', 'Status of an order: driver contact, licence plate, arrival time and so on', [
    maybe('order_id', 'Order ID from creating the order; without it the unfinished orders are queried')
  ])
]

/** The MCP description of a DiDi tool; every parameter is a string. */
function listing({ name, description, params }: DidiTool) {
  const properties = Object.fromEntries(params.map((p) => [p.name, { type: 'string', description: p.description }]))
  const required = params.filter((p) => p.required).map((p) => p.name)
  return { name, description, inputSchema: { type: 'object', properties, ...(required.length ? { required } : {}) } }
}

/** Only the tool's own parameters are forwarded; optional ones are dropped when empty. */
function forwardedArguments(spec: DidiTool, input: Record<string, unknown>): Record<string, unknown> {
  const sent: Record<string, unknown> = {}
  for (const { name, required } of spec.params) {
    const value = input[name]
    if (required ? value !== undefined : value) sent[name] = value
  }
  return sent
}

export default class DiDiMcpServer {
  readonly server: Server
  private readonly apiKey: string

  constructor(key?: string) {
    this.apiKey = key || process.env.DIDI_API_KEY || ''
    if (!this.apiKey) log.warn('DIDI_API_KEY environment variable is not set')

    const byName = new Map(DIDI_TOOLS.map((entry) => [entry.name, entry]))
    const server = new Server({ name: 'didi-mcp-server', version: '0.1.0' }, { capabilities: { tools: {} } })
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: DIDI_TOOLS.map(listing) }))
    server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      const wanted = byName.get(params.name)
      try {
        if (!wanted) throw new Error(`Unknown tool: ${params.name}`)
        const forwarded = forwardedArguments(wanted, params.arguments ?? {})
        const result = await this.rpc('tools/call', { name: wanted.name, arguments: forwarded })
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
      } catch (error) {
        log.error(`DiDi tool ${params.name} failed:`, error as Error)
        throw error
      }
    })
    this.server = server
  }

  /** One JSON-RPC request to DiDi; the key travels as the `key` query parameter. */
  private async rpc(method: string, params: Record<string, unknown>): Promise<unknown> {
    const response = await fetch(`${ENDPOINT}?key=${this.apiKey}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method, id: Date.now(), params })
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`)
    const reply = await response.json()
    if (reply.error) throw new Error(`API Error: ${JSON.stringify(reply.error)}`)
    return reply.result
  }
}
