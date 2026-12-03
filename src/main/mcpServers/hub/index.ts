/**
 * `@easyidea/hub`: one MCP server that stands for all active ones ("auto" MCP mode).
 *
 * Instead of every tool of every server, the model sees a few meta-tools: `list` to page through the tools,
 * `inspect` for one tool's signature, `invoke` to call one, and `exec` to run a script that calls several. Two
 * more, `skill_list` and `skill_load`, expose EasyIdea skills lazily.
 */
import { loggerService } from '@logger'
import { CacheService } from '@main/services/CacheService'
import { skillCatalogService } from '@main/services/contextRuntime/SkillCatalogService'
import { skillContentService } from '@main/services/contextRuntime/SkillContentService'
import { getMcpRequestContext, getMcpRequestContextKey } from '@main/services/mcp/McpRequestContext'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'

import { callMcpTool, forgetToolNames, identityOf, listAllTools, rememberToolNames } from './bridge'
import { asText, type HubTool, nameTools, renderToolPage, schemaToJSDoc, toolIdFor } from './catalog'
import { ScriptSandbox } from './sandbox'

const log = loggerService.withContext('MCPServer:Hub')

/** Tools are listed once a minute at most, separately for every request context. */
const TOOL_CACHE_TTL = 60 * 1000
const toolCacheKey = () => `hub:tools:v2:${getMcpRequestContextKey()}`

type Input = Record<string, unknown>
type Reply = { content: Array<{ type: 'text'; text: string }>; isError?: boolean }

const reply = (text: string, isError?: boolean): Reply => ({
  content: [{ type: 'text', text }],
  ...(isError === undefined ? {} : { isError })
})

const nameDescription = 'Tool name in JS form (camelCase) OR original namespaced id (serverId__toolName).'
const pageFields = (defaultLimit: number) => ({
  limit: { type: 'number', description: `Optional maximum results to return (default: ${defaultLimit}, max: 100).` },
  offset: { type: 'number', description: 'Optional zero-based offset for pagination (default: 0).' }
})

const HUB_TOOLS = [
  {
    name: 'list',
    description: 'Page through the tools of all active MCP servers (limit/offset).',
    inputSchema: { type: 'object', properties: pageFields(30) }
  },
  {
    name: 'inspect',
    description: "Show one tool's parameters as a JSDoc stub. Do this before `invoke` or `exec`.",
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', description: nameDescription } },
      required: ['name']
    }
  },
  {
    name: 'invoke',
    description: 'Call one tool with parameters; `inspect` it first to get the parameters right.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: nameDescription },
        params: { type: 'object', description: 'The tool parameters as a JSON object (optional).' }
      },
      required: ['name']
    }
  },
  {
    name: 'exec',
    description:
      'Run JavaScript that calls several tools through `mcp.callTool(name, params)`. The script MUST `return` its final value.',
    inputSchema: {
      type: 'object',
      properties: {
        code: {
          type: 'string',
          description:
            'JavaScript to run inside an async function, so `await` works directly. Available: `mcp.callTool(name, params)`, ' +
            '`mcp.log(level, message, fields?)`, `parallel(...)`, `settle(...)` and `console.*`. End with `return <value>`.'
        }
      },
      required: ['code']
    }
  },
  {
    name: 'skill_list',
    description: 'List the EasyIdea skills of the current project and the global catalog.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional text to filter skills by name, description, tag or trigger.' },
        ...pageFields(20)
      }
    }
  },
  {
    name: 'skill_load',
    description: 'Load one skill by name or display name: its full SKILL.md plus where its local files are.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', description: 'Skill name, display name, or close identifier.' } },
      required: ['name']
    }
  }
]

/** Throws the "parameter is required" error unless `value` is a non-empty string. */
function requireString(value: unknown, parameter: string): string {
  if (!value || typeof value !== 'string') {
    throw new McpError(ErrorCode.InvalidParams, `${parameter} parameter is required and must be a string`)
  }
  return value
}

export default class HubServer {
  readonly server: Server
  private readonly sandbox = new ScriptSandbox()

  constructor() {
    this.server = new Server({ name: 'hub-server', version: '2.0.0' }, { capabilities: { tools: {} } })
    const routes: Record<string, (input: Input) => Promise<Reply>> = {
      list: (input) => this.handleList(input),
      inspect: (input) => this.handleInspect(input),
      invoke: (input) => this.handleInvoke(input),
      exec: (input) => this.handleExec(input),
      skill_list: (input) => this.handleSkillList(input),
      skill_load: (input) => this.handleSkillLoad(input)
    }

    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: HUB_TOOLS }))
    this.server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      const { name, arguments: input } = params
      if (!input) throw new McpError(ErrorCode.InvalidParams, 'No arguments provided')
      const route = Object.hasOwn(routes, name) ? routes[name] : undefined
      if (!route) throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`)
      try {
        return await route(input)
      } catch (error) {
        if (error instanceof McpError) throw error
        log.error(`Error executing tool ${name}:`, error as Error)
        const reason = error instanceof Error ? error.message : String(error)
        throw new McpError(ErrorCode.InternalError, `Error executing tool ${name}: ${reason}`)
      }
    })
  }

  /** All tools of the active servers, named and sorted; cached per request context for a minute. */
  private async tools(): Promise<HubTool[]> {
    const cached = CacheService.get<HubTool[]>(toolCacheKey())
    if (cached) {
      rememberToolNames(cached)
      return cached
    }
    const found = await listAllTools()
    const identities = found.map(identityOf)
    const names = nameTools(identities)
    const tools = found
      .map((tool, index): HubTool => {
        const { id } = identities[index]
        const { serverId, serverName, name: toolName, description: summary, inputSchema: schema } = tool
        return { id, serverId, serverName, toolName, summary, schema, jsName: names.byId.get(id) ?? id }
      })
      .sort((left, right) => left.id.localeCompare(right.id))
    CacheService.set(toolCacheKey(), tools, TOOL_CACHE_TTL)
    rememberToolNames(identities)
    return tools
  }

  /** Forgets the cached tools of the current request context (e.g. after servers changed). */
  invalidateCache(): void {
    CacheService.remove(toolCacheKey())
    forgetToolNames()
    log.debug('Tools cache invalidated')
  }

  private async handleList(input: Input) {
    return reply(renderToolPage(await this.tools(), input as { limit?: number; offset?: number }))
  }

  private async handleInspect(input: Input) {
    const wanted = requireString(input.name, 'name')
    const tools = await this.tools()
    const id = toolIdFor(nameTools(tools), wanted) ?? wanted
    const tool =
      tools.find((candidate) => candidate.id === id) ?? tools.find((candidate) => candidate.jsName === wanted)
    if (!tool) throw new McpError(ErrorCode.MethodNotFound, `Tool not found: ${wanted}`)
    return reply(schemaToJSDoc(tool.jsName, tool.summary, tool.schema))
  }

  private async handleInvoke(input: Input) {
    const name = requireString(input.name, 'name')
    await this.tools() // makes sure the JavaScript names are known
    return reply(asText(await callMcpTool(name, input.params ?? {})))
  }

  private async handleExec(input: Input) {
    const code = requireString(input.code, 'code')
    await this.tools()
    const outcome = await this.sandbox.execute(code)
    return reply(JSON.stringify(outcome, null, 2), outcome.isError)
  }

  private async handleSkillList(input: Input) {
    const { query, limit, offset } = input as { query?: string; limit?: number; offset?: number }
    const catalog = await skillCatalogService.listForSession({
      workdir: getMcpRequestContext()?.skillWorkdir,
      prompt: query,
      maxInventoryItems: 100
    })
    const start = Math.max(0, offset ?? 0)
    const page = catalog.slice(start, start + Math.min(100, Math.max(1, limit ?? 20)))
    const rows = page.map(
      (skill) => `- ${skill.displayName} [${skill.scope}]: ${skill.description || 'No description provided.'}`
    )
    return reply(['Available skills:', ...(rows.length ? rows : ['- No matching skills found.'])].join('\n'))
  }

  private async handleSkillLoad(input: Input) {
    const name = requireString(input.name, 'name')
    const skill = await skillContentService.loadByName(name, { workdir: getMcpRequestContext()?.skillWorkdir })
    return reply(
      [
        skill.content.trimEnd(),
        '',
        '---',
        `Skill directory: ${skill.entry.skillPath}`,
        'Related files: inspect this directory for scripts/, reference docs, LICENSE.txt, and other local resources when referenced by SKILL.md.',
        'Resource rule: related files are deterministic local references. Loading them must not trigger nested AI calls inside MCP tools.'
      ].join('\n')
    )
  }
}

export { HubServer }
