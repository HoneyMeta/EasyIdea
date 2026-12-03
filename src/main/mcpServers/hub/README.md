# `@easyidea/hub`

The built-in server behind EasyIdea's automatic MCP mode. Rather than handing the model every tool of every
active server, the hub offers a handful of meta-tools and forwards the real calls through `MCPService`.

| Tool | What it does |
| --- | --- |
| `list` | Pages through all tools (`limit` up to 100, default 30; `offset`). Each line shows the JavaScript name and the `serverId__toolName` id. |
| `inspect` | Shows one tool's parameters as a JSDoc function stub. |
| `invoke` | Calls one tool: `{ "name": "githubSearchRepos", "params": { "query": "mcp" } }`. |
| `exec` | Runs a script that can call many tools, e.g. `return await parallel(mcp.callTool('a', {}), mcp.callTool('b', {}))`. |
| `skill_list` / `skill_load` | Lists EasyIdea skills and loads one skill's SKILL.md. |

Both a tool's JavaScript name (`githubSearchRepos`, built from server and tool name) and its id
(`github__search_repos`) are accepted everywhere. Names that collide get `_2`, `_3`, ... appended.

Notes:

- The tool list is cached for one minute per request context; API requests that limit the visible servers or
  tools get their own list. `invalidateCache()` drops it.
- `exec` scripts run in a worker thread with `mcp.callTool`, `mcp.log`, `parallel`, `settle` and `console`.
  They must `return` their result, may run for 60 seconds, and keep at most 1000 log lines.

Files: `index.ts` (server and handlers), `catalog.ts` (naming, paging, JSDoc), `bridge.ts` (calls into
MCPService), `sandbox.ts` (the `exec` worker).
