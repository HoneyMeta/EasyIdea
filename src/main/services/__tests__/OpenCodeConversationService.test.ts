import { EventEmitter } from 'node:events'
import type * as NodeFs from 'node:fs'
import type * as NodeOs from 'node:os'
import * as path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('node:fs', async () => {
  const actual = await vi.importActual<typeof NodeFs>('node:fs')
  return {
    ...actual,
    default: actual
  }
})

vi.mock('node:os', async () => {
  const actual = await vi.importActual<typeof NodeOs>('node:os')
  return {
    ...actual,
    default: actual
  }
})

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

vi.mock('@main/apiServer/utils', () => ({
  getAvailableProviders: vi.fn(async () => []),
  validateModelId: vi.fn()
}))

vi.mock('@main/services/ReduxService', () => ({
  reduxService: { select: vi.fn(async () => undefined) }
}))

vi.mock('@main/constant', () => ({
  isWin: true
}))

// DesktopPetService pulls in WindowService → ThemeService → main/config (electron app paths),
// which cannot load under vitest; the conversation service only forwards events to it.
vi.mock('@main/services/DesktopPetService', () => ({
  desktopPetService: { recordConversationEvent: vi.fn() }
}))

vi.mock('@main/services/opencode/providerConfig', () => ({
  buildOpenCodeProviderConfig: vi.fn(),
  // 推理力度默认档：不传 variant
  resolveOpenCodeReasoningEffortSetting: vi.fn(async () => 'default'),
  resolveOpenCodeReasoningVariant: vi.fn(() => undefined)
}))

vi.mock('@main/utils/process', () => ({
  findExecutable: vi.fn()
}))

vi.mock('@shared/config/constant', () => ({
  HOME_EASYIDEA_DIR: 'F:/tmp/home-easyidea'
}))

vi.mock('@shared/IpcChannel', () => ({
  IpcChannel: {
    OpenCodeConversation_Event: 'opencode-conversation:event'
  }
}))

vi.mock('@shared/utils', () => ({
  getFunctionalKeys: vi.fn((value?: Record<string, unknown>) => (value ? Object.keys(value) : [])),
  parseJSONC: vi.fn((raw: string) => JSON.parse(raw))
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    // the service writes its debug log here
    getPath: vi.fn(() => `${process.env.TMPDIR || process.env.TEMP || '/tmp'}/easyidea-conversation-test`)
  }
}))

vi.mock('../agents/plugins/skillRoots', () => ({
  buildOpenCodeSkillPaths: vi.fn(() => [])
}))

vi.mock('../agents/services/common/toolOutput', () => ({
  prepareToolResultChunkForClient: vi.fn(async (chunk: unknown) => chunk)
}))

vi.mock('../agents/services/opencode/launch', () => ({
  buildOpenCodeLaunchSpec: vi.fn(({ args, command }) => ({ args, command, windowsHide: true }))
}))

vi.mock('../agents/services/opencode/permissions', () => ({
  buildOpenCodeSessionPermissionRules: vi.fn(() => []),
  resolveOpenCodePermissionDecision: vi.fn()
}))

vi.mock('../agents/services/opencode/transform', () => ({
  OpenCodeEventTransformer: vi.fn()
}))

// The engine runs in a utility process in production; here every in-process request goes to the
// stubbed global fetch, except the per-directory config push, which is recorded for assertions.
const engineConfigPushes = vi.hoisted(() => [] as Array<{ directory: string; config: any }>)
vi.mock('@main/services/opencode/OpenCodeHostService', () => ({
  openCodeHostService: { ensureStarted: vi.fn(async () => ({ type: 'ready' })), restartWhenIdle: vi.fn() },
  openCodeFetch: vi.fn(async (input: any, init?: any) => {
    const url = typeof input === 'string' ? input : String(input?.url ?? input)
    if (url.endsWith('/easyidea/location-config')) {
      engineConfigPushes.push(JSON.parse(String(init?.body ?? '{}')))
      return new Response('true', { status: 200 })
    }
    return (globalThis.fetch as any)(input, init)
  })
}))

vi.mock('../EasyIdeaDomainMcpService', () => ({
  easyIdeaDomainMcpService: {
    bindSurfaceSession: vi.fn(),
    clearSurfaceSessionBinding: vi.fn()
  }
}))

import { validateModelId } from '@main/apiServer/utils'
import { buildOpenCodeProviderConfig } from '@main/services/opencode/providerConfig'
import { reduxService } from '@main/services/ReduxService'
import {
  EASYIDEA_MANAGED_EXPERT_AGENT_OUTPUT_LIMIT,
  EASYIDEA_PERSONAL_CONTEXT_LIMIT
} from '@shared/config/modelContextLimits'
import { EASYIDEA_DOMAIN_MCP_CLIENT_TIMEOUT_SECONDS } from '@shared/easyideaDomainMcp'
import { DEFAULT_OPENCODE_MEMORY_GLOBAL_CONFIG } from '@shared/openCodeMemory'

import { OpenCodeEventTransformer } from '../agents/services/opencode/transform'
import { easyIdeaDomainMcpService } from '../EasyIdeaDomainMcpService'
import { buildOpenCodeChildEnv } from '../opencode/childEnv'
import {
  buildOpenCodePromptToolToggles,
  isContinueAnswerLabel,
  isRoutineOpenCodeServerStderr,
  OpenCodeConversationService,
  resolveOpenCodeDebugLogEnabled,
  resolveOpenCodeModelLimits,
  resolveOpenCodeServerStartTimeout
} from '../OpenCodeConversationService'
import { openCodeMemoryService } from '../OpenCodeMemoryService'

describe('OpenCodeConversationService', () => {
  it('bootstraps the metadata config with the user model when the EasyIdea provider has no credentials', async () => {
    const service = new OpenCodeConversationService()
    vi.mocked(reduxService.select).mockResolvedValueOnce({ id: 'gpt-6.2-sol', provider: 'nomissapi' })
    vi.mocked(validateModelId).mockImplementation(async (id: string) => {
      const [providerId, modelId] = id.split(':')
      return {
        valid: true,
        provider: { id: providerId, name: providerId, models: [{ id: modelId, name: modelId }] },
        modelId
      } as any
    })
    vi.mocked(buildOpenCodeProviderConfig).mockImplementation(async (input: any) => {
      if (input.provider.id === 'easyidea')
        throw new Error("Provider 'easyidea' is missing credentials for OpenCode runtime")
      return { options: {}, binding: {} } as any
    })
    vi.spyOn(service as any, 'buildProviderKey').mockReturnValue('provider-key')
    const write = vi.spyOn(service as any, 'writeOpenCodeConfig').mockImplementation(() => undefined)

    await expect((service as any).ensureBootstrapConfig('F:/tmp/project')).resolves.toBeUndefined()
    expect(write).toHaveBeenCalledTimes(1)
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ modelId: 'gpt-6.2-sol' }))

    // nothing usable: metadata operations keep the existing config instead of failing
    vi.mocked(buildOpenCodeProviderConfig).mockRejectedValue(new Error('missing credentials'))
    write.mockClear()
    await expect((service as any).ensureBootstrapConfig('F:/tmp/project')).resolves.toBeUndefined()
    expect(write).not.toHaveBeenCalled()
  })

  const tempDirs: string[] = []

  beforeEach(() => {
    vi.useFakeTimers()
    engineConfigPushes.length = 0
  })

  afterEach(async () => {
    const realFs = await vi.importActual<typeof NodeFs>('node:fs')

    vi.clearAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()
      if (dir && realFs.existsSync(dir)) {
        realFs.rmSync(dir, { force: true, recursive: true })
      }
    }
  })

  it('emits a started event before async bootstrapping begins', async () => {
    const service = new OpenCodeConversationService()
    const runSpy = vi.spyOn(service as any, 'run').mockResolvedValue(undefined)
    const sender = {
      isDestroyed: vi.fn(() => false),
      send: vi.fn()
    }

    const requestId = await service.start({ sender } as any, {
      requestId: 'request-1',
      messages: [{ role: 'user', content: 'hello' }],
      modelId: 'provider:model',
      systemPrompt: 'system'
    })

    expect(requestId).toBe('request-1')
    expect(sender.send).toHaveBeenCalledWith('opencode-conversation:event', {
      requestId: 'request-1',
      type: 'started',
      conversationKey: 'easyidea-ephemeral:request-1'
    })
    expect(runSpy).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(0)

    expect(runSpy).toHaveBeenCalledTimes(1)
    expect(runSpy).toHaveBeenCalledWith(
      sender,
      'request-1',
      expect.objectContaining({ requestId: 'request-1' }),
      expect.any(AbortSignal)
    )
  })

  it('reuses the same OpenCode session when only the system prompt changes', async () => {
    const service = new OpenCodeConversationService()
    const sender = {
      isDestroyed: vi.fn(() => false),
      send: vi.fn()
    }
    const cleanup = vi.fn()
    const signal = new AbortController().signal

    vi.spyOn(service as any, 'resolveWorkingDirectory').mockReturnValue('F:/tmp/project')
    vi.spyOn(service as any, 'prepareConfig').mockResolvedValue({
      binding: { endpointClass: 'openai-chat', preferredNpm: '@ai-sdk/openai-compatible', source: 'provider-default' },
      cleanup,
      fingerprint: 'fp-1',
      modelRef: { providerID: 'provider', modelID: 'model' }
    })
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    const resolveSessionIdSpy = vi
      .spyOn(service as any, 'resolveSessionId')
      .mockImplementation(async (input: any) => input.lastSessionId || 'session-1')
    vi.spyOn(service as any, 'openEventStream').mockResolvedValue({
      abort: vi.fn(),
      done: Promise.resolve('completed'),
      text: 'ok'
    })
    vi.spyOn(service as any, 'sendPrompt').mockResolvedValue(undefined)
    const buildPromptPartsSpy = vi.spyOn(service as any, 'buildPromptParts')

    await (service as any).run(
      sender,
      'request-1',
      {
        conversationKey: 'easyidea:writing:1:default:vibe',
        messages: [{ role: 'user', content: 'first turn' }],
        modelId: 'provider:model',
        systemPrompt: 'system prompt v1',
        workingDirectory: 'F:/tmp/project'
      },
      signal
    )

    await (service as any).run(
      sender,
      'request-2',
      {
        conversationKey: 'easyidea:writing:1:default:vibe',
        messages: [
          { role: 'user', content: 'first turn' },
          { role: 'assistant', content: 'done' },
          { role: 'user', content: 'second turn' }
        ],
        modelId: 'provider:model',
        systemPrompt: 'system prompt v2 with updated file preview',
        workingDirectory: 'F:/tmp/project'
      },
      signal
    )

    expect(resolveSessionIdSpy).toHaveBeenNthCalledWith(2, expect.objectContaining({ lastSessionId: 'session-1' }))
    expect(buildPromptPartsSpy).toHaveBeenNthCalledWith(2, expect.objectContaining({ hasExistingSession: true }))
    const secondParts = buildPromptPartsSpy.mock.results[1]?.value as Array<{ type: string; text?: string }>
    expect(secondParts).toEqual([{ type: 'text', text: 'second turn' }])
    expect(cleanup).toHaveBeenCalledTimes(2)
  })

  it('prefers an explicit OpenCode session over the existing conversation binding', async () => {
    const service = new OpenCodeConversationService()
    const sender = {
      isDestroyed: vi.fn(() => false),
      send: vi.fn()
    }
    const cleanup = vi.fn()
    const signal = new AbortController().signal

    vi.spyOn(service as any, 'resolveWorkingDirectory').mockReturnValue('F:/tmp/project')
    vi.spyOn(service as any, 'prepareConfig').mockResolvedValue({
      binding: { endpointClass: 'openai-chat', preferredNpm: '@ai-sdk/openai-compatible', source: 'provider-default' },
      cleanup,
      fingerprint: 'fp-1',
      modelRef: { providerID: 'provider', modelID: 'model' }
    })
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    const resolveSessionIdSpy = vi
      .spyOn(service as any, 'resolveSessionId')
      .mockImplementation(async (input: any) => input.lastSessionId || 'session-old')
    vi.spyOn(service as any, 'openEventStream').mockResolvedValue({
      abort: vi.fn(),
      done: Promise.resolve('completed'),
      text: 'ok'
    })
    const sendPromptSpy = vi.spyOn(service as any, 'sendPrompt').mockResolvedValue(undefined)
    const buildPromptPartsSpy = vi.spyOn(service as any, 'buildPromptParts')

    await (service as any).run(
      sender,
      'request-1',
      {
        conversationKey: 'easyidea:module-chat:project-1:journals:default',
        messages: [{ role: 'user', content: 'first turn' }],
        modelId: 'provider:model',
        systemPrompt: 'system prompt',
        workingDirectory: 'F:/tmp/project'
      },
      signal
    )

    await (service as any).run(
      sender,
      'request-2',
      {
        conversationKey: 'easyidea:module-chat:project-1:journals:default',
        messages: [{ role: 'user', content: 'help me recommend journals' }],
        modelId: 'provider:model',
        sessionId: 'session-new',
        systemPrompt: 'system prompt',
        workingDirectory: 'F:/tmp/project'
      },
      signal
    )

    expect(resolveSessionIdSpy).toHaveBeenNthCalledWith(1, expect.objectContaining({ lastSessionId: undefined }))
    expect(resolveSessionIdSpy).toHaveBeenNthCalledWith(2, expect.objectContaining({ lastSessionId: 'session-new' }))
    expect(sendPromptSpy).toHaveBeenNthCalledWith(2, expect.objectContaining({ sessionId: 'session-new' }))
    expect(buildPromptPartsSpy).toHaveBeenNthCalledWith(2, expect.objectContaining({ hasExistingSession: true }))
    expect((service as any).conversations.get('easyidea:module-chat:project-1:journals:default')).toEqual(
      expect.objectContaining({
        sessionId: 'session-new'
      })
    )
    expect(easyIdeaDomainMcpService.bindSurfaceSession).toHaveBeenCalledWith({
      sessionId: 'session-new',
      surfaceSessionKey: 'easyidea:module-chat:project-1:journals:default'
    })
    expect(easyIdeaDomainMcpService.bindSurfaceSession).toHaveBeenCalledWith({
      sessionId: 'session-new',
      surfaceSessionKey: 'module-chat:project-1:journals:default'
    })
    expect(cleanup).toHaveBeenCalledTimes(2)
  })

  it('reuses an explicit OpenCode session when the model changes', async () => {
    const service = new OpenCodeConversationService()
    const sender = {
      isDestroyed: vi.fn(() => false),
      send: vi.fn()
    }
    const cleanup = vi.fn()
    const signal = new AbortController().signal

    vi.spyOn(service as any, 'resolveWorkingDirectory').mockReturnValue('F:/tmp/project')
    vi.spyOn(service as any, 'prepareConfig').mockImplementation(async (input: unknown) => {
      const { modelId } = input as { modelId: string }
      return {
        binding: {
          endpointClass: 'openai-chat',
          preferredNpm: '@ai-sdk/openai-compatible',
          source: 'provider-default'
        },
        cleanup,
        fingerprint: `fp:${modelId}`,
        modelRef:
          modelId === 'easyidea-enterprise:easyidea-enterprise-expert-agent'
            ? { providerID: 'easyidea-enterprise', modelID: 'easyidea-enterprise-expert-agent' }
            : { providerID: 'easyidea', modelID: 'easyidea-expert-agent' }
      }
    })
    const ensureServerSpy = vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => ''
    })
    vi.stubGlobal('fetch', fetchMock)
    const resolveSessionIdSpy = vi
      .spyOn(service as any, 'resolveSessionId')
      .mockImplementation(async (input: any) => input.lastSessionId || 'session-enterprise')
    vi.spyOn(service as any, 'openEventStream').mockResolvedValue({
      abort: vi.fn(),
      done: Promise.resolve('completed'),
      text: 'ok'
    })
    const sendPromptSpy = vi.spyOn(service as any, 'sendPrompt').mockResolvedValue(undefined)
    const buildPromptPartsSpy = vi.spyOn(service as any, 'buildPromptParts')

    await (service as any).run(
      sender,
      'request-1',
      {
        conversationKey: 'easyidea:module-chat:writing:project-1:session-personal',
        messages: [{ role: 'user', content: 'first turn' }],
        modelId: 'easyidea:easyidea-expert-agent',
        sessionId: 'session-personal',
        systemPrompt: 'system prompt',
        workingDirectory: 'F:/tmp/project'
      },
      signal
    )

    await (service as any).run(
      sender,
      'request-2',
      {
        conversationKey: 'easyidea:module-chat:writing:project-1:session-personal',
        messages: [{ role: 'user', content: 'enterprise turn' }],
        modelId: 'easyidea-enterprise:easyidea-enterprise-expert-agent',
        sessionId: 'session-personal',
        systemPrompt: 'enterprise system prompt',
        workingDirectory: 'F:/tmp/project'
      },
      signal
    )

    expect(ensureServerSpy).toHaveBeenNthCalledWith(
      1,
      'fp:easyidea:easyidea-expert-agent',
      expect.anything(),
      undefined
    )
    expect(ensureServerSpy).toHaveBeenNthCalledWith(
      2,
      'fp:easyidea:easyidea-expert-agent',
      expect.anything(),
      undefined
    )
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4096/instance/dispose',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'x-opencode-directory': encodeURIComponent('F:/tmp/project')
        })
      })
    )
    expect(resolveSessionIdSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ lastSessionId: 'session-personal' })
    )
    expect(resolveSessionIdSpy).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ lastSessionId: 'session-personal' })
    )
    expect(sendPromptSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        model: { providerID: 'easyidea-enterprise', modelID: 'easyidea-enterprise-expert-agent' },
        sessionId: 'session-personal'
      })
    )
    expect(buildPromptPartsSpy).toHaveBeenNthCalledWith(2, expect.objectContaining({ hasExistingSession: true }))
    expect(cleanup).toHaveBeenCalledTimes(2)
  })

  it('prepares memory config when bootstrapping an explicit session', async () => {
    const service = new OpenCodeConversationService()
    const cleanup = vi.fn()
    const memory = {
      globalConfig: { enabled: false },
      projectConfig: {
        autoCaptureEnabled: false,
        injectProjectMemoryEnabled: true,
        memoryEnabled: true
      },
      projectId: 'project-1',
      projectName: 'SIGPRO1103'
    }
    const prepareConfigSpy = vi.spyOn(service as any, 'prepareConfig').mockResolvedValue({
      binding: { endpointClass: 'openai-chat', preferredNpm: '@ai-sdk/openai-compatible', source: 'provider-default' },
      cleanup,
      fingerprint: 'fp-with-memory',
      memory: {
        cleanup: vi.fn(),
        configPath: 'F:/tmp/memory/project/opencode-mem.jsonc',
        enabled: true,
        globalConfig: { enabled: false },
        projectConfig: memory.projectConfig,
        storagePath: 'F:/tmp/memory/data'
      },
      memoryConfigPath: 'F:/tmp/memory/project/opencode-mem.jsonc',
      modelRef: { providerID: 'provider', modelID: 'model' }
    })
    vi.spyOn(service as any, 'resolveConversationWorkingDirectory').mockReturnValue('F:/tmp/project')
    const ensureServerSpy = vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    vi.spyOn(service as any, 'ensureServerInstanceConfigFresh').mockResolvedValue({
      refreshed: false
    })
    vi.spyOn(service as any, 'resolveSessionId').mockResolvedValue('session-1')

    const result = await (service as any).ensureSession({} as any, {
      conversationKey: 'researchclaw:topic-1:vibe',
      memory,
      modelId: 'provider:model',
      sessionId: 'session-1',
      workingDirectory: 'F:/tmp/project'
    })

    expect(result).toEqual({ conversationKey: 'researchclaw:topic-1:vibe', sessionId: 'session-1' })
    expect(prepareConfigSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: 'F:/tmp/project',
        memory
      })
    )
    expect(ensureServerSpy).toHaveBeenCalledWith(
      'fp-with-memory',
      expect.anything(),
      'F:/tmp/memory/project/opencode-mem.jsonc'
    )
    expect((service as any).sessionFingerprints.get('session-1')).toEqual(
      expect.objectContaining({
        // 服务端统一把带盘符的路径规范成正斜杠形式（与平台无关）
        memoryConfigPath: 'F:/tmp/memory/project/opencode-mem.jsonc'
      })
    )
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  it('reuses the conversation session when the model changes without an explicit session id', async () => {
    const service = new OpenCodeConversationService()
    const sender = {
      isDestroyed: vi.fn(() => false),
      send: vi.fn()
    }
    const cleanup = vi.fn()
    const signal = new AbortController().signal

    vi.spyOn(service as any, 'resolveWorkingDirectory').mockReturnValue('F:/tmp/project')
    vi.spyOn(service as any, 'prepareConfig').mockImplementation(async (input: unknown) => {
      const { modelId } = input as { modelId: string }
      return {
        binding: {
          endpointClass: 'openai-chat',
          preferredNpm: '@ai-sdk/openai-compatible',
          source: 'provider-default'
        },
        cleanup,
        fingerprint: `fp:${modelId}`,
        modelRef:
          modelId === 'easyidea-enterprise:easyidea-enterprise-expert-agent'
            ? { providerID: 'easyidea-enterprise', modelID: 'easyidea-enterprise-expert-agent' }
            : { providerID: 'easyidea', modelID: 'easyidea-expert-agent' }
      }
    })
    const ensureServerSpy = vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => ''
    })
    vi.stubGlobal('fetch', fetchMock)
    const resolveSessionIdSpy = vi
      .spyOn(service as any, 'resolveSessionId')
      .mockImplementation(async (input: any) => input.lastSessionId || 'session-1')
    vi.spyOn(service as any, 'openEventStream').mockResolvedValue({
      abort: vi.fn(),
      done: Promise.resolve('completed'),
      text: 'ok'
    })
    vi.spyOn(service as any, 'sendPrompt').mockResolvedValue(undefined)
    const buildPromptPartsSpy = vi.spyOn(service as any, 'buildPromptParts')

    await (service as any).run(
      sender,
      'request-1',
      {
        conversationKey: 'easyidea:module-chat:project-1:writing:default',
        messages: [{ role: 'user', content: 'first turn' }],
        modelId: 'easyidea:easyidea-expert-agent',
        systemPrompt: 'system prompt',
        workingDirectory: 'F:/tmp/project'
      },
      signal
    )

    await (service as any).run(
      sender,
      'request-2',
      {
        conversationKey: 'easyidea:module-chat:project-1:writing:default',
        messages: [
          { role: 'user', content: 'first turn' },
          { role: 'assistant', content: 'done' },
          { role: 'user', content: 'enterprise turn' }
        ],
        modelId: 'easyidea-enterprise:easyidea-enterprise-expert-agent',
        systemPrompt: 'enterprise system prompt',
        workingDirectory: 'F:/tmp/project'
      },
      signal
    )

    expect(resolveSessionIdSpy).toHaveBeenNthCalledWith(1, expect.objectContaining({ lastSessionId: undefined }))
    expect(resolveSessionIdSpy).toHaveBeenNthCalledWith(2, expect.objectContaining({ lastSessionId: 'session-1' }))
    expect(ensureServerSpy).toHaveBeenNthCalledWith(
      2,
      'fp:easyidea:easyidea-expert-agent',
      expect.anything(),
      undefined
    )
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4096/instance/dispose',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'x-opencode-directory': encodeURIComponent('F:/tmp/project')
        })
      })
    )
    expect(buildPromptPartsSpy).toHaveBeenNthCalledWith(2, expect.objectContaining({ hasExistingSession: true }))
    const secondParts = buildPromptPartsSpy.mock.results[1]?.value as Array<{ type: string; text?: string }>
    expect(secondParts).toEqual([{ type: 'text', text: 'enterprise turn' }])
    expect(cleanup).toHaveBeenCalledTimes(2)
  })

  it('includes visible renderer history when an explicit session cannot be reused after a cwd change', async () => {
    const service = new OpenCodeConversationService()
    const sender = {
      isDestroyed: vi.fn(() => false),
      send: vi.fn()
    }
    const cleanup = vi.fn()
    const signal = new AbortController().signal
    const resolvedCwds = ['F:/tmp/project-a', 'F:/tmp/project-b']

    vi.spyOn(service as any, 'resolveWorkingDirectory').mockImplementation(
      () => resolvedCwds.shift() || 'F:/tmp/project-b'
    )
    vi.spyOn(service as any, 'prepareConfig').mockResolvedValue({
      binding: { endpointClass: 'openai-chat', preferredNpm: '@ai-sdk/openai-compatible', source: 'provider-default' },
      cleanup,
      fingerprint: 'fp-1',
      modelRef: { providerID: 'provider', modelID: 'model' }
    })
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    const resolveSessionIdSpy = vi
      .spyOn(service as any, 'resolveSessionId')
      .mockImplementation(async (input: any) => input.lastSessionId || 'session-new')
    vi.spyOn(service as any, 'openEventStream').mockResolvedValue({
      abort: vi.fn(),
      done: Promise.resolve('completed'),
      text: 'ok'
    })
    const sendPromptSpy = vi.spyOn(service as any, 'sendPrompt').mockResolvedValue(undefined)
    const buildPromptPartsSpy = vi.spyOn(service as any, 'buildPromptParts')

    await (service as any).run(
      sender,
      'request-1',
      {
        conversationKey: 'researchclaw:session-1:vibe',
        messages: [{ role: 'user', content: 'first turn question' }],
        modelId: 'provider:model',
        sessionId: 'session-1',
        systemPrompt: 'system prompt',
        workingDirectory: 'F:/tmp/project-a'
      },
      signal
    )

    await (service as any).run(
      sender,
      'request-2',
      {
        conversationKey: 'researchclaw:session-1:vibe',
        messages: [
          { role: 'user', content: 'first turn question' },
          { role: 'assistant', content: 'first turn answer' },
          { role: 'user', content: 'what did I just ask?' }
        ],
        modelId: 'provider:model',
        sessionId: 'session-1',
        systemPrompt: 'system prompt',
        workingDirectory: 'F:/tmp/project-b'
      },
      signal
    )

    expect(resolveSessionIdSpy).toHaveBeenNthCalledWith(2, expect.objectContaining({ lastSessionId: undefined }))
    expect(buildPromptPartsSpy).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        hasExistingSession: false,
        includeRendererHistory: true
      })
    )
    const secondPrompt = sendPromptSpy.mock.calls[1]?.[0] as { parts: Array<{ type: string; text?: string }> }
    expect(secondPrompt.parts[0]).toEqual(
      expect.objectContaining({
        type: 'text',
        text: expect.stringContaining('first turn question')
      })
    )
    expect(secondPrompt.parts[0]?.text).toContain('first turn answer')
    expect(secondPrompt.parts[0]?.text).not.toContain('what did I just ask?')
    expect(secondPrompt.parts.at(-1)).toEqual({ type: 'text', text: 'what did I just ask?' })
    expect(cleanup).toHaveBeenCalledTimes(2)
  })

  it('starts a new session with renderer history when a restored session belongs to another directory', async () => {
    const service = new OpenCodeConversationService()
    const sender = {
      isDestroyed: vi.fn(() => false),
      send: vi.fn()
    }
    const cleanup = vi.fn()
    const signal = new AbortController().signal

    vi.spyOn(service as any, 'resolveWorkingDirectory').mockReturnValue('F:/tmp/project-b')
    vi.spyOn(service as any, 'prepareConfig').mockResolvedValue({
      binding: { endpointClass: 'openai-chat', preferredNpm: '@ai-sdk/openai-compatible', source: 'provider-default' },
      cleanup,
      fingerprint: 'fp-1',
      modelRef: { providerID: 'provider', modelID: 'model' }
    })
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    const resolveSessionIdSpy = vi.spyOn(service as any, 'resolveSessionId').mockResolvedValue('session-new')
    vi.spyOn(service as any, 'openEventStream').mockResolvedValue({
      abort: vi.fn(),
      done: Promise.resolve('completed'),
      text: 'ok'
    })
    const sendPromptSpy = vi.spyOn(service as any, 'sendPrompt').mockResolvedValue(undefined)
    const buildPromptPartsSpy = vi.spyOn(service as any, 'buildPromptParts')
    const fetchMock = vi.fn(async (url: string) => {
      if (url === 'http://127.0.0.1:4096/session/session-legacy') {
        return {
          ok: true,
          json: async () => ({ id: 'session-legacy', directory: 'F:/tmp/project-a' }),
          text: async () => ''
        }
      }
      if (url === 'http://127.0.0.1:4096/session/session-new') {
        return {
          ok: true,
          json: async () => ({ id: 'session-new', directory: 'F:/tmp/project-b' }),
          text: async () => ''
        }
      }
      if (url === 'http://127.0.0.1:4096/instance/dispose') {
        return { ok: true, text: async () => '' }
      }
      return { ok: false, text: async () => 'unexpected request' }
    })
    vi.stubGlobal('fetch', fetchMock)

    await (service as any).run(
      sender,
      'request-1',
      {
        conversationKey: 'researchclaw:session-legacy:vibe',
        messages: [
          { role: 'user', content: 'old question' },
          { role: 'assistant', content: 'old answer' },
          { role: 'user', content: 'continue now' }
        ],
        modelId: 'provider:model',
        sessionId: 'session-legacy',
        systemPrompt: 'system prompt',
        workingDirectory: 'F:/tmp/project-b'
      },
      signal
    )

    expect(resolveSessionIdSpy).toHaveBeenCalledWith(expect.objectContaining({ lastSessionId: undefined }))
    expect(buildPromptPartsSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        hasExistingSession: false,
        includeRendererHistory: true
      })
    )
    const prompt = sendPromptSpy.mock.calls[0]?.[0] as {
      parts: Array<{ type: string; text?: string }>
      sessionId: string
    }
    expect(prompt.sessionId).toBe('session-new')
    expect(prompt.parts[0]?.text).toContain('old question')
    expect(prompt.parts[0]?.text).toContain('old answer')
    expect(prompt.parts[0]?.text).not.toContain('continue now')
    expect(prompt.parts.at(-1)).toEqual({ type: 'text', text: 'continue now' })
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  it('routes an explicit reused session to the live server that owns it when the model fingerprint changes', async () => {
    const service = new OpenCodeConversationService()
    const sender = {
      isDestroyed: vi.fn(() => false),
      send: vi.fn()
    }
    const cleanup = vi.fn()
    const signal = new AbortController().signal
    const sessionServer = {
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic old' },
      dispose: vi.fn()
    }

    ;(service as any).serverPool.set('fp-old', {
      activeRequestCount: 0,
      fingerprint: 'fp-old',
      lastUsedAt: 1,
      server: sessionServer
    })
    vi.spyOn(service as any, 'resolveWorkingDirectory').mockReturnValue('F:/tmp/project')
    vi.spyOn(service as any, 'prepareConfig').mockResolvedValue({
      binding: { endpointClass: 'openai-chat', preferredNpm: '@ai-sdk/openai-compatible', source: 'provider-default' },
      cleanup,
      fingerprint: 'fp-enterprise',
      modelRef: { providerID: 'easyidea-enterprise', modelID: 'easyidea-enterprise-expert-agent' }
    })
    const ensureServerSpy = vi.spyOn(service as any, 'ensureServer').mockResolvedValue(sessionServer)
    const resolveSessionIdSpy = vi
      .spyOn(service as any, 'resolveSessionId')
      .mockImplementation(async (input: any) => input.lastSessionId || 'new-session')
    vi.spyOn(service as any, 'openEventStream').mockResolvedValue({
      abort: vi.fn(),
      done: Promise.resolve('completed'),
      text: 'ok'
    })
    const sendPromptSpy = vi.spyOn(service as any, 'sendPrompt').mockResolvedValue(undefined)
    const buildPromptPartsSpy = vi.spyOn(service as any, 'buildPromptParts')
    const fetchMock = vi.fn(async (url: string) => {
      if (url === 'http://127.0.0.1:4096/session/session-1') {
        return { ok: true, text: async () => '' }
      }
      if (url === 'http://127.0.0.1:4096/instance/dispose') {
        return { ok: true, text: async () => '' }
      }
      return { ok: false, text: async () => 'unexpected request' }
    })
    vi.stubGlobal('fetch', fetchMock)

    await (service as any).run(
      sender,
      'request-1',
      {
        conversationKey: 'researchclaw:session-1:vibe',
        messages: [{ role: 'user', content: 'what was my previous message?' }],
        modelId: 'easyidea-enterprise:easyidea-enterprise-expert-agent',
        sessionId: 'session-1',
        systemPrompt: 'system prompt',
        workingDirectory: 'F:/tmp/project'
      },
      signal
    )

    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4096/session/session-1',
      expect.objectContaining({
        headers: expect.objectContaining({
          'x-opencode-directory': encodeURIComponent('F:/tmp/project')
        })
      })
    )
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4096/instance/dispose',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'x-opencode-directory': encodeURIComponent('F:/tmp/project')
        })
      })
    )
    expect(ensureServerSpy).toHaveBeenCalledWith('fp-old', expect.anything(), undefined)
    expect(resolveSessionIdSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: 'http://127.0.0.1:4096',
        lastSessionId: 'session-1'
      })
    )
    expect(sendPromptSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        model: { providerID: 'easyidea-enterprise', modelID: 'easyidea-enterprise-expert-agent' },
        sessionId: 'session-1'
      })
    )
    expect(buildPromptPartsSpy).toHaveBeenCalledWith(expect.objectContaining({ hasExistingSession: true }))
    expect((service as any).sessionFingerprints.get('session-1')).toEqual(
      expect.objectContaining({
        fingerprint: 'fp-old',
        modelId: 'easyidea-enterprise:easyidea-enterprise-expert-agent'
      })
    )
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  it('redacts sensitive prompt text and payload data from debug summaries', () => {
    const service = new OpenCodeConversationService()
    const sentinel = 'SECRET_INTERNAL_PROMPT_SENTINEL'
    const dataUrl = `data:text/plain;base64,${Buffer.from(sentinel).toString('base64')}`

    const rendererMessages = (service as any).summarizeRendererMessages([
      {
        role: 'user',
        content: [
          { type: 'text', text: `please run ${sentinel}` },
          {
            type: 'file',
            filename: 'selected-context.md',
            mime: 'text/markdown',
            url: dataUrl,
            metadata: { secret: sentinel }
          },
          { type: 'image', image: dataUrl }
        ]
      }
    ])
    const promptParts = (service as any).summarizePromptParts([
      { type: 'text', text: `internal ${sentinel}` },
      { type: 'file', filename: 'context.md', mime: 'text/markdown', url: dataUrl }
    ])
    const mcpServers = (service as any).summarizeMcpServers([
      {
        id: 'easyidea-domain',
        name: 'EasyIdea Domain',
        type: 'streamableHttp',
        baseUrl: `https://example.com/${sentinel}`,
        command: `cmd-${sentinel}`,
        headers: {
          Authorization: `Bearer ${sentinel}`,
          'x-ei-module-key': 'writing'
        },
        timeout: 120000
      }
    ])
    const conversationEvent = (service as any).summarizeConversationEvent({
      requestId: 'request-1',
      type: 'chunk',
      chunk: {
        type: 'text-delta',
        text: `text ${sentinel}`,
        delta: `delta ${sentinel}`,
        error: new Error(sentinel),
        output: `output ${sentinel}`
      }
    })
    const textDeltaEvent = (service as any).summarizeConversationEvent({
      requestId: 'request-1',
      type: 'text-delta',
      delta: `delta ${sentinel}`,
      text: `full ${sentinel}`
    })

    const serialized = JSON.stringify({ conversationEvent, mcpServers, promptParts, rendererMessages, textDeltaEvent })
    expect(serialized).not.toContain(sentinel)
    expect(serialized).not.toContain(dataUrl)
    expect(serialized).toContain('textLength')
    expect(serialized).toContain('data-url')
    expect(serialized).toContain('headerKeys')
    expect(serialized).toContain('metadataKeys')
  })

  it('filters routine OpenCode server request stderr instead of logging it as a warning', () => {
    const requestChunk = [
      'INFO  2026-04-22T14:55:22 +12552ms service=server method=GET path=/session/ses_1/message request',
      'INFO  2026-04-22T14:55:22 +0ms service=server status=started method=GET path=/session/ses_1/message request'
    ].join('\n')
    const completedChunk =
      'INFO  2026-04-22T14:55:22 +5ms service=server status=completed duration=5 method=GET path=/session/ses_1/message request'

    expect(isRoutineOpenCodeServerStderr(requestChunk)).toBe(true)
    expect(isRoutineOpenCodeServerStderr(completedChunk)).toBe(true)
    expect(isRoutineOpenCodeServerStderr('ERROR service=server failed')).toBe(false)
  })

  it('recognizes localized OpenCode continuation question labels', () => {
    const service = new OpenCodeConversationService()

    expect(isContinueAnswerLabel('continue')).toBe(true)
    expect(isContinueAnswerLabel('继续')).toBe(true)
    expect(isContinueAnswerLabel('cancel')).toBe(false)
    expect((service as any).resolveAutomaticQuestionAnswers({ questions: [] })).toBeNull()
    expect(
      (service as any).resolveAutomaticQuestionAnswers({
        id: 'question-1',
        questions: [
          {
            header: 'continuation',
            question: 'continue',
            options: [{ value: 'continue' }]
          }
        ]
      })
    ).toEqual([['continue']])
  })

  it('forwards OpenCode todo.updated SSE events to the renderer', async () => {
    const service = new OpenCodeConversationService()
    const sender = { isDestroyed: vi.fn(() => false), send: vi.fn() }
    const frame = `data: ${JSON.stringify({
      type: 'todo.updated',
      properties: {
        todos: [{ active_form: '读取导图', content: '读取项目导图', status: 'in_progress' }]
      }
    })}\n\n`
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(frame))
        controller.close()
      }
    })
    const fetchMock = vi.fn().mockResolvedValue(new Response(stream, { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const sse = await (service as any).openEventStream({
      baseUrl: 'http://127.0.0.1:4096',
      cwd: 'F:/tmp/project',
      headers: { Authorization: 'Basic token' },
      requestId: 'request-1',
      sender,
      sessionId: 'session-1',
      signal: new AbortController().signal
    })

    await sse.done

    expect(sender.send).toHaveBeenCalledWith('opencode-conversation:event', {
      requestId: 'request-1',
      type: 'todo',
      sessionId: 'session-1',
      todos: [{ activeForm: '读取导图', content: '读取项目导图', status: 'in_progress' }]
    })
  })

  it('streams text deltas without sending cumulative text to the renderer', async () => {
    const service = new OpenCodeConversationService()
    const sender = { isDestroyed: vi.fn(() => false), send: vi.fn() }
    const transform = vi
      .fn()
      .mockReturnValueOnce({
        chunks: [
          { type: 'text-start', id: 'part-1' },
          { type: 'text-delta', id: 'part-1', text: 'hello' }
        ]
      })
      .mockReturnValueOnce({
        chunks: [
          { type: 'text-delta', id: 'part-1', text: ' world' },
          { type: 'text-end', id: 'part-1' }
        ],
        done: true
      })
    vi.mocked(OpenCodeEventTransformer).mockImplementation(() => ({ transform }) as any)

    const frames = [
      { type: 'message.part.delta', properties: { sessionID: 'session-1' } },
      { type: 'session.idle', properties: { sessionID: 'session-1' } }
    ]
      .map((frame) => `data: ${JSON.stringify(frame)}\n\n`)
      .join('')
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(frames))
        controller.close()
      }
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, { status: 200 })))

    const sse = await (service as any).openEventStream({
      baseUrl: 'http://127.0.0.1:4096',
      cwd: 'F:/tmp/project',
      headers: { Authorization: 'Basic token' },
      requestId: 'request-1',
      sender,
      sessionId: 'session-1',
      signal: new AbortController().signal
    })

    await sse.done

    expect(OpenCodeEventTransformer).toHaveBeenCalledWith('session-1', { requireAssistantMessageRole: true })
    const textDeltaEvents = sender.send.mock.calls
      .map((call) => call[1])
      .filter((payload) => payload?.type === 'text-delta')
    expect(textDeltaEvents).toEqual([
      { requestId: 'request-1', type: 'text-delta', delta: 'hello' },
      { requestId: 'request-1', type: 'text-delta', delta: ' world' }
    ])
    expect(textDeltaEvents.some((payload) => Object.prototype.hasOwnProperty.call(payload, 'text'))).toBe(false)
    expect(sse.text).toBe('hello world')
  })

  it('forwards OpenCode status chunks to the renderer', async () => {
    const service = new OpenCodeConversationService()
    const sender = { isDestroyed: vi.fn(() => false), send: vi.fn() }
    const statusChunk = {
      type: 'status',
      id: 'opencode-compaction-1',
      title: '已自动压缩上下文',
      body: '较早的对话内容已自动压缩为摘要。\n后续回答会继续基于压缩后的上下文。',
      status: 'info',
      providerMetadata: {
        easyidea: {
          auto: true,
          compaction: true,
          overflow: false
        }
      }
    }
    const transform = vi
      .fn()
      .mockReturnValueOnce({ chunks: [statusChunk] })
      .mockReturnValueOnce({
        chunks: [
          {
            type: 'finish',
            finishReason: 'stop',
            totalUsage: {
              inputTokens: 0,
              outputTokens: 0,
              totalTokens: 0
            }
          }
        ],
        done: true
      })
    vi.mocked(OpenCodeEventTransformer).mockImplementation(() => ({ transform }) as any)

    const frames = [
      { type: 'session.compacted', properties: { sessionID: 'session-1' } },
      { type: 'session.idle', properties: { sessionID: 'session-1' } }
    ]
      .map((frame) => `data: ${JSON.stringify(frame)}\n\n`)
      .join('')
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(frames))
        controller.close()
      }
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, { status: 200 })))

    const sse = await (service as any).openEventStream({
      baseUrl: 'http://127.0.0.1:4096',
      cwd: 'F:/tmp/project',
      headers: { Authorization: 'Basic token' },
      requestId: 'request-1',
      sender,
      sessionId: 'session-1',
      signal: new AbortController().signal
    })

    await sse.done

    expect(sender.send).toHaveBeenCalledWith('opencode-conversation:event', {
      requestId: 'request-1',
      type: 'chunk',
      chunk: statusChunk
    })
  })

  it('fails an OpenCode event stream after four minutes without text or tool progress', async () => {
    const service = new OpenCodeConversationService()
    const sender = { isDestroyed: vi.fn(() => false), send: vi.fn() }
    vi.mocked(OpenCodeEventTransformer).mockImplementation(
      () =>
        ({
          transform: vi.fn(() => ({ chunks: [] }))
        }) as any
    )

    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller
        controller.enqueue(
          new TextEncoder().encode(`data: ${JSON.stringify({ type: 'server.heartbeat', properties: {} })}\n\n`)
        )
      },
      cancel() {
        streamController = undefined
      }
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, { status: 200 })))

    const sse = await (service as any).openEventStream({
      baseUrl: 'http://127.0.0.1:4096',
      cwd: 'F:/tmp/project',
      headers: { Authorization: 'Basic token' },
      requestId: 'request-1',
      sender,
      sessionId: 'session-1',
      signal: new AbortController().signal
    })
    const done = sse.done

    await vi.advanceTimersByTimeAsync(10 * 60_000 - 1)
    streamController?.enqueue(
      new TextEncoder().encode(`data: ${JSON.stringify({ type: 'server.heartbeat', properties: {} })}\n\n`)
    )
    await expect(Promise.race([done.then(() => 'settled'), Promise.resolve('pending')])).resolves.toBe('pending')

    await vi.advanceTimersByTimeAsync(1)
    await expect(done).rejects.toThrow('no text or tool progress for 10 minutes')
  })

  it('treats reasoning message deltas as progress for the watchdog', async () => {
    const service = new OpenCodeConversationService()
    const sender = { send: vi.fn() } as any
    vi.spyOn(service as any, 'writeDebugLog').mockResolvedValue(undefined)
    ;(OpenCodeEventTransformer as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      () =>
        ({
          isCompacting: false,
          transform: vi.fn(() => ({ chunks: [] }))
        }) as any
    )

    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller
      },
      cancel() {
        streamController = undefined
      }
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, { status: 200 })))

    const sse = await (service as any).openEventStream({
      baseUrl: 'http://127.0.0.1:4096',
      cwd: 'F:/tmp/project',
      headers: { Authorization: 'Basic token' },
      requestId: 'request-1',
      sender,
      sessionId: 'session-1',
      signal: new AbortController().signal
    })
    const done = sse.done

    // 深度思考场景：只产生 reasoning 的 message.part.delta，无 text/tool chunk
    await vi.advanceTimersByTimeAsync(10 * 60_000 - 1)
    streamController?.enqueue(
      new TextEncoder().encode(
        `data: ${JSON.stringify({ type: 'message.part.delta', properties: { part: { type: 'reasoning' } } })}

`
      )
    )
    await vi.advanceTimersByTimeAsync(10 * 60_000 - 1)
    await expect(Promise.race([done.then(() => 'settled'), Promise.resolve('pending')])).resolves.toBe('pending')

    // 思考停止后（不再有任何活动）看门狗才应触发
    await vi.advanceTimersByTimeAsync(2)
    await expect(done).rejects.toThrow('no text or tool progress for 10 minutes')
  })

  it('does not fail the OpenCode event stream while a tool call is still running', async () => {
    const service = new OpenCodeConversationService()
    const sender = { isDestroyed: vi.fn(() => false), send: vi.fn() }
    const transform = vi
      .fn()
      .mockReturnValueOnce({
        chunks: [
          {
            type: 'tool-call',
            toolCallId: 'session-1:call-1',
            toolName: 'EasyideaDomainSlowTool'
          }
        ]
      })
      .mockReturnValueOnce({ chunks: [] })
      .mockReturnValueOnce({
        chunks: [
          {
            type: 'tool-result',
            toolCallId: 'session-1:call-1',
            toolName: 'EasyideaDomainSlowTool',
            output: 'ok'
          }
        ]
      })
    vi.mocked(OpenCodeEventTransformer).mockImplementation(() => ({ transform }) as any)

    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined
    const encodeHeartbeat = () =>
      new TextEncoder().encode(`data: ${JSON.stringify({ type: 'server.heartbeat', properties: {} })}\n\n`)
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller
        controller.enqueue(encodeHeartbeat())
      },
      cancel() {
        streamController = undefined
      }
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, { status: 200 })))

    const sse = await (service as any).openEventStream({
      baseUrl: 'http://127.0.0.1:4096',
      cwd: 'F:/tmp/project',
      headers: { Authorization: 'Basic token' },
      requestId: 'request-1',
      sender,
      sessionId: 'session-1',
      signal: new AbortController().signal
    })
    const done = sse.done

    await vi.advanceTimersByTimeAsync(10 * 60_000 + 30_000)
    streamController?.enqueue(encodeHeartbeat())
    await expect(Promise.race([done.then(() => 'settled'), Promise.resolve('pending')])).resolves.toBe('pending')

    streamController?.enqueue(encodeHeartbeat())
    await vi.advanceTimersByTimeAsync(10 * 60_000 - 1)
    await expect(Promise.race([done.then(() => 'settled'), Promise.resolve('pending')])).resolves.toBe('pending')

    await vi.advanceTimersByTimeAsync(1)
    await expect(done).rejects.toThrow('no text or tool progress for 10 minutes')
  })

  it('suppresses no-op post-compaction continuation text from streaming output', async () => {
    const service = new OpenCodeConversationService()
    const sender = { isDestroyed: vi.fn(() => false), send: vi.fn() }
    const postCompactionMetadata = { easyidea: { postCompactionContinuation: true } }
    const transform = vi
      .fn()
      .mockReturnValueOnce({
        chunks: [
          { type: 'text-start', id: 'part-1' },
          { type: 'text-delta', id: 'part-1', text: 'done' },
          { type: 'text-end', id: 'part-1' }
        ]
      })
      .mockReturnValueOnce({
        chunks: [
          { type: 'text-start', id: 'part-2', providerMetadata: postCompactionMetadata },
          {
            type: 'text-delta',
            id: 'part-2',
            text: "We've already completed the main objective.",
            providerMetadata: postCompactionMetadata
          },
          { type: 'text-end', id: 'part-2', providerMetadata: postCompactionMetadata }
        ],
        done: true
      })
    vi.mocked(OpenCodeEventTransformer).mockImplementation(() => ({ transform }) as any)

    const frames = [
      { type: 'message.part.delta', properties: { sessionID: 'session-1' } },
      { type: 'session.idle', properties: { sessionID: 'session-1' } }
    ]
      .map((frame) => `data: ${JSON.stringify(frame)}\n\n`)
      .join('')
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(frames))
        controller.close()
      }
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, { status: 200 })))

    const sse = await (service as any).openEventStream({
      baseUrl: 'http://127.0.0.1:4096',
      cwd: 'F:/tmp/project',
      headers: { Authorization: 'Basic token' },
      requestId: 'request-1',
      sender,
      sessionId: 'session-1',
      signal: new AbortController().signal
    })

    await sse.done

    const payloads = sender.send.mock.calls.map((call) => call[1])
    expect(payloads.filter((payload) => payload?.type === 'text-delta')).toEqual([
      { requestId: 'request-1', type: 'text-delta', delta: 'done' }
    ])
    expect(JSON.stringify(payloads)).not.toContain('already completed')
    expect(sse.text).toBe('done')
  })

  it('keeps separate pooled servers alive for different fingerprints', async () => {
    const service = new OpenCodeConversationService()
    const signal = new AbortController().signal
    const serverA = {
      baseUrl: 'http://127.0.0.1:4101',
      headers: { Authorization: 'Basic a' },
      dispose: vi.fn().mockResolvedValue(undefined)
    }
    const serverB = {
      baseUrl: 'http://127.0.0.1:4102',
      headers: { Authorization: 'Basic b' },
      dispose: vi.fn().mockResolvedValue(undefined)
    }

    const startServerSpy = vi.spyOn(service as any, 'startServer')
    startServerSpy.mockResolvedValueOnce(serverA as any)
    startServerSpy.mockResolvedValueOnce(serverB as any)

    const first = await (service as any).ensureServer('fp-a', signal)
    const second = await (service as any).ensureServer('fp-b', signal)
    const third = await (service as any).ensureServer('fp-a', signal)

    expect(first).toBe(serverA)
    expect(second).toBe(serverB)
    expect(third).toBe(serverA)
    expect(startServerSpy).toHaveBeenCalledTimes(2)
    expect(serverA.dispose).not.toHaveBeenCalled()
    expect(serverB.dispose).not.toHaveBeenCalled()
  })

  it('aborts pending pooled server startup on dispose', async () => {
    const service = new OpenCodeConversationService()
    const signal = new AbortController().signal
    let startupSignal: AbortSignal | undefined
    const startServerSpy = vi.spyOn(service as any, 'startServer').mockImplementation((inputSignal: unknown) => {
      const signal = inputSignal as AbortSignal
      startupSignal = signal
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('startup aborted')), { once: true })
      })
    })

    const ensurePromise = (service as any).ensureServer('fp-starting', signal).catch((error: Error) => error)

    await Promise.resolve()
    await service.dispose()

    const error = await ensurePromise
    expect(startServerSpy).toHaveBeenCalledTimes(1)
    expect(startupSignal?.aborted).toBe(true)
    expect(error).toBeInstanceOf(Error)
    expect(error.message).toBe('startup aborted')
  })

  it('disposes a pooled server if startup resolves after service disposal', async () => {
    const service = new OpenCodeConversationService()
    const signal = new AbortController().signal
    const server = {
      baseUrl: 'http://127.0.0.1:4103',
      headers: { Authorization: 'Basic c' },
      dispose: vi.fn().mockResolvedValue(undefined)
    }
    let resolveStartup: ((value: typeof server) => void) | undefined

    vi.spyOn(service as any, 'startServer').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveStartup = resolve
        })
    )

    const ensurePromise = (service as any).ensureServer('fp-late', signal).catch((error: Error) => error)

    await Promise.resolve()
    const disposePromise = service.dispose()
    resolveStartup?.(server)
    await disposePromise

    const error = await ensurePromise
    expect(server.dispose).toHaveBeenCalledTimes(1)
    expect(error).toBeInstanceOf(Error)
    expect(error.message).toBe('OpenCode server startup aborted')
  })

  it('uses only the latest real user message when creating a fresh OpenCode prompt', () => {
    const service = new OpenCodeConversationService()

    const parts = (service as any).buildPromptParts({
      hasExistingSession: false,
      messages: [
        { role: 'user', content: 'first turn' },
        { role: 'assistant', content: 'done' },
        { role: 'user', content: 'second turn' }
      ]
    }) as Array<{ type: string; text?: string }>

    expect(parts).toEqual([{ type: 'text', text: 'second turn' }])
  })

  it('inlines text data-url file parts before sending prompts to OpenCode', () => {
    const service = new OpenCodeConversationService()
    const jsonContext = JSON.stringify({
      kind: 'ordinary-json-context',
      source: 'unit-test'
    })
    const markdownContext = '# Ordinary Context\n\nThis is visible OpenCode context.'

    const parts = (service as any).buildPromptParts({
      hasExistingSession: false,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'file',
              filename: 'ordinary-context.json',
              mime: 'application/json',
              url: `data:application/json;base64,${Buffer.from(jsonContext, 'utf8').toString('base64')}`
            },
            {
              type: 'file',
              filename: 'ordinary-context.md',
              mime: 'text/markdown',
              url: `data:text/markdown;charset=utf-8;base64,${Buffer.from(markdownContext, 'utf8').toString('base64')}`
            },
            { type: 'text', text: '帮我修改这个公式' }
          ]
        }
      ]
    }) as Array<{ filename?: string; mime?: string; text?: string; type: string }>

    expect(parts).toEqual([
      {
        type: 'text',
        text: expect.stringContaining('### ordinary-context.json')
      },
      {
        type: 'text',
        text: expect.stringContaining('### ordinary-context.md')
      },
      { type: 'text', text: '帮我修改这个公式' }
    ])
    expect(parts.some((part) => part.type === 'file' && part.mime === 'application/json')).toBe(false)
    expect(parts[0].text).toContain('"kind":"ordinary-json-context"')
    expect(parts[1].text).toContain('visible OpenCode context')
  })

  it('omits internal EasyIdea prompt/tool attachments from OpenCode user parts', () => {
    const service = new OpenCodeConversationService()
    const internalContext = '# Internal\n\nDo not show this to the user.'
    const visibleContext = '# Slash Context\n\n- runtimeSelectionId: rsel-123'

    const parts = (service as any).buildPromptParts({
      hasExistingSession: false,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'file',
              filename: 'easyidea-domain-tools.md',
              mime: 'text/markdown',
              url: `data:text/markdown;base64,${Buffer.from(internalContext, 'utf8').toString('base64')}`
            },
            {
              type: 'file',
              filename: 'easyidea-internal-task-context.md',
              mime: 'text/markdown',
              url: `data:text/markdown;base64,${Buffer.from(internalContext, 'utf8').toString('base64')}`
            },
            {
              type: 'file',
              filename: 'slash-context-metadata.md',
              mime: 'text/markdown',
              url: `data:text/markdown;base64,${Buffer.from(internalContext, 'utf8').toString('base64')}`
            },
            {
              type: 'file',
              filename: 'slash-context.md',
              mime: 'text/markdown',
              url: `data:text/markdown;base64,${Buffer.from(visibleContext, 'utf8').toString('base64')}`
            },
            { type: 'text', text: '修改这个公式' }
          ]
        }
      ]
    }) as Array<{ filename?: string; text?: string; type: string }>

    const combined = parts.map((part) => part.text || '').join('\n')
    expect(combined).not.toContain('Do not show this to the user')
    expect(combined).not.toContain('easyidea-domain-tools.md')
    expect(combined).not.toContain('easyidea-internal-task-context.md')
    expect(combined).not.toContain('slash-context-metadata.md')
    expect(combined).not.toContain('### slash-context.md')
    expect(combined).not.toContain('runtimeSelectionId: rsel-123')
    expect(parts.at(-1)).toEqual({ type: 'text', text: '修改这个公式' })
  })

  it('keeps hidden DOCX turn context as a user text part so reused sessions see the latest selection', () => {
    const service = new OpenCodeConversationService()
    const hiddenTurnContext = [
      '## EasyIdea Hidden Context',
      '',
      '### slash-context.md',
      '',
      '- runtimeSelectionId: rsel-new',
      '- 选中文本：图注文本'
    ].join('\n')

    const parts = (service as any).buildPromptParts({
      hasExistingSession: true,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: hiddenTurnContext },
            { type: 'text', text: '这部分改成斜体' }
          ]
        }
      ]
    }) as Array<{ text?: string; type: string }>

    expect(parts).toEqual([
      { type: 'text', text: hiddenTurnContext },
      { type: 'text', text: '这部分改成斜体' }
    ])
  })

  it('passes the requested OpenCode agent when prompting a session', async () => {
    const service = new OpenCodeConversationService()
    const sender = {
      isDestroyed: vi.fn(() => false),
      send: vi.fn()
    }
    const cleanup = vi.fn()
    const signal = new AbortController().signal

    vi.spyOn(service as any, 'resolveWorkingDirectory').mockReturnValue('F:/tmp/project')
    vi.spyOn(service as any, 'prepareConfig').mockResolvedValue({
      binding: { endpointClass: 'openai-chat', preferredNpm: '@ai-sdk/openai-compatible', source: 'provider-default' },
      cleanup,
      fingerprint: 'fp-1',
      modelRef: { providerID: 'provider', modelID: 'model' }
    })
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    vi.spyOn(service as any, 'resolveSessionId').mockResolvedValue('session-1')
    vi.spyOn(service as any, 'openEventStream').mockResolvedValue({
      abort: vi.fn(),
      done: Promise.resolve('completed'),
      text: 'ok'
    })
    const sendPromptSpy = vi.spyOn(service as any, 'sendPrompt').mockResolvedValue(undefined)

    await (service as any).run(
      sender,
      'request-1',
      {
        agent: 'plan',
        conversationKey: 'easyidea:writing:1:default:plan',
        messages: [{ role: 'user', content: 'first turn' }],
        modelId: 'provider:model',
        systemPrompt: 'system prompt',
        workingDirectory: 'F:/tmp/project'
      },
      signal
    )

    expect(sendPromptSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        agent: 'plan'
      })
    )
  })

  it('sends follow-up prompts through OpenCode prompt_async without opening a new event stream', async () => {
    const service = new OpenCodeConversationService()
    const cleanup = vi.fn()
    const sendPromptSpy = vi.spyOn(service as any, 'sendPrompt').mockResolvedValue(undefined)
    const openEventStreamSpy = vi.spyOn(service as any, 'openEventStream')

    vi.spyOn(service as any, 'resolveConversationWorkingDirectory').mockReturnValue('F:/tmp/project')
    ;(service as any).touchServerInstanceConfigFingerprint('fp-1', 'F:/tmp/project', 'fp-1')
    vi.spyOn(service as any, 'prepareConfig').mockResolvedValue({
      binding: { endpointClass: 'openai-chat', preferredNpm: '@ai-sdk/openai-compatible', source: 'provider-default' },
      cleanup,
      fingerprint: 'fp-1',
      modelRef: { providerID: 'provider', modelID: 'model' }
    })
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })

    await expect(
      service.sendFollowup({} as any, {
        agent: 'plan',
        conversationKey: 'conversation-1',
        messages: [{ role: 'user', content: 'continue' }],
        modelId: 'provider:model',
        sessionId: 'session-1',
        systemPrompt: 'system',
        workingDirectory: 'F:/tmp/project'
      })
    ).resolves.toEqual({ sessionId: 'session-1' })

    expect(openEventStreamSpy).not.toHaveBeenCalled()
    expect(sendPromptSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        agent: 'plan',
        parts: [{ type: 'text', text: 'continue' }],
        sessionId: 'session-1',
        system: 'system'
      })
    )
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  it('allows follow-up prompts when the OpenCode session model changes', async () => {
    const service = new OpenCodeConversationService()
    const cleanup = vi.fn()
    const sendPromptSpy = vi.spyOn(service as any, 'sendPrompt').mockResolvedValue(undefined)

    vi.spyOn(service as any, 'resolveConversationWorkingDirectory').mockReturnValue('F:/tmp/project')
    ;(service as any).touchSessionBinding('session-1', 'fp-1', 'F:/tmp/project', 'easyidea:easyidea-expert-agent')
    ;(service as any).touchServerInstanceConfigFingerprint('fp-1', 'F:/tmp/project', 'fp-1')
    vi.spyOn(service as any, 'prepareConfig').mockResolvedValue({
      binding: { endpointClass: 'openai-chat', preferredNpm: '@ai-sdk/openai-compatible', source: 'provider-default' },
      cleanup,
      fingerprint: 'fp-enterprise',
      modelRef: { providerID: 'easyidea-enterprise', modelID: 'easyidea-enterprise-expert-agent' }
    })
    const ensureServerSpy = vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => ''
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      service.sendFollowup({} as any, {
        agent: 'plan',
        conversationKey: 'conversation-1',
        messages: [{ role: 'user', content: 'continue' }],
        modelId: 'easyidea-enterprise:easyidea-enterprise-expert-agent',
        sessionId: 'session-1',
        systemPrompt: 'system',
        workingDirectory: 'F:/tmp/project'
      })
    ).resolves.toEqual({ sessionId: 'session-1' })

    expect(sendPromptSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        agent: 'plan',
        model: { providerID: 'easyidea-enterprise', modelID: 'easyidea-enterprise-expert-agent' },
        sessionId: 'session-1',
        system: 'system'
      })
    )
    expect(ensureServerSpy).toHaveBeenCalledWith('fp-1', expect.anything(), undefined)
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4096/instance/dispose',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'x-opencode-directory': encodeURIComponent('F:/tmp/project')
        })
      })
    )
    expect((service as any).sessionFingerprints.get('session-1')).toEqual(
      expect.objectContaining({
        fingerprint: 'fp-1',
        modelId: 'easyidea-enterprise:easyidea-enterprise-expert-agent'
      })
    )
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  it('compacts a session through OpenCode native summarize endpoint', async () => {
    const service = new OpenCodeConversationService()
    vi.mocked(validateModelId).mockResolvedValue({
      valid: true,
      provider: {
        id: 'easyidea-enterprise',
        name: 'EasyIdea Enterprise',
        apiKey: 'key',
        apiHost: 'https://api.example.com',
        models: [
          { id: 'easyidea-enterprise-expert-agent', name: 'Expert', group: 'default', provider: 'easyidea-enterprise' }
        ]
      },
      modelId: 'easyidea-enterprise-expert-agent'
    } as any)
    vi.spyOn(service as any, 'ensureBootstrapConfig').mockResolvedValue(undefined)
    ;(service as any).touchSessionBinding(
      'session-1',
      'fp-1',
      'F:/tmp/project',
      'easyidea-enterprise:easyidea-enterprise-expert-agent'
    )
    const ensureServerSpy = vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    const fetchMock = vi.fn().mockResolvedValue(new Response('true', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      service.compactSession({} as any, {
        modelId: 'easyidea-enterprise:easyidea-enterprise-expert-agent',
        sessionId: 'session-1',
        workingDirectory: 'F:/tmp/ignored'
      })
    ).resolves.toBe(true)

    expect(validateModelId).toHaveBeenCalledWith('easyidea-enterprise:easyidea-enterprise-expert-agent')
    expect(ensureServerSpy).toHaveBeenCalledWith('fp-1', expect.anything(), undefined)
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4096/session/session-1/summarize',
      expect.objectContaining({
        body: JSON.stringify({
          providerID: 'easyidea-enterprise',
          modelID: 'easyidea-enterprise-expert-agent'
        }),
        headers: expect.objectContaining({
          Authorization: 'Basic token',
          'content-type': 'application/json',
          'x-opencode-directory': encodeURIComponent('F:/tmp/project')
        }),
        method: 'POST'
      })
    )
  })

  it('surfaces OpenCode native summarize failures without generating local summaries', async () => {
    const service = new OpenCodeConversationService()
    vi.mocked(validateModelId).mockResolvedValue({
      valid: true,
      provider: { id: 'easyidea', name: 'EasyIdea', models: [] },
      modelId: 'easyidea-expert-agent'
    } as any)
    vi.spyOn(service as any, 'ensureBootstrapConfig').mockResolvedValue(undefined)
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('summarize failed', { status: 500 })))

    await expect(
      service.compactSession({} as any, {
        modelId: 'easyidea:easyidea-expert-agent',
        sessionId: 'session-1',
        workingDirectory: 'F:/tmp/project'
      })
    ).rejects.toThrow('Failed to compact OpenCode session: summarize failed')
  })

  it('reverts a session through OpenCode native revert endpoint', async () => {
    const service = new OpenCodeConversationService()
    vi.spyOn(service as any, 'ensureBootstrapConfig').mockResolvedValue(undefined)
    ;(service as any).touchSessionBinding(
      'session-1',
      'fp-1',
      'F:/tmp/project',
      'easyidea:easyidea-expert-agent',
      'F:/tmp/memory/opencode-mem.jsonc'
    )
    const ensureServerSpy = vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 'session-1', revert: { messageID: 'msg-1' } }), {
        status: 200
      })
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      service.revertSession({} as any, {
        messageId: ' msg-1 ',
        sessionId: ' session-1 ',
        workingDirectory: 'F:/tmp/ignored'
      })
    ).resolves.toEqual({ id: 'session-1', revert: { messageID: 'msg-1' } })

    expect(ensureServerSpy).toHaveBeenCalledWith('fp-1', expect.anything(), 'F:/tmp/memory/opencode-mem.jsonc')
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4096/session/session-1/revert',
      expect.objectContaining({
        body: JSON.stringify({ messageID: 'msg-1' }),
        headers: expect.objectContaining({
          Authorization: 'Basic token',
          'content-type': 'application/json',
          'x-opencode-directory': encodeURIComponent('F:/tmp/project')
        }),
        method: 'POST'
      })
    )
  })

  it('restores a reverted session through OpenCode native unrevert endpoint', async () => {
    const service = new OpenCodeConversationService()
    vi.spyOn(service as any, 'ensureBootstrapConfig').mockResolvedValue(undefined)
    ;(service as any).touchSessionBinding('session-1', 'fp-1', 'F:/tmp/project', 'easyidea:easyidea-expert-agent')
    const ensureServerSpy = vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 'session-1', revert: null }), {
        status: 200
      })
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      service.unrevertSession({} as any, {
        sessionId: ' session-1 ',
        workingDirectory: 'F:/tmp/ignored'
      })
    ).resolves.toEqual({ id: 'session-1', revert: null })

    expect(ensureServerSpy).toHaveBeenCalledWith('fp-1', expect.anything(), undefined)
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4096/session/session-1/unrevert',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Basic token',
          'x-opencode-directory': encodeURIComponent('F:/tmp/project')
        }),
        method: 'POST'
      })
    )
  })

  it('does not reuse a session server with a different OpenCode memory config path', async () => {
    const service = new OpenCodeConversationService()
    const cleanup = vi.fn()
    const sendPromptSpy = vi.spyOn(service as any, 'sendPrompt').mockResolvedValue(undefined)

    vi.spyOn(service as any, 'resolveConversationWorkingDirectory').mockReturnValue('F:/tmp/project')
    ;(service as any).touchSessionBinding(
      'session-1',
      'fp-old-memory',
      'F:/tmp/project',
      'easyidea:easyidea-expert-agent',
      'F:/tmp/memory/old/opencode-mem.jsonc'
    )
    ;(service as any).serverPool.set('fp-old-memory', {
      activeRequestCount: 0,
      fingerprint: 'fp-old-memory',
      lastUsedAt: 1,
      memoryConfigPath: 'F:/tmp/memory/old/opencode-mem.jsonc',
      server: {
        baseUrl: 'http://127.0.0.1:4095',
        dispose: vi.fn(),
        headers: { Authorization: 'Basic old-token' }
      }
    })
    vi.spyOn(service as any, 'prepareConfig').mockResolvedValue({
      binding: { endpointClass: 'openai-chat', preferredNpm: '@ai-sdk/openai-compatible', source: 'provider-default' },
      cleanup,
      fingerprint: 'fp-new-memory',
      memoryConfigPath: 'F:/tmp/memory/new/opencode-mem.jsonc',
      modelRef: { providerID: 'easyidea', modelID: 'easyidea-expert-agent' }
    })
    const ensureServerSpy = vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic new-token' },
      dispose: vi.fn()
    })
    vi.spyOn(service as any, 'ensureServerInstanceConfigFresh').mockResolvedValue({
      previousConfigFingerprint: undefined,
      refreshed: false
    })
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => ''
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      service.sendFollowup({} as any, {
        conversationKey: 'conversation-memory',
        messages: [{ role: 'user', content: 'continue' }],
        modelId: 'easyidea:easyidea-expert-agent',
        sessionId: 'session-1',
        workingDirectory: 'F:/tmp/project'
      })
    ).resolves.toEqual({ sessionId: 'session-1' })

    expect(ensureServerSpy).toHaveBeenCalledWith(
      'fp-new-memory',
      expect.anything(),
      'F:/tmp/memory/new/opencode-mem.jsonc'
    )
    expect(sendPromptSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: 'http://127.0.0.1:4096',
        sessionId: 'session-1'
      })
    )
    expect((service as any).sessionFingerprints.get('session-1')).toEqual(
      expect.objectContaining({
        fingerprint: 'fp-new-memory',
        memoryConfigPath: 'F:/tmp/memory/new/opencode-mem.jsonc'
      })
    )
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  it('serializes OpenCode prompt runs within the same conversation', async () => {
    const service = new OpenCodeConversationService()
    const sender = {
      isDestroyed: vi.fn(() => false),
      send: vi.fn()
    }
    const cleanup = vi.fn()
    const signal = new AbortController().signal
    let finishFirstRun: (() => void) | undefined
    const flushRunMicrotasks = async () => {
      for (let index = 0; index < 100; index += 1) {
        await Promise.resolve()
      }
    }
    const waitForSendPromptCalls = async (count: number) => {
      for (let index = 0; index < 100; index += 1) {
        if (sendPromptSpy.mock.calls.length >= count) {
          return
        }
        await Promise.resolve()
      }
      expect(sendPromptSpy).toHaveBeenCalledTimes(count)
    }

    vi.spyOn(service as any, 'writeDebugLog').mockResolvedValue(undefined)
    vi.spyOn(service as any, 'resolveWorkingDirectory').mockReturnValue('F:/tmp/project')
    const prepareConfigSpy = vi.spyOn(service as any, 'prepareConfig').mockResolvedValue({
      binding: { endpointClass: 'openai-chat', preferredNpm: '@ai-sdk/openai-compatible', source: 'provider-default' },
      cleanup,
      fingerprint: 'fp-1',
      modelRef: { providerID: 'provider', modelID: 'model' }
    })
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    vi.spyOn(service as any, 'resolveSessionId').mockResolvedValue('session-1')
    vi.spyOn(service as any, 'openEventStream')
      .mockResolvedValueOnce({
        abort: vi.fn(),
        done: new Promise((resolve) => {
          finishFirstRun = () => resolve('completed')
        }),
        text: 'ok'
      })
      .mockResolvedValueOnce({
        abort: vi.fn(),
        done: Promise.resolve('completed'),
        text: 'ok'
      })
    const sendPromptSpy = vi.spyOn(service as any, 'sendPrompt').mockResolvedValue(undefined)

    const firstRun = (service as any).run(
      sender,
      'request-1',
      {
        conversationKey: 'easyidea:writing:1:default:vibe',
        messages: [{ role: 'user', content: 'first turn' }],
        modelId: 'provider:model',
        systemPrompt: 'system prompt',
        workingDirectory: 'F:/tmp/project'
      },
      signal
    )

    await waitForSendPromptCalls(1)
    expect(sendPromptSpy).toHaveBeenCalledTimes(1)

    const secondRun = (service as any).run(
      sender,
      'request-2',
      {
        conversationKey: 'easyidea:writing:1:default:vibe',
        messages: [{ role: 'user', content: 'second turn' }],
        modelId: 'provider:model',
        systemPrompt: 'system prompt',
        workingDirectory: 'F:/tmp/project'
      },
      signal
    )

    await flushRunMicrotasks()
    expect(prepareConfigSpy).toHaveBeenCalledTimes(1)
    expect(sendPromptSpy).toHaveBeenCalledTimes(1)

    finishFirstRun?.()
    await firstRun
    await flushRunMicrotasks()

    expect(prepareConfigSpy).toHaveBeenCalledTimes(2)
    expect(sendPromptSpy).toHaveBeenCalledTimes(2)
    await secondRun
  })

  it('allows different OpenCode conversations to stream concurrently', async () => {
    const service = new OpenCodeConversationService()
    const sender = {
      isDestroyed: vi.fn(() => false),
      send: vi.fn()
    }
    const cleanup = vi.fn()
    const signal = new AbortController().signal
    let finishFirstRun: (() => void) | undefined
    const waitForSendPromptCalls = async (count: number) => {
      for (let index = 0; index < 100; index += 1) {
        if (sendPromptSpy.mock.calls.length >= count) {
          return
        }
        await Promise.resolve()
      }
      expect(sendPromptSpy).toHaveBeenCalledTimes(count)
    }

    vi.spyOn(service as any, 'writeDebugLog').mockResolvedValue(undefined)
    vi.spyOn(service as any, 'resolveWorkingDirectory').mockReturnValue('F:/tmp/project')
    const prepareConfigSpy = vi.spyOn(service as any, 'prepareConfig').mockResolvedValue({
      binding: { endpointClass: 'openai-chat', preferredNpm: '@ai-sdk/openai-compatible', source: 'provider-default' },
      cleanup,
      fingerprint: 'fp-1',
      modelRef: { providerID: 'provider', modelID: 'model' }
    })
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    vi.spyOn(service as any, 'resolveSessionId')
      .mockResolvedValueOnce('session-1')
      .mockResolvedValueOnce('session-2')
    vi.spyOn(service as any, 'openEventStream')
      .mockResolvedValueOnce({
        abort: vi.fn(),
        done: new Promise((resolve) => {
          finishFirstRun = () => resolve('completed')
        }),
        text: 'first ok'
      })
      .mockResolvedValueOnce({
        abort: vi.fn(),
        done: Promise.resolve('completed'),
        text: 'second ok'
      })
    const sendPromptSpy = vi.spyOn(service as any, 'sendPrompt').mockResolvedValue(undefined)

    const firstRun = (service as any).run(
      sender,
      'request-1',
      {
        conversationKey: 'easyidea:coding:1:default:vibe',
        messages: [{ role: 'user', content: 'first turn' }],
        modelId: 'provider:model',
        systemPrompt: 'system prompt',
        workingDirectory: 'F:/tmp/project'
      },
      signal
    )

    await waitForSendPromptCalls(1)
    expect(sendPromptSpy).toHaveBeenCalledTimes(1)

    const secondRun = (service as any).run(
      sender,
      'request-2',
      {
        conversationKey: 'easyidea:writing:1:default:vibe',
        messages: [{ role: 'user', content: 'second turn' }],
        modelId: 'provider:model',
        systemPrompt: 'system prompt',
        workingDirectory: 'F:/tmp/project'
      },
      signal
    )

    await waitForSendPromptCalls(2)
    expect(prepareConfigSpy).toHaveBeenCalledTimes(2)
    expect(sendPromptSpy).toHaveBeenCalledTimes(2)

    await secondRun
    finishFirstRun?.()
    await firstRun
  })

  it('falls back to the latest non-empty user message when the newest user message is blank', () => {
    const service = new OpenCodeConversationService()

    const parts = (service as any).buildPromptParts({
      hasExistingSession: true,
      messages: [
        { role: 'user', content: '打开这个项目' },
        { role: 'assistant', content: '收到' },
        { role: 'user', content: '   ' }
      ]
    }) as Array<{ type: string; text?: string }>

    expect(parts).toEqual([{ type: 'text', text: '打开这个项目' }])
  })

  it('retries once with an alternate endpoint class for inferred compatibility failures', async () => {
    const service = new OpenCodeConversationService()
    const sender = {
      isDestroyed: vi.fn(() => false),
      send: vi.fn()
    }
    const cleanups = [vi.fn(), vi.fn()]
    const signal = new AbortController().signal

    vi.spyOn(service as any, 'resolveWorkingDirectory').mockReturnValue('F:/tmp/project')
    const prepareConfigSpy = vi.spyOn(service as any, 'prepareConfig').mockImplementation(async (input: any) => {
      if (input.bindingOverride === 'anthropic') {
        return {
          binding: { endpointClass: 'anthropic', preferredNpm: '@ai-sdk/anthropic', source: 'runtime-override' },
          cleanup: cleanups[1],
          fingerprint: 'fp-2',
          modelRef: { providerID: 'provider', modelID: 'model' }
        }
      }

      return {
        binding: {
          endpointClass: 'openai-chat',
          preferredNpm: '@ai-sdk/openai-compatible',
          source: 'provider-default'
        },
        cleanup: cleanups[0],
        fingerprint: 'fp-1',
        modelRef: { providerID: 'provider', modelID: 'model' },
        retryEndpointClass: 'anthropic'
      }
    })
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    let sessionCounter = 0
    vi.spyOn(service as any, 'resolveSessionId').mockImplementation(async () => `session-${++sessionCounter}`)
    vi.spyOn(service as any, 'openEventStream').mockImplementation(async ({ sessionId }: any) => {
      if (sessionId === 'session-1') {
        return {
          abort: vi.fn(),
          done: Promise.resolve('completed'),
          text: ''
        }
      }

      return {
        abort: vi.fn(),
        done: Promise.resolve('completed'),
        text: 'retry ok'
      }
    })
    vi.spyOn(service as any, 'sendPrompt')
      .mockRejectedValueOnce(new Error("'file part media type text/markdown' functionality not supported."))
      .mockResolvedValueOnce(undefined)

    await (service as any).run(
      sender,
      'request-1',
      {
        conversationKey: 'easyidea:writing:1:default:vibe',
        messages: [{ role: 'user', content: 'first turn' }],
        modelId: 'provider:model',
        systemPrompt: 'system prompt',
        workingDirectory: 'F:/tmp/project'
      },
      signal
    )

    expect(prepareConfigSpy).toHaveBeenCalledTimes(2)
    expect(prepareConfigSpy).toHaveBeenNthCalledWith(2, expect.objectContaining({ bindingOverride: 'anthropic' }))
    expect(sender.send).toHaveBeenCalledWith(
      'opencode-conversation:event',
      expect.objectContaining({
        requestId: 'request-1',
        type: 'started',
        sessionId: 'session-1'
      })
    )
    expect(sender.send).toHaveBeenCalledWith(
      'opencode-conversation:event',
      expect.objectContaining({
        requestId: 'request-1',
        type: 'started',
        sessionId: 'session-2'
      })
    )
    expect(sender.send).toHaveBeenCalledWith('opencode-conversation:event', {
      requestId: 'request-1',
      type: 'complete',
      text: 'retry ok',
      sessionId: 'session-2'
    })
    expect(cleanups[0]).toHaveBeenCalledTimes(1)
    expect(cleanups[1]).toHaveBeenCalledTimes(1)
  })

  it('does not retry compatibility failures when the endpoint mode is explicit', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const service = new OpenCodeConversationService()
    const sender = {
      isDestroyed: vi.fn(() => false),
      send: vi.fn()
    }
    const cleanup = vi.fn()
    const signal = new AbortController().signal

    vi.spyOn(service as any, 'resolveWorkingDirectory').mockReturnValue('F:/tmp/project')
    const prepareConfigSpy = vi.spyOn(service as any, 'prepareConfig').mockResolvedValue({
      binding: { endpointClass: 'openai-response', preferredNpm: '@ai-sdk/openai', source: 'model-endpoint-type' },
      cleanup,
      fingerprint: 'fp-1',
      modelRef: { providerID: 'provider', modelID: 'model' }
    })
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    vi.spyOn(service as any, 'resolveSessionId').mockResolvedValue('session-1')
    vi.spyOn(service as any, 'openEventStream').mockResolvedValue({
      abort: vi.fn(),
      done: Promise.resolve('completed'),
      text: ''
    })
    vi.spyOn(service as any, 'sendPrompt').mockRejectedValueOnce(
      new Error("'file part media type text/markdown' functionality not supported.")
    )

    await (service as any).run(
      sender,
      'request-1',
      {
        conversationKey: 'easyidea:writing:1:default:vibe',
        messages: [{ role: 'user', content: 'first turn' }],
        modelId: 'provider:model',
        systemPrompt: 'system prompt',
        workingDirectory: 'F:/tmp/project'
      },
      signal
    )

    expect(prepareConfigSpy).toHaveBeenCalledTimes(1)
    expect(sender.send).toHaveBeenCalledWith(
      'opencode-conversation:event',
      expect.objectContaining({
        requestId: 'request-1',
        type: 'error',
        error: "'file part media type text/markdown' functionality not supported."
      })
    )
    expect(cleanup).toHaveBeenCalledTimes(1)
    // prompt 从未投递成功：OpenCode 侧没有在跑的这一轮，不需要中止会话
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not resend a prompt when the session reports a concurrency error after prompt submission', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, text: async () => 'true' })
    vi.stubGlobal('fetch', fetchMock)
    const service = new OpenCodeConversationService()
    const sender = {
      isDestroyed: vi.fn(() => false),
      send: vi.fn()
    }
    const cleanup = vi.fn()
    const sseAbort = vi.fn()
    const signal = new AbortController().signal
    const sseDone = Promise.reject(new Error('Concurrency limit exceeded for account, please retry later'))
    sseDone.catch(() => undefined)

    vi.spyOn(service as any, 'resolveWorkingDirectory').mockReturnValue('F:/tmp/project')
    const prepareConfigSpy = vi.spyOn(service as any, 'prepareConfig').mockResolvedValue({
      binding: { endpointClass: 'openai-chat', preferredNpm: '@ai-sdk/openai-compatible', source: 'provider-default' },
      cleanup,
      fingerprint: 'fp-1',
      modelRef: { providerID: 'provider', modelID: 'model' }
    })
    const ensureServerSpy = vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    vi.spyOn(service as any, 'resolveSessionId').mockResolvedValue('session-1')
    const openEventStreamSpy = vi.spyOn(service as any, 'openEventStream').mockResolvedValue({
      abort: sseAbort,
      done: sseDone,
      text: ''
    })
    const sendPromptSpy = vi.spyOn(service as any, 'sendPrompt').mockResolvedValue(undefined)

    await (service as any).run(
      sender,
      'request-1',
      {
        conversationKey: 'easyidea:writing:1:default:vibe',
        messages: [{ role: 'user', content: 'first turn' }],
        modelId: 'provider:model',
        systemPrompt: 'system prompt',
        workingDirectory: 'F:/tmp/project'
      },
      signal
    )

    expect(prepareConfigSpy).toHaveBeenCalledTimes(1)
    expect(ensureServerSpy).toHaveBeenCalledTimes(1)
    expect(openEventStreamSpy).toHaveBeenCalledTimes(1)
    expect(sendPromptSpy).toHaveBeenCalledTimes(1)
    expect(sender.send).toHaveBeenCalledWith(
      'opencode-conversation:event',
      expect.objectContaining({
        error: 'Concurrency limit exceeded for account, please retry later',
        requestId: 'request-1',
        type: 'error'
      })
    )
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(sseAbort).toHaveBeenCalledTimes(1)
    // prompt 已投递：放弃这一轮时要中止 OpenCode 会话（复用已知 server，不再 ensureServer），
    // 且必须先中止再上报 error，避免 OpenCode 在后台继续跑出"隐形"的一轮
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4096/session/session-1/abort',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Basic token' })
      })
    )
    const errorEventCallIndex = sender.send.mock.calls.findIndex(
      ([, payload]) => (payload as { type?: string })?.type === 'error'
    )
    expect(errorEventCallIndex).toBeGreaterThanOrEqual(0)
    expect(fetchMock.mock.invocationCallOrder[0]).toBeLessThan(
      sender.send.mock.invocationCallOrder[errorEventCallIndex]
    )
  })

  it('uses an extended startup timeout for package-runner-backed OpenCode launches', () => {
    expect(resolveOpenCodeServerStartTimeout('managed')).toBe(90_000)
    expect(resolveOpenCodeServerStartTimeout('path')).toBe(90_000)
    expect(resolveOpenCodeServerStartTimeout('npx')).toBe(120_000)
    expect(resolveOpenCodeServerStartTimeout('bunx')).toBe(120_000)
  })

  it('enables proxy-aware child process env when a proxy is configured', () => {
    const originalHttpsProxy = process.env.HTTPS_PROXY
    const originalNoProxy = process.env.NO_PROXY
    delete process.env.NODE_USE_ENV_PROXY
    delete process.env.npm_config_proxy
    delete process.env.npm_config_https_proxy
    process.env.HTTPS_PROXY = 'http://127.0.0.1:7890'
    process.env.NO_PROXY = 'localhost,127.0.0.1'

    try {
      const env = buildOpenCodeChildEnv({ OPENCODE_SERVER_PASSWORD: 'secret', OPENCODE_SERVER_USERNAME: 'opencode' })

      expect(env.NODE_USE_ENV_PROXY).toBe('1')
      expect(env.npm_config_https_proxy).toBe('http://127.0.0.1:7890')
      expect(env.npm_config_proxy).toBe('http://127.0.0.1:7890')
      expect(env.NO_PROXY).toBe('localhost,127.0.0.1,::1')
      expect(env.no_proxy).toBe('localhost,127.0.0.1,::1')
    } finally {
      if (originalHttpsProxy === undefined) delete process.env.HTTPS_PROXY
      else process.env.HTTPS_PROXY = originalHttpsProxy
      if (originalNoProxy === undefined) delete process.env.NO_PROXY
      else process.env.NO_PROXY = originalNoProxy
      delete process.env.NODE_USE_ENV_PROXY
      delete process.env.npm_config_proxy
      delete process.env.npm_config_https_proxy
      delete process.env.no_proxy
    }
  })

  it('falls back to safe output/context limits for DeepSeek models', () => {
    const limits = resolveOpenCodeModelLimits(
      { id: 'deepseek-chat', name: 'DeepSeek Chat', provider: 'deepseek', group: 'DeepSeek' } as any,
      { id: 'deepseek', apiHost: 'https://api.deepseek.com', type: 'openai' } as any
    )

    expect(limits.output).toBe(8192)
    expect(limits.context).toBeGreaterThanOrEqual(128000)
  })

  it('uses model metadata context limits before generic OpenCode defaults', () => {
    const limits = resolveOpenCodeModelLimits(
      {
        id: 'easyidea-super-agent',
        name: '超级模型组合(2x) Agent',
        provider: 'easyidea',
        group: 'EasyIdea',
        maxContextTokens: 384_000
      } as any,
      { id: 'easyidea', apiHost: 'http://127.0.0.1:4507', type: 'openai' } as any
    )

    expect(limits.context).toBe(384_000)
  })

  it('uses the local EasyIdea expert context limit when provider metadata is missing it', () => {
    const limits = resolveOpenCodeModelLimits(
      {
        id: 'easyidea-expert-agent',
        name: '顶级模型组合 Agent',
        provider: 'easyidea',
        group: 'EasyIdea'
      } as any,
      { id: 'easyidea', apiHost: 'http://127.0.0.1:4507', type: 'openai' } as any
    )

    expect(limits.context).toBe(EASYIDEA_PERSONAL_CONTEXT_LIMIT)
  })

  it('raises the output limit for managed EasyIdea expert agents (avoids 4096 truncation/self-stop)', () => {
    const personal = resolveOpenCodeModelLimits(
      { id: 'easyidea-expert-agent', name: '顶级模型组合 Agent', provider: 'easyidea', group: 'EasyIdea' } as any,
      { id: 'easyidea', apiHost: 'http://127.0.0.1:4507', type: 'openai' } as any
    )
    const enterprise = resolveOpenCodeModelLimits(
      {
        id: 'easyidea-enterprise-expert-agent',
        name: 'EasyIdea 企业版顶级模型组合 Agent',
        provider: 'easyidea-enterprise',
        group: 'EasyIdea'
      } as any,
      { id: 'easyidea-enterprise', apiHost: 'http://127.0.0.1:4507', type: 'openai' } as any
    )

    expect(personal.output).toBe(EASYIDEA_MANAGED_EXPERT_AGENT_OUTPUT_LIMIT)
    expect(enterprise.output).toBe(EASYIDEA_MANAGED_EXPERT_AGENT_OUTPUT_LIMIT)
  })

  it('uses the local EasyIdea personal context limit before stale provider metadata', () => {
    const limits = resolveOpenCodeModelLimits(
      {
        id: 'easyidea-expert-agent',
        name: '顶级模型组合 Agent',
        provider: 'easyidea',
        group: 'EasyIdea',
        maxContextTokens: 384_000
      } as any,
      { id: 'easyidea', apiHost: 'http://127.0.0.1:4507', type: 'openai' } as any
    )

    expect(limits.context).toBe(EASYIDEA_PERSONAL_CONTEXT_LIMIT)
  })

  it('uses the local EasyIdea enterprise context limit before stale provider metadata', () => {
    const limits = resolveOpenCodeModelLimits(
      {
        id: 'easyidea-enterprise-expert-agent',
        name: 'EasyIdea 企业版顶级模型组合 Agent',
        provider: 'easyidea-enterprise',
        group: 'EasyIdea',
        maxContextTokens: 384_000,
        contextWindow: 384_000
      } as any,
      { id: 'easyidea-enterprise', apiHost: 'http://127.0.0.1:4507', type: 'openai' } as any
    )

    expect(limits.context).toBe(EASYIDEA_PERSONAL_CONTEXT_LIMIT)
  })

  it('uses known context limits when provider model metadata is missing them', () => {
    const limits = resolveOpenCodeModelLimits(
      {
        id: 'claude-sonnet-4-5',
        name: 'Claude Sonnet 4.5',
        provider: 'anthropic',
        group: 'Claude'
      } as any,
      { id: 'anthropic', apiHost: 'https://api.anthropic.com', type: 'anthropic' } as any
    )

    expect(limits.context).toBe(200_000)
  })

  it('writes dynamic model limits into opencode.json', async () => {
    const realFs = await vi.importActual<typeof NodeFs>('node:fs')
    const realOs = await vi.importActual<typeof NodeOs>('node:os')
    const service = new OpenCodeConversationService()
    const cwd = realFs.mkdtempSync(path.join(realOs.tmpdir(), 'easyidea-opencode-config-'))
    tempDirs.push(cwd)

    await (service as any).writeOpenCodeConfig({
      config: {
        binding: {
          endpointClass: 'openai-chat',
          preferredNpm: '@ai-sdk/openai-compatible',
          source: 'provider-default'
        },
        modelName: 'DeepSeek Chat',
        npm: '@ai-sdk/openai-compatible',
        options: { apiKey: 'secret', baseURL: 'https://api.deepseek.com/v1' },
        providerKey: 'EasyIdeaChat-deepseek-test'
      },
      cwd,
      model: { id: 'deepseek-chat', name: 'DeepSeek Chat', provider: 'deepseek', group: 'DeepSeek' } as any,
      modelId: 'deepseek-chat',
      provider: { id: 'deepseek', apiHost: 'https://api.deepseek.com', type: 'openai' } as any,
      providerKey: 'EasyIdeaChat-deepseek-test'
    })

    const pushed = engineConfigPushes.at(-1)!
    expect(pushed.directory).toBe(cwd)
    expect(realFs.existsSync(path.join(cwd, 'opencode.json'))).toBe(false)
    expect(pushed.config.providers[0].models[0].limit).toEqual({
      context: 128000,
      output: 8192
    })
  })

  it('writes model metadata context limits into opencode.json', async () => {
    const realFs = await vi.importActual<typeof NodeFs>('node:fs')
    const realOs = await vi.importActual<typeof NodeOs>('node:os')
    const service = new OpenCodeConversationService()
    const cwd = realFs.mkdtempSync(path.join(realOs.tmpdir(), 'easyidea-opencode-model-context-'))
    tempDirs.push(cwd)

    await (service as any).writeOpenCodeConfig({
      config: {
        binding: {
          endpointClass: 'openai-chat',
          preferredNpm: '@ai-sdk/openai-compatible',
          source: 'provider-default'
        },
        modelName: 'DeepSeek V3.2',
        npm: '@ai-sdk/openai-compatible',
        options: { apiKey: 'secret', baseURL: 'https://integrate.api.nvidia.com/v1' },
        providerKey: 'EasyIdeaChat-nvidia-test'
      },
      cwd,
      model: {
        id: 'deepseek-ai/deepseek-v3.2',
        name: 'DeepSeek V3.2',
        provider: 'nvidia',
        group: 'DeepSeek',
        maxContextTokens: 384_000
      } as any,
      modelId: 'deepseek-ai/deepseek-v3.2',
      provider: { id: 'nvidia', apiHost: 'https://integrate.api.nvidia.com', type: 'openai' } as any,
      providerKey: 'EasyIdeaChat-nvidia-test'
    })

    const pushed = engineConfigPushes.at(-1)!
    expect(pushed.config.providers[0].models[0].limit).toEqual({
      context: 384000,
      output: 4096
    })
  })

  it('writes an extended timeout for the EasyIdea domain MCP server', async () => {
    const realFs = await vi.importActual<typeof NodeFs>('node:fs')
    const realOs = await vi.importActual<typeof NodeOs>('node:os')
    const service = new OpenCodeConversationService()
    const cwd = realFs.mkdtempSync(path.join(realOs.tmpdir(), 'easyidea-opencode-domain-timeout-'))
    tempDirs.push(cwd)

    await (service as any).writeOpenCodeConfig({
      config: {
        binding: {
          endpointClass: 'openai-chat',
          preferredNpm: '@ai-sdk/openai-compatible',
          source: 'provider-default'
        },
        modelName: 'DeepSeek Chat',
        npm: '@ai-sdk/openai-compatible',
        options: { apiKey: 'secret', baseURL: 'https://api.deepseek.com/v1' },
        providerKey: 'EasyIdeaChat-deepseek-test'
      },
      cwd,
      mcpServers: [
        {
          baseUrl: 'http://127.0.0.1:23333/v1/easyidea-domain/mcp',
          headers: { 'x-ei-module-key': 'coding' },
          id: 'easyidea-domain',
          name: 'EasyIdea Domain'
        }
      ],
      model: { id: 'deepseek-chat', name: 'DeepSeek Chat', provider: 'deepseek', group: 'DeepSeek' } as any,
      modelId: 'deepseek-chat',
      provider: { id: 'deepseek', apiHost: 'https://api.deepseek.com', type: 'openai' } as any,
      providerKey: 'EasyIdeaChat-deepseek-test'
    })

    const pushed = engineConfigPushes.at(-1)!
    const timeoutMs = EASYIDEA_DOMAIN_MCP_CLIENT_TIMEOUT_SECONDS * 1000
    expect(pushed.config.mcp['easyidea-domain']).toMatchObject({
      type: 'remote',
      codemode: false,
      timeout: { catalog: timeoutMs, execution: timeoutMs }
    })
  })

  it('ensures reusable OpenCode sessions without sending a prompt', async () => {
    const service = new OpenCodeConversationService()
    const cleanup = vi.fn()

    vi.spyOn(service as any, 'resolveWorkingDirectory').mockReturnValue('F:/tmp/project')
    vi.spyOn(service as any, 'prepareConfig').mockResolvedValue({
      binding: { endpointClass: 'openai-chat', preferredNpm: '@ai-sdk/openai-compatible', source: 'provider-default' },
      cleanup,
      fingerprint: 'fp-1',
      memory: {
        cleanup: vi.fn(),
        enabled: false,
        globalConfig: {},
        projectConfig: {},
        storagePath: 'F:/tmp/memory/data'
      },
      modelRef: { providerID: 'provider', modelID: 'model' }
    })
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    const resolveSessionIdSpy = vi.spyOn(service as any, 'resolveSessionId').mockResolvedValue('session-1')

    await expect(
      service.ensureSession({} as any, {
        conversationKey: 'easyidea:writing:1:default:vibe',
        modelId: 'provider:model',
        workingDirectory: 'F:/tmp/project'
      })
    ).resolves.toEqual({
      conversationKey: 'easyidea:writing:1:default:vibe',
      sessionId: 'session-1'
    })

    expect(resolveSessionIdSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: 'F:/tmp/project',
        lastSessionId: undefined
      })
    )
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  it('prefers an explicit OpenCode session when ensuring a reusable session', async () => {
    const service = new OpenCodeConversationService()
    const cleanup = vi.fn()
    const conversationKey = 'easyidea:module-chat:project-1:journals:default'

    vi.spyOn(service as any, 'resolveConversationWorkingDirectory').mockReturnValue('F:/tmp/project')
    vi.spyOn(service as any, 'prepareConfig').mockResolvedValue({
      binding: { endpointClass: 'openai-chat', preferredNpm: '@ai-sdk/openai-compatible', source: 'provider-default' },
      cleanup,
      fingerprint: 'fp-1',
      modelRef: { providerID: 'provider', modelID: 'model' }
    })
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    const resolveSessionIdSpy = vi
      .spyOn(service as any, 'resolveSessionId')
      .mockImplementation(async (input: any) => input.lastSessionId || 'session-old')

    await expect(
      service.ensureSession({} as any, {
        conversationKey,
        modelId: 'provider:model',
        workingDirectory: 'F:/tmp/project'
      })
    ).resolves.toEqual({
      conversationKey,
      sessionId: 'session-old'
    })

    await expect(
      service.ensureSession({} as any, {
        conversationKey,
        modelId: 'provider:model',
        sessionId: 'session-new',
        workingDirectory: 'F:/tmp/project'
      })
    ).resolves.toEqual({
      conversationKey,
      sessionId: 'session-new'
    })

    expect(resolveSessionIdSpy).toHaveBeenNthCalledWith(1, expect.objectContaining({ lastSessionId: undefined }))
    expect(resolveSessionIdSpy).toHaveBeenNthCalledWith(2, expect.objectContaining({ lastSessionId: 'session-new' }))
    expect((service as any).conversations.get(conversationKey)).toEqual(
      expect.objectContaining({
        sessionId: 'session-new'
      })
    )
    expect(cleanup).toHaveBeenCalledTimes(2)
  })

  it('replies to OpenCode question requests through the http api', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => ''
    })
    vi.stubGlobal('fetch', fetchMock)

    const service = new OpenCodeConversationService()
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })

    await service.replyQuestionRequest({} as any, {
      answers: [['继续']],
      requestId: 'question-1',
      workingDirectory: 'F:/tmp/project'
    })

    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4096/question/question-1/reply',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ answers: [['继续']] })
      })
    )
  })

  it('routes question replies through the session-bound server fingerprint and cwd', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => ''
    })
    vi.stubGlobal('fetch', fetchMock)

    const service = new OpenCodeConversationService()
    const ensureServerSpy = vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4097',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })

    ;(service as any).sessionFingerprints.set('session-bound', {
      cwd: 'F:/tmp/bound-project',
      fingerprint: 'fingerprint-bound',
      lastUsedAt: 1,
      memoryConfigPath: 'F:/tmp/memory/bound/opencode-mem.jsonc'
    })

    await service.replyQuestionRequest({} as any, {
      answers: [['采用建议方案（Recommended）']],
      requestId: 'question-2',
      sessionId: 'session-bound',
      workingDirectory: 'F:/tmp/other-project'
    })

    expect(ensureServerSpy).toHaveBeenCalledWith(
      'fingerprint-bound',
      expect.anything(),
      'F:/tmp/memory/bound/opencode-mem.jsonc'
    )
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4097/question/question-2/reply',
      expect.objectContaining({
        headers: expect.objectContaining({
          'x-opencode-directory': encodeURIComponent('F:/tmp/bound-project')
        })
      })
    )
  })

  it('aborts the bound OpenCode session when aborting an active request', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => ''
    })
    vi.stubGlobal('fetch', fetchMock)

    const service = new OpenCodeConversationService()
    const ensureServerSpy = vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4098',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })

    ;(service as any).activeRequests.set('request-abort', {
      controller: new AbortController(),
      cwd: 'F:/tmp/project',
      fingerprint: 'fingerprint-bound',
      memoryConfigPath: 'F:/tmp/memory/bound/opencode-mem.jsonc',
      sessionId: 'session-bound'
    })

    await service.abort({} as any, 'request-abort')

    expect(ensureServerSpy).toHaveBeenCalledWith(
      'fingerprint-bound',
      expect.anything(),
      'F:/tmp/memory/bound/opencode-mem.jsonc'
    )
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4098/session/session-bound/abort',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'x-opencode-directory': encodeURIComponent('F:/tmp/project')
        })
      })
    )
  })

  it('ends the runs of a page that reloads or closes, and only those', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, text: async () => '' })
    vi.stubGlobal('fetch', fetchMock)
    const service = new OpenCodeConversationService()
    vi.spyOn(service as any, 'run').mockReturnValue(new Promise(() => undefined))
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4099',
      headers: {},
      dispose: vi.fn()
    })
    const makePage = () => Object.assign(new EventEmitter(), { isDestroyed: () => false, send: vi.fn() })
    const reloadingPage = makePage()
    const closingPage = makePage()
    const otherPage = makePage()
    const startOn = async (page: object, requestId: string) => {
      await service.start({ sender: page } as any, {
        requestId,
        messages: [{ role: 'user', content: 'hello' }],
        modelId: 'provider:model',
        systemPrompt: 'system'
      })
      const entry = (service as any).activeRequests.get(requestId)
      Object.assign(entry, { cwd: 'F:/tmp/project', sessionId: `session-${requestId}` })
      return entry.controller as AbortController
    }
    const reloaded = await startOn(reloadingPage, 'reloaded')
    const closed = await startOn(closingPage, 'closed')
    const untouched = await startOn(otherPage, 'other')

    reloadingPage.emit('did-navigate')
    closingPage.emit('destroyed')
    await vi.advanceTimersByTimeAsync(0)

    expect(reloaded.signal.aborted).toBe(true)
    expect(closed.signal.aborted).toBe(true)
    expect(untouched.signal.aborted).toBe(false)
    const abortedUrls = fetchMock.mock.calls.map(([url]) => url)
    expect(abortedUrls).toContain('http://127.0.0.1:4099/session/session-reloaded/abort')
    expect(abortedUrls).toContain('http://127.0.0.1:4099/session/session-closed/abort')
    expect(abortedUrls).not.toContain('http://127.0.0.1:4099/session/session-other/abort')
  })

  it('lists and loads OpenCode sessions through the http api', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [{ id: 'session-1' }],
        text: async () => ''
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: 'session-1', title: 'Test Session' }),
        text: async () => ''
      })
    vi.stubGlobal('fetch', fetchMock)

    const service = new OpenCodeConversationService()
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    vi.spyOn(service as any, 'ensureBootstrapConfig').mockResolvedValue(undefined)
    vi.spyOn(service as any, 'resolveWorkingDirectory').mockReturnValue('F:/tmp/project')

    await expect(service.listSessions({} as any, { workingDirectory: 'F:/tmp/project', limit: 20 })).resolves.toEqual([
      { id: 'session-1' }
    ])
    await expect(
      service.getSession({} as any, { sessionId: 'session-1', workingDirectory: 'F:/tmp/project' })
    ).resolves.toEqual({
      id: 'session-1',
      title: 'Test Session'
    })
  })

  it('uses the v2 global session list when listing across all directories (project-scope bypass)', async () => {
    // OpenCode 1.17.4 起（1.18.35 仍如此）的旧 /session 会按 x-opencode-directory 解析出的 project 过滤，
    // includeAllDirectories 必须走 v2 /api/session 全局接口，且 roots 由客户端过滤 parentID
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [
          { id: 'session-1', directory: 'F:/works/project' },
          { id: 'session-child', directory: 'F:/works/project', parentID: 'session-1' }
        ],
        cursor: {}
      }),
      text: async () => ''
    })
    vi.stubGlobal('fetch', fetchMock)

    const service = new OpenCodeConversationService()
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    vi.spyOn(service as any, 'resolveWorkingDirectory').mockReturnValue('F:/tmp/project')

    await expect(
      service.listSessions({} as any, {
        includeAllDirectories: true,
        limit: 20,
        roots: true,
        search: 'EasyIdea · researchclaw',
        workingDirectory: 'F:/tmp/project'
      })
    ).resolves.toEqual([{ id: 'session-1', directory: 'F:/works/project' }])

    const calledUrl = new URL(fetchMock.mock.calls[0][0] as string)
    expect(calledUrl.pathname).toBe('/api/session')
    expect(calledUrl.searchParams.get('directory')).toBeNull()
    expect(calledUrl.searchParams.get('project')).toBeNull()
    expect(calledUrl.searchParams.get('limit')).toBe('20')
    expect(calledUrl.searchParams.get('search')).toBe('EasyIdea · researchclaw')
    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Basic token'
        })
      })
    )
  })

  it('exposes the v2 location.directory as session.directory for renderer consumers', async () => {
    // Real v2 /api/session items carry only location.directory (verified on 1.17.4 and 1.18.35)
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [
          { id: 'session-v2', title: 'EasyIdea · researchclaw · x', location: { directory: 'D:/projects/a' } },
          { id: 'session-legacy', directory: 'D:/projects/b', location: { directory: 'D:/ignored' } },
          { id: 'session-none', title: 'no location' }
        ],
        cursor: {}
      }),
      text: async () => ''
    })
    vi.stubGlobal('fetch', fetchMock)

    const service = new OpenCodeConversationService()
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    vi.spyOn(service as any, 'resolveWorkingDirectory').mockReturnValue('F:/tmp/project')

    const sessions = await service.listSessions({} as any, {
      includeAllDirectories: true,
      workingDirectory: 'F:/tmp/project'
    })
    expect(sessions.map((session) => session.directory)).toEqual(['D:/projects/a', 'D:/projects/b', undefined])
  })

  it('falls back to the legacy /session endpoint when the v2 list is unavailable', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: async () => ({}),
        text: async () => 'not found'
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [{ id: 'session-1', directory: 'F:/works/project' }],
        text: async () => ''
      })
    vi.stubGlobal('fetch', fetchMock)

    const service = new OpenCodeConversationService()
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    vi.spyOn(service as any, 'resolveWorkingDirectory').mockReturnValue('F:/tmp/project')

    await expect(
      service.listSessions({} as any, {
        includeAllDirectories: true,
        limit: 20,
        search: 'EasyIdea · researchclaw',
        workingDirectory: 'F:/tmp/project'
      })
    ).resolves.toEqual([{ id: 'session-1', directory: 'F:/works/project' }])

    const firstUrl = new URL(fetchMock.mock.calls[0][0] as string)
    expect(firstUrl.pathname).toBe('/api/session')
    const fallbackUrl = new URL(fetchMock.mock.calls[1][0] as string)
    expect(fallbackUrl.pathname).toBe('/session')
    expect(fallbackUrl.searchParams.get('directory')).toBeNull()
    expect(fallbackUrl.searchParams.get('search')).toBe('EasyIdea · researchclaw')
    // 回退请求的 x-opencode-directory 必须是中性目录（非项目 cwd），否则旧接口会按项目过滤
    const fallbackHeaders = (fetchMock.mock.calls[1][1] as { headers: Record<string, string> }).headers
    expect(fallbackHeaders['x-opencode-directory']).not.toBe(encodeURIComponent('F:/tmp/project'))
    expect(decodeURIComponent(fallbackHeaders['x-opencode-directory'])).toContain('opencode-runtime')
  })

  it('lists OpenCode session messages through the http api', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [{ info: { id: 'msg-1', role: 'assistant' }, parts: [] }],
      text: async () => ''
    })
    vi.stubGlobal('fetch', fetchMock)

    const service = new OpenCodeConversationService()
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    vi.spyOn(service as any, 'ensureBootstrapConfig').mockResolvedValue(undefined)
    vi.spyOn(service as any, 'resolveWorkingDirectory').mockReturnValue('F:/tmp/project')

    await expect(
      service.listMessages({} as any, { sessionId: 'session-1', workingDirectory: 'F:/tmp/project' })
    ).resolves.toEqual([{ info: { id: 'msg-1', role: 'assistant' }, parts: [] }])
  })

  it('loads an OpenCode session diff through the http api with the working directory header', async () => {
    const diff = [
      {
        additions: 1,
        deletions: 0,
        file: 'src/a.ts',
        patch: '@@ -1 +1 @@\n+const a = 1',
        status: 'modified'
      }
    ]
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => diff,
      text: async () => ''
    })
    vi.stubGlobal('fetch', fetchMock)

    const service = new OpenCodeConversationService()
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    vi.spyOn(service as any, 'ensureBootstrapConfig').mockResolvedValue(undefined)
    vi.spyOn(service as any, 'resolveWorkingDirectory').mockReturnValue('F:/tmp/project')

    await expect(
      service.getSessionDiff({} as any, { sessionId: 'session-1', workingDirectory: 'F:/tmp/project' })
    ).resolves.toEqual(diff)

    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4096/session/session-1/diff',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Basic token',
          'x-opencode-directory': encodeURIComponent('F:/tmp/project')
        })
      })
    )
  })

  it('throws when the OpenCode session diff request fails', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({}),
      text: async () => 'not found'
    })
    vi.stubGlobal('fetch', fetchMock)

    const service = new OpenCodeConversationService()
    vi.spyOn(service as any, 'ensureServer').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:4096',
      headers: { Authorization: 'Basic token' },
      dispose: vi.fn()
    })
    vi.spyOn(service as any, 'ensureBootstrapConfig').mockResolvedValue(undefined)
    vi.spyOn(service as any, 'resolveWorkingDirectory').mockReturnValue('F:/tmp/project')

    await expect(
      service.getSessionDiff({} as any, { sessionId: 'session-1', workingDirectory: 'F:/tmp/project' })
    ).rejects.toThrow('Failed to get OpenCode session diff: not found')
  })

  it('converts image attachments into OpenCode file prompt parts with image mime', () => {
    const service = new OpenCodeConversationService()

    const parts = (service as any).toOpenCodeParts([
      { type: 'image', image: 'data:image/png;base64,AAAA' },
      { type: 'text', text: '如图，图中说的是什么' }
    ])

    expect(parts).toEqual([
      { type: 'file', filename: 'image.png', mime: 'image/png', url: 'data:image/png;base64,AAAA' },
      { type: 'text', text: '如图，图中说的是什么' }
    ])
  })

  it('disables session debug logging by default in packaged builds', () => {
    expect(resolveOpenCodeDebugLogEnabled(undefined, true)).toBe(false)
  })

  it('allows env vars to override the packaged debug logging default', () => {
    expect(resolveOpenCodeDebugLogEnabled('1', true)).toBe(true)
    expect(resolveOpenCodeDebugLogEnabled('true', true)).toBe(true)
    expect(resolveOpenCodeDebugLogEnabled('0', false)).toBe(false)
    expect(resolveOpenCodeDebugLogEnabled('false', false)).toBe(false)
  })

  it('writes vision modalities for models that support image input', async () => {
    const realFs = await vi.importActual<typeof NodeFs>('node:fs')
    const realOs = await vi.importActual<typeof NodeOs>('node:os')
    const service = new OpenCodeConversationService()
    const cwd = realFs.mkdtempSync(path.join(realOs.tmpdir(), 'easyidea-opencode-vision-'))
    tempDirs.push(cwd)

    await (service as any).writeOpenCodeConfig({
      config: {
        binding: {
          endpointClass: 'openai-chat',
          preferredNpm: '@ai-sdk/openai-compatible',
          source: 'provider-default'
        },
        modelName: '顶级模型组合 Agent',
        npm: '@ai-sdk/openai-compatible',
        options: { apiKey: 'secret', baseURL: 'http://127.0.0.1:4507/api/easyidea' },
        providerKey: 'easyidea'
      },
      cwd,
      model: {
        id: 'easyidea-expert-agent',
        name: '顶级模型组合 Agent',
        provider: 'easyidea',
        group: 'easyidea',
        capabilities: [{ type: 'vision', isUserSelected: true }]
      } as any,
      modelId: 'easyidea-expert-agent',
      provider: { id: 'easyidea', apiHost: 'http://127.0.0.1:4507', type: 'openai' } as any,
      providerKey: 'easyidea'
    })

    const pushed = engineConfigPushes.at(-1)!
    expect(pushed.config.providers[0].models[0].capabilities).toMatchObject({
      input: ['text', 'image'],
      output: ['text']
    })
  })

  it.each([
    ['a user-added gpt-4o the user set nothing for (known by its name)', 'gpt-4o', undefined, ['text', 'image']],
    ['a gpt-4o the user marked as not seeing images', 'gpt-4o', false, ['text']],
    ['a model the user marked as seeing images', 'my-local-model', true, ['text', 'image']],
    ['a text model', 'deepseek-chat', undefined, ['text']]
  ])('sends images by the same rule as the chat inputs: %s', async (_case, id, isUserSelected, input) => {
    const realFs = await vi.importActual<typeof NodeFs>('node:fs')
    const realOs = await vi.importActual<typeof NodeOs>('node:os')
    const service = new OpenCodeConversationService()
    const cwd = realFs.mkdtempSync(path.join(realOs.tmpdir(), 'easyidea-opencode-vision-rule-'))
    tempDirs.push(cwd)

    await (service as any).writeOpenCodeConfig({
      config: {
        binding: {
          endpointClass: 'openai-chat',
          preferredNpm: '@ai-sdk/openai-compatible',
          source: 'provider-default'
        },
        modelName: id,
        npm: '@ai-sdk/openai-compatible',
        options: { apiKey: 'secret', baseURL: 'http://127.0.0.1:9361/v1' },
        providerKey: 'my-gateway'
      },
      cwd,
      model: {
        id,
        name: id,
        provider: 'my-gateway',
        group: 'my-gateway',
        ...(isUserSelected === undefined ? {} : { capabilities: [{ type: 'vision', isUserSelected }] })
      } as any,
      modelId: id,
      provider: { id: 'my-gateway', apiHost: 'http://127.0.0.1:9361', type: 'openai' } as any,
      providerKey: 'my-gateway'
    })

    expect(engineConfigPushes.at(-1)!.config.providers[0].models[0].capabilities).toMatchObject({
      input,
      output: ['text']
    })
  })

  it('uses a separate OpenCode provider key for EasyIdea Anthropic models', async () => {
    const realFs = await vi.importActual<typeof NodeFs>('node:fs')
    const realOs = await vi.importActual<typeof NodeOs>('node:os')
    const service = new OpenCodeConversationService()
    const cwd = realFs.mkdtempSync(path.join(realOs.tmpdir(), 'easyidea-opencode-super-provider-'))
    const configPath = path.join(cwd, 'opencode.json')
    const baseline = JSON.stringify({
      $schema: 'https://opencode.ai/config.json',
      provider: {
        easyidea: {
          npm: '@ai-sdk/openai-compatible',
          name: 'easyidea',
          options: { apiKey: 'expert-secret', baseURL: 'http://127.0.0.1:4507/api/easyidea' },
          models: {
            'easyidea-expert-agent': {
              name: '顶级模型组合 Agent'
            }
          }
        }
      }
    })
    tempDirs.push(cwd)
    realFs.writeFileSync(configPath, baseline, 'utf8')

    vi.mocked(validateModelId).mockResolvedValue({
      valid: true,
      modelId: 'easyidea-super-agent',
      provider: {
        id: 'easyidea',
        apiHost: 'http://127.0.0.1:4507/api/easyidea',
        anthropicApiHost: 'http://127.0.0.1:4507/api/easyidea',
        easyideaMode: 'personal',
        models: [
          { id: 'easyidea-expert-agent', name: '顶级模型组合 Agent', provider: 'easyidea' },
          {
            id: 'easyidea-super-agent',
            name: '超级模型组合(2x) Agent',
            provider: 'easyidea',
            endpoint_type: 'anthropic'
          }
        ],
        type: 'openai'
      }
    } as any)
    // 记忆未开启：不让真实的记忆服务去 mock 出来的 home 目录写全局配置
    vi.spyOn(openCodeMemoryService, 'getGlobalConfig').mockReturnValue({ ...DEFAULT_OPENCODE_MEMORY_GLOBAL_CONFIG })
    vi.mocked(buildOpenCodeProviderConfig).mockResolvedValue({
      binding: {
        endpointClass: 'anthropic',
        preferredNpm: '@ai-sdk/anthropic',
        source: 'model-endpoint-type'
      },
      modelName: '超级模型组合(2x) Agent',
      npm: '@ai-sdk/anthropic',
      options: { apiKey: 'super-secret', baseURL: 'http://127.0.0.1:4507/api/easyidea' },
      providerKey: 'easyidea-anthropic'
    })

    const prepared = await (service as any).prepareConfig({
      conversationKey: 'easyidea:test',
      cwd,
      modelId: 'easyidea:easyidea-super-agent'
    })

    expect(buildOpenCodeProviderConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        modelName: '超级模型组合(2x) Agent',
        providerKey: 'easyidea-anthropic'
      })
    )
    expect(prepared.modelRef).toEqual({
      modelID: 'easyidea-super-agent',
      providerID: 'easyidea-anthropic'
    })

    // The project's own opencode.json is never touched; the provider goes to the engine instead.
    expect(realFs.readFileSync(configPath, 'utf8')).toBe(baseline)
    const pushed = engineConfigPushes.at(-1)!
    expect(pushed.config.providers[0]).toMatchObject({
      id: 'easyidea-anthropic',
      package: '@opencode/ai/providers/anthropic'
    })
    expect(pushed.config.providers[0].models[0]).toMatchObject({
      id: 'easyidea-super-agent',
      name: '超级模型组合(2x) Agent'
    })

    prepared.cleanup()
    expect(realFs.readFileSync(configPath, 'utf8')).toBe(baseline)
  })
})

describe('buildOpenCodePromptToolToggles', () => {
  it('keeps every tool allowed and hides only the listed domain tools', () => {
    expect(
      buildOpenCodePromptToolToggles({ hiddenToolNames: ['datahub_create_item', 'coding_run'], moduleKey: 'writing' })
    ).toEqual({
      '*': true,
      'easyidea-domain_coding_run': false,
      'easyidea-domain_datahub_create_item': false
    })
  })

  it('sends no toggles for turns without an EasyIdea domain context', () => {
    expect(buildOpenCodePromptToolToggles(undefined)).toBeUndefined()
    expect(buildOpenCodePromptToolToggles({ moduleKey: 'research' })).toEqual({ '*': true })
  })
})
