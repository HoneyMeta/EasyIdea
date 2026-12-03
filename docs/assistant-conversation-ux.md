# Assistant Conversation UX Conventions

## Goal
- Keep all assistant surfaces aligned on the same conversation model: ordered thinking blocks, ordered tool blocks, cooperative cancellation, and shared workspace context.

## Message Blocks
- Render assistant turns as a time-ordered stream of blocks instead of flattening tool calls into a grouped legacy summary.
- Preserve block order: thinking -> tool -> thinking -> tool -> final answer.
- Use the same shared block components across surfaces; only surface tokens such as colors and spacing may differ.
- Interrupted assistant turns should display as interrupted/cancelled states, not as normal error cards with user-facing debug affordances.

## Tool Execution
- All MCP tool execution must receive the active `abortSignal`.
- Stopping a turn must:
  - abort the active ask,
  - abort pending approval,
  - request `window.api.mcp.abortTool(callId)` for in-flight MCP calls,
  - prevent post-tool recursive continuation from continuing,
  - avoid late results overwriting cancelled state.
- Tool payloads stored in Redux must be serializable. Never store raw `Error` instances in message blocks.

## Workspace Context
- Route-level context should be resolved centrally and shared across all assistant surfaces.
- Page-local active entity context (for example the active idea map) must augment the shared workspace context rather than stay trapped in component-local state.
- Assistant runtime prompt additions may consume shared workspace context, but the behavior must be driven by shared state rather than surface-specific prompt hacks.

## Idea Map Tooling
- `idea_get_maps` is the source of truth for `mapId`.
- Any tool that needs `mapId` must reject project IDs, project names, or node labels and return an explicit guidance error.
- A root-only map is not an empty map. Tool results should explicitly distinguish:
  - root present,
  - root only,
  - main branch present.
