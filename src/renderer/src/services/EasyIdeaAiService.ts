/**
 * EasyIdea AI Service
 * 为EasyIdea功能模块（一秒灵感、一秒Writing、一秒Report、一秒编程）提供统一的AI调用接口
 */
import { loggerService } from '@logger'
import {
  isEasyIdeaEnterpriseImageModel,
  isEasyIdeaTopImageModel,
  isGenerateImageModel,
  isTextToImageModel,
  isValidModel
} from '@renderer/config/models'
import i18n from '@renderer/i18n'
import type { MCPServer, Model } from '@renderer/types'
import type { Chunk } from '@renderer/types/chunk'
import { ChunkType } from '@renderer/types/chunk'
import {
  EASYIDEA_DOMAIN_MCP_CLIENT_TIMEOUT_SECONDS,
  EASYIDEA_DOMAIN_MCP_SERVER_ID,
  EASYIDEA_DOMAIN_WORKING_DIRECTORY_HEADER,
  type EasyIdeaDomainSessionContext
} from '@shared/easyideaDomainMcp'
import type { OpenCodeMemoryConversationConfig } from '@shared/openCodeMemory'

import AiProviderNew from '../aiCore/index_new'
import { AcademicSearchService } from './AcademicSearchService'
import { getDefaultModel, getImageModel, getProviderByModel, getQuickModel } from './AssistantService'
import AuthService from './AuthService'
import {
  showEasyIdeaNoValidModelConfiguredDialog,
  showEasyIdeaTrialQuotaExceededDialog
} from './EasyIdeaAiQuotaDialogService'
import { appendEasyIdeaUserLanguageInstruction } from './EasyIdeaLanguagePromptService'
import {
  buildOpenCodeModelId,
  openCodeConversationBridge,
  type OpenCodeConversationChunk,
  type OpenCodeConversationEvent,
  type OpenCodeConversationMcpServer,
  type OpenCodeConversationMessageContent
} from './OpenCodeConversationBridge'
import {
  appendOpenCodeInteractionDirective,
  type OpenCodeInteractionChatMode,
  type OpenCodeInteractionSurface
} from './OpenCodeInteractionDirectiveService'
import {
  appendOpenCodeSessionNamingPrompt,
  isGenericOpenCodeSessionTitle,
  prependOpenCodeSessionRenameFirstPrompt
} from './OpenCodeSessionNamingPromptService'

const logger = loggerService.withContext('EasyIdeaAiService')

/**
 * AI生成响应的基本结果
 */
export interface AiGenerateResult {
  error?: Error
  sessionId?: string
  text: string
}

export type EasyIdeaImageOperation = 'generations' | 'edits'

/**
 * 流式生成的配置选项
 */
export interface StreamGenerateOptions {
  agent?: string
  chatMode?: OpenCodeInteractionChatMode
  /** 系统提示词 */
  systemPrompt: string
  /** 用户输入/提示 */
  userPrompt: string
  /** 流式响应 chunk 回调 */
  onChunk?: (chunk: Chunk) => void
  onOpenCodeChunk?: (chunk: OpenCodeConversationChunk) => void
  onOpenCodeEvent?: (event: OpenCodeConversationEvent) => void
  /** 是否启用流式输出，默认 true */
  stream?: boolean
  /** 指定模型，不传则使用默认模型 */
  model?: Model
  /** 超时时间 */
  timeout?: number
  /** 是否启用联网搜索 */
  enableWebSearch?: boolean
  /** 中断信号 */
  abortSignal?: AbortSignal
  /** OpenCode 对话键 */
  conversationKey?: string
  /** OpenCode session id */
  sessionId?: string
  /** OpenCode session title used when a new session is created */
  sessionTitle?: string
  /** OpenCode 工作目录 */
  workingDirectory?: string
  /** OpenCode memory policy for this request */
  memory?: OpenCodeMemoryConversationConfig
  /** OpenCode 不可用时是否允许回退到 legacy runtime */
  allowLegacyFallback?: boolean
  projectId?: string
  moduleKey?: string
  surface?: OpenCodeInteractionSurface
  surfaceSessionKey?: string
  enableReasoning?: boolean
  mcpServers?: MCPServer[]
}

/**
 * 多轮对话消息内容部分（支持文本和图片）
 */
export type ChatMessageContent = OpenCodeConversationMessageContent

/**
 * 多轮对话的配置选项
 */
export interface ChatGenerateOptions {
  agent?: string
  chatMode?: OpenCodeInteractionChatMode
  /** 系统提示词 */
  systemPrompt: string
  /** 多轮对话消息 */
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: ChatMessageContent }>
  /** 流式响应回调 */
  onChunk?: (chunk: Chunk) => void
  onOpenCodeChunk?: (chunk: OpenCodeConversationChunk) => void
  onOpenCodeEvent?: (event: OpenCodeConversationEvent) => void
  /** 是否启用流式输出，默认 true */
  stream?: boolean
  /** 指定模型 */
  model?: Model
  /** 是否启用推理 */
  enableReasoning?: boolean
  /** 是否启用联网搜索 */
  enableWebSearch?: boolean
  /** 中断信号 */
  abortSignal?: AbortSignal
  /** OpenCode 对话键 */
  conversationKey?: string
  /** OpenCode session id */
  sessionId?: string
  /** OpenCode session title used when a new session is created */
  sessionTitle?: string
  /** OpenCode 工作目录 */
  workingDirectory?: string
  /** OpenCode memory policy for this request */
  memory?: OpenCodeMemoryConversationConfig
  /** OpenCode 不可用时是否允许回退到 legacy runtime */
  allowLegacyFallback?: boolean
  projectId?: string
  moduleKey?: string
  surface?: OpenCodeInteractionSurface
  surfaceSessionKey?: string
  mcpServers?: MCPServer[]
}

type LazyString = string | (() => string | undefined)

function resolveLazyString(value?: LazyString): string | undefined {
  if (typeof value === 'function') {
    return value()
  }

  return value
}

/**
 * EasyIdea AI服务类
 * 提供简化的AI调用接口，适用于各种EasyIdea功能场景
 */
export class EasyIdeaAiService {
  private static readonly openCodeMessageCounts = new Map<string, number>()

  private static async blobToDataUrl(blob: Blob): Promise<string> {
    return await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(reader.error || new Error('Failed to read image blob'))
      reader.readAsDataURL(blob)
    })
  }

  private static async normalizeGeneratedImageToDataUrl(image: string): Promise<string> {
    const normalized = String(image || '').trim()
    if (!normalized) {
      throw new Error('Image generation returned empty output')
    }
    if (normalized.startsWith('data:')) {
      return normalized
    }
    if (/^https?:\/\//i.test(normalized) || normalized.startsWith('file://')) {
      const response = await fetch(normalized)
      if (!response.ok) {
        throw new Error(`Failed to fetch generated image: ${response.status}`)
      }
      return this.blobToDataUrl(await response.blob())
    }
    if (/^[A-Za-z0-9+/=\r\n]+$/.test(normalized) && normalized.length > 128) {
      return `data:image/png;base64,${normalized.replace(/\s+/g, '')}`
    }
    throw new Error('Unsupported generated image format')
  }

  private static resolveModel(customModel?: Model): Model {
    const model = customModel || getQuickModel() || getDefaultModel()

    if (!isValidModel(model)) {
      throw new Error('No valid model configured. Please configure a model in Settings.')
    }

    return model
  }

  static isImageGenerationReady(customModel?: Model): boolean {
    if (!isValidModel(customModel)) {
      return false
    }

    if (this.isManagedImageModel(customModel)) {
      return true
    }

    return isTextToImageModel(customModel) || isGenerateImageModel(customModel)
  }

  static isManagedImageModel(model?: Model): boolean {
    return isEasyIdeaTopImageModel(model) || isEasyIdeaEnterpriseImageModel(model)
  }

  private static resolveManagedImageApiPrefix(model?: Model): '/api/easyidea' | '/api/enterprise' {
    return isEasyIdeaEnterpriseImageModel(model) ? '/api/enterprise' : '/api/easyidea'
  }

  static async callManagedImageApi(operation: EasyIdeaImageOperation, body: Record<string, unknown>, model?: Model) {
    const response = await AuthService.authFetch(`${this.resolveManagedImageApiPrefix(model)}/v1/images/${operation}`, {
      method: 'POST',
      body: JSON.stringify(body)
    })
    const payload = await response.json()
    if (!response.ok) {
      throw new Error(payload?.message || payload?.error || 'EasyIdea image generation failed')
    }

    return payload as Record<string, any>
  }

  static async generateImageAsset(options: {
    systemPrompt: string
    userPrompt: string
    referenceImages?: string[]
    projectId?: string
    moduleKey?: string
    selectedSkills?: Array<{ filename: string; name: string; description?: string }>
    abortSignal?: AbortSignal
    model?: Model
    imageSize?: string
    batchSize?: number
  }): Promise<{ imageDataUrl: string; text: string }> {
    const imageModel = options.model || getImageModel()
    if (!this.isImageGenerationReady(imageModel)) {
      throw new Error('当前未配置可用的图像生成模型')
    }

    if (this.isManagedImageModel(imageModel)) {
      const outputFormat = 'png'
      const payload = await this.callManagedImageApi(
        'generations',
        {
          model: imageModel.id,
          prompt: [
            String(options.systemPrompt || '').trim(),
            options.referenceImages?.length
              ? '参考图像已由上层工作流提供，请尽量保持与用户当前图像任务一致的结构与风格。'
              : '',
            String(options.userPrompt || '').trim()
          ]
            .filter(Boolean)
            .join('\n\n'),
          size: options.imageSize || '1024x1024',
          output_format: outputFormat
        },
        imageModel
      )
      const image = Array.isArray(payload.data) ? payload.data[0] : null
      const imageDataUrl =
        typeof image?.b64_json === 'string'
          ? `data:image/png;base64,${image.b64_json}`
          : await this.normalizeGeneratedImageToDataUrl(String(image?.data || image?.url || ''))

      return {
        imageDataUrl,
        text: '已生成新的图片结果。'
      }
    }

    const provider = getProviderByModel(imageModel)
    const ai = new AiProviderNew(imageModel, provider)
    const prompt = [
      String(options.systemPrompt || '').trim(),
      options.referenceImages?.length
        ? '参考图像已由上层工作流提供，请尽量保持与用户当前图像任务一致的结构与风格。'
        : '',
      String(options.userPrompt || '').trim()
    ]
      .filter(Boolean)
      .join('\n\n')

    const images = await ai.generateImage({
      model: imageModel.id,
      prompt,
      imageSize: options.imageSize || '1024x1024',
      batchSize: Math.max(1, options.batchSize || 1),
      signal: options.abortSignal
    })

    const imageDataUrl = await this.normalizeGeneratedImageToDataUrl(images[0] || '')
    return {
      imageDataUrl,
      text: '已生成新的图片结果。'
    }
  }

  private static async prepareOpenCodeConversation(conversationKey: string | undefined, messageCount: number) {
    if (!conversationKey) {
      return
    }

    const previousMessageCount = this.openCodeMessageCounts.get(conversationKey)
    if (typeof previousMessageCount === 'number' && messageCount < previousMessageCount) {
      await openCodeConversationBridge.reset(conversationKey)
    }

    this.openCodeMessageCounts.set(conversationKey, messageCount)
  }

  private static async resolveOpenCodeSessionTitle(input: {
    fallbackTitle?: string
    sessionId?: string
    workingDirectory?: string
  }) {
    const sessionId = input.sessionId?.trim()
    if (!sessionId) {
      return input.fallbackTitle
    }

    const session = await openCodeConversationBridge
      .getSession({ sessionId, workingDirectory: input.workingDirectory })
      .catch(() => null)
    const title = typeof session?.title === 'string' ? session.title.trim() : ''
    return title || input.fallbackTitle
  }

  private static async tryOpenCodeGenerate(input: {
    agent?: string
    abortSignal?: AbortSignal
    chatMode?: OpenCodeInteractionChatMode
    conversationKey?: string
    sessionId?: string
    enableWebSearch?: boolean
    messages: Array<{ role: 'user' | 'assistant' | 'system'; content: ChatMessageContent }>
    model: Model
    onChunk?: (chunk: Chunk) => void
    onOpenCodeChunk?: (chunk: OpenCodeConversationChunk) => void
    onOpenCodeEvent?: (event: OpenCodeConversationEvent) => void
    systemPrompt: string
    surface?: OpenCodeInteractionSurface
    sessionTitle?: string
    workingDirectory?: string
    memory?: OpenCodeMemoryConversationConfig
    allowLegacyFallback?: boolean
    mcpServers?: MCPServer[]
    projectId?: string
    moduleKey?: string
    surfaceSessionKey?: string
  }): Promise<AiGenerateResult> {
    if (!openCodeConversationBridge.canUse()) {
      throw new Error('OpenCode conversation API is unavailable in the current environment.')
    }

    const conversationKey = input.conversationKey?.trim() || undefined
    const sessionId = input.sessionId?.trim() || undefined
    const openCodeModelId = buildOpenCodeModelId(input.model.id, input.model.provider)
    const domainSurface = conversationKey?.startsWith('easyidea:module-chat:') ? 'module-chat' : input.surface
    const shouldUseSessionNaming =
      domainSurface === 'module-chat' || input.surface === 'assistant' || input.surface === 'research-claw'
    const sessionTitle =
      input.sessionTitle?.trim() ||
      [
        'EasyIdea',
        input.moduleKey?.trim() || 'assistant',
        input.projectId?.trim() || 'session',
        openCodeModelId || input.model.id
      ].join(' · ')
    const surfaceLabel =
      domainSurface === 'module-chat'
        ? ['EasyIdea module chat', input.moduleKey?.trim()].filter(Boolean).join(' / ')
        : domainSurface === 'research-claw'
          ? 'ResearchClaw mini window'
          : 'general assistant'

    try {
      await this.prepareOpenCodeConversation(conversationKey, input.messages.length)
      input.onChunk?.({ type: ChunkType.TEXT_START })

      const resolvedMcpServers = await this.resolveOpenCodeMcpServers({
        moduleKey: input.moduleKey,
        projectId: input.projectId,
        servers: input.mcpServers,
        sessionId,
        surface: domainSurface,
        surfaceSessionKey: input.surfaceSessionKey,
        workingDirectory: input.workingDirectory
      })
      const currentSessionTitle = await this.resolveOpenCodeSessionTitle({
        fallbackTitle: sessionId ? sessionTitle : '新会话',
        sessionId,
        workingDirectory: input.workingDirectory
      })
      const systemPromptWithLanguage =
        input.surface === 'assistant' || input.surface === 'research-claw'
          ? appendEasyIdeaUserLanguageInstruction(input.systemPrompt, i18n.resolvedLanguage || i18n.language)
          : input.systemPrompt
      const systemPromptWithNaming = shouldUseSessionNaming
        ? appendOpenCodeSessionNamingPrompt(systemPromptWithLanguage, {
            currentTitle: currentSessionTitle,
            hasExistingSession: Boolean(sessionId),
            sessionId,
            surface: domainSurface,
            surfaceLabel,
            surfaceSessionKey: input.surfaceSessionKey
          })
        : systemPromptWithLanguage
      const shouldRenameFirst =
        shouldUseSessionNaming && input.messages.length <= 1 && isGenericOpenCodeSessionTitle(currentSessionTitle)
      const systemPromptWithRenameFirst = shouldRenameFirst
        ? prependOpenCodeSessionRenameFirstPrompt(systemPromptWithNaming, {
            currentTitle: currentSessionTitle,
            reason:
              'The current EasyIdea OpenCode session is new or still uses a generic/internal title before this user turn.',
            sessionId,
            surface: domainSurface,
            surfaceLabel,
            surfaceSessionKey: input.surfaceSessionKey
          })
        : systemPromptWithNaming
      const systemPrompt = appendOpenCodeInteractionDirective(systemPromptWithRenameFirst, {
        chatMode: input.chatMode,
        surface: input.surface
      })
      const domainContext = await EasyIdeaAiService.buildDomainSessionContext({
        moduleKey: input.moduleKey,
        projectId: input.projectId,
        surface: domainSurface,
        surfaceSessionKey: input.surfaceSessionKey
      })
      const result = await openCodeConversationBridge.generate({
        agent: input.agent,
        abortSignal: input.abortSignal,
        conversationKey,
        domainContext,
        enableWebSearch: input.enableWebSearch,
        sessionId,
        mcpServers: resolvedMcpServers,
        messages: input.messages.filter(
          (message): message is { role: 'user' | 'assistant'; content: ChatMessageContent } => message.role !== 'system'
        ),
        modelId: openCodeModelId,
        memory: input.memory,
        onChunk: input.onOpenCodeChunk,
        onEvent: input.onOpenCodeEvent,
        onText: (text) => {
          input.onChunk?.({
            type: ChunkType.TEXT_DELTA,
            text
          })
        },
        sessionTitle,
        systemPrompt,
        workingDirectory: input.workingDirectory
      })

      input.onChunk?.({
        type: ChunkType.TEXT_COMPLETE,
        text: result.text
      })

      return {
        sessionId: result.sessionId,
        text: result.text
      }
    } catch (error) {
      if (
        error instanceof Error &&
        (error.name === 'AbortError' ||
          error.message.includes('aborted') ||
          error.message.includes('No output generated'))
      ) {
        throw error
      }

      throw error instanceof Error ? error : new Error(String(error))
    }
  }

  /** 这一轮在 EasyIdea 里的上下文（模块/作用域 + 本模块要隐藏的领域工具），随 prompt 交给主进程 */
  static async buildDomainSessionContext(input: {
    moduleKey?: string
    projectId?: string
    surface?: string
    surfaceSessionKey?: string
  }): Promise<EasyIdeaDomainSessionContext> {
    // 动态导入：领域工具清单依赖链很重，且避免与本文件形成循环依赖
    const { listHiddenDomainToolNamesForModule } = await import('@renderer/services/EasyIdeaDomainMcpRendererService')
    return {
      hiddenToolNames: listHiddenDomainToolNamesForModule(input.moduleKey),
      moduleKey: input.moduleKey?.trim() || undefined,
      projectId: input.projectId?.trim() || undefined,
      surface: input.surface?.trim() || undefined,
      surfaceSessionKey: input.surfaceSessionKey?.trim() || undefined
    }
  }

  static async resolveOpenCodeMcpServers(input: {
    moduleKey?: string
    projectId?: string
    servers?: MCPServer[]
    sessionId?: string
    surface?: OpenCodeInteractionSurface | 'module-chat'
    surfaceSessionKey?: string
    workingDirectory?: string
  }): Promise<OpenCodeConversationMcpServer[] | undefined> {
    const activeServers = (input.servers || []).filter((server) => !!server?.isActive)

    let apiServerStatus = await window.api.apiServer.getStatus().catch(() => null)
    if (!apiServerStatus?.running) {
      await window.api.apiServer.start().catch(() => undefined)
      apiServerStatus = await window.api.apiServer.getStatus().catch(() => null)
    }

    const host = apiServerStatus?.config?.host || '127.0.0.1'
    const port = apiServerStatus?.config?.port || 23333

    const apiKey = apiServerStatus?.config?.apiKey || ''
    // EasyIdea's own MCP servers sit behind the API server's auth. Their ids contain ':' and '/'
    // (builtin:@easyidea/memory), so they must be encoded to match /v1/mcps/:server_id/mcp.
    const localMcpHeaders: Record<string, string> = apiKey ? { 'x-api-key': apiKey } : {}
    const localMcpUrl = (id: string) => `http://${host}:${port}/v1/mcps/${encodeURIComponent(id)}/mcp`

    const mapped: OpenCodeConversationMcpServer[] = activeServers.flatMap((server): OpenCodeConversationMcpServer[] => {
      if (server.baseUrl) {
        return [
          {
            id: server.id,
            name: server.name,
            type: server.type,
            baseUrl: server.baseUrl,
            headers: server.headers,
            timeout: server.timeout
          }
        ]
      }

      if (server.command) {
        return [
          {
            id: server.id,
            name: server.name,
            type: server.type,
            command: server.command,
            args: server.args,
            env: server.env,
            timeout: server.timeout
          }
        ]
      }

      if (server.type === 'inMemory' && server.id) {
        return [
          {
            id: server.id,
            name: server.name,
            type: 'streamableHttp' as const,
            baseUrl: localMcpUrl(server.id),
            headers: { ...server.headers, ...localMcpHeaders },
            oauth: false,
            timeout: server.timeout
          }
        ]
      }

      return []
    })

    const domainHeaders: Record<string, string> = {}
    if (apiKey) {
      domainHeaders['x-api-key'] = apiKey
    }
    // 只放随项目/界面不变的信息：模块、会话等每轮变化的上下文改由 prompt 登记（见 buildDomainSessionContext），
    // 请求头一变 OpenCode 就会重载实例、重连 MCP，切模块或会话后第一条消息要多等十几二十秒
    if (input.projectId?.trim()) {
      domainHeaders['x-ei-project-id'] = input.projectId.trim()
    }
    if (input.surface?.trim()) {
      domainHeaders['x-ei-session-surface'] = input.surface.trim()
    }
    if (input.workingDirectory?.trim()) {
      domainHeaders[EASYIDEA_DOMAIN_WORKING_DIRECTORY_HEADER] = encodeURIComponent(input.workingDirectory.trim())
    }

    const ensureBuiltinServer = (id: string, name: string) => {
      if (mapped.some((server) => server.id === id)) {
        return
      }
      mapped.push({
        id,
        name,
        type: 'streamableHttp',
        baseUrl: localMcpUrl(id),
        headers: { ...localMcpHeaders },
        oauth: false
      })
    }

    ensureBuiltinServer('builtin:@easyidea/memory', '@easyidea/memory')
    ensureBuiltinServer('builtin:@easyidea/sequentialthinking', '@easyidea/sequentialthinking')
    ensureBuiltinServer('builtin:@easyidea/fetch', '@easyidea/fetch')
    ensureBuiltinServer('builtin:@easyidea/academic-search', '@easyidea/academic-search')
    ensureBuiltinServer('builtin:@easyidea/citation-qa', '@easyidea/citation-qa')
    ensureBuiltinServer('builtin:@easyidea/latex-installer', '@easyidea/latex-installer')

    mapped.push({
      id: EASYIDEA_DOMAIN_MCP_SERVER_ID,
      name: 'EasyIdea Domain',
      type: 'streamableHttp',
      baseUrl: `http://${host}:${port}/v1/easyidea-domain/mcp`,
      headers: domainHeaders,
      timeout: EASYIDEA_DOMAIN_MCP_CLIENT_TIMEOUT_SECONDS
    })

    return mapped.length > 0 ? mapped : undefined
  }

  /**
   * 执行AI生成（支持流式输出）
   */
  static async generate(options: StreamGenerateOptions): Promise<AiGenerateResult> {
    const {
      agent,
      systemPrompt,
      userPrompt,
      onChunk,
      onOpenCodeChunk,
      onOpenCodeEvent,
      stream = true,
      model: customModel,
      enableWebSearch = true,
      abortSignal,
      conversationKey,
      chatMode,
      sessionId,
      sessionTitle,
      workingDirectory,
      memory,
      projectId,
      moduleKey,
      surface,
      surfaceSessionKey,
      mcpServers
    } = options

    try {
      const model = this.resolveModel(customModel)
      const openCodeResult = await this.tryOpenCodeGenerate({
        agent,
        abortSignal,
        conversationKey,
        sessionId,
        sessionTitle,
        enableWebSearch,
        messages: [{ role: 'user', content: userPrompt }],
        model,
        memory,
        onChunk: stream ? onChunk : undefined,
        onOpenCodeChunk,
        onOpenCodeEvent,
        projectId,
        moduleKey,
        chatMode,
        surface,
        surfaceSessionKey,
        mcpServers,
        systemPrompt,
        workingDirectory
      })

      return openCodeResult
    } catch (error) {
      if (
        error instanceof Error &&
        (error.name === 'AbortError' ||
          error.message.includes('aborted') ||
          error.message.includes('No output generated'))
      ) {
        logger.debug('EasyIdea generation aborted by user')
        return { text: '' }
      }

      const normalizedError = error instanceof Error ? error : new Error(String(error))
      logger.error('EasyIdea AI generation failed', normalizedError)
      await showEasyIdeaNoValidModelConfiguredDialog(normalizedError)
      await showEasyIdeaTrialQuotaExceededDialog(normalizedError)
      return {
        text: '',
        error: normalizedError
      }
    }
  }

  /**
   * 多轮对话生成（支持完整对话历史）
   */
  static async generateWithHistory(options: ChatGenerateOptions): Promise<AiGenerateResult> {
    const {
      agent,
      systemPrompt,
      messages,
      onChunk,
      onOpenCodeChunk,
      onOpenCodeEvent,
      stream = true,
      model: customModel,
      enableWebSearch = true,
      abortSignal,
      conversationKey,
      chatMode,
      sessionId,
      sessionTitle,
      workingDirectory,
      memory,
      projectId,
      moduleKey,
      surface,
      surfaceSessionKey,
      mcpServers
    } = options

    try {
      const model = this.resolveModel(customModel)
      const openCodeResult = await this.tryOpenCodeGenerate({
        agent,
        abortSignal,
        conversationKey,
        sessionId,
        sessionTitle,
        enableWebSearch,
        messages,
        model,
        memory,
        onChunk: stream ? onChunk : undefined,
        onOpenCodeChunk,
        onOpenCodeEvent,
        projectId,
        moduleKey,
        chatMode,
        surface,
        surfaceSessionKey,
        mcpServers,
        systemPrompt,
        workingDirectory
      })

      return openCodeResult
    } catch (error) {
      if (
        error instanceof Error &&
        (error.name === 'AbortError' ||
          error.message.includes('aborted') ||
          error.message.includes('No output generated'))
      ) {
        logger.debug('EasyIdea generation aborted by user')
        return { text: '' }
      }

      const normalizedError = error instanceof Error ? error : new Error(String(error))
      logger.error('EasyIdea multi-turn generation failed', normalizedError)
      await showEasyIdeaNoValidModelConfiguredDialog(normalizedError)
      await showEasyIdeaTrialQuotaExceededDialog(normalizedError)
      return {
        text: '',
        error: normalizedError
      }
    }
  }

  /**
   * 生成思维导图操作（支持Tool Calling循环）
   * AI可以先调用查询工具获取更多信息，再输出最终actions
   */
  static async generateMindMapActionsWithTools(options: {
    systemPrompt: string
    userPrompt: string
    onProgress?: (progress: string) => void
    model?: Model
  }): Promise<string> {
    const { systemPrompt, userPrompt, onProgress, model } = options

    const currentYear = new Date().getFullYear()

    // 使用 Semantic Scholar API 搜索相关论文
    onProgress?.('正在检索学术文献...')
    let paperContext = ''
    try {
      const queryMatch = userPrompt.match(/「(.+?)」/)
      const searchQuery = queryMatch ? queryMatch[1] : userPrompt.substring(0, 100)
      const papers = await AcademicSearchService.search({
        query: searchQuery,
        yearFrom: currentYear - 2,
        yearTo: currentYear,
        limit: 8,
        sortByCitations: true
      })
      if (papers.length > 0) {
        paperContext = `\n\n以下是学术搜索引擎检索到的相关论文，请基于这些文献生成节点：\n${AcademicSearchService.formatPapersForPrompt(papers)}`
      }
    } catch (searchError) {
      logger.warn('Academic search failed, proceeding without papers', searchError as Error)
    }

    const finalUserPrompt = paperContext ? userPrompt + paperContext : userPrompt

    // Return a generate function that keeps the system prompt fixed
    // but allows changing user prompt across iterations
    const generateFn = async (iterationPrompt: string): Promise<string> => {
      onProgress?.('AI 正在生成...')
      const result = await this.generate({
        systemPrompt,
        userPrompt: iterationPrompt,
        stream: false,
        model,
        allowLegacyFallback: false
      })
      if (result.error) throw result.error
      return result.text
    }

    // First call uses the full user prompt with paper context
    const firstResult = await generateFn(finalUserPrompt)
    return firstResult
  }

  /**
   * Create a generate function bound to a system prompt for use with toolCallLoop
   * Supports streaming text callback for real-time display
   */
  static createGenerateFn(options: {
    systemPrompt: string
    model?: Model
    onProgress?: (progress: string) => void
    onStreamingText?: (text: string) => void
    conversationKey?: LazyString
    sessionId?: LazyString
    workingDirectory?: LazyString
    enableWebSearch?: boolean
    enableReasoning?: boolean
    projectId?: string
    moduleKey?: string
    mcpServers?: MCPServer[]
  }): (userPrompt: string) => Promise<string> {
    const {
      systemPrompt,
      model,
      onProgress,
      onStreamingText,
      conversationKey,
      sessionId,
      workingDirectory,
      enableWebSearch,
      enableReasoning,
      projectId,
      moduleKey,
      mcpServers
    } = options
    return async (userPrompt: string): Promise<string> => {
      onProgress?.('AI 正在生成...')
      let accumulated = ''
      const result = await this.generate({
        systemPrompt,
        userPrompt,
        stream: !!onStreamingText,
        model,
        enableWebSearch,
        enableReasoning,
        conversationKey: resolveLazyString(conversationKey),
        sessionId: resolveLazyString(sessionId),
        workingDirectory: resolveLazyString(workingDirectory),
        projectId,
        moduleKey,
        mcpServers,
        onChunk: onStreamingText
          ? (chunk) => {
              if (chunk.type === ChunkType.TEXT_DELTA && 'text' in chunk) {
                const text = (chunk as any).text || ''
                if (text) {
                  accumulated = text
                  onStreamingText(accumulated)
                }
              }
            }
          : undefined,
        allowLegacyFallback: false
      })
      if (result.error) throw result.error
      return result.text || accumulated
    }
  }

  /**
   * 创建支持多轮对话的生成函数，用于跨模块工具调用循环
   * 接受完整的 messages 数组而非单个 userPrompt
   */
  static createChatGenerateFn(options: {
    systemPrompt: string
    model?: Model
    onProgress?: (progress: string) => void
    onStreamingText?: (text: string) => void
    onOpenCodeChunk?: (chunk: OpenCodeConversationChunk) => void
    conversationKey?: LazyString
    sessionId?: LazyString
    workingDirectory?: LazyString
    enableWebSearch?: boolean
    enableReasoning?: boolean
    projectId?: string
    moduleKey?: string
    surface?: OpenCodeInteractionSurface
    surfaceSessionKey?: string
    mcpServers?: MCPServer[]
  }): (
    messages: Array<{ role: 'user' | 'assistant' | 'system'; content: ChatMessageContent }>,
    overrideStreamingText?: (text: string) => void,
    abortSignal?: AbortSignal,
    overrideOpenCodeChunk?: (chunk: OpenCodeConversationChunk) => void
  ) => Promise<string> {
    const {
      systemPrompt,
      model,
      onProgress,
      onStreamingText,
      onOpenCodeChunk,
      conversationKey,
      sessionId,
      workingDirectory,
      enableWebSearch,
      enableReasoning,
      projectId,
      moduleKey,
      surface,
      surfaceSessionKey,
      mcpServers
    } = options
    return async (
      messages: Array<{ role: 'user' | 'assistant' | 'system'; content: ChatMessageContent }>,
      overrideStreamingText?: (text: string) => void,
      abortSignal?: AbortSignal,
      overrideOpenCodeChunk?: (chunk: OpenCodeConversationChunk) => void
    ): Promise<string> => {
      onProgress?.('AI 正在生成...')
      const streamCb = overrideStreamingText || onStreamingText
      const openCodeChunkCb = overrideOpenCodeChunk || onOpenCodeChunk
      let accumulated = ''
      const result = await this.generateWithHistory({
        systemPrompt,
        messages,
        stream: !!streamCb,
        model,
        abortSignal,
        enableWebSearch,
        enableReasoning,
        conversationKey: resolveLazyString(conversationKey),
        sessionId: resolveLazyString(sessionId),
        workingDirectory: resolveLazyString(workingDirectory),
        projectId,
        moduleKey,
        surface,
        surfaceSessionKey,
        mcpServers,
        onChunk: streamCb
          ? (chunk) => {
              if (chunk.type === ChunkType.TEXT_DELTA && 'text' in chunk) {
                const text = (chunk as any).text || ''
                if (text) {
                  accumulated = text
                  streamCb(accumulated)
                }
              }
            }
          : undefined,
        onOpenCodeChunk: openCodeChunkCb,
        allowLegacyFallback: false
      })
      if (result.error) throw result.error
      return result.text || accumulated
    }
  }

  /**
   * 生成思维导图操作（action-based，用于一秒灵感）
   */
  static async generateMindMapActions(options: {
    systemPrompt: string
    userPrompt: string
    onProgress?: (progress: string) => void
    model?: Model
  }): Promise<string> {
    const { systemPrompt, userPrompt, onProgress, model } = options

    const currentYear = new Date().getFullYear()

    // 使用 Semantic Scholar API 搜索相关论文
    onProgress?.('正在检索学术文献...')
    let paperContext = ''
    try {
      const queryMatch = userPrompt.match(/「(.+?)」/)
      const searchQuery = queryMatch ? queryMatch[1] : userPrompt.substring(0, 100)
      const papers = await AcademicSearchService.search({
        query: searchQuery,
        yearFrom: currentYear - 2,
        yearTo: currentYear,
        limit: 8,
        sortByCitations: true
      })
      if (papers.length > 0) {
        paperContext = `\n\n以下是学术搜索引擎检索到的相关论文，请基于这些文献生成节点：\n${AcademicSearchService.formatPapersForPrompt(papers)}`
      }
    } catch (searchError) {
      logger.warn('Academic search failed, proceeding without papers', searchError as Error)
    }

    const finalUserPrompt = paperContext ? userPrompt + paperContext : userPrompt

    onProgress?.('AI 正在生成...')

    const result = await this.generate({
      systemPrompt,
      userPrompt: finalUserPrompt,
      stream: false,
      model,
      allowLegacyFallback: false
    })

    if (result.error) {
      throw result.error
    }

    onProgress?.('正在解析结果...')
    return result.text
  }

  /**
   * 生成思维导图子节点（旧接口，保留兼容）
   */
  static async generateMindMapNodes(options: {
    nodeLabel: string
    nodeDescription?: string
    contextPath: string
    mode: 'expand' | 'brainstorm' | 'decompose' | 'explore'
    count: number
    additionalContext?: string
    onProgress?: (progress: string) => void
    model?: Model
  }): Promise<Array<{ label: string; description: string; improvements?: string[]; references?: string[] }>> {
    const { nodeLabel, nodeDescription, contextPath, mode, count, additionalContext, onProgress, model } = options

    const currentYear = new Date().getFullYear()

    const systemPrompt = `你是一个专业的科研思维导图助手，帮助研究者探索和组织研究方向。

当前日期: ${new Date().toISOString().split('T')[0]}

你的任务是生成高质量的思维导图节点，每个节点必须：
1. **具体明确** - 不要泛泛而谈，给出具体的方法、技术或概念名称
2. **有深度** - 包含方法论、实现细节或关键技术点
3. **有前沿依据** - 必须引用 ${currentYear - 1}-${currentYear} 年的最新研究工作
4. **提出改进方向** - 针对每个方向，指出当前研究的不足和可改进之处

输出格式要求（严格JSON数组）：
[
  {
    "label": "节点标题（15字以内）",
    "description": "详细描述（50-100字），包含核心概念和关键方法",
    "improvements": ["改进方向1", "改进方向2"],
    "references": ["论文引用（如有），格式: 作者, 标题, 期刊/会议, 年份"]
  }
]

重要：只输出JSON，不要其他文字。`

    let userPrompt = `当前节点路径: ${contextPath}\n\n`

    switch (mode) {
      case 'expand':
        userPrompt += `请围绕「${nodeLabel}」${nodeDescription ? `（${nodeDescription}）` : ''}生成${count}个研究子方向。`
        break
      case 'brainstorm':
        userPrompt += `请对「${nodeLabel}」进行创新性头脑风暴，提出${count}个新颖的研究角度。`
        break
      case 'decompose':
        userPrompt += `请将「${nodeLabel}」分解为${count}个关键技术组件或实现步骤。`
        break
      case 'explore':
        userPrompt += `请为「${nodeLabel}」探索${count}个待解决的研究问题。`
        break
    }

    if (additionalContext) {
      userPrompt += `\n\n用户补充信息: ${additionalContext}`
    }

    onProgress?.('正在检索学术文献...')

    // 使用 Semantic Scholar API 搜索相关论文，为 AI 提供真实文献参考
    let paperContext = ''
    try {
      const papers = await AcademicSearchService.search({
        query: nodeLabel + (nodeDescription ? ' ' + nodeDescription : ''),
        yearFrom: currentYear - 2,
        yearTo: currentYear,
        limit: 8,
        sortByCitations: true
      })
      if (papers.length > 0) {
        paperContext = `\n\n以下是通过学术搜索引擎检索到的相关论文，请基于这些真实文献来生成节点，并在references字段中引用：\n${AcademicSearchService.formatPapersForPrompt(papers)}`
      }
    } catch (searchError) {
      logger.warn('Academic search failed, proceeding without papers', searchError as Error)
    }

    if (paperContext) {
      userPrompt += paperContext
    }

    onProgress?.('AI 正在生成...')

    const result = await this.generate({
      systemPrompt,
      userPrompt,
      stream: false,
      model,
      allowLegacyFallback: false
    })

    if (result.error) {
      throw result.error
    }

    onProgress?.('正在解析结果...')

    // 解析JSON结果
    try {
      // 尝试从响应中提取JSON数组
      const jsonMatch = result.text.match(/\[\s*\{[\s\S]*\}\s*\]/)
      if (jsonMatch) {
        return JSON.parse(jsonMatch[0])
      }
      // 如果没有匹配到JSON数组，尝试直接解析
      return JSON.parse(result.text)
    } catch (parseError) {
      logger.error('Failed to parse mind map nodes JSON', parseError as Error, { responseText: result.text })
      // 返回一个默认节点
      return [
        {
          label: `${nodeLabel}相关方向`,
          description: 'AI生成解析失败，请重试',
          improvements: []
        }
      ]
    }
  }

  /**
   * 生成演讲稿（用于一秒Report）
   */
  static async generateSpeakerNotes(options: {
    slideContent: string
    slideIndex: number
    slideTitle: string
    context?: string
  }): Promise<string> {
    const { slideContent, slideIndex, slideTitle, context } = options

    const systemPrompt = `你是学术演讲稿助手。根据PPT内容生成精炼演讲稿。

要求：
1. 精炼扼要，直击要点，不啰嗦
2. 口语化表达，自然流畅
3. 根据页面类型调整字数：标题页/致谢页约30字，内容页约80-150字`

    const userPrompt = `第${slideIndex + 1}页「${slideTitle}」:\n${slideContent}\n${context ? `背景：${context}` : ''}`

    const result = await this.generate({
      systemPrompt,
      userPrompt,
      stream: false,
      allowLegacyFallback: false
    })

    if (result.error) {
      throw result.error
    }

    return result.text
  }

  /**
   * AI辅助编码问答（用于一秒编程）
   */
  static async codeAssistant(options: {
    question: string
    codeContext?: string
    fileName?: string
    language?: string
    onChunk?: (chunk: Chunk) => void
  }): Promise<AiGenerateResult> {
    const { question, codeContext, fileName, language, onChunk } = options

    const systemPrompt = `你是一个专业的编程助手。你的任务是帮助用户解决编程问题、解释代码、提供代码建议。

要求：
1. 回答要准确、简洁
2. 如果提供代码示例，确保代码正确且有注释
3. 解释技术概念时使用清晰的语言
4. 如果发现代码有bug，指出并提供修复建议`

    let userPrompt = question

    if (codeContext) {
      userPrompt = `${fileName ? `文件: ${fileName}` : ''}${language ? ` (${language})` : ''}

代码上下文：
\`\`\`${language || ''}
${codeContext}
\`\`\`

问题：${question}`
    }

    return await this.generate({
      systemPrompt,
      userPrompt,
      stream: true,
      onChunk,
      allowLegacyFallback: false
    })
  }

  /**
   * 生成论文摘要（用于一秒Writing）
   */
  static async generateAbstract(options: { paperContent: string; maxLength?: number }): Promise<string> {
    const { paperContent, maxLength = 300 } = options

    const systemPrompt = `你是一个专业的学术论文摘要撰写助手。根据提供的论文内容，生成一个结构化的学术摘要。

要求：
1. 包含研究背景、目的、方法、结果和结论
2. 语言学术化、简洁明了
3. 控制在${maxLength}字以内
4. 突出论文的主要贡献和创新点`

    const userPrompt = `请为以下论文内容生成摘要：

${paperContent.substring(0, 10000)}` // 限制输入长度

    const result = await this.generate({
      systemPrompt,
      userPrompt,
      stream: false,
      allowLegacyFallback: false
    })

    if (result.error) {
      throw result.error
    }

    return result.text
  }

  /**
   * 润色/改写文本
   */
  static async polishText(options: {
    text: string
    style?: 'academic' | 'casual' | 'formal'
    language?: 'zh' | 'en'
  }): Promise<string> {
    const { text, style = 'academic', language = 'zh' } = options

    const styleMap = {
      academic: '学术化、严谨',
      casual: '通俗易懂、口语化',
      formal: '正式、书面化'
    }

    const langMap = {
      zh: '中文',
      en: '英文'
    }

    const systemPrompt = `你是一个专业的文本润色助手。请按照以下要求润色文本：
1. 风格：${styleMap[style]}
2. 输出语言：${langMap[language]}
3. 保持原文的核心意思不变
4. 改善表达的流畅性和准确性
5. 只输出润色后的文本，不要其他说明`

    const result = await this.generate({
      systemPrompt,
      userPrompt: text,
      stream: false,
      allowLegacyFallback: false
    })

    if (result.error) {
      throw result.error
    }

    return result.text
  }
}

export default EasyIdeaAiService
