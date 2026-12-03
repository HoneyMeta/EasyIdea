/**
 * System prompt for the automatic MCP mode, where a model with native function calling reaches
 * every connected MCP tool through the built-in hub server (main/mcpServers/hub) and its four tools.
 */
const HUB_PROMPT = `
## Hub MCP tools (automatic tool mode)

The tools of all connected MCP servers are reached through the hub, which offers **just four tools**:

| Tool | What it does |
|------|--------------|
| \`list\` | Shows the available tools, one page at a time (\`limit\` / \`offset\`) |
| \`inspect\` | Shows the signature of one tool as a JSDoc stub |
| \`invoke\` | Calls one tool |
| \`exec\` | Runs JavaScript that combines several tool calls |

### Rules

1. Look tools up with \`list\`. It lists the connected tools; it is **not** a web search.
2. \`inspect\` a tool before calling it, to get its exact parameter names and types.
3. Call a single tool with \`invoke\`.
4. Use \`exec\` for tasks that take several steps.
5. In an \`exec\` script, reach tools only through \`mcp.callTool(name, params)\`.
6. An \`exec\` script MUST \`return\` its final result explicitly.

### Output of \`list\`

- One page of tools, headed by Total / Offset / Limit / Returned.
- Every tool line shows:
  - its JavaScript name (camelCase)
  - its original id in parentheses (serverId__toolName)

### Output of \`inspect\`

- A JSDoc stub that can be pasted into an \`exec\` script.

### Available inside \`exec\`

- \`mcp.callTool(name, params)\` → calls a tool by its JavaScript name (camelCase) or its original id (serverId__toolName)
- \`mcp.log(level, message, fields?)\` → writes a log line
- \`parallel(...promises)\` → like Promise.all
- \`settle(...promises)\` → like Promise.allSettled
- \`console.log/info/warn/error/debug\` (the output is captured)

### Example: one call with invoke

1) \`list({ limit: 30, offset: 0 })\`
2) Choose the matching tool from the page.
3) \`inspect({ name: "docsSearch" })\`
4) \`invoke({ name: "docsSearch", params: { q: "mcp" } })\`

### Example: several steps with exec

\`\`\`javascript
const [pages, issues] = await parallel(
  mcp.callTool("docsSearch", { q: "mcp" }),
  mcp.callTool("trackerListIssues", { label: "mcp" })
)
console.log("pages", pages, "issues", issues)
return { pages, issues }
\`\`\`
`

export const getHubModeSystemPrompt = (): string => HUB_PROMPT
