import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'

import { loggerService } from '@logger'
import { windowService } from '@main/services/WindowService'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'
import {
  EASYIDEA_DOMAIN_SESSION_ARG,
  EASYIDEA_DOMAIN_WORKING_DIRECTORY_HEADER,
  type EasyIdeaDomainMcpExecutionRequest,
  type EasyIdeaDomainMcpExecutionResult,
  type EasyIdeaDomainSessionContext,
  resolveEasyIdeaDomainMainTimeoutMs
} from '@shared/easyideaDomainMcp'
import { IpcChannel } from '@shared/IpcChannel'

const logger = loggerService.withContext('EasyIdeaDomainMcpService')

type RequestHeaderStore = Record<string, string>

type RegisteredSessionContext = Omit<EasyIdeaDomainSessionContext, 'hiddenToolNames'> & {
  sessionId: string
  updatedAt: number
}

const MAX_REGISTERED_SESSION_CONTEXTS = 500

export type PendingDomainToolCall = {
  requestId: string
  toolName: string
  surfaceSessionKey?: string
  startedAt: number
}

function normalizePendingToolName(name: string): string {
  return name
    .trim()
    .replace(/^easyidea[-_]domain[_:]/, '')
    .toLowerCase()
}

/**
 * 卡住提示里点“跳过这一步”时要结束哪一次调用：优先同一对话（surfaceSessionKey）里同名的工具，
 * 其次同一对话里最早的，再其次任意对话里同名的，最后只有一个在跑时就是它。找不到返回 null。
 */
export function pickPendingDomainToolCall(
  calls: PendingDomainToolCall[],
  match: { surfaceSessionKey?: string; toolName?: string }
): PendingDomainToolCall | null {
  const ordered = [...calls].sort((a, b) => a.startedAt - b.startedAt)
  if (ordered.length === 0) return null
  const wanted = match.toolName ? normalizePendingToolName(match.toolName) : ''
  const sameTool = (call: PendingDomainToolCall) => !wanted || normalizePendingToolName(call.toolName) === wanted
  const sameSurface = match.surfaceSessionKey
    ? ordered.filter((call) => call.surfaceSessionKey === match.surfaceSessionKey)
    : []
  return (
    sameSurface.find(sameTool) ||
    sameSurface[0] ||
    (wanted ? ordered.find(sameTool) : undefined) ||
    (ordered.length === 1 ? ordered[0] : null)
  )
}

function inferJsonSchemaProperty(description: string, key?: string) {
  const normalized = String(description || '')
    .trim()
    .toLowerCase()
  const normalizedKey = String(key || '').toLowerCase()
  if (normalized.startsWith('number')) {
    return { type: 'number', description }
  }
  if (normalized.startsWith('boolean')) {
    return { type: 'boolean', description }
  }
  if (normalizedKey === 'blocklinks') {
    return {
      type: 'array',
      description,
      items: {
        anyOf: [{ type: 'object', additionalProperties: true }, { type: 'string' }]
      }
    }
  }
  if (normalized.startsWith('array') || normalized.includes('[]')) {
    const itemSchema =
      normalizedKey === 'blocks' ||
      normalizedKey === 'relatedpapers' ||
      normalized.includes('object') ||
      normalized.includes('{') ||
      normalized.includes('每项包含') ||
      normalized.includes('结构化')
        ? { type: 'object', additionalProperties: true }
        : { type: 'string' }
    return { type: 'array', description, items: itemSchema }
  }
  if (normalized.startsWith('object')) {
    return { type: 'object', description, additionalProperties: true }
  }
  return { type: 'string', description }
}

export class EasyIdeaDomainMcpService {
  private readonly requestHeaders = new AsyncLocalStorage<RequestHeaderStore>()
  private readonly pending = new Map<
    string,
    {
      kind: EasyIdeaDomainMcpExecutionRequest['kind']
      mcpSessionId?: string
      toolName?: string
      surfaceSessionKey?: string
      startedAt: number
      reject: (reason?: unknown) => void
      resolve: (value: unknown) => void
      timeout: ReturnType<typeof setTimeout>
    }
  >()
  private readonly sessionContextOverrides = new Map<
    string,
    { moduleKey?: string; projectId?: string; sessionId?: string }
  >()
  private readonly surfaceSessionBindings = new Map<string, { sessionId: string; updatedAt: number }>()
  // OpenCode 会话 → 这一轮的模块/作用域（主进程发送 prompt 时登记；工具调用按插件附上的会话 ID 取回）
  private readonly sessionContexts = new Map<string, RegisteredSessionContext>()

  createServer(): Server {
    const server = new Server(
      {
        name: 'easyidea-domain-mcp',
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

  private setupHandlers(server: Server) {
    server.setRequestHandler(ListToolsRequestSchema, async () => {
      const payload = (await this.dispatchToRenderer({
        kind: 'list_tools',
        moduleKey: this.resolveModuleKeyForCurrentSession(),
        projectId: this.resolveProjectIdForCurrentSession()
      })) as Array<{ description?: string; name: string; parameters?: Record<string, string> }>

      return {
        tools: (payload || []).map((tool) => ({
          name: tool.name,
          description: tool.description || '',
          inputSchema: {
            type: 'object',
            properties: Object.fromEntries(
              Object.entries(tool.parameters || {}).map(([key, value]) => [key, inferJsonSchemaProperty(value, key)])
            )
          }
        }))
      }
    })

    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params

      if (!name.trim()) {
        throw new McpError(ErrorCode.InvalidParams, 'toolName is required')
      }

      const toolArgs: Record<string, unknown> =
        args && typeof args === 'object' && !Array.isArray(args) ? { ...(args as Record<string, unknown>) } : {}
      // OpenCode 2 sends the calling session in `_meta["ai.opencode/sessionID"]`; the argument injected by
      // EasyIdea's engine plugin is kept as a fallback (and stripped before dispatch either way).
      const argSessionId = this.takeSessionArg(toolArgs)
      const metaSessionId = (request.params as { _meta?: Record<string, unknown> })._meta?.['ai.opencode/sessionID']
      const openCodeSessionId =
        typeof metaSessionId === 'string' && metaSessionId.trim() ? metaSessionId.trim() : argSessionId
      const context = this.resolveToolCallContext(openCodeSessionId)
      const payload = await this.dispatchToRenderer(
        {
          kind: 'invoke_tool',
          moduleKey: context.moduleKey,
          projectId: context.projectId,
          sessionId: context.sessionId,
          surface: context.surface,
          surfaceSessionKey: context.surfaceSessionKey,
          toolArgs,
          toolName: name
        },
        { overrideKey: context.overrideKey }
      )
      return this.toTextResult(payload, name)
    })
  }

  resolveRendererRequest(payload: EasyIdeaDomainMcpExecutionResult) {
    const pending = this.pending.get(payload.requestId)
    if (!pending) {
      return
    }

    clearTimeout(pending.timeout)
    this.pending.delete(payload.requestId)

    if (!payload.success) {
      pending.reject(new Error(payload.error || 'EasyIdea domain MCP request failed'))
      return
    }

    const sessionContextUpdate = this.extractSessionContextUpdate(pending.toolName, payload.payload)
    if (pending.mcpSessionId && sessionContextUpdate) {
      const previous = this.sessionContextOverrides.get(pending.mcpSessionId) || {}
      this.sessionContextOverrides.set(pending.mcpSessionId, {
        ...previous,
        ...sessionContextUpdate
      })
    }

    pending.resolve(payload.payload)
  }

  /**
   * 用户在卡住提示里点了“跳过这一步”：立刻给模型回一条“用户跳过”的工具错误，模型接着往下做。
   * 渲染进程里那次调用无法强行取消，它之后的回复会因为找不到挂起项而被忽略。
   */
  skipPendingTool(match: { surfaceSessionKey?: string; toolName?: string }): { skipped: boolean; toolName?: string } {
    const calls: PendingDomainToolCall[] = []
    for (const [requestId, entry] of this.pending) {
      if (entry.kind === 'invoke_tool' && entry.toolName) {
        calls.push({
          requestId,
          toolName: entry.toolName,
          surfaceSessionKey: entry.surfaceSessionKey,
          startedAt: entry.startedAt
        })
      }
    }
    const target = pickPendingDomainToolCall(calls, match)
    const entry = target ? this.pending.get(target.requestId) : undefined
    if (!target || !entry) {
      return { skipped: false }
    }

    clearTimeout(entry.timeout)
    this.pending.delete(target.requestId)
    const minutes = Math.max(1, Math.round((Date.now() - entry.startedAt) / 60_000))
    logger.warn('User skipped a stuck EasyIdea domain tool call', {
      requestId: target.requestId,
      toolName: target.toolName,
      surfaceSessionKey: target.surfaceSessionKey,
      minutes
    })
    entry.reject(
      new Error(
        `用户在界面上跳过了这一步：工具 ${target.toolName} 运行约 ${minutes} 分钟仍未完成（后台操作可能仍在进行）。不要重试同一调用，用已有信息继续完成任务，并在回复里说明这一步被跳过、没有完成。`
      )
    )
    return { skipped: true, toolName: target.toolName }
  }

  private async dispatchToRenderer(
    input: Omit<EasyIdeaDomainMcpExecutionRequest, 'requestId'>,
    options: { overrideKey?: string } = {}
  ): Promise<unknown> {
    const mainWindow = windowService.getMainWindow()
    if (!mainWindow || mainWindow.isDestroyed()) {
      throw new Error('EasyIdea main window is unavailable for domain MCP execution')
    }

    const requestId = randomUUID()
    // project_open/project_create 的项目/模块切换按这个 key 记住：优先 OpenCode 会话，退回 MCP 连接
    const mcpSessionId = options.overrideKey || this.readContextHeader('mcp-session-id')

    return await new Promise((resolve, reject) => {
      // 渲染进程按同一张表先超时并回一条说清原因的错误；这里多等一段余量，只防渲染进程没回话
      const timeoutMs = resolveEasyIdeaDomainMainTimeoutMs(input.toolName, input.toolArgs)
      const timeout = setTimeout(() => {
        this.pending.delete(requestId)
        logger.warn('Timed out waiting for EasyIdea domain MCP renderer response', {
          requestId,
          mcpSessionId,
          toolName: input.toolName,
          moduleKey: input.moduleKey,
          projectId: input.projectId,
          timeoutMs
        })
        reject(
          new Error(
            input.kind === 'invoke_tool'
              ? `工具 ${input.toolName || ''} 在 ${Math.round(timeoutMs / 60_000)} 分钟内没有返回结果，已停止等待。请不要原样重试同一调用：先确认这一步是否已部分完成，再换一种方式或分步完成，并如实告诉用户这一步没有完成。`
              : 'Timed out waiting for EasyIdea domain MCP renderer response'
          )
        )
      }, timeoutMs)

      const payload: EasyIdeaDomainMcpExecutionRequest = {
        ...input,
        sessionId: input.sessionId || this.resolveSessionIdForCurrentSession(),
        surface: input.surface || this.readContextHeader('x-ei-session-surface'),
        surfaceSessionKey: input.surfaceSessionKey || this.readContextHeader('x-ei-surface-session-key'),
        workingDirectory: this.readEncodedContextHeader(EASYIDEA_DOMAIN_WORKING_DIRECTORY_HEADER),
        requestId
      }
      this.pending.set(requestId, {
        kind: input.kind,
        resolve,
        reject,
        timeout,
        toolName: input.toolName,
        surfaceSessionKey: payload.surfaceSessionKey,
        startedAt: Date.now(),
        mcpSessionId
      })
      mainWindow.webContents.send(IpcChannel.EasyIdeaDomainMcp_Execute, payload)
    })
  }

  private readContextHeader(name: string): string | undefined {
    const store = this.requestHeaders.getStore()
    const value = store?.[name]
    return typeof value === 'string' && value.trim() ? value.trim() : undefined
  }

  private readEncodedContextHeader(name: string): string | undefined {
    const value = this.readContextHeader(name)
    if (!value) {
      return undefined
    }

    try {
      return decodeURIComponent(value)
    } catch {
      return value
    }
  }

  private resolveProjectIdForCurrentSession(): string | undefined {
    const mcpSessionId = this.readContextHeader('mcp-session-id')
    if (mcpSessionId) {
      const override = this.sessionContextOverrides.get(mcpSessionId)?.projectId?.trim()
      if (override) {
        return override
      }
    }

    return this.readContextHeader('x-ei-project-id')
  }

  private resolveModuleKeyForCurrentSession(): string | undefined {
    const mcpSessionId = this.readContextHeader('mcp-session-id')
    if (mcpSessionId) {
      const override = this.sessionContextOverrides.get(mcpSessionId)?.moduleKey?.trim()
      if (override) {
        return override
      }
    }

    return this.readContextHeader('x-ei-module-key')
  }

  private resolveSessionIdForCurrentSession(): string | undefined {
    const directSessionId = this.readContextHeader('x-ei-session-id')
    if (directSessionId) {
      return directSessionId
    }

    const mcpSessionId = this.readContextHeader('mcp-session-id')
    if (mcpSessionId) {
      const override = this.sessionContextOverrides.get(mcpSessionId)?.sessionId?.trim()
      if (override) {
        return override
      }
    }

    const surfaceSessionKey = this.readContextHeader('x-ei-surface-session-key')
    if (surfaceSessionKey) {
      const binding = this.surfaceSessionBindings.get(surfaceSessionKey)
      if (binding?.sessionId) {
        return binding.sessionId
      }
    }

    return undefined
  }

  /** 主进程发送 prompt 前登记这一轮的上下文；同一会话换到别的模块继续时由新的一轮覆盖 */
  registerSessionContext(sessionId: string, context: EasyIdeaDomainSessionContext) {
    const normalizedSessionId = String(sessionId || '').trim()
    if (!normalizedSessionId) {
      return
    }

    this.sessionContexts.delete(normalizedSessionId)
    this.sessionContexts.set(normalizedSessionId, {
      moduleKey: context.moduleKey?.trim() || undefined,
      projectId: context.projectId?.trim() || undefined,
      sessionId: normalizedSessionId,
      surface: context.surface?.trim() || undefined,
      surfaceSessionKey: context.surfaceSessionKey?.trim() || undefined,
      updatedAt: Date.now()
    })
    while (this.sessionContexts.size > MAX_REGISTERED_SESSION_CONTEXTS) {
      const oldest = this.sessionContexts.keys().next().value
      if (oldest === undefined) {
        break
      }
      this.sessionContexts.delete(oldest)
    }
  }

  private takeSessionArg(toolArgs: Record<string, unknown>): string | undefined {
    const value = toolArgs[EASYIDEA_DOMAIN_SESSION_ARG]
    delete toolArgs[EASYIDEA_DOMAIN_SESSION_ARG]
    return typeof value === 'string' && value.trim() ? value.trim() : undefined
  }

  /**
   * 工具调用的上下文：优先取插件附上的 OpenCode 会话 ID 登记的那一轮；子代理（Task）会话没有登记，
   * 沿用同一项目最近一轮；都没有时退回请求头（旧运行时或插件未加载）。
   */
  private resolveToolCallContext(openCodeSessionId?: string) {
    const headerProjectId = this.readContextHeader('x-ei-project-id')
    let registered = openCodeSessionId ? this.sessionContexts.get(openCodeSessionId) : undefined
    if (!registered && openCodeSessionId) {
      registered = Array.from(this.sessionContexts.values())
        .reverse()
        .find((context) => !headerProjectId || context.projectId === headerProjectId)
    }

    const overrideKey = registered?.sessionId || this.readContextHeader('mcp-session-id')
    const override = overrideKey ? this.sessionContextOverrides.get(overrideKey) : undefined
    return {
      moduleKey: override?.moduleKey?.trim() || registered?.moduleKey || this.resolveModuleKeyForCurrentSession(),
      overrideKey,
      projectId: override?.projectId?.trim() || registered?.projectId || this.resolveProjectIdForCurrentSession(),
      sessionId: registered?.sessionId || this.resolveSessionIdForCurrentSession(),
      surface: registered?.surface || this.readContextHeader('x-ei-session-surface'),
      surfaceSessionKey: registered?.surfaceSessionKey || this.readContextHeader('x-ei-surface-session-key')
    }
  }

  bindSurfaceSession(input: { sessionId?: string; surfaceSessionKey?: string }) {
    const sessionId = String(input.sessionId || '').trim()
    const surfaceSessionKey = String(input.surfaceSessionKey || '').trim()
    if (!sessionId || !surfaceSessionKey) {
      return
    }

    this.surfaceSessionBindings.set(surfaceSessionKey, { sessionId, updatedAt: Date.now() })
  }

  clearSurfaceSessionBinding(surfaceSessionKey?: string) {
    const normalized = String(surfaceSessionKey || '').trim()
    if (!normalized) {
      return
    }

    this.surfaceSessionBindings.delete(normalized)
  }

  private extractSessionContextUpdate(toolName?: string, payload?: unknown) {
    const normalizedToolName = String(toolName || '')
      .trim()
      .replace(/^easyidea-domain_/, '')
      .replace(/^easyidea_domain_/, '')
    if (normalizedToolName !== 'project_open' && normalizedToolName !== 'project_create') {
      return null
    }

    if (!payload || typeof payload !== 'object') {
      return null
    }

    const result = payload as { module?: unknown; projectId?: unknown; route?: unknown }
    const projectId = typeof result.projectId === 'string' ? result.projectId.trim() : ''
    const moduleKey = typeof result.module === 'string' ? result.module.trim() : ''
    if (!projectId) {
      return null
    }

    return {
      moduleKey: moduleKey || undefined,
      projectId
    }
  }

  runWithRequestHeaders<T>(headers: RequestHeaderStore, callback: () => T): T {
    return this.requestHeaders.run(headers, callback)
  }

  clearSessionContextOverride(sessionId?: string) {
    const normalized = String(sessionId || '').trim()
    if (!normalized) {
      return
    }

    this.sessionContextOverrides.delete(normalized)
  }

  private toTextResult(payload: unknown, toolName?: string) {
    const text = this.formatToolResultText(payload, toolName)
    return {
      content: [
        {
          type: 'text',
          text
        }
      ]
    }
  }

  private formatToolResultText(payload: unknown, toolName?: string): string {
    if (typeof payload === 'string') {
      return payload
    }

    const serialized = JSON.stringify(payload) || 'null'
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return serialized
    }

    const result = payload as Record<string, unknown>
    const normalizedToolName = String(toolName || '')
      .trim()
      .replace(/^easyidea-domain_/, '')
      .replace(/^easyidea_domain_/, '')
    if (normalizedToolName !== 'datahub_image_generate' && normalizedToolName !== 'datahub_image_edit') {
      return serialized
    }

    const imagePath = typeof result.imagePath === 'string' ? result.imagePath.trim() : ''
    const itemId = typeof result.itemId === 'string' ? result.itemId.trim() : ''
    const completed = result.success === true && result.completed === true && !!imagePath && !!itemId
    if (!completed) {
      return serialized
    }

    return [
      'DataHub AI image generation completed successfully.',
      'The generated image has been saved and linked to the DataHub item.',
      `itemId: ${itemId}`,
      `imagePath: ${imagePath}`,
      'Do not call easyidea-domain_datahub_image_generate, easyidea-domain_datahub_image_edit, datahub_image_generate, or datahub_image_edit again for this user request; provide the final concise summary to the user.',
      '',
      serialized
    ].join('\n')
  }
}

export const easyIdeaDomainMcpService = new EasyIdeaDomainMcpService()
