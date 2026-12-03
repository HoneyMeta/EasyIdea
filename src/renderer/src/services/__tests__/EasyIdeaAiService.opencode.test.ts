import {
  EASYIDEA_DOMAIN_MCP_CLIENT_TIMEOUT_SECONDS,
  EASYIDEA_DOMAIN_WORKING_DIRECTORY_HEADER
} from '@shared/easyideaDomainMcp'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockOpenCodeGenerate = vi.fn()
const mockOpenCodeGetSession = vi.fn()
const mockLegacyCompletions = vi.fn()

vi.mock('@renderer/services/EasyIdeaDomainMcpRendererService', () => ({
  listHiddenDomainToolNamesForModule: (moduleKey?: string) =>
    moduleKey === 'writing' ? ['datahub_create_item', 'coding_run'] : []
}))

vi.mock('plotly.js-dist-min', () => ({
  default: {}
}))

vi.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({
      debug: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      warn: vi.fn()
    })
  }
}))

vi.mock('@renderer/config/models', () => ({
  EMPTY_MODEL: { id: '', name: '', provider: '' },
  SYSTEM_MODELS: new Proxy(
    { defaultModel: [], easyidea: [], 'easyidea-enterprise': [] },
    {
      get: (target, key: string) => (key in target ? target[key as keyof typeof target] : [])
    }
  ),
  isEasyIdeaEnterpriseImageModel: vi.fn(() => false),
  isEasyIdeaTopImageModel: vi.fn(() => false),
  isGenerateImageModel: vi.fn(() => false),
  isTextToImageModel: vi.fn(() => false),
  isValidModel: vi.fn(() => true)
}))

vi.mock('@renderer/config/models/default', () => ({
  EMPTY_MODEL: { id: '', name: '', provider: '' },
  SYSTEM_MODELS: new Proxy(
    { defaultModel: [], easyidea: [], 'easyidea-enterprise': [] },
    {
      get: (target, key: string) => (key in target ? target[key as keyof typeof target] : [])
    }
  )
}))

vi.mock('@renderer/utils', () => ({
  uuid: vi.fn(() => 'uuid-1')
}))

vi.mock('../AcademicSearchService', () => ({
  AcademicSearchService: {
    search: vi.fn()
  }
}))

vi.mock('../AuthService', () => ({
  default: {
    authFetch: vi.fn()
  }
}))

vi.mock('../EasyIdeaAiQuotaDialogService', () => ({
  showEasyIdeaNoValidModelConfiguredDialog: vi.fn().mockResolvedValue(false),
  showEasyIdeaTrialQuotaExceededDialog: vi.fn().mockResolvedValue(false)
}))

vi.mock('../AssistantService', () => ({
  getDefaultAssistant: vi.fn(() => ({ id: 'assistant-1', name: 'Test', settings: {} })),
  getDefaultModel: vi.fn(() => ({ id: 'model-1', name: 'Model 1', provider: 'provider-1' })),
  getProviderByModel: vi.fn(() => ({ id: 'provider-1', name: 'Provider 1', type: 'openai' })),
  getQuickModel: vi.fn(() => undefined)
}))

vi.mock('../OpenCodeConversationBridge', async () => {
  const actual = await vi.importActual('../OpenCodeConversationBridge')
  return {
    ...actual,
    openCodeConversationBridge: {
      canUse: vi.fn(() => true),
      generate: mockOpenCodeGenerate,
      getSession: mockOpenCodeGetSession,
      reset: vi.fn()
    }
  }
})

vi.mock('../../aiCore/index_new', () => ({
  default: vi.fn().mockImplementation(() => ({
    completions: mockLegacyCompletions,
    getActualProvider: vi.fn(() => ({ id: 'provider-1', name: 'Provider 1', type: 'openai' }))
  }))
}))

describe('EasyIdeaAiService OpenCode integration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockOpenCodeGenerate.mockResolvedValue({ text: 'ok' })
    mockOpenCodeGetSession.mockResolvedValue({ title: 'Existing specific title' })
    mockLegacyCompletions.mockReset()
    Object.assign(window, {
      api: {
        apiServer: {
          getStatus: vi.fn().mockResolvedValue({
            config: {
              apiKey: 'api-key-1',
              host: '127.0.0.1',
              port: 23333
            },
            running: true
          }),
          start: vi.fn().mockResolvedValue(undefined)
        }
      }
    })
  })

  it('sends qualified provider:model ids to OpenCode conversations', async () => {
    const { EasyIdeaAiService } = await import('../EasyIdeaAiService')
    mockOpenCodeGenerate.mockResolvedValueOnce({ sessionId: 'session-from-opencode', text: 'ok' })

    const result = await EasyIdeaAiService.generateWithHistory({
      messages: [{ role: 'user', content: 'hello' }],
      model: { id: 'deepseek-chat', name: 'DeepSeek Chat', provider: 'provider-1' } as any,
      stream: false,
      systemPrompt: 'system',
      allowLegacyFallback: false
    })

    expect(result.text).toBe('ok')
    expect(result.sessionId).toBe('session-from-opencode')
    expect(mockOpenCodeGenerate).toHaveBeenCalledWith(
      expect.objectContaining({
        enableWebSearch: true,
        modelId: 'provider-1:deepseek-chat'
      })
    )
  })

  it('injects interaction directives only for explicit assistant surfaces', async () => {
    const { EasyIdeaAiService } = await import('../EasyIdeaAiService')

    await EasyIdeaAiService.generateWithHistory({
      chatMode: 'vibe',
      messages: [{ role: 'user', content: 'hello' }],
      model: { id: 'deepseek-chat', name: 'DeepSeek Chat', provider: 'provider-1' } as any,
      stream: false,
      surface: 'assistant',
      systemPrompt: 'system'
    })

    const injectedPrompt = mockOpenCodeGenerate.mock.calls[0][0].systemPrompt
    expect(injectedPrompt).toContain('system')
    expect(injectedPrompt).toMatch(/EasyIdea (user language|用户语言|ユーザー言語)/)
    expect(injectedPrompt).toContain('EasyIdea OpenCode 交互节奏')
    expect(injectedPrompt).toContain('复杂、多步骤、长时间或多工具任务应在第一批实质工具调用前使用 TodoWrite')
    expect(injectedPrompt).toContain('MCP 只做确定性数据访问')

    vi.clearAllMocks()
    mockOpenCodeGenerate.mockResolvedValue({ text: 'ok' })

    await EasyIdeaAiService.generateWithHistory({
      messages: [{ role: 'user', content: 'hello' }],
      model: { id: 'deepseek-chat', name: 'DeepSeek Chat', provider: 'provider-1' } as any,
      stream: false,
      systemPrompt: 'system'
    })

    expect(mockOpenCodeGenerate.mock.calls[0][0].systemPrompt).toBe('system')
  })

  it('forwards workspace MCP, module key, working directory, and file parts to OpenCode', async () => {
    const { EasyIdeaAiService } = await import('../EasyIdeaAiService')

    const generate = EasyIdeaAiService.createChatGenerateFn({
      systemPrompt: 'system',
      projectId: 'project-1',
      moduleKey: 'idea',
      surface: 'assistant',
      surfaceSessionKey: 'surface-session-1',
      sessionId: () => 'session-1',
      workingDirectory: 'F:/workspace/repo',
      mcpServers: [
        {
          args: ['tool'],
          command: 'uvx',
          id: 'workspace-mcp',
          isActive: true,
          name: 'Workspace MCP',
          type: 'stdio'
        } as any
      ]
    })

    const result = await generate([
      {
        role: 'user',
        content: [
          {
            type: 'file',
            filename: 'selected-context.md',
            mime: 'text/markdown',
            url: 'data:text/markdown;base64,SGVsbG8='
          },
          { type: 'text', text: '扩展这个节点' }
        ]
      }
    ])

    expect(result).toBe('ok')
    expect(mockOpenCodeGenerate).toHaveBeenCalledWith(
      expect.objectContaining({
        workingDirectory: 'F:/workspace/repo',
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'file',
                filename: 'selected-context.md',
                mime: 'text/markdown',
                url: 'data:text/markdown;base64,SGVsbG8='
              },
              { type: 'text', text: '扩展这个节点' }
            ]
          }
        ],
        mcpServers: expect.arrayContaining([
          expect.objectContaining({ id: 'workspace-mcp', command: 'uvx', args: ['tool'] }),
          // Built-in servers live behind the API server's auth and need an encoded id to match /v1/mcps/:server_id/mcp
          expect.objectContaining({
            id: 'builtin:@easyidea/memory',
            baseUrl: 'http://127.0.0.1:23333/v1/mcps/builtin%3A%40easyidea%2Fmemory/mcp',
            headers: { 'x-api-key': 'api-key-1' },
            oauth: false
          }),
          expect.objectContaining({
            id: 'easyidea-domain',
            // 模块/会话不进请求头（否则每次切换都会让 OpenCode 重载），改随 domainContext 登记
            headers: {
              'x-api-key': 'api-key-1',
              'x-ei-project-id': 'project-1',
              'x-ei-session-surface': 'assistant',
              [EASYIDEA_DOMAIN_WORKING_DIRECTORY_HEADER]: 'F%3A%2Fworkspace%2Frepo'
            },
            timeout: EASYIDEA_DOMAIN_MCP_CLIENT_TIMEOUT_SECONDS
          })
        ])
      })
    )
  })

  it('adds global session naming prompt and marks module chat domain MCP context separately', async () => {
    const { EasyIdeaAiService } = await import('../EasyIdeaAiService')

    await EasyIdeaAiService.generateWithHistory({
      chatMode: 'vibe',
      conversationKey: 'easyidea:module-chat:project-1:writing:default',
      messages: [{ role: 'user', content: '帮我总结这篇论文' }],
      model: { id: 'deepseek-chat', name: 'DeepSeek Chat', provider: 'provider-1' } as any,
      moduleKey: 'writing',
      projectId: 'project-1',
      sessionId: 'session-1',
      stream: false,
      surface: 'assistant',
      surfaceSessionKey: 'module-chat:project-1:writing:default',
      systemPrompt: 'system',
      workingDirectory: 'F:/workspace/repo'
    })

    const openCodeInput = mockOpenCodeGenerate.mock.calls[0][0]
    expect(openCodeInput.systemPrompt).toContain('## EasyIdea Session Naming')
    expect(openCodeInput.systemPrompt).toContain('easyidea-domain_session_rename')
    expect(openCodeInput.mcpServers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'easyidea-domain',
          headers: expect.objectContaining({
            'x-ei-project-id': 'project-1',
            'x-ei-session-surface': 'module-chat',
            [EASYIDEA_DOMAIN_WORKING_DIRECTORY_HEADER]: 'F%3A%2Fworkspace%2Frepo'
          })
        })
      ])
    )
    const domainHeaders = openCodeInput.mcpServers.find((server: any) => server.id === 'easyidea-domain').headers
    expect(domainHeaders).not.toHaveProperty('x-ei-module-key')
    expect(domainHeaders).not.toHaveProperty('x-ei-session-id')
    expect(domainHeaders).not.toHaveProperty('x-ei-surface-session-key')
    expect(openCodeInput.domainContext).toEqual({
      hiddenToolNames: ['datahub_create_item', 'coding_run'],
      moduleKey: 'writing',
      projectId: 'project-1',
      surface: 'module-chat',
      surfaceSessionKey: 'module-chat:project-1:writing:default'
    })
  })

  it('keeps module chat session naming in the normal OpenCode turn without a hidden bootstrap call', async () => {
    const { EasyIdeaAiService } = await import('../EasyIdeaAiService')
    mockOpenCodeGetSession.mockResolvedValueOnce({
      title:
        'EasyIdea · writing · b2d61072-bfff-4949-8e80-8e272ffead27 · easyidea-enterprise:easyidea-enterprise-expert-agent'
    })

    await EasyIdeaAiService.generateWithHistory({
      chatMode: 'vibe',
      conversationKey: 'easyidea:module-chat:project-1:writing:default',
      messages: [{ role: 'user', content: '帮我总结这篇论文' }],
      model: { id: 'deepseek-chat', name: 'DeepSeek Chat', provider: 'provider-1' } as any,
      moduleKey: 'writing',
      projectId: 'project-1',
      sessionId: 'session-1',
      stream: false,
      surface: 'assistant',
      surfaceSessionKey: 'module-chat:project-1:writing:default',
      systemPrompt: 'system',
      workingDirectory: 'F:/workspace/repo'
    })

    expect(mockOpenCodeGenerate).toHaveBeenCalledTimes(1)
    const normalInput = mockOpenCodeGenerate.mock.calls[0][0]
    expect(normalInput.systemPrompt).toContain('## EasyIdea Rename Current Session First')
    expect(normalInput.systemPrompt.indexOf('## EasyIdea Rename Current Session First')).toBeLessThan(
      normalInput.systemPrompt.indexOf('system')
    )
    expect(normalInput.systemPrompt).toContain('## EasyIdea Session Naming')
    expect(normalInput.systemPrompt).toContain('MUST call easyidea-domain_session_rename exactly once')
    expect(normalInput.systemPrompt).toContain(
      'Your first action in this normal user turn MUST be to call easyidea-domain_session_rename once'
    )
    expect(normalInput.systemPrompt).toContain('normal user turn')
    expect(normalInput.messages).toEqual([
      expect.objectContaining({
        role: 'user',
        content: '帮我总结这篇论文'
      })
    ])
    expect(normalInput.sessionId).toBe('session-1')
    expect(normalInput.mcpServers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'easyidea-domain',
          headers: expect.objectContaining({
            'x-ei-session-surface': 'module-chat',
            [EASYIDEA_DOMAIN_WORKING_DIRECTORY_HEADER]: 'F%3A%2Fworkspace%2Frepo'
          })
        })
      ])
    )
  })

  it('forces first-turn module chat session rename without precreating an OpenCode session', async () => {
    const { EasyIdeaAiService } = await import('../EasyIdeaAiService')

    await EasyIdeaAiService.generateWithHistory({
      chatMode: 'vibe',
      conversationKey: 'easyidea:module-chat:project-1:journals:default',
      messages: [{ role: 'user', content: '帮我推荐投稿期刊' }],
      model: { id: 'deepseek-chat', name: 'DeepSeek Chat', provider: 'provider-1' } as any,
      moduleKey: 'journals',
      projectId: 'project-1',
      sessionTitle: 'EasyIdea · module-chat · project-1 · journals::default · 会话 · 6月9日 19:51',
      stream: false,
      surface: 'assistant',
      surfaceSessionKey: 'module-chat:project-1:journals:default',
      systemPrompt: 'system',
      workingDirectory: 'F:/workspace/repo'
    })

    expect(mockOpenCodeGenerate).toHaveBeenCalledTimes(1)
    const openCodeInput = mockOpenCodeGenerate.mock.calls[0][0]
    expect(openCodeInput.sessionId).toBeUndefined()
    expect(openCodeInput.systemPrompt).toContain('## EasyIdea Session Naming')
    expect(openCodeInput.systemPrompt).toContain('## EasyIdea Rename Current Session First')
    expect(openCodeInput.systemPrompt).toContain('easyidea-domain_session_rename')
    expect(openCodeInput.mcpServers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'easyidea-domain',
          headers: expect.objectContaining({
            'x-ei-session-surface': 'module-chat'
          })
        })
      ])
    )
    expect(openCodeInput.domainContext).toEqual(
      expect.objectContaining({
        moduleKey: 'journals',
        surface: 'module-chat',
        surfaceSessionKey: 'module-chat:project-1:journals:default'
      })
    )
  })

  it('does not fall back to legacy completions when OpenCode fails', async () => {
    const { EasyIdeaAiService } = await import('../EasyIdeaAiService')
    mockOpenCodeGenerate.mockRejectedValueOnce(new Error('opencode failed'))

    const result = await EasyIdeaAiService.generateWithHistory({
      messages: [{ role: 'user', content: 'hello' }],
      model: { id: 'deepseek-chat', name: 'DeepSeek Chat', provider: 'provider-1' } as any,
      stream: false,
      systemPrompt: 'system'
    })

    expect(result.text).toBe('')
    expect(result.error?.message).toBe('opencode failed')
    expect(mockLegacyCompletions).not.toHaveBeenCalled()
  })
})
