import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockState = vi.hoisted(() => ({
  configStore: new Map<string, any>(),
  clientInstances: [] as any[],
  wsInstances: [] as any[],
  dwInstances: [] as any[],
  nextAppTokenResult: { code: 0, msg: 'ok' } as { code?: number; msg?: string },
  nextPullConnectResult: true,
  nextConnectResult: true
}))

const configManagerMock = {
  get: vi.fn((key: string) => mockState.configStore.get(key)),
  set: vi.fn((key: string, value: any) => {
    mockState.configStore.set(key, value)
  })
}

const reduxServiceMock = {
  select: vi.fn(async () => ({}))
}

const windowServiceMock = {
  dispatchResearchClawRemoteCommand: vi.fn(() => true)
}

const apiServerServiceMock = {
  start: vi.fn(async () => undefined)
}

const openClawServiceMock = {
  checkInstalled: vi.fn(async () => ({ installed: true, path: 'openclaw' })),
  configureResearchClawBridge: vi.fn(async () => ({ success: true, message: 'ok' })),
  restoreResearchClawBridgeConfig: vi.fn(async () => ({ success: true, message: 'ok' })),
  getStatus: vi.fn(() => ({ status: 'stopped', port: 18789 })),
  stopGateway: vi.fn(async () => ({ success: true, message: 'ok' })),
  startGateway: vi.fn(async () => ({ success: true, message: 'ok' }))
}

const researchClawRemoteCommandServiceMock = {
  processIncomingText: vi.fn(async () => 'ok'),
  buildDeferredExecutionAck: vi.fn((_channel: string, text: string) => `processing:${text}`)
}

const fetchMock = vi.fn(async () => ({ ok: true, status: 200, text: async () => '' }))

class MockEventDispatcher {
  public handlers: Record<string, (data: any) => Promise<void>> = {}

  constructor(_config?: any) {}

  register(handlers: Record<string, (data: any) => Promise<void>>) {
    this.handlers = handlers
    return this
  }
}

class MockWSClient {
  public eventDispatcher?: MockEventDispatcher
  public pullConnectConfig = vi.fn(async () => mockState.nextPullConnectResult)
  public connect = vi.fn(async () => mockState.nextConnectResult)
  public communicate = vi.fn()
  public close = vi.fn()
  public start = vi.fn(async ({ eventDispatcher }: { eventDispatcher: MockEventDispatcher }) => {
    this.eventDispatcher = eventDispatcher
    const pulled = await this.pullConnectConfig()
    if (!pulled) {
      throw new Error('飞书长连接配置获取失败，请检查 App ID / App Secret 是否正确，或稍后重试。')
    }

    const connected = await this.connect()
    if (!connected) {
      throw new Error('飞书长连接建立失败，请确认应用已开启“长连接订阅”并检查当前网络。')
    }

    this.communicate()
  })

  constructor(_params?: any) {
    mockState.wsInstances.push(this)
  }
}

class MockClient {
  public auth = {
    v3: {
      appAccessToken: {
        internal: vi.fn(async () => mockState.nextAppTokenResult)
      }
    }
  }

  public im = {
    v1: {
      message: {
        create: vi.fn()
      }
    }
  }

  constructor(_params?: any) {
    mockState.clientInstances.push(this)
  }
}

class MockDWClient {
  public connect = vi.fn(async () => undefined)
  public disconnect = vi.fn()
  public registerCallbackListener = vi.fn()
  public send = vi.fn()

  constructor(_params?: any) {
    mockState.dwInstances.push(this)
  }
}

vi.mock('@main/services/ConfigManager', () => ({
  configManager: configManagerMock
}))

vi.mock('@main/services/ReduxService', () => ({
  reduxService: reduxServiceMock
}))

vi.mock('@main/services/WindowService', () => ({
  windowService: windowServiceMock
}))

vi.mock('@main/services/ApiServerService', () => ({
  apiServerService: apiServerServiceMock
}))

vi.mock('@main/services/OpenClawService', () => ({
  openClawService: openClawServiceMock
}))

vi.mock('@main/services/ResearchClawRemoteCommandService', () => ({
  researchClawRemoteCommandService: researchClawRemoteCommandServiceMock
}))

vi.mock('@larksuiteoapi/node-sdk', () => ({
  Client: MockClient,
  WSClient: MockWSClient,
  EventDispatcher: MockEventDispatcher,
  LoggerLevel: {
    warn: 'warn'
  }
}))

vi.mock('dingtalk-stream-sdk-nodejs', () => ({
  DWClient: MockDWClient,
  EventAck: {
    SUCCESS: 'SUCCESS',
    LATER: 'LATER'
  }
}))

describe('researchClawChannelService connection checks', () => {
  let service: {
    dispose: () => void
    testChannelConfig: (...args: any[]) => Promise<{ valid: boolean; errors: string[]; warnings: string[] }>
    saveChannelConfig: (...args: any[]) => Promise<{ valid: boolean; errors: string[]; warnings: string[] }>
  }

  beforeEach(async () => {
    vi.resetModules()
    mockState.configStore.clear()
    mockState.clientInstances.length = 0
    mockState.wsInstances.length = 0
    mockState.dwInstances.length = 0
    mockState.nextAppTokenResult = { code: 0, msg: 'ok' }
    mockState.nextPullConnectResult = true
    mockState.nextConnectResult = true
    configManagerMock.get.mockClear()
    configManagerMock.set.mockClear()
    reduxServiceMock.select.mockClear()
    windowServiceMock.dispatchResearchClawRemoteCommand.mockClear()
    apiServerServiceMock.start.mockClear()
    openClawServiceMock.checkInstalled.mockClear()
    openClawServiceMock.configureResearchClawBridge.mockClear()
    openClawServiceMock.restoreResearchClawBridgeConfig.mockClear()
    openClawServiceMock.getStatus.mockClear()
    openClawServiceMock.stopGateway.mockClear()
    openClawServiceMock.startGateway.mockClear()
    researchClawRemoteCommandServiceMock.processIncomingText.mockClear()
    researchClawRemoteCommandServiceMock.buildDeferredExecutionAck.mockClear()
    fetchMock.mockClear()
    vi.stubGlobal('fetch', fetchMock)

    const module = await import('@main/services/ResearchClawChannelService')
    service = module.researchClawChannelService
  })

  afterEach(() => {
    vi.useRealTimers()
    service.dispose()
  })

  it('fails connection test when Feishu app credentials are invalid', async () => {
    mockState.nextAppTokenResult = { code: 99991663, msg: 'app credential invalid' }

    const result = await service.testChannelConfig(undefined as any, 'feishu', {
      appId: 'cli_bad',
      appSecret: 'bad-secret'
    })

    expect(result.valid).toBe(false)
    expect(result.errors[0]).toContain('飞书凭证校验失败')
    expect(mockState.wsInstances).toHaveLength(0)
  })

  it('fails save/apply when Feishu websocket cannot connect', async () => {
    mockState.nextConnectResult = false

    const result = await service.saveChannelConfig(undefined as any, 'feishu', {
      enabled: true,
      appId: 'cli_ok',
      appSecret: 'secret-ok'
    })

    expect(result.valid).toBe(false)
    expect(result.errors[0]).toContain('飞书长连接建立失败')
    expect(mockState.wsInstances).toHaveLength(1)
    expect(mockState.wsInstances[0].pullConnectConfig).toHaveBeenCalledTimes(1)
    expect(mockState.wsInstances[0].connect).toHaveBeenCalledTimes(1)
  })

  it('passes connection test only after auth and websocket connect succeed', async () => {
    const result = await service.testChannelConfig(undefined as any, 'feishu', {
      appId: 'cli_ok',
      appSecret: 'secret-ok'
    })

    expect(result.valid).toBe(true)
    expect(result.warnings[0]).toContain('连接测试成功')
    expect(mockState.clientInstances.length).toBeGreaterThanOrEqual(1)
    expect(mockState.wsInstances.length).toBeGreaterThanOrEqual(1)
    expect(mockState.wsInstances[0].pullConnectConfig).toHaveBeenCalledTimes(1)
    expect(mockState.wsInstances[0].connect).toHaveBeenCalledTimes(1)
    expect(mockState.wsInstances[0].communicate).toHaveBeenCalledTimes(1)
    expect(mockState.wsInstances[0].close).toHaveBeenCalledWith({ force: true })
  })

  it('allows OpenClaw AI employee mode without stream credentials', async () => {
    const result = await service.saveChannelConfig(undefined as any, 'dingtalk', {
      enabled: true,
      dingtalkIntegrationMode: 'openclaw_ai_employee'
    })

    expect(result.valid).toBe(true)
    expect(apiServerServiceMock.start).toHaveBeenCalledTimes(1)
    expect(openClawServiceMock.checkInstalled).toHaveBeenCalledTimes(1)
    expect(openClawServiceMock.configureResearchClawBridge.mock.calls.length).toBeGreaterThanOrEqual(1)
    expect(openClawServiceMock.startGateway).toHaveBeenCalledTimes(1)
  })

  it('acks DingTalk stream callback before async processing', async () => {
    const result = await service.saveChannelConfig(undefined as any, 'dingtalk', {
      enabled: true,
      dingtalkIntegrationMode: 'stream',
      clientId: 'ding_client',
      clientSecret: 'ding_secret'
    })

    expect(result.valid).toBe(true)
    expect(mockState.dwInstances).toHaveLength(1)

    const client = mockState.dwInstances[0]
    const callback = client.registerCallbackListener.mock.calls[0]?.[1]
    expect(typeof callback).toBe('function')

    callback({
      headers: {
        messageId: 'ding-msg-ack',
        topic: '/v1.0/im/bot/messages/get'
      },
      data: JSON.stringify({
        conversationId: 'ding-conv-ack',
        senderNick: 'Tester',
        sessionWebhook: 'https://example.com/webhook',
        text: { content: '状态' }
      })
    })

    expect(client.send).toHaveBeenCalledWith('ding-msg-ack', { status: 'SUCCESS' })
  })

  it('returns immediate ack and leaves remote execution async when handling incoming text', async () => {
    const result = await (service as any).beginIncomingTextExecution('dingtalk', '新建会话', {
      id: 'conv-remote',
      senderName: 'Tester',
      updatedAt: Date.now()
    })

    expect(result.immediateReply).toBe('ok')
    expect(researchClawRemoteCommandServiceMock.processIncomingText).toHaveBeenCalledWith(
      'dingtalk',
      '新建会话',
      expect.objectContaining({
        id: 'conv-remote',
        senderName: 'Tester'
      }),
      { waitForRemoteExecution: true, waitTimeoutMs: 6 * 60 * 60 * 1000 }
    )
  })

  it('returns immediate processing ack and deferred reply when remote result is still running', async () => {
    vi.useFakeTimers()
    let resolveRemote!: (value: string) => void
    researchClawRemoteCommandServiceMock.processIncomingText.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveRemote = resolve
        })
    )

    const executionPromise = (service as any).beginIncomingTextExecution('dingtalk', '查看项目列表', {
      id: 'conv-deferred',
      senderName: 'Tester',
      updatedAt: Date.now()
    })

    await vi.advanceTimersByTimeAsync(300)
    const result = await executionPromise

    expect(result.immediateReply).toBeNull()
    expect(researchClawRemoteCommandServiceMock.buildDeferredExecutionAck).not.toHaveBeenCalled()

    resolveRemote('这是最终结果')
    await expect(result.deferredReply).resolves.toBe('这是最终结果')
    vi.useRealTimers()
  })

  it('allows the remote notify MCP to send a mobile update through the active conversation runtime', async () => {
    const sendText = vi.fn(async () => undefined)
    ;(service as any).runtimes.set('dingtalk', {
      status: 'connected',
      stop: vi.fn(),
      sendText,
      activeConversations: new Map([
        [
          'conv-mobile',
          {
            id: 'conv-mobile',
            sessionWebhook: 'https://example.com/webhook',
            updatedAt: 1
          }
        ]
      ]),
      lastObservedSignatures: new Map()
    })

    await (service as any).sendRemoteConversationText('dingtalk', 'conv-mobile', '请稍等，我正在整理最终结果。')

    expect(sendText).toHaveBeenCalledWith(
      '请稍等，我正在整理最终结果。',
      expect.objectContaining({ id: 'conv-mobile' })
    )
  })

  it('marks DingTalk conversation pending when deferred execution starts', async () => {
    vi.useFakeTimers()
    let resolveRemote!: (value: string) => void
    researchClawRemoteCommandServiceMock.processIncomingText.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveRemote = resolve
        })
    )

    const baselineState = {
      task: {
        phase: 'running',
        status: 'running',
        boundProjectName: null,
        pendingConfirmation: null,
        consoleMessages: []
      },
      sessionMessages: []
    }
    reduxServiceMock.select.mockResolvedValueOnce(baselineState)

    const executionPromise = (service as any).beginIncomingTextExecution('dingtalk', 'list projects', {
      id: 'conv-pending-mark',
      senderName: 'Tester',
      updatedAt: Date.now()
    })

    await vi.advanceTimersByTimeAsync(300)
    const result = await executionPromise
    const runtime = (service as any).runtimes.get('dingtalk')
    const conversation = runtime.activeConversations.get('conv-pending-mark')

    expect(conversation.pendingResultSince).toEqual(expect.any(Number))
    expect(conversation.pendingResultBaselineSignature).toBe((service as any).stringifyStateSignature(baselineState))
    expect(conversation.pendingResultBaselineAssistantMessage).toBeNull()
    expect(conversation.pendingResultBaselineAssistantMessageId).toBeNull()

    resolveRemote('done')
    await expect(result.deferredReply).resolves.toBe('done')
    vi.useRealTimers()
  })

  it('clears pending after direct DingTalk deferred delivery succeeds', async () => {
    vi.useFakeTimers()
    let resolveRemote!: (value: string) => void
    researchClawRemoteCommandServiceMock.processIncomingText.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveRemote = resolve
        })
    )

    const baselineState = {
      task: {
        phase: 'running',
        status: 'running',
        boundProjectName: null,
        pendingConfirmation: null,
        consoleMessages: []
      },
      sessionMessages: []
    }
    const completedState = {
      task: {
        phase: 'idle',
        status: 'completed',
        boundProjectName: null,
        pendingConfirmation: null,
        consoleMessages: []
      },
      sessionMessages: [
        {
          id: 'assistant-direct-success',
          role: 'assistant',
          content: 'final project list',
          createdAt: '2026-03-30T10:00:05.000Z'
        }
      ]
    }
    reduxServiceMock.select.mockResolvedValueOnce(baselineState).mockResolvedValueOnce(completedState)

    const config = {
      enabled: true,
      bound: true,
      connectionStatus: 'connected',
      lastError: null,
      lastSyncTime: null,
      robotCode: 'robot-1',
      dingtalkIntegrationMode: 'stream'
    }

    const handling = (service as any).handleDingTalkIncomingMessage(config, {
      headers: { messageId: 'ding-msg-direct-success', topic: '/v1.0/im/bot/messages/get' },
      data: JSON.stringify({
        conversationId: 'ding-conv-direct-success',
        senderNick: 'Tester',
        robotCode: 'robot-1',
        sessionWebhook: 'https://example.com/webhook',
        text: { content: 'list projects' }
      })
    })

    await vi.advanceTimersByTimeAsync(300)
    await handling

    const runtime = (service as any).runtimes.get('dingtalk')
    runtime.status = 'connected'
    runtime.sendText = vi.fn(async (text: string, conversation: any) => {
      await (service as any).sendDingTalkTextMessage(conversation.sessionWebhook, text)
    })
    expect(runtime.activeConversations.get('ding-conv-direct-success').pendingResultSince).toEqual(expect.any(Number))

    resolveRemote('final project list')
    await vi.advanceTimersByTimeAsync(1)
    await Promise.resolve()

    expect(runtime.activeConversations.get('ding-conv-direct-success').pendingResultSince).toBeUndefined()

    await (service as any).flushRemoteUpdates()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(runtime.sendText).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('retries DingTalk deferred completion through flushRemoteUpdates after direct send failure', async () => {
    vi.useFakeTimers()
    let resolveRemote!: (value: string) => void
    researchClawRemoteCommandServiceMock.processIncomingText.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveRemote = resolve
        })
    )

    const baselineState = {
      task: {
        phase: 'running',
        status: 'running',
        boundProjectName: null,
        pendingConfirmation: null,
        consoleMessages: []
      },
      sessionMessages: []
    }
    const completedState = {
      task: {
        phase: 'idle',
        status: 'completed',
        boundProjectName: null,
        pendingConfirmation: null,
        consoleMessages: []
      },
      sessionMessages: [
        {
          id: 'assistant-direct-retry',
          role: 'assistant',
          content: 'final fallback summary',
          createdAt: '2026-03-30T10:00:06.000Z'
        }
      ]
    }
    reduxServiceMock.select.mockResolvedValueOnce(baselineState).mockResolvedValueOnce(completedState)

    const config = {
      enabled: true,
      bound: true,
      connectionStatus: 'connected',
      lastError: null,
      lastSyncTime: null,
      robotCode: 'robot-1',
      dingtalkIntegrationMode: 'stream'
    }

    const handling = (service as any).handleDingTalkIncomingMessage(config, {
      headers: { messageId: 'ding-msg-direct-retry', topic: '/v1.0/im/bot/messages/get' },
      data: JSON.stringify({
        conversationId: 'ding-conv-direct-retry',
        senderNick: 'Tester',
        robotCode: 'robot-1',
        sessionWebhook: 'https://example.com/webhook',
        text: { content: 'list projects' }
      })
    })

    await vi.advanceTimersByTimeAsync(300)
    await handling

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 500,
      text: async () => 'direct send failed'
    })

    resolveRemote('direct completion text')
    await vi.advanceTimersByTimeAsync(1)
    await Promise.resolve()

    const runtime = (service as any).runtimes.get('dingtalk')
    runtime.status = 'connected'
    runtime.sendText = vi.fn(async (text: string, conversation: any) => {
      await (service as any).sendDingTalkTextMessage(conversation.sessionWebhook, text)
    })
    expect(runtime.activeConversations.get('ding-conv-direct-retry').pendingResultSince).toEqual(expect.any(Number))

    await (service as any).flushRemoteUpdates()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const retryPayload = JSON.parse(((fetchMock.mock.calls[1] as any[])[1] as any).body as string)
    expect(retryPayload.text.content).toContain('final fallback summary')
    expect(runtime.sendText).toHaveBeenCalledTimes(1)
    expect(runtime.activeConversations.get('ding-conv-direct-retry').pendingResultSince).toBeUndefined()
    vi.useRealTimers()
  })

  it('trims long DingTalk deferred replies before direct delivery', async () => {
    vi.useFakeTimers()
    let resolveRemote!: (value: string) => void
    researchClawRemoteCommandServiceMock.processIncomingText.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveRemote = resolve
        })
    )

    reduxServiceMock.select.mockResolvedValueOnce({
      task: {
        phase: 'running',
        status: 'running',
        boundProjectName: null,
        pendingConfirmation: null,
        consoleMessages: []
      },
      sessionMessages: []
    })

    const config = {
      enabled: true,
      bound: true,
      connectionStatus: 'connected',
      lastError: null,
      lastSyncTime: null,
      robotCode: 'robot-1',
      dingtalkIntegrationMode: 'stream'
    }

    const handling = (service as any).handleDingTalkIncomingMessage(config, {
      headers: { messageId: 'ding-msg-long', topic: '/v1.0/im/bot/messages/get' },
      data: JSON.stringify({
        conversationId: 'ding-conv-long',
        senderNick: 'Tester',
        robotCode: 'robot-1',
        sessionWebhook: 'https://example.com/webhook',
        text: { content: 'list projects' }
      })
    })

    await vi.advanceTimersByTimeAsync(300)
    await handling

    const longReply = 'A'.repeat(3600)
    resolveRemote(longReply)
    await vi.advanceTimersByTimeAsync(1)
    await Promise.resolve()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const directPayload = JSON.parse(((fetchMock.mock.calls[0] as any[])[1] as any).body as string)
    expect(directPayload.text.content).not.toBe(longReply)
    expect(directPayload.text.content.startsWith(longReply.slice(0, 3500))).toBe(true)
    expect(directPayload.text.content.length).toBeLessThan(longReply.length + 100)
    vi.useRealTimers()
  })

  it('sends DingTalk final reply from real remote completion callback', async () => {
    vi.useFakeTimers()
    let resolveRemote!: (value: string) => void
    researchClawRemoteCommandServiceMock.processIncomingText.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveRemote = resolve
        })
    )

    const config = {
      enabled: true,
      bound: true,
      connectionStatus: 'connected',
      lastError: null,
      lastSyncTime: null,
      robotCode: 'robot-1',
      dingtalkIntegrationMode: 'stream'
    }

    const handling = (service as any).handleDingTalkIncomingMessage(config, {
      headers: { messageId: 'ding-msg-final', topic: '/v1.0/im/bot/messages/get' },
      data: JSON.stringify({
        conversationId: 'ding-conv-final',
        senderNick: 'Tester',
        robotCode: 'robot-1',
        sessionWebhook: 'https://example.com/webhook',
        text: { content: '查看项目列表' }
      })
    })

    await vi.advanceTimersByTimeAsync(300)
    await handling

    expect(fetchMock).not.toHaveBeenCalled()

    resolveRemote('最终项目列表')
    await vi.advanceTimersByTimeAsync(1)
    await Promise.resolve()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(((fetchMock.mock.calls[0] as any[])[1] as any)?.body).toContain('最终项目列表')
    vi.useRealTimers()
  })

  it('deduplicates repeated DingTalk inbound events and replies once', async () => {
    const config = {
      enabled: true,
      bound: true,
      connectionStatus: 'connected',
      lastError: null,
      lastSyncTime: null,
      robotCode: 'robot-1',
      dingtalkIntegrationMode: 'stream'
    }

    await (service as any).handleDingTalkIncomingMessage(config, {
      data: JSON.stringify({
        robotCode: 'robot-1',
        conversationId: 'ding-conv-1',
        senderNick: 'Tester',
        sessionWebhook: 'https://example.com/webhook',
        text: { content: '查看项目列表' }
      }),
      headers: {
        messageId: 'ding-msg-1'
      }
    })

    await (service as any).handleDingTalkIncomingMessage(config, {
      data: JSON.stringify({
        robotCode: 'robot-1',
        conversationId: 'ding-conv-1',
        senderNick: 'Tester',
        sessionWebhook: 'https://example.com/webhook',
        text: { content: '查看项目列表' }
      }),
      headers: {
        messageId: 'ding-msg-1'
      }
    })

    expect(researchClawRemoteCommandServiceMock.processIncomingText).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('processes DingTalk inbound message when message.data is already an object', async () => {
    const config = {
      enabled: true,
      bound: true,
      connectionStatus: 'connected',
      lastError: null,
      lastSyncTime: null,
      robotCode: 'robot-1',
      dingtalkIntegrationMode: 'stream'
    }

    await (service as any).handleDingTalkIncomingMessage(config, {
      data: {
        robotCode: 'robot-1',
        conversationId: 'ding-conv-object',
        senderNick: 'Tester',
        sessionWebhook: 'https://example.com/webhook',
        text: { content: '查看项目列表' }
      },
      headers: {
        messageId: 'ding-msg-object'
      }
    })

    expect(researchClawRemoteCommandServiceMock.processIncomingText).toHaveBeenCalledWith(
      'dingtalk',
      '查看项目列表',
      expect.objectContaining({
        id: 'ding-conv-object',
        senderName: 'Tester',
        sessionWebhook: 'https://example.com/webhook'
      }),
      { waitForRemoteExecution: true, waitTimeoutMs: 6 * 60 * 60 * 1000 }
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('deduplicates repeated Feishu inbound events and replies once', async () => {
    const client = mockState.clientInstances[0] || new MockClient()

    await (service as any).handleFeishuIncomingMessage(client, {
      header: { event_id: 'feishu-event-1' },
      sender: {
        sender_type: 'user',
        sender_id: { open_id: 'ou_test' }
      },
      message: {
        chat_id: 'chat-1',
        message_id: 'om_test',
        content: JSON.stringify({ text: '查看项目列表' })
      }
    })

    await (service as any).handleFeishuIncomingMessage(client, {
      header: { event_id: 'feishu-event-1' },
      sender: {
        sender_type: 'user',
        sender_id: { open_id: 'ou_test' }
      },
      message: {
        chat_id: 'chat-1',
        message_id: 'om_test',
        content: JSON.stringify({ text: '查看项目列表' })
      }
    })

    expect(researchClawRemoteCommandServiceMock.processIncomingText).toHaveBeenCalledTimes(1)
    expect(client.im.v1.message.create).toHaveBeenCalledTimes(1)
  })

  it('processes Feishu inbound message when sender_type is missing', async () => {
    const client = mockState.clientInstances[0] || new MockClient()

    await (service as any).handleFeishuIncomingMessage(client, {
      header: { event_id: 'feishu-event-missing-sender-type' },
      sender: {
        sender_id: { open_id: 'ou_missing_type' }
      },
      message: {
        chat_id: 'chat-missing-type',
        message_id: 'om_missing_type',
        content: JSON.stringify({ text: '查看项目列表' })
      }
    })

    expect(researchClawRemoteCommandServiceMock.processIncomingText).toHaveBeenCalledWith(
      'feishu',
      '查看项目列表',
      expect.objectContaining({
        id: 'chat-missing-type',
        senderName: 'ou_missing_type'
      }),
      { waitForRemoteExecution: true, waitTimeoutMs: 6 * 60 * 60 * 1000 }
    )
    expect(client.im.v1.message.create).toHaveBeenCalledTimes(1)
  })

  it('processes Feishu inbound message when event payload is wrapped under event', async () => {
    const client = mockState.clientInstances[0] || new MockClient()

    await (service as any).handleFeishuIncomingMessage(client, {
      event: {
        event_id: 'feishu-event-wrapped',
        sender: {
          sender_id: { open_id: 'ou_wrapped' }
        },
        message: {
          chat_id: 'chat-wrapped',
          message_id: 'om_wrapped',
          content: JSON.stringify({ text: '查看项目列表' })
        }
      }
    })

    expect(researchClawRemoteCommandServiceMock.processIncomingText).toHaveBeenCalledWith(
      'feishu',
      '查看项目列表',
      expect.objectContaining({
        id: 'chat-wrapped',
        senderName: 'ou_wrapped'
      }),
      { waitForRemoteExecution: true, waitTimeoutMs: 6 * 60 * 60 * 1000 }
    )
    expect(client.im.v1.message.create).toHaveBeenCalledTimes(1)
  })

  it('processes Feishu group mention payload using text_without_at_bot', async () => {
    const client = mockState.clientInstances[0] || new MockClient()

    await (service as any).handleFeishuIncomingMessage(client, {
      header: { event_id: 'feishu-event-group-text' },
      sender: {
        sender_type: 'user',
        sender_id: { open_id: 'ou_group_text' }
      },
      message: {
        chat_id: 'chat-group-text',
        message_id: 'om_group_text',
        message_type: 'text',
        content: JSON.stringify({
          text: '@EasyIdea 查看项目列表',
          text_without_at_bot: '查看项目列表'
        })
      }
    })

    expect(researchClawRemoteCommandServiceMock.processIncomingText).toHaveBeenCalledWith(
      'feishu',
      '查看项目列表',
      expect.objectContaining({
        id: 'chat-group-text',
        senderName: 'ou_group_text'
      }),
      { waitForRemoteExecution: true, waitTimeoutMs: 6 * 60 * 60 * 1000 }
    )
    expect(client.im.v1.message.create).toHaveBeenCalledTimes(1)
  })

  it('falls back to Feishu open_id when chat_id reply fails', async () => {
    const client = mockState.clientInstances[0] || new MockClient()
    client.im.v1.message.create
      .mockRejectedValueOnce(new Error('chat send failed'))
      .mockResolvedValueOnce({ code: 0, msg: 'ok' })

    await (service as any).handleFeishuIncomingMessage(client, {
      header: { event_id: 'feishu-event-fallback-open-id' },
      sender: {
        sender_type: 'user',
        sender_id: { open_id: 'ou_fallback' }
      },
      message: {
        chat_id: 'chat-fallback',
        message_id: 'om_fallback',
        message_type: 'text',
        content: JSON.stringify({ text: '查看项目列表' })
      }
    })

    expect(client.im.v1.message.create).toHaveBeenCalledTimes(2)
    expect(client.im.v1.message.create.mock.calls[0][0]).toMatchObject({
      params: { receive_id_type: 'chat_id' },
      data: { receive_id: 'chat-fallback' }
    })
    expect(client.im.v1.message.create.mock.calls[1][0]).toMatchObject({
      params: { receive_id_type: 'open_id' },
      data: { receive_id: 'ou_fallback' }
    })
  })

  it('pushes pending remote result once ResearchClaw finishes', async () => {
    const runtime = {
      status: 'connected',
      stop: () => undefined,
      sendText: vi.fn(async () => undefined),
      activeConversations: new Map<string, any>(),
      lastObservedSignature: undefined,
      lastObservedSignatures: new Map<string, string>()
    }
    const baselineState = {
      task: {
        phase: 'running',
        status: 'running',
        boundProjectName: null,
        pendingConfirmation: null,
        consoleMessages: []
      },
      sessionMessages: []
    }
    runtime.activeConversations.set('ding-conv-pending', {
      id: 'ding-conv-pending',
      senderName: 'Tester',
      sessionWebhook: 'https://example.com/webhook',
      updatedAt: Date.now(),
      pendingResultSince: Date.now(),
      pendingResultBaselineSignature: (service as any).stringifyStateSignature(baselineState),
      pendingResultBaselineAssistantMessage: null
    })
    ;(service as any).runtimes.set('dingtalk', runtime)
    reduxServiceMock.select.mockResolvedValueOnce({
      task: { phase: 'idle', status: 'idle', boundProjectName: null, pendingConfirmation: null, consoleMessages: [] },
      sessionMessages: [{ role: 'assistant', content: '项目列表已经整理好了。' }]
    })

    await (service as any).flushRemoteUpdates()

    expect(runtime.sendText).toHaveBeenCalledTimes(1)
    const sentMessage = ((runtime.sendText as any).mock.calls[0] as any[])[0]
    expect(sentMessage).toContain('科研Claw 已处理完成')
    expect(sentMessage).toContain('项目列表已经整理好了。')
    expect(runtime.activeConversations.get('ding-conv-pending').pendingResultSince).toBeUndefined()
  })

  it('pushes pending remote result when assistant message id changes but text stays the same', async () => {
    const runtime = {
      status: 'connected',
      stop: () => undefined,
      sendText: vi.fn(async () => undefined),
      activeConversations: new Map<string, any>(),
      lastObservedSignature: undefined,
      lastObservedSignatures: new Map<string, string>()
    }
    const baselineState = {
      task: {
        phase: 'running',
        status: 'running',
        boundProjectName: null,
        pendingConfirmation: null,
        consoleMessages: []
      },
      sessionMessages: [
        {
          id: 'assistant-old',
          role: 'assistant',
          content: '项目列表已经整理好了。',
          createdAt: '2026-03-30T10:00:00.000Z'
        }
      ]
    }
    runtime.activeConversations.set('ding-conv-repeat', {
      id: 'ding-conv-repeat',
      senderName: 'Tester',
      sessionWebhook: 'https://example.com/webhook',
      updatedAt: Date.now(),
      pendingResultSince: Date.now(),
      pendingResultBaselineSignature: (service as any).stringifyStateSignature(baselineState),
      pendingResultBaselineAssistantMessage: '项目列表已经整理好了。',
      pendingResultBaselineAssistantMessageId: 'assistant-old'
    })
    ;(service as any).runtimes.set('dingtalk', runtime)
    reduxServiceMock.select.mockResolvedValueOnce({
      task: { phase: 'idle', status: 'idle', boundProjectName: null, pendingConfirmation: null, consoleMessages: [] },
      sessionMessages: [
        {
          id: 'assistant-new',
          role: 'assistant',
          content: '项目列表已经整理好了。',
          createdAt: '2026-03-30T10:00:05.000Z'
        }
      ]
    })

    await (service as any).flushRemoteUpdates()

    expect(runtime.sendText).toHaveBeenCalledTimes(1)
    const sentMessage = ((runtime.sendText as any).mock.calls[0] as any[])[0]
    expect(sentMessage).toContain('科研Claw 已处理完成')
    expect(sentMessage).toContain('项目列表已经整理好了。')
  })

  it('throws when DingTalk webhook returns business error in response body', async () => {
    const result = await service.saveChannelConfig(undefined as any, 'dingtalk', {
      enabled: true,
      dingtalkIntegrationMode: 'stream',
      clientId: 'ding_client',
      clientSecret: 'ding_secret'
    })

    expect(result.valid).toBe(true)

    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: async () => '{"errcode":40035,"errmsg":"invalid webhook"}'
    })

    const runtime = (service as any).runtimes.get('dingtalk')
    await expect(
      runtime.sendText('完成了', {
        id: 'ding-conv-send',
        senderName: 'Tester',
        sessionWebhook: 'https://example.com/webhook',
        updatedAt: Date.now()
      })
    ).rejects.toThrow('errcode 40035')
  })
  it('validates OpenClaw AI employee mode without requiring Stream credentials', async () => {
    const result = await service.testChannelConfig(undefined as any, 'dingtalk', {
      dingtalkIntegrationMode: 'openclaw_ai_employee'
    })

    expect(result.valid).toBe(true)
    expect(result.errors).toEqual([])
    expect(openClawServiceMock.configureResearchClawBridge.mock.calls.length).toBeGreaterThanOrEqual(1)
  })
})
