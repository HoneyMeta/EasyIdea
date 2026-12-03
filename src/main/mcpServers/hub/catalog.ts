/**
 * The hub's view of all tools: stable JavaScript-friendly names, paging for `list`, and the JSDoc stub that
 * `inspect` shows.
 */
import { toCamelCase } from '@shared/mcp'

/** The id (`serverId__toolName`) and names of a tool. */
export type ToolIdentity = { id: string; serverName: string; toolName: string }

/** A tool of some active server as the hub presents it; `jsName` is what scripts pass to `mcp.callTool`. */
export type HubTool = ToolIdentity & { serverId: string; jsName: string; summary?: string; schema?: unknown }

/** Both directions between tool ids and JavaScript names. */
export type ToolNames = { byId: Map<string, string>; byName: Map<string, string> }

/**
 * A camelCase name from server and tool name: "GitHub" + "search_repos" gives "githubSearchRepos". Characters
 * that cannot appear in identifiers start a new word, so "@easyidea/browser" + "execute" gives
 * "EasyideaBrowserExecute".
 */
export function jsToolName(serverName: string | undefined, toolName: string): string {
  const tool = toCamelCase(toolName)
  const server = serverName ? toCamelCase(serverName) : ''
  return server ? server + tool.charAt(0).toUpperCase() + tool.slice(1) : tool
}

/**
 * Names every tool. Tools are taken in id order, so the result does not depend on the order servers answered
 * in; a name that is already taken gets `_2`, `_3`, ... appended.
 */
export function nameTools(tools: ToolIdentity[]): ToolNames {
  const names: ToolNames = { byId: new Map(), byName: new Map() }
  for (const { id, serverName, toolName } of [...tools].sort((a, b) => a.id.localeCompare(b.id))) {
    const preferred = jsToolName(serverName, toolName)
    let name = preferred
    for (let n = 2; names.byName.has(name); n++) name = `${preferred}_${n}`
    names.byId.set(id, name)
    names.byName.set(name, id)
  }
  return names
}

/** Ids contain "__" and are taken as they are; anything else is looked up as a JavaScript name. */
export const toolIdFor = (names: ToolNames, nameOrId: string): string | undefined =>
  !nameOrId ? undefined : nameOrId.includes('__') ? nameOrId : names.byName.get(nameOrId)

// ---------------------------------------------------------------------------------------------
// list

const whole = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : fallback

/** One page of tools as plain text: totals first, then `- jsName (id): description` lines. */
export function renderToolPage(tools: HubTool[], request: { limit?: number; offset?: number }): string {
  const limit = Math.min(100, Math.max(1, whole(request.limit, 30)))
  const offset = Math.max(0, whole(request.offset, 0))
  const page = tools.slice(offset, offset + limit)
  const header = [`Total: ${tools.length} tools`, `Offset: ${offset}`, `Limit: ${limit}`]
  if (page.length === 0) return [...header, '', 'No tools available'].join('\n')

  // Long descriptions are cut at 50 words to keep the page small.
  const shorten = (text: string) => {
    const words = text.trim().split(/\s+/).filter(Boolean)
    return words.length > 50 ? `${words.slice(0, 50).join(' ')}…` : words.join(' ')
  }
  const rows = page.map((tool) => `- ${tool.jsName} (${tool.id}): ${shorten(tool.summary || tool.jsName)}`)
  return [...header, `Returned: ${page.length}`, '', ...rows].join('\n')
}

// ---------------------------------------------------------------------------------------------
// inspect

type JsonSchemaProperty = { type?: unknown; enum?: unknown; description?: unknown }

const JS_TYPES: Record<string, string> = {
  string: 'string',
  number: 'number',
  integer: 'number',
  boolean: 'boolean',
  array: 'Array',
  object: 'Object'
}

const jsType = (schemaType: unknown) => (typeof schemaType === 'string' && JS_TYPES[schemaType]) || '*'

/** The JSDoc type of a schema property: its enum values, its type (or union of types), or `*`. */
function paramType(property: JsonSchemaProperty): string {
  if (Array.isArray(property.enum) && property.enum.length > 0)
    return property.enum.map((v) => JSON.stringify(v)).join('|')
  if (Array.isArray(property.type)) return property.type.map(jsType).join('|')
  return jsType(property.type)
}

/**
 * A function stub documenting how to call a tool:
 *
 *     /**
 *      * Search repositories
 *      *
 *      * @param {Object} params - Parameters
 *      * @param {string} params.query - Search text (required)
 *      * @param {number} [params.limit] - Max results
 *      *\/
 *     function githubSearchRepos(params) {}
 */
export function schemaToJSDoc(name: string, description: string | undefined, inputSchema: unknown): string {
  const schema = (inputSchema && typeof inputSchema === 'object' ? inputSchema : {}) as {
    properties?: Record<string, JsonSchemaProperty>
    required?: unknown
  }
  const required = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : [])
  const properties = schema.properties ?? {}
  const doc = ['/**', ` * ${description?.trim() || name}`]

  const keys = Object.keys(properties).sort((a, b) => a.localeCompare(b))
  if (keys.length > 0) doc.push(' *', ' * @param {Object} params - Parameters')
  doc.push(
    ...keys.map((key) => {
      const property = properties[key]
      const mandatory = required.has(key)
      const first = typeof property.description === 'string' ? property.description.trim().split('\n')[0] : ''
      const note = [first, mandatory ? '(required)' : ''].filter(Boolean).join(' ')
      const target = mandatory ? `params.${key}` : `[params.${key}]`
      return ` * @param {${paramType(property)}} ${target}${note ? ` - ${note}` : ''}`
    })
  )
  doc.push(' */', `function ${name}(params) {}`)
  return doc.join('\n')
}

/** Text for a tool result: strings as they are, everything else as indented JSON. */
export function asText(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return value
    case 'undefined':
      return 'undefined'
    default:
      try {
        return JSON.stringify(value, null, 2) ?? `${value}`
      } catch {
        return `${value}`
      }
  }
}
