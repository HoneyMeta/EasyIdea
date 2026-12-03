import * as z from 'zod'

/** Where a tool comes from: the app itself, the model vendor, or an MCP server. */
export type ToolType = 'mcp' | 'builtin' | 'provider'

export type BaseTool = Record<'id' | 'name', string> & { description?: string; type: ToolType }

/**
 * The JSON Schema of a tool's arguments or result: an object schema whose extra keywords
 * (`$schema`, `additionalProperties`, ...) are kept as they are.
 */
const objectSchema = () =>
  z
    .object({
      type: z.literal('object'),
      properties: z.object({}).loose().optional(),
      required: z.string().array().optional()
    })
    .loose()

export const MCPToolOutputSchema = objectSchema()

/** Like the output schema, but `properties` and `required` are always filled in (empty when absent). */
export const MCPToolInputSchema = objectSchema().transform((schema) => {
  schema.properties ??= {}
  schema.required ??= []
  return schema
})

/** A tool offered by an MCP server, or one the app answers itself while posing as one (`isBuiltIn`). */
export type MCPTool = BaseTool &
  Record<'serverId' | 'serverName', string> & {
    type: 'mcp'
    inputSchema: z.infer<typeof MCPToolInputSchema>
    outputSchema?: z.infer<typeof MCPToolOutputSchema>
    isBuiltIn?: boolean
  }
