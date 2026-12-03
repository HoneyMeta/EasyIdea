/** `@easyidea/python`: runs Python code with Pyodide through PythonService. */
import { loggerService } from '@logger'
import { pythonService } from '@main/services/PythonService'
import type { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'

import { toolServer } from './toolServer'

const log = loggerService.withContext('MCPServer:Python')

const TOOL_NAME = 'python_execute'
const CODE_REQUIRED = 'Code parameter is required and must be a string'

const PYTHON_TOOL = {
  name: TOOL_NAME,
  description: [
    'Run Python 3.12 code with Pyodide in a sandbox. Most of the standard library and the common scientific',
    'packages are available. Further packages can be requested with PEP 723 script metadata at the top of the',
    'code, for example to get "pydantic":',
    '# /// script',
    "# dependencies = ['pydantic']",
    '# ///',
    "print('python code here')"
  ].join('\n'),
  inputSchema: {
    type: 'object',
    properties: {
      code: { type: 'string', description: 'The Python code to run' },
      context: {
        type: 'object',
        description: 'Optional variables made available to the code',
        additionalProperties: true
      },
      timeout: { type: 'number', description: 'Time limit in milliseconds (default: 60000)', default: 60000 }
    },
    required: ['code']
  }
}

type RunRequest = { code?: unknown; context?: Record<string, any>; timeout?: number }

export default class PythonServer {
  readonly server: Server

  constructor() {
    this.server = toolServer('python-server', '1.0.0')
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [PYTHON_TOOL] }))
    this.server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      if (params.name !== PYTHON_TOOL.name)
        throw new McpError(ErrorCode.MethodNotFound, `Tool ${params.name} not found`)
      const { code, context = {}, timeout = 60000 } = (params.arguments ?? {}) as RunRequest
      try {
        if (typeof code !== 'string' || code === '') throw new McpError(ErrorCode.InvalidParams, CODE_REQUIRED)
        log.debug('Running Python code with Pyodide')
        return { content: [{ type: 'text', text: await pythonService.executeScript(code, context, timeout) }] }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        log.error(`Python execution error: ${reason}`)
        throw new McpError(ErrorCode.InternalError, `Python execution failed: ${reason}`)
      }
    })
  }
}
