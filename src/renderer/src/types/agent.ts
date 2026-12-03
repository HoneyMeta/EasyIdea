/**
 * The agent-related shapes that are still shared between the renderer and the
 * main process after the Claude-Code agent runtime was removed.
 */
import * as z from 'zod'

/** How freely a tool-running conversation may act before it has to ask the user. */
export type PermissionMode = 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan'

/** Description of one tool an agent can call. */
export interface Tool {
  id: string
  name: string
  type: 'builtin' | 'mcp' | 'custom'
  description?: string
  requirePermissions?: boolean
}

/** Error body returned by the local API server: `{ error: { message, type, code } }`. */
export const AgentServerErrorSchema = z.object({
  error: z.object({
    message: z.string(),
    type: z.string(),
    code: z.string()
  })
})

export type AgentServerError = z.infer<typeof AgentServerErrorSchema>
