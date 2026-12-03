import * as Lark from '@larksuiteoapi/node-sdk'
import { loggerService } from '@logger'
import { apiServerService } from '@main/services/ApiServerService'
import { configManager } from '@main/services/ConfigManager'
import { openClawService } from '@main/services/OpenClawService'
import { reduxService } from '@main/services/ReduxService'
import { researchClawRemoteCommandService } from '@main/services/ResearchClawRemoteCommandService'
import type {
  ResearchClawChannelConfigPayload,
  ResearchClawChannelDisplayConfig,
  ResearchClawChannelKey,
  ResearchClawConnectionStatus,
  ResearchClawDingTalkIntegrationMode
} from '@shared/researchClaw'
import { DEFAULT_RESEARCH_CLAW_DINGTALK_INTEGRATION_MODE } from '@shared/researchClaw'
import type { DWClientDownStream } from 'dingtalk-stream-sdk-nodejs'
import { DWClient, EventAck } from 'dingtalk-stream-sdk-nodejs'

const logger = loggerService.withContext('ResearchClawChannelService')

const CONFIG_KEY_PREFIX = 'researchClaw.channels'
const DINGTALK_ROBOT_TOPIC = '/v1.0/im/bot/messages/get'
const REMOTE_PUSH_INTERVAL_MS = 2000
const ACTIVE_CONVERSATION_TTL_MS = 24 * 60 * 60 * 1000
const CONNECTION_TEST_TIMEOUT_MS = 12000
const CHANNEL_MESSAGE_SEND_TIMEOUT_MS = 10000
const REMOTE_EXECUTION_DEFER_GRACE_MS = 250
const REMOTE_EXECUTION_RESULT_TIMEOUT_MS = 6 * 60 * 60 * 1000
const INBOUND_EVENT_ID_DEDUP_WINDOW_MS = 10 * 60 * 1000
const INBOUND_EVENT_FALLBACK_DEDUP_WINDOW_MS = 30 * 1000

interface StoredResearchClawChannelConfig {
  enabled: boolean
  bound: boolean
  connectionStatus: ResearchClawConnectionStatus
  lastError: string | null
  lastSyncTime: string | null
  appId?: string
  appSecret?: string
  encryptKey?: string
  verificationToken?: string
  clientId?: string
  clientSecret?: string
  robotCode?: string
  dingtalkIntegrationMode?: ResearchClawDingTalkIntegrationMode
}

interface ValidationResult {
  valid: boolean
  errors: string[]
  warnings: string[]
}

type FeishuWsClient = {
  pullConnectConfig: () => Promise<boolean>
  connect: () => Promise<boolean>
  communicate: () => void
  close: (params?: { force?: boolean }) => void
  start?: (params: { eventDispatcher: unknown }) => Promise<void>
  eventDispatcher?: unknown
}

interface ActiveConversation {
  id: string
  senderName?: string
  sessionWebhook?: string
  feishuOpenId?: string
  updatedAt: number
  pendingResultSince?: number
  pendingResultBaselineSignature?: string | null
  pendingResultBaselineAssistantMessage?: string | null
  pendingResultBaselineAssistantMessageId?: string | null
}

interface AssistantMessageSnapshot {
  id: string | null
  content: string | null
  createdAt: string | null
}

interface ChannelRuntimeHandle {
  status: ResearchClawConnectionStatus
  stop: () => Promise<void> | void
  sendText: (text: string, conversation: ActiveConversation) => Promise<void>
  activeConversations?: Map<string, ActiveConversation>
  lastObservedSignature?: string
  lastObservedSignatures?: Map<string, string>
}

interface InboundEventLease {
  key: string
  dedupWindowMs: number
}

interface RecentInboundEventRecord {
  observedAt: number
  dedupWindowMs: number
}

interface IncomingTextHandlingResult {
  immediateReply: string | null
  deferredReply?: Promise<string | null>
}

class ResearchClawChannelService {
  private readonly runtimes = new Map<ResearchClawChannelKey, ChannelRuntimeHandle>()
  private readonly pendingInboundEvents = new Map<string, number>()
  private readonly recentInboundEvents = new Map<string, RecentInboundEventRecord>()

  private bootstrapPromise: Promise<void> | null = null

  private readonly pushTimer: NodeJS.Timeout

  constructor() {
    this.pushTimer = setInterval(() => {
      void this.flushRemoteUpdates()
    }, REMOTE_PUSH_INTERVAL_MS)

    queueMicrotask(() => {
      void this.ensureBootstrapped().catch((error) => {
        logger.warn('Failed to bootstrap persisted ResearchClaw channels on startup', error as Error)
      })
    })
  }

  public dispose() {
    clearInterval(this.pushTimer)
  }

  public async getChannelConfig(
    _: Electron.IpcMainInvokeEvent,
    channel: ResearchClawChannelKey
  ): Promise<ResearchClawChannelDisplayConfig> {
    await this.ensureBootstrapped()
    return this.toDisplayConfig(this.readStoredConfig(channel))
  }

  public async saveChannelConfig(
    _: Electron.IpcMainInvokeEvent,
    channel: ResearchClawChannelKey,
    payload: ResearchClawChannelConfigPayload
  ): Promise<ValidationResult> {
    await this.ensureBootstrapped()

    const nextConfig = this.mergeConfig(channel, payload)
    if (!nextConfig.enabled) {
      this.writeStoredConfig(channel, nextConfig)
      await this.stopChannel(channel)
      this.updateStoredStatus(channel, {
        connectionStatus: 'disconnected',
        lastError: null,
        lastSyncTime: new Date().toISOString()
      })
      return { valid: true, errors: [], warnings: ['远控通道已关闭。'] }
    }

    const validation = this.validateChannelPayload(channel, nextConfig)
    if (!validation.valid) {
      return validation
    }

    this.writeStoredConfig(channel, nextConfig)

    const warnings = [...validation.warnings]
    try {
      await this.startChannel(channel)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { valid: false, errors: [message], warnings }
    }

    return { valid: true, errors: [], warnings }
  }

  public async validateChannelConfig(
    _: Electron.IpcMainInvokeEvent,
    channel: ResearchClawChannelKey,
    payload?: ResearchClawChannelConfigPayload
  ): Promise<ValidationResult> {
    await this.ensureBootstrapped()
    const mergedConfig = this.mergeConfig(channel, payload)
    return this.validateChannelPayload(channel, mergedConfig)
  }

  public async testChannelConfig(
    _: Electron.IpcMainInvokeEvent,
    channel: ResearchClawChannelKey,
    payload?: ResearchClawChannelConfigPayload
  ): Promise<ValidationResult> {
    await this.ensureBootstrapped()
    const mergedConfig = this.mergeConfig(channel, payload)
    const validation = this.validateChannelPayload(channel, mergedConfig)
    if (!validation.valid) {
      return validation
    }

    try {
      await this.runConnectionTest(channel, mergedConfig)
      this.updateStoredStatus(channel, {
        connectionStatus: this.readStoredConfig(channel).enabled ? 'connected' : 'disconnected',
        lastError: null,
        lastSyncTime: new Date().toISOString()
      })

      return {
        valid: true,
        errors: [],
        warnings: ['连接测试成功。若已启用通道，后续消息会直接进入科研Claw。']
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.updateStoredStatus(channel, { connectionStatus: 'error', lastError: message })
      return {
        valid: false,
        errors: [message],
        warnings: []
      }
    }
  }

  public async sendRemoteConversationText(
    channel: ResearchClawChannelKey,
    conversationId: string,
    text: string
  ): Promise<void> {
    const runtime = this.runtimes.get(channel)
    if (!runtime || runtime.status !== 'connected') {
      throw new Error(`${channel} remote channel is not connected.`)
    }

    const conversation = runtime.activeConversations?.get(conversationId)
    if (!conversation) {
      throw new Error(`Remote conversation not found: ${channel}:${conversationId}`)
    }

    const normalized = this.normalizeDeferredRemoteReply(channel, text)
    if (!normalized) {
      throw new Error('Remote message content is empty.')
    }

    conversation.updatedAt = Date.now()
    await runtime.sendText(normalized, conversation)
  }

  private appendDebugLog(channel: ResearchClawChannelKey, message: string, details?: unknown) {
    const line = '[ResearchClaw:' + channel + '] ' + message
    logger.info(line)
    if (details !== undefined) {
      logger.info('[ResearchClaw:' + channel + '] details', details as Record<string, unknown>)
    }
  }

  private async ensureBootstrapped() {
    if (!this.bootstrapPromise) {
      this.bootstrapPromise = this.bootstrapEnabledChannels()
    }

    await this.bootstrapPromise
  }

  private async bootstrapEnabledChannels() {
    for (const channel of ['feishu', 'dingtalk'] as const) {
      const config = this.readStoredConfig(channel)
      if (!config.enabled || !config.bound) {
        continue
      }

      try {
        await this.startChannel(channel)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        logger.warn(`Failed to bootstrap ${channel} remote channel`, { message })
        this.updateStoredStatus(channel, { connectionStatus: 'error', lastError: message })
      }
    }
  }

  private async startChannel(channel: ResearchClawChannelKey) {
    const config = this.readStoredConfig(channel)
    const validation = this.validateChannelPayload(channel, config)
    if (!validation.valid) {
      const message = validation.errors[0] || `${channel} configuration is invalid.`
      this.updateStoredStatus(channel, { connectionStatus: 'error', lastError: message })
      throw new Error(message)
    }

    await this.stopChannel(channel)
    this.updateStoredStatus(channel, { connectionStatus: 'connecting', lastError: null })

    const runtime = await this.createRuntimeForConfig(channel, config)
    runtime.lastObservedSignature = await this.buildStateSignature().catch(() => undefined)
    runtime.activeConversations = runtime.activeConversations || new Map()
    runtime.lastObservedSignatures = runtime.lastObservedSignatures || new Map()
    this.runtimes.set(channel, runtime)

    this.updateStoredStatus(channel, {
      connectionStatus: 'connected',
      lastError: null,
      lastSyncTime: new Date().toISOString()
    })
  }

  private async stopChannel(channel: ResearchClawChannelKey) {
    const runtime = this.runtimes.get(channel)
    if (!runtime) {
      return
    }

    try {
      await runtime.stop()
    } catch (error) {
      logger.warn(`Failed to stop ${channel} remote runtime`, error as Error)
    } finally {
      this.runtimes.delete(channel)
    }
  }

  private async createRuntimeForConfig(
    channel: ResearchClawChannelKey,
    config: StoredResearchClawChannelConfig
  ): Promise<ChannelRuntimeHandle> {
    if (channel === 'feishu') {
      return this.startFeishuChannel(config)
    }

    return this.getDingTalkIntegrationMode(config) === 'openclaw_ai_employee'
      ? this.startDingTalkOpenClawChannel(config)
      : this.startDingTalkChannel(config)
  }

  private maskWebhook(value?: string) {
    if (!value) {
      return undefined
    }

    return value.length > 18 ? value.slice(0, 10) + '***' + value.slice(-6) : '***'
  }

  private async sendFeishuTextMessage(
    client: InstanceType<typeof Lark.Client>,
    receiveId: string,
    text: string,
    receiveIdType: 'chat_id' | 'open_id' = 'chat_id'
  ) {
    this.appendDebugLog('feishu', '发送飞书消息', {
      receiveId,
      receiveIdType,
      textPreview: text.slice(0, 200)
    })
    const response = await this.withTimeout(
      client.im.v1.message.create({
        params: { receive_id_type: receiveIdType },
        data: {
          receive_id: receiveId,
          msg_type: 'text',
          content: JSON.stringify({ text })
        }
      }),
      CHANNEL_MESSAGE_SEND_TIMEOUT_MS,
      '飞书消息发送超时，请检查当前网络、应用权限或机器人能力配置。'
    )
    this.appendDebugLog('feishu', '飞书消息发送完成', {
      receiveId,
      receiveIdType,
      response
    })

    if (response && typeof (response as any).code === 'number' && (response as any).code !== 0) {
      const message = (response as any).msg || (response as any).message || 'unknown error'
      throw new Error('飞书消息发送失败：code ' + (response as any).code + ' - ' + message)
    }
  }

  private async sendFeishuConversationText(
    client: InstanceType<typeof Lark.Client>,
    conversation: ActiveConversation,
    text: string
  ) {
    const primaryReceiveIdType: 'chat_id' | 'open_id' =
      conversation.id === conversation.feishuOpenId ? 'open_id' : 'chat_id'

    try {
      await this.sendFeishuTextMessage(client, conversation.id, text, primaryReceiveIdType)
      return
    } catch (error) {
      if (
        primaryReceiveIdType === 'chat_id' &&
        conversation.feishuOpenId &&
        conversation.feishuOpenId !== conversation.id
      ) {
        const message = error instanceof Error ? error.message : String(error)
        this.appendDebugLog('feishu', 'chat_id 回复失败，回退 open_id 发送', {
          conversationId: conversation.id,
          feishuOpenId: conversation.feishuOpenId,
          error: message
        })
        await this.sendFeishuTextMessage(client, conversation.feishuOpenId, text, 'open_id')
        return
      }

      throw error
    }
  }

  private async sendDingTalkTextMessage(sessionWebhook: string, text: string) {
    this.appendDebugLog('dingtalk', '发送钉钉消息', {
      sessionWebhook: this.maskWebhook(sessionWebhook),
      textPreview: text.slice(0, 200)
    })
    const response = await this.withTimeout(
      fetch(sessionWebhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          msgtype: 'text',
          text: { content: text }
        })
      }),
      CHANNEL_MESSAGE_SEND_TIMEOUT_MS,
      '钉钉消息发送超时，请检查当前网络或 sessionWebhook 是否仍然有效。'
    )
    const responseBody = typeof response.text === 'function' ? await response.text().catch(() => '') : ''
    const parsedBody = responseBody ? this.safeJsonParse<any>(responseBody) : null
    this.appendDebugLog('dingtalk', '钉钉消息发送响应', {
      status: response.status,
      ok: response.ok,
      body: responseBody.slice(0, 500)
    })

    if (!response.ok) {
      throw new Error('钉钉消息发送失败：HTTP ' + response.status + (responseBody ? ' - ' + responseBody : ''))
    }

    if (parsedBody && typeof parsedBody.errcode === 'number' && parsedBody.errcode !== 0) {
      throw new Error(
        `钉钉消息发送失败：errcode ${parsedBody.errcode}${parsedBody.errmsg ? ` - ${parsedBody.errmsg}` : ''}`
      )
    }
  }

  private trimRemotePushText(text: string, limit = 3500) {
    const normalized = text.trim()
    if (normalized.length <= limit) {
      return normalized
    }
    return `${normalized.slice(0, limit)}\n\n（内容较长，已截断，请回到 EasyIdea 查看完整结果。）`
  }
  private normalizeDeferredRemoteReply(channel: ResearchClawChannelKey, reply: string) {
    const normalized = reply.trim()
    if (!normalized) {
      return null
    }

    if (channel === 'dingtalk') {
      return this.trimRemotePushText(normalized)
    }

    return normalized
  }

  private async startFeishuChannel(config: StoredResearchClawChannelConfig): Promise<ChannelRuntimeHandle> {
    const baseConfig = {
      appId: config.appId!,
      appSecret: config.appSecret!
    }

    const client = new Lark.Client(baseConfig)
    await this.assertFeishuAppCredentials(client, config)

    const wsClient = this.createFeishuWsClient(baseConfig)
    const eventDispatcher = this.createFeishuEventDispatcher(config, {
      'im.message.receive_v1': async (data: any) => {
        await this.handleFeishuIncomingMessage(client, data)
      }
    })

    await this.openFeishuWsClient(wsClient, eventDispatcher)

    return {
      status: 'connected',
      stop: () => wsClient.close({ force: true }),
      sendText: async (text, conversation) => {
        await this.sendFeishuConversationText(client, conversation, text)
      }
    }
  }

  private async startDingTalkChannel(config: StoredResearchClawChannelConfig): Promise<ChannelRuntimeHandle> {
    const client = new DWClient({
      clientId: config.clientId!,
      clientSecret: config.clientSecret!,
      keepAlive: true
    })

    client.registerCallbackListener(DINGTALK_ROBOT_TOPIC, (message: DWClientDownStream) => {
      try {
        client.send(message.headers.messageId, { status: EventAck.SUCCESS })
        this.appendDebugLog('dingtalk', '已确认钉钉回调 ACK', {
          messageId: message.headers.messageId,
          topic: message.headers.topic
        })
      } catch (error) {
        const ackError = error instanceof Error ? error.message : String(error)
        this.appendDebugLog('dingtalk', '确认钉钉回调 ACK 失败', {
          messageId: message.headers?.messageId,
          error: ackError
        })
        logger.warn('Failed to ack DingTalk callback', {
          messageId: message.headers?.messageId,
          error: ackError
        })
      }

      void this.handleDingTalkIncomingMessage(config, message)
    })

    await client.connect()

    return {
      status: 'connected',
      stop: () => client.disconnect(),
      sendText: async (text, conversation) => {
        if (!conversation.sessionWebhook) {
          throw new Error('当前钉钉会话没有可用的 sessionWebhook，无法主动回推。')
        }

        await this.sendDingTalkTextMessage(conversation.sessionWebhook, text)
      }
    }
  }

  private async startDingTalkOpenClawChannel(_config: StoredResearchClawChannelConfig): Promise<ChannelRuntimeHandle> {
    await this.ensureOpenClawAiEmployeeReady()

    return {
      status: 'connected',
      stop: async () => {
        await this.restoreOpenClawAiEmployeeConfig()
      },
      sendText: async (text, conversation) => {
        if (!conversation.sessionWebhook) {
          throw new Error('当前钉钉会话没有可用的 sessionWebhook，无法主动回推。')
        }

        await this.sendDingTalkTextMessage(conversation.sessionWebhook, text)
      }
    }
  }

  private async ensureOpenClawAiEmployeeReady() {
    const installed = await openClawService.checkInstalled()
    if (!installed.installed) {
      throw new Error('请先安装 OpenClaw，再使用 OpenClaw AI 员工兼容模式。')
    }

    await apiServerService.start()

    const bridgeResult = await openClawService.configureResearchClawBridge()
    if (!bridgeResult.success) {
      throw new Error(`OpenClaw 科研Claw 桥接配置失败：${bridgeResult.message}`)
    }

    const gatewayStatus = openClawService.getStatus()
    if (gatewayStatus.status === 'running') {
      const stopResult = await openClawService.stopGateway()
      if (!stopResult.success) {
        throw new Error(`OpenClaw 网关重启失败：${stopResult.message}`)
      }
    }

    const startResult = await openClawService.startGateway(gatewayStatus.port)
    if (!startResult.success) {
      throw new Error(`OpenClaw 网关启动失败：${startResult.message}`)
    }
  }

  private async restoreOpenClawAiEmployeeConfig() {
    const restoreResult = await openClawService.restoreResearchClawBridgeConfig()
    if (!restoreResult.success) {
      throw new Error(`恢复 OpenClaw 原始模型配置失败：${restoreResult.message}`)
    }

    const gatewayStatus = openClawService.getStatus()
    if (gatewayStatus.status !== 'running') {
      return
    }

    const stopResult = await openClawService.stopGateway()
    if (!stopResult.success) {
      throw new Error(`重启 OpenClaw 网关失败：${stopResult.message}`)
    }

    const startResult = await openClawService.startGateway(gatewayStatus.port)
    if (!startResult.success) {
      throw new Error(`重启 OpenClaw 网关失败：${startResult.message}`)
    }
  }

  private getDingTalkIntegrationMode(
    config: Pick<StoredResearchClawChannelConfig, 'dingtalkIntegrationMode'>
  ): ResearchClawDingTalkIntegrationMode {
    return config.dingtalkIntegrationMode || DEFAULT_RESEARCH_CLAW_DINGTALK_INTEGRATION_MODE
  }

  private async handleFeishuIncomingMessage(client: InstanceType<typeof Lark.Client>, data: any) {
    const payload = data?.event || data
    const messageType = payload?.message?.message_type || payload?.message_type
    this.appendDebugLog('feishu', '收到飞书回调', {
      eventId: payload?.header?.event_id || payload?.event_id || payload?.message?.message_id,
      chatId: payload?.message?.chat_id || payload?.chat_id,
      senderType: payload?.sender?.sender_type,
      messageType,
      rawType: typeof (payload?.message?.content || payload?.content)
    })
    const senderType = payload?.sender?.sender_type
    if (typeof senderType === 'string' && senderType !== 'user') {
      return
    }

    if (typeof messageType === 'string' && messageType !== 'text') {
      this.appendDebugLog('feishu', '忽略非文本飞书消息', { messageType })
      return
    }

    const rawContent = payload?.message?.content || payload?.content
    const content = typeof rawContent === 'string' ? this.safeJsonParse<Record<string, any>>(rawContent) : rawContent
    const textCandidates = [
      typeof content?.text_without_at_bot === 'string' ? content.text_without_at_bot.trim() : '',
      typeof content?.text === 'string' ? content.text.trim() : '',
      typeof rawContent === 'string' && !rawContent.trim().startsWith('{') ? rawContent.trim() : ''
    ]
    const text = textCandidates.find((item) => item.length > 0) || ''

    const senderOpenId = payload?.sender?.sender_id?.open_id
    const chatId = payload?.message?.chat_id || payload?.chat_id
    const conversationId =
      chatId || senderOpenId || payload?.sender?.sender_id?.user_id || payload?.sender?.sender_id?.union_id || null
    if (!conversationId || !text) {
      return
    }

    const senderName =
      senderOpenId || payload?.sender?.sender_id?.user_id || payload?.sender?.sender_id?.union_id || '飞书用户'
    const inboundEventLease = this.createFeishuInboundEventLease(payload, conversationId, senderName, text)
    if (!this.acquireInboundEventLease(inboundEventLease)) {
      logger.info('Skipped duplicate Feishu inbound event', { conversationId, senderName })
      return
    }

    const conversation: ActiveConversation = {
      id: conversationId,
      senderName,
      feishuOpenId: senderOpenId,
      updatedAt: Date.now()
    }

    let processed = false
    try {
      const result = await this.beginIncomingTextExecution('feishu', text, conversation)
      if (result.immediateReply) {
        await this.sendFeishuConversationText(client, conversation, result.immediateReply)
      }
      if (result.deferredReply) {
        void result.deferredReply
          .then(async (reply) => {
            if (!reply) {
              return
            }
            const finalReply = this.normalizeDeferredRemoteReply('feishu', reply)
            if (!finalReply) {
              return
            }
            this.appendDebugLog('feishu', '收到科研Claw真实结果回传', {
              conversationId: conversation.id,
              textPreview: finalReply.slice(0, 200)
            })
            await this.sendFeishuConversationText(client, conversation, finalReply)
            this.clearConversationAwaitingRemoteResult('feishu', conversation.id)
          })
          .catch((error) => {
            const message = error instanceof Error ? error.message : String(error)
            this.appendDebugLog('feishu', '发送飞书最终回复失败', { error: message })
            this.updateStoredStatus('feishu', { lastError: message })
            logger.error('Failed to send Feishu deferred reply', error as Error)
          })
      }
      processed = true
    } catch (error) {
      this.appendDebugLog('feishu', '处理飞书消息失败', {
        error: error instanceof Error ? error.message : String(error)
      })
      logger.error('Failed to process Feishu remote message', error as Error)
    } finally {
      this.releaseInboundEventLease(inboundEventLease, processed)
    }
  }

  private async handleDingTalkIncomingMessage(config: StoredResearchClawChannelConfig, message: DWClientDownStream) {
    const payload = this.safeJsonParse<any>(message.data)
    this.appendDebugLog('dingtalk', '收到钉钉回调', {
      messageId: message.headers?.messageId || message.headers?.eventId,
      conversationId: payload?.conversationId,
      senderNick: payload?.senderNick || payload?.senderStaffId,
      rawType: typeof message.data
    })
    const text = payload?.text?.content?.trim()
    if (!text) {
      return
    }

    if (config.robotCode && payload?.robotCode && config.robotCode !== payload.robotCode) {
      return
    }

    const conversationId = payload?.conversationId || message.headers?.messageId || 'dingtalk-conversation'
    const senderName = payload?.senderNick || payload?.senderStaffId || '钉钉用户'
    const inboundEventLease = this.createDingTalkInboundEventLease(message, payload, conversationId, senderName, text)
    if (!this.acquireInboundEventLease(inboundEventLease)) {
      logger.info('Skipped duplicate DingTalk inbound event', { conversationId, senderName })
      return
    }

    const conversation: ActiveConversation = {
      id: conversationId,
      senderName,
      sessionWebhook: payload?.sessionWebhook,
      updatedAt: Date.now()
    }

    let processed = false
    try {
      const result = await this.beginIncomingTextExecution('dingtalk', text, conversation)
      processed = true
      if (result.immediateReply && payload?.sessionWebhook) {
        void this.sendDingTalkTextMessage(payload.sessionWebhook, result.immediateReply).catch((error) => {
          const message = error instanceof Error ? error.message : String(error)
          this.appendDebugLog('dingtalk', '发送钉钉即时回复失败', { error: message })
          this.updateStoredStatus('dingtalk', { lastError: message })
          logger.error('Failed to send DingTalk immediate reply', error as Error)
        })
      }
      if (result.deferredReply && payload?.sessionWebhook) {
        void result.deferredReply
          .then(async (reply) => {
            if (!reply) {
              return
            }
            const finalReply = this.normalizeDeferredRemoteReply('dingtalk', reply)
            if (!finalReply) {
              return
            }
            this.appendDebugLog('dingtalk', '收到科研Claw真实结果回传', {
              conversationId: conversation.id,
              textPreview: finalReply.slice(0, 200)
            })
            await this.sendDingTalkTextMessage(payload.sessionWebhook, finalReply)
            this.clearConversationAwaitingRemoteResult('dingtalk', conversation.id)
          })
          .catch((error) => {
            const message = error instanceof Error ? error.message : String(error)
            this.appendDebugLog('dingtalk', '发送钉钉最终回复失败', { error: message })
            this.updateStoredStatus('dingtalk', { lastError: message })
            logger.error('Failed to send DingTalk deferred reply', error as Error)
          })
      }
    } catch (error) {
      this.appendDebugLog('dingtalk', '处理钉钉消息失败', {
        error: error instanceof Error ? error.message : String(error)
      })
      logger.error('Failed to process DingTalk remote message', error as Error)
    } finally {
      this.releaseInboundEventLease(inboundEventLease, processed)
    }
  }

  private async beginIncomingTextExecution(
    channel: ResearchClawChannelKey,
    text: string,
    conversation: ActiveConversation
  ): Promise<IncomingTextHandlingResult> {
    this.updateActiveConversation(channel, conversation)
    this.updateStoredStatus(channel, {
      lastError: null,
      lastSyncTime: new Date().toISOString()
    })

    const executionPromise = researchClawRemoteCommandService
      .processIncomingText(channel, text, conversation, {
        waitForRemoteExecution: true,
        waitTimeoutMs: REMOTE_EXECUTION_RESULT_TIMEOUT_MS
      })
      .then((reply) => reply || null)
      .catch((error) => (error instanceof Error ? error.message : String(error)))

    const raced = await Promise.race([
      executionPromise.then((reply) => ({ kind: 'resolved' as const, reply })),
      this.delay(REMOTE_EXECUTION_DEFER_GRACE_MS).then(() => ({ kind: 'deferred' as const }))
    ])

    if (raced.kind === 'resolved') {
      return { immediateReply: raced.reply }
    }

    this.appendDebugLog(channel, '等待科研Claw真实结果回传', {
      conversationId: conversation.id,
      textPreview: text.slice(0, 120)
    })
    await this.markConversationAwaitingRemoteResult(channel, conversation.id)

    return {
      immediateReply: null,
      deferredReply: executionPromise
    }
  }

  private delay(ms: number) {
    return new Promise<void>((resolve) => setTimeout(resolve, ms))
  }
  private createFeishuInboundEventLease(
    data: any,
    chatId: string,
    senderName: string,
    text: string
  ): InboundEventLease {
    const eventId = this.normalizeInboundEventId(data?.header?.event_id || data?.message?.message_id)
    if (eventId) {
      return {
        key: `feishu:id:${eventId}`,
        dedupWindowMs: INBOUND_EVENT_ID_DEDUP_WINDOW_MS
      }
    }

    return {
      key: `feishu:fallback:${chatId}:${senderName}:${this.normalizeInboundEventText(text)}`,
      dedupWindowMs: INBOUND_EVENT_FALLBACK_DEDUP_WINDOW_MS
    }
  }

  private createDingTalkInboundEventLease(
    message: DWClientDownStream,
    payload: any,
    conversationId: string,
    senderName: string,
    text: string
  ): InboundEventLease {
    const messageId = this.normalizeInboundEventId(
      payload?.messageId ||
        payload?.msgId ||
        payload?.message_id ||
        message.headers?.messageId ||
        message.headers?.eventId
    )
    if (messageId) {
      return {
        key: `dingtalk:id:${messageId}`,
        dedupWindowMs: INBOUND_EVENT_ID_DEDUP_WINDOW_MS
      }
    }

    return {
      key: `dingtalk:fallback:${conversationId}:${senderName}:${this.normalizeInboundEventText(text)}`,
      dedupWindowMs: INBOUND_EVENT_FALLBACK_DEDUP_WINDOW_MS
    }
  }

  private acquireInboundEventLease(lease: InboundEventLease) {
    this.gcInboundEventRecords()
    const nowAt = Date.now()
    const pendingObservedAt = this.pendingInboundEvents.get(lease.key)
    if (typeof pendingObservedAt === 'number' && nowAt - pendingObservedAt <= lease.dedupWindowMs) {
      return false
    }

    const recentRecord = this.recentInboundEvents.get(lease.key)
    if (recentRecord && nowAt - recentRecord.observedAt <= recentRecord.dedupWindowMs) {
      return false
    }

    this.pendingInboundEvents.set(lease.key, nowAt)
    return true
  }

  private releaseInboundEventLease(lease: InboundEventLease, processed: boolean) {
    this.pendingInboundEvents.delete(lease.key)
    if (!processed) {
      return
    }

    this.recentInboundEvents.set(lease.key, {
      observedAt: Date.now(),
      dedupWindowMs: lease.dedupWindowMs
    })
  }

  private gcInboundEventRecords() {
    const nowAt = Date.now()
    for (const [key, observedAt] of this.pendingInboundEvents.entries()) {
      const recentRecord = this.recentInboundEvents.get(key)
      const windowMs = recentRecord?.dedupWindowMs || INBOUND_EVENT_ID_DEDUP_WINDOW_MS
      if (nowAt - observedAt > windowMs) {
        this.pendingInboundEvents.delete(key)
      }
    }

    for (const [key, record] of this.recentInboundEvents.entries()) {
      if (nowAt - record.observedAt > record.dedupWindowMs) {
        this.recentInboundEvents.delete(key)
      }
    }
  }

  private normalizeInboundEventId(value?: string) {
    const normalized = typeof value === 'string' ? value.trim() : ''
    return normalized || null
  }

  private normalizeInboundEventText(text: string) {
    return text.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 160)
  }

  private updateActiveConversation(channel: ResearchClawChannelKey, conversation: ActiveConversation) {
    const runtime = this.runtimes.get(channel)
    if (runtime) {
      runtime.activeConversations = runtime.activeConversations || new Map()
      runtime.lastObservedSignatures = runtime.lastObservedSignatures || new Map()
      const previous = runtime.activeConversations.get(conversation.id)
      runtime.activeConversations.set(conversation.id, {
        ...previous,
        ...conversation,
        updatedAt: conversation.updatedAt || previous?.updatedAt || Date.now()
      })
      if (runtime.lastObservedSignature && !runtime.lastObservedSignatures.has(conversation.id)) {
        runtime.lastObservedSignatures.set(conversation.id, runtime.lastObservedSignature)
      }
      return
    }

    const activeConversations = new Map<string, ActiveConversation>()
    activeConversations.set(conversation.id, conversation)

    this.runtimes.set(channel, {
      status: 'disconnected',
      stop: () => undefined,
      sendText: async () => undefined,
      activeConversations,
      lastObservedSignatures: new Map()
    })
  }

  private clearConversationAwaitingRemoteResult(channel: ResearchClawChannelKey, conversationId: string) {
    const conversation = this.runtimes.get(channel)?.activeConversations?.get(conversationId)
    if (!conversation) {
      return
    }

    delete conversation.pendingResultSince
    delete conversation.pendingResultBaselineSignature
    delete conversation.pendingResultBaselineAssistantMessage
    delete conversation.pendingResultBaselineAssistantMessageId
  }

  private async markConversationAwaitingRemoteResult(channel: ResearchClawChannelKey, conversationId: string) {
    const runtime = this.runtimes.get(channel)
    const conversation = runtime?.activeConversations?.get(conversationId)
    if (!runtime || !conversation) {
      return
    }

    const state = await this.getResearchClawState().catch(() => null)
    const baselineAssistantMessage = state ? this.getLastAssistantMessageSnapshot(state) : null

    conversation.pendingResultSince = Date.now()
    conversation.pendingResultBaselineSignature = state
      ? this.stringifyStateSignature(state)
      : runtime.lastObservedSignatures?.get(conversationId) || runtime.lastObservedSignature || null
    conversation.pendingResultBaselineAssistantMessage = baselineAssistantMessage?.content || null
    conversation.pendingResultBaselineAssistantMessageId = baselineAssistantMessage?.id || null
  }

  private renderPendingConversationResultSummary(state: any, conversation: ActiveConversation): string | null {
    if (!conversation.pendingResultSince) {
      return null
    }

    const currentSignature = this.stringifyStateSignature(state)
    const currentAssistantMessage = this.getLastAssistantMessageSnapshot(state)
    const currentAssistantContent = currentAssistantMessage.content
    const baselineSignature = conversation.pendingResultBaselineSignature || null
    const baselineAssistantMessage = conversation.pendingResultBaselineAssistantMessage || null
    const baselineAssistantMessageId = conversation.pendingResultBaselineAssistantMessageId || null

    if (
      baselineSignature &&
      currentSignature === baselineSignature &&
      currentAssistantMessage.id === baselineAssistantMessageId &&
      currentAssistantContent === baselineAssistantMessage
    ) {
      return null
    }

    const summary = this.renderPushSummary(state)
    if (summary) {
      return summary
    }

    if ((state?.task?.status || 'idle') === 'running') {
      return null
    }

    if (
      currentAssistantContent &&
      (currentAssistantMessage.id !== baselineAssistantMessageId ||
        currentAssistantContent !== baselineAssistantMessage)
    ) {
      return this.trimRemotePushText(['科研Claw 已处理完成：', currentAssistantContent].join('\n\n'))
    }

    return null
  }

  private async flushRemoteUpdates() {
    const state = await this.getResearchClawState().catch(() => null)
    if (!state) {
      return
    }

    const nextSignature = this.stringifyStateSignature(state)

    for (const [channel, runtime] of this.runtimes.entries()) {
      runtime.activeConversations = runtime.activeConversations || new Map()
      runtime.lastObservedSignatures = runtime.lastObservedSignatures || new Map()

      if (runtime.status !== 'connected' || runtime.activeConversations.size === 0) {
        runtime.lastObservedSignature = nextSignature
        continue
      }

      const staleConversationIds: string[] = []
      const nowAt = Date.now()
      for (const [conversationId, conversation] of runtime.activeConversations.entries()) {
        if (nowAt - conversation.updatedAt > ACTIVE_CONVERSATION_TTL_MS) {
          staleConversationIds.push(conversationId)
        }
      }

      for (const conversationId of staleConversationIds) {
        runtime.activeConversations.delete(conversationId)
        runtime.lastObservedSignatures.delete(conversationId)
      }

      if (runtime.activeConversations.size === 0) {
        runtime.lastObservedSignature = nextSignature
        continue
      }

      if (!runtime.lastObservedSignature) {
        runtime.lastObservedSignature = nextSignature
      }

      for (const [conversationId, conversation] of runtime.activeConversations.entries()) {
        const summary = this.renderPendingConversationResultSummary(state, conversation)
        if (!summary) {
          runtime.lastObservedSignatures.set(conversationId, nextSignature)
          continue
        }

        try {
          this.appendDebugLog(channel, '准备回传远控结果', {
            conversationId,
            textPreview: summary.slice(0, 200)
          })
          await runtime.sendText(summary, conversation)
          this.appendDebugLog(channel, '远控结果回传完成', { conversationId })
          this.clearConversationAwaitingRemoteResult(channel, conversationId)
          runtime.lastObservedSignatures.set(conversationId, nextSignature)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          this.appendDebugLog(channel, '远控结果回传失败', { conversationId, error: message })
          logger.warn(`Failed to push ${channel} remote update`, { message, conversationId })
          this.updateStoredStatus(channel, { lastError: message })
        }
      }

      runtime.lastObservedSignature = nextSignature
    }
  }

  private async runConnectionTest(channel: ResearchClawChannelKey, config: StoredResearchClawChannelConfig) {
    const current = this.readStoredConfig(channel)
    if (
      current.enabled &&
      this.runtimes.get(channel)?.status === 'connected' &&
      this.isSameChannelConfig(current, config)
    ) {
      return
    }

    const testPromise =
      channel === 'feishu'
        ? this.testFeishuConnection(config)
        : this.getDingTalkIntegrationMode(config) === 'openclaw_ai_employee'
          ? this.ensureOpenClawAiEmployeeReady()
          : this.testDingTalkConnection(config)

    await this.withTimeout(testPromise, CONNECTION_TEST_TIMEOUT_MS, `${channel} connection test timed out`)
  }

  private async testFeishuConnection(config: StoredResearchClawChannelConfig) {
    const baseConfig = {
      appId: config.appId!,
      appSecret: config.appSecret!
    }

    const client = new Lark.Client(baseConfig)
    await this.assertFeishuAppCredentials(client, config)

    const wsClient = this.createFeishuWsClient(baseConfig)
    try {
      await this.openFeishuWsClient(wsClient, this.createFeishuEventDispatcher(config))
    } finally {
      wsClient.close({ force: true })
    }
  }

  private createFeishuWsClient(baseConfig: { appId: string; appSecret: string }): FeishuWsClient {
    return new Lark.WSClient({ ...baseConfig, loggerLevel: Lark.LoggerLevel.warn }) as unknown as FeishuWsClient
  }

  private createFeishuEventDispatcher(
    config: StoredResearchClawChannelConfig,
    handlers: Record<string, (data: any) => Promise<void>> = {}
  ) {
    return new Lark.EventDispatcher({
      verificationToken: config.verificationToken,
      encryptKey: config.encryptKey,
      loggerLevel: Lark.LoggerLevel.warn
    }).register(handlers)
  }

  private async assertFeishuAppCredentials(
    client: InstanceType<typeof Lark.Client>,
    config: StoredResearchClawChannelConfig
  ) {
    const result = await client.auth.v3.appAccessToken.internal({
      data: {
        app_id: config.appId!,
        app_secret: config.appSecret!
      }
    })

    if (result.code && result.code !== 0) {
      throw new Error(result.msg ? `飞书凭证校验失败：${result.msg}` : '飞书凭证校验失败，请检查 App ID / App Secret。')
    }
  }

  private async openFeishuWsClient(
    wsClient: FeishuWsClient,
    eventDispatcher: InstanceType<typeof Lark.EventDispatcher>
  ) {
    this.appendDebugLog('feishu', '开始建立飞书长连接')
    if (typeof wsClient.start === 'function') {
      await wsClient.start({ eventDispatcher })
      this.appendDebugLog('feishu', '飞书长连接已建立（start）')
      return
    }

    wsClient.eventDispatcher = eventDispatcher

    const pulled = await wsClient.pullConnectConfig()
    if (!pulled) {
      throw new Error('飞书长连接配置获取失败，请检查 App ID / App Secret 是否正确，或稍后重试。')
    }

    const connected = await wsClient.connect()
    if (!connected) {
      throw new Error('飞书长连接建立失败，请确认应用已开启“长连接订阅”并检查当前网络。')
    }

    wsClient.communicate()
    this.appendDebugLog('feishu', '飞书长连接已建立（connect）')
  }

  private async testDingTalkConnection(config: StoredResearchClawChannelConfig) {
    const client = new DWClient({
      clientId: config.clientId!,
      clientSecret: config.clientSecret!,
      keepAlive: true
    })
    this.appendDebugLog('dingtalk', '开始建立钉钉 Stream 连接')
    try {
      await client.connect()
      this.appendDebugLog('dingtalk', '钉钉 Stream 连接已建立')
    } finally {
      client.disconnect()
      this.appendDebugLog('dingtalk', '钉钉 Stream 连接已断开')
    }
  }

  private getLastAssistantMessageSnapshot(state: any): AssistantMessageSnapshot {
    const message = [...(state?.sessionMessages || [])].reverse().find((item: any) => item.role === 'assistant')
    return {
      id: typeof message?.id === 'string' ? message.id : null,
      content: typeof message?.content === 'string' ? message.content.trim() || null : null,
      createdAt: typeof message?.createdAt === 'string' ? message.createdAt : null
    }
  }

  private getLastAssistantMessage(state: any) {
    return this.getLastAssistantMessageSnapshot(state).content
  }

  private renderPushSummary(state: any): string | null {
    const phase = state?.task?.phase
    const status = state?.task?.status
    const project = state?.task?.boundProjectName || '未绑定'
    const pendingConfirmation = state?.task?.pendingConfirmation || '无'
    const recentError = state?.task?.consoleMessages?.slice(-1)?.[0] || null
    const lastAssistantMessage = this.getLastAssistantMessage(state)

    if (!phase && !status) {
      return null
    }

    if (status === 'waiting_confirmation') {
      return this.trimRemotePushText(
        [
          '科研Claw 需要你确认后再继续。',
          lastAssistantMessage || `待确认事项：${pendingConfirmation}`,
          '可直接发送：确认 / 取消'
        ]
          .filter(Boolean)
          .join('\n\n')
      )
    }

    if (status === 'completed' && lastAssistantMessage) {
      return this.trimRemotePushText(['科研Claw 已处理完成：', lastAssistantMessage].join('\n\n'))
    }

    if (status === 'error') {
      return this.trimRemotePushText(
        [
          '科研Claw 处理失败。',
          `当前阶段：${phase || 'unknown'}｜项目：${project}`,
          recentError ? `错误信息：${recentError}` : null,
          '可发送“状态”查看详情，或发送新的需求继续。'
        ]
          .filter(Boolean)
          .join('\n')
      )
    }

    return null
  }

  private async getResearchClawState() {
    return reduxService.select<any>('state.researchClaw')
  }

  private async buildStateSignature() {
    const state = await this.getResearchClawState()
    return this.stringifyStateSignature(state)
  }

  private stringifyStateSignature(state: any) {
    const lastAssistantMessage = this.getLastAssistantMessageSnapshot(state)
    return JSON.stringify({
      phase: state?.task?.phase,
      status: state?.task?.status,
      boundProjectName: state?.task?.boundProjectName,
      pendingConfirmation: state?.task?.pendingConfirmation,
      lastConsoleMessage: state?.task?.consoleMessages?.slice(-1)?.[0] || null,
      lastAssistantMessageId: lastAssistantMessage.id,
      lastAssistantMessage: lastAssistantMessage.content
    })
  }

  private mergeConfig(
    channel: ResearchClawChannelKey,
    payload?: ResearchClawChannelConfigPayload
  ): StoredResearchClawChannelConfig {
    const previous = this.readStoredConfig(channel)
    const normalized = this.normalizePayload(payload)
    const merged: StoredResearchClawChannelConfig = {
      ...previous,
      ...normalized,
      enabled: normalized.enabled ?? previous.enabled,
      bound: false
    }

    merged.bound = this.isChannelBound(channel, merged)
    return merged
  }

  private normalizePayload(payload?: ResearchClawChannelConfigPayload): Partial<StoredResearchClawChannelConfig> {
    if (!payload) {
      return {}
    }

    const next: Partial<StoredResearchClawChannelConfig> = {}
    if (typeof payload.enabled === 'boolean') {
      next.enabled = payload.enabled
    }

    const copyIfPresent = <K extends keyof ResearchClawChannelConfigPayload>(key: K) => {
      const value = payload[key]
      if (typeof value === 'string') {
        ;(next as Record<string, string | undefined>)[key] = value.trim() || undefined
      }
    }

    copyIfPresent('appId')
    copyIfPresent('appSecret')
    copyIfPresent('encryptKey')
    copyIfPresent('verificationToken')
    copyIfPresent('clientId')
    copyIfPresent('clientSecret')
    copyIfPresent('robotCode')

    if (payload.dingtalkIntegrationMode === 'stream' || payload.dingtalkIntegrationMode === 'openclaw_ai_employee') {
      next.dingtalkIntegrationMode = payload.dingtalkIntegrationMode
    }

    return next
  }

  private validateChannelPayload(
    channel: ResearchClawChannelKey,
    config: StoredResearchClawChannelConfig
  ): ValidationResult {
    const errors: string[] = []
    const warnings: string[] = []

    if (channel === 'feishu') {
      if (!config.appId) {
        errors.push('请填写飞书 App ID。')
      }
      if (!config.appSecret) {
        errors.push('请填写飞书 App Secret。')
      }
      if (errors.length === 0) {
        warnings.push('请在飞书开发者后台为应用开启机器人能力，并在「事件与回调」中启用「使用长连接接收事件/回调」。')
        warnings.push('请确认已订阅「接收消息 v1（im.message.receive_v1）」并为应用开通发送消息权限。')
      }
    }

    if (channel === 'dingtalk') {
      const mode = this.getDingTalkIntegrationMode(config)
      if (mode === 'stream') {
        if (!config.clientId) {
          errors.push('请填写钉钉 Client ID。')
        }
        if (!config.clientSecret) {
          errors.push('请填写钉钉 Client Secret。')
        }
      } else {
        warnings.push('当前使用 OpenClaw AI 员工兼容模式：请确保钉钉侧已经按官方流程创建并发布 OpenClaw AI 员工。')
        warnings.push('保存并应用后，EasyIdea 会把 OpenClaw 默认模型切到科研Claw 桥接模型，并重启本地 OpenClaw 网关。')
      }
    }

    if (errors.length === 0) {
      if (channel === 'dingtalk' && this.getDingTalkIntegrationMode(config) === 'openclaw_ai_employee') {
        warnings.push('字段校验已通过。可使用“测试连接”验证 OpenClaw 网关、桥接模型与本地 API 服务。')
      } else {
        warnings.push('字段校验已通过。可使用“测试连接”验证长连接与机器人收消息能力。')
      }
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings
    }
  }

  private isChannelBound(channel: ResearchClawChannelKey, config: StoredResearchClawChannelConfig) {
    if (channel === 'feishu') {
      return Boolean(config.appId && config.appSecret)
    }

    if (this.getDingTalkIntegrationMode(config) === 'openclaw_ai_employee') {
      return true
    }

    return Boolean(config.clientId && config.clientSecret)
  }

  private isSameChannelConfig(left: StoredResearchClawChannelConfig, right: StoredResearchClawChannelConfig) {
    return (
      left.enabled === right.enabled &&
      left.appId === right.appId &&
      left.appSecret === right.appSecret &&
      left.encryptKey === right.encryptKey &&
      left.verificationToken === right.verificationToken &&
      left.clientId === right.clientId &&
      left.clientSecret === right.clientSecret &&
      left.robotCode === right.robotCode &&
      this.getDingTalkIntegrationMode(left) === this.getDingTalkIntegrationMode(right)
    )
  }

  private toDisplayConfig(config: StoredResearchClawChannelConfig): ResearchClawChannelDisplayConfig {
    return {
      enabled: config.enabled,
      bound: config.bound,
      connectionStatus: config.connectionStatus,
      lastError: config.lastError,
      lastSyncTime: config.lastSyncTime,
      dingtalkIntegrationMode: this.getDingTalkIntegrationMode(config),
      appIdMasked: this.maskValue(config.appId),
      appSecretMasked: this.maskValue(config.appSecret),
      encryptKeyMasked: this.maskValue(config.encryptKey),
      verificationTokenMasked: this.maskValue(config.verificationToken),
      clientIdMasked: this.maskValue(config.clientId),
      clientSecretMasked: this.maskValue(config.clientSecret),
      robotCodeMasked: this.maskValue(config.robotCode)
    }
  }

  private maskValue(value?: string) {
    if (!value) {
      return undefined
    }

    if (value.length <= 6) {
      return `${value.slice(0, 1)}***${value.slice(-1)}`
    }

    return `${value.slice(0, 2)}***${value.slice(-2)}`
  }

  private readStoredConfig(channel: ResearchClawChannelKey): StoredResearchClawChannelConfig {
    const stored = configManager.get<Partial<StoredResearchClawChannelConfig> | undefined>(this.getConfigKey(channel))
    const baseConfig: StoredResearchClawChannelConfig = {
      enabled: false,
      bound: false,
      connectionStatus: 'unknown',
      lastError: null,
      lastSyncTime: null,
      dingtalkIntegrationMode: DEFAULT_RESEARCH_CLAW_DINGTALK_INTEGRATION_MODE
    }

    const merged = { ...baseConfig, ...stored }
    merged.bound = this.isChannelBound(channel, merged)
    return merged
  }

  private writeStoredConfig(channel: ResearchClawChannelKey, config: StoredResearchClawChannelConfig) {
    configManager.set(this.getConfigKey(channel), config)
  }

  private updateStoredStatus(
    channel: ResearchClawChannelKey,
    patch: Partial<Pick<StoredResearchClawChannelConfig, 'connectionStatus' | 'lastError' | 'lastSyncTime'>>
  ) {
    const current = this.readStoredConfig(channel)
    this.writeStoredConfig(channel, {
      ...current,
      ...patch,
      bound: this.isChannelBound(channel, current)
    })
  }

  private getConfigKey(channel: ResearchClawChannelKey) {
    return `${CONFIG_KEY_PREFIX}.${channel}`
  }

  private safeJsonParse<T>(raw: string | T | undefined | null): T | null {
    if (raw === undefined || raw === null) {
      return null
    }

    if (typeof raw !== 'string') {
      return raw as T
    }

    try {
      return JSON.parse(raw) as T
    } catch {
      return null
    }
  }

  private async withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs)
    })

    try {
      return await Promise.race([promise, timeoutPromise])
    } finally {
      if (timer) {
        clearTimeout(timer)
      }
    }
  }
}

export const researchClawChannelService = new ResearchClawChannelService()
