/**
 * Names under which models call MCP tools. A name has to be a JavaScript identifier, and the same server and
 * tool must always give the same name, or a model loses track of its tools between turns.
 */

/** Options of {@link buildMcpToolName}. */
export interface McpToolNameOptions {
  /** Text in front of the name, such as `mcp__`. */
  prefix?: string
  /** What separates the server part from the tool part (default `_`). */
  delimiter?: string
  /** Longest allowed name; 0 or absent: any length. */
  maxLength?: number
}

// A run of characters outside [a-z0-9] ends a word: the run is dropped and the character after it is
// upper-cased. (When the run reaches the end of the string, its own last character is that character.)
const WORD_BREAK = /[^a-z0-9]+(.)/g
const NON_IDENTIFIER_CHARS = /[^a-zA-Z0-9]/g

/**
 * Lower camelCase made of ASCII letters and digits only: `my-server` -> `myServer`, `SEARCH_ISSUES` ->
 * `searchIssues`, `MyServer` -> `myserver` (the input is lower-cased first). A leading digit gets an
 * underscore in front so the result is a valid identifier: `123tool` -> `_123tool`.
 */
export function toCamelCase(text: string): string {
  const camel = text
    .trim()
    .toLowerCase()
    .replace(WORD_BREAK, (_run, next: string) => next.toUpperCase())
    .replace(NON_IDENTIFIER_CHARS, '')
  return /^[0-9]/.test(camel) ? `_${camel}` : camel
}

/** Shortens a name to at most `room` characters without leaving underscores at its end. */
function shortened(name: string, room: number): string {
  if (name.length <= room) return name
  return name.slice(0, room).replace(/_+$/, '')
}

/**
 * `prefix + server + delimiter + tool` with both parts camelCased (no server: `prefix + tool`), cut to
 * `maxLength`.
 */
export function buildMcpToolName(serverName: string | undefined, toolName: string, options: McpToolNameOptions = {}) {
  const { prefix = '', delimiter = '_', maxLength = 0 } = options
  // a server name with no letters or digits counts as no server
  const server = serverName ? toCamelCase(serverName) : ''
  const whole = `${prefix}${server ? `${server}${delimiter}` : ''}${toCamelCase(toolName)}`
  return maxLength ? shortened(whole, maxLength) : whole
}

/** How a model calls an MCP tool: `mcp__<server>__<tool>`, 63 characters at most. */
export const buildFunctionCallToolName = (server: string, tool: string) =>
  buildMcpToolName(server, tool, { prefix: 'mcp__', delimiter: '__', maxLength: 63 })
