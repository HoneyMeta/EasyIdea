/**
 * `@easyidea/filesystem`: file tools for the model (glob, ls, grep, read, edit, write, delete).
 *
 * Relative paths start at the workspace folder: WORKSPACE_ROOT when it is set to an absolute path, otherwise
 * <userData>/Data/Workspace.
 */
import fs from 'node:fs/promises'
import path from 'node:path'

import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { app } from 'electron'

import { logger } from './common'
import {
  deleteTool,
  editTool,
  handleDelete,
  handleEdit,
  handleRead,
  handleWrite,
  readTool,
  writeTool
} from './fileTools'
import { globTool, grepTool, handleGlob, handleGrep, handleLs, lsTool } from './searchTools'

type Handler = (input: unknown, baseDir: string) => Promise<{ content: Array<{ type: string; text: string }> }>

const TOOLS: Array<[{ name: string }, Handler]> = [
  [globTool, handleGlob],
  [lsTool, handleLs],
  [grepTool, handleGrep],
  [readTool, handleRead],
  [editTool, handleEdit],
  [writeTool, handleWrite],
  [deleteTool, handleDelete]
]
const handlers = new Map(TOOLS.map(([tool, handler]) => [tool.name, handler]))

export default class FileSystemServer {
  readonly server: Server
  private readonly baseDir: string

  constructor(workspaceRoot?: string) {
    const configured = workspaceRoot && path.isAbsolute(workspaceRoot)
    this.baseDir = configured ? workspaceRoot : path.join(app.getPath('userData'), 'Data', 'Workspace')
    logger.info(`Filesystem MCP works in ${this.baseDir}${configured ? ' (WORKSPACE_ROOT)' : ' (default)'}`)

    fs.mkdir(this.baseDir, { recursive: true }).catch((error) =>
      logger.error('The workspace folder could not be created', { error, baseDir: this.baseDir })
    )

    this.server = new Server({ name: 'filesystem-server', version: '2.0.0' }, { capabilities: { tools: {} } })
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS.map(([tool]) => tool) }))
    // Failures go back to the model as an error result it can read, rather than as a protocol error.
    this.server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      try {
        const handler = handlers.get(params.name)
        if (!handler) throw new Error(`Unknown tool: ${params.name}`)
        return await handler(params.arguments, this.baseDir)
      } catch (error) {
        logger.error(`Tool execution error for ${params.name}:`, { error })
        return {
          content: [{ type: 'text', text: `Error: ${error instanceof Error ? error.message : String(error)}` }],
          isError: true
        }
      }
    })
  }
}

export { FileSystemServer }
