import { AsyncLocalStorage } from 'node:async_hooks'

import { loggerService } from '@logger'
import { researchClawChannelService } from '@main/services/ResearchClawChannelService'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'
import type { ResearchClawChannelKey } from '@shared/researchClaw'
import {
  RESEARCH_CLAW_REMOTE_NOTIFY_CHANNEL_HEADER,
  RESEARCH_CLAW_REMOTE_NOTIFY_CONVERSATION_ID_HEADER,
  RESEARCH_CLAW_REMOTE_NOTIFY_MCP_SERVER_NAME,
  RESEARCH_CLAW_REMOTE_NOTIFY_TOOL_NAME
} from '@shared/researchClawRemoteNotify'

const logger = loggerService.withContext('ResearchClawRemoteNotifyMcpService')

type RequestHeaderStore = Record<string, string>

type RemoteNotifyToolArgs = {
  message?: string
}

export class ResearchClawRemoteNotifyMcpService {
  private readonly requestHeaders = new AsyncLocalStorage<RequestHeaderStore>()

  createServer(): Server {
    const server = new Server(
      {
        name: RESEARCH_CLAW_REMOTE_NOTIFY_MCP_SERVER_NAME,
        version: '1.0.0'
      },
      {
        capabilities: {
          tools: {}
        }
      }
    )

    this.setupHandlers(server)
    return server
  }

  runWithRequestHeaders<T>(headers: RequestHeaderStore, callback: () => T): T {
    return this.requestHeaders.run(headers, callback)
  }

  private setupHandlers(server: Server) {
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: RESEARCH_CLAW_REMOTE_NOTIFY_TOOL_NAME,
          description:
            'Send a concise update back to the mobile remote conversation when it materially helps the user follow progress.',
          inputSchema: {
            type: 'object',
            properties: {
              message: {
                type: 'string',
                description:
                  'The update to send. Keep it brief and useful. Avoid repeating routine progress that does not help the mobile user.'
              }
            },
            required: ['message']
          }
        }
      ]
    }))

    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const toolName = String(request.params.name || '').trim()
      if (toolName !== RESEARCH_CLAW_REMOTE_NOTIFY_TOOL_NAME) {
        throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${toolName}`)
      }

      const channel = this.readChannelHeader()
      const conversationId = this.readConversationIdHeader()
      const args = (request.params.arguments || {}) as RemoteNotifyToolArgs
      const message = String(args.message || '').trim()

      if (!message) {
        throw new McpError(ErrorCode.InvalidParams, 'message is required')
      }

      await researchClawChannelService.sendRemoteConversationText(channel, conversationId, message)
      logger.info('Sent mobile remote update from MCP', {
        channel,
        conversationId,
        textPreview: message.slice(0, 160)
      })

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ success: true, channel, conversationId, delivered: true })
          }
        ]
      }
    })
  }

  private readChannelHeader(): ResearchClawChannelKey {
    const value = this.readRequestHeader(RESEARCH_CLAW_REMOTE_NOTIFY_CHANNEL_HEADER)
    if (value === 'feishu' || value === 'dingtalk') {
      return value
    }

    throw new McpError(ErrorCode.InvalidParams, 'remote channel context is missing')
  }

  private readConversationIdHeader(): string {
    const value = this.readRequestHeader(RESEARCH_CLAW_REMOTE_NOTIFY_CONVERSATION_ID_HEADER)
    if (value) {
      return value
    }

    throw new McpError(ErrorCode.InvalidParams, 'remote conversation context is missing')
  }

  private readRequestHeader(name: string): string | undefined {
    const store = this.requestHeaders.getStore()
    const value = store?.[name]
    return typeof value === 'string' && value.trim() ? value.trim() : undefined
  }
}

export const researchClawRemoteNotifyMcpService = new ResearchClawRemoteNotifyMcpService()
