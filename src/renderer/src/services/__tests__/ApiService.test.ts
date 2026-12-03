/**
 * Characterisation of ApiService: the OpenCode chat request (payload, MCP servers, prompts,
 * relayed chunks, failures), topic summaries, API key handling, model lists and the API check.
 * Collaborators are replaced by recorders; the recorded calls are pinned by snapshots written
 * against the implementation this suite was written for.
 */
import type { Assistant, MCPServer, Model, Provider } from '@renderer/types'
import { ChunkType } from '@renderer/types/chunk'
import type { Message } from '@renderer/types/newMessage'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from '../ApiService'

const h = vi.hoisted(() => ({
  log: [] as unknown[],
  servers: [] as unknown[],
  canUse: true,
  capable: true,
  sessionTitle: 'Old title' as string | undefined,
  reply: 'Hello there' as string,
  generateFails: null as Error | null,
  settings: {} as Record<string, unknown>,
  quickModel: undefined as unknown,
  apiServer: { running: true, config: { host: '127.0.0.1', port: 23333, apiKey: 'local-key' } } as any,
  embeddingFails: false,
  completionChunks: [] as unknown[],
  completionThrows: null as unknown
}))

vi.mock('@renderer/store', () => ({ default: { getState: () => ({ mcp: { servers: h.servers } }) } }))
vi.mock('@renderer/store/mcp', () => ({ hubMCPServer: { id: 'hub', name: 'hub', isActive: true } }))
vi.mock('@renderer/i18n', () => ({ default: { t: (key: string) => key, resolvedLanguage: 'en', language: 'en' } }))
vi.mock('@renderer/hooks/useSettings', () => ({ getStoreSetting: (key: string) => h.settings[key] }))
vi.mock('@renderer/utils/prompt', () => ({
  containsSupportedVariables: (text: string) => text.includes('{{'),
  replacePromptVariables: async (text: string, modelName?: string) => (text ? `${text}<vars:${modelName}>` : text)
}))
vi.mock('@renderer/utils', () => ({
  removeSpecialCharactersForTopicName: (text: string) => text.replace(/[#*"]/g, '').trim(),
  uuid: () => 'check-id'
}))
vi.mock('@renderer/config/models', () => ({
  isDedicatedImageGenerationModel: (model: Model) => model.id.startsWith('dall'),
  isEmbeddingModel: (model: Model) => model.id.startsWith('embed')
}))
vi.mock('@shared/config/opencode', () => ({ isOpenCodeCapableProvider: () => h.capable }))
vi.mock('@renderer/utils/messageUtils/find', () => ({
  getMainTextContent: (message: any) => message.text ?? '',
  findFileBlocks: (message: any) => message.files ?? [],
  findImageBlocks: (message: any) => message.images ?? []
}))
vi.mock('../AssetReferenceService', () => ({ toFileRenderUri: (path: string) => `asset://${path}` }))
vi.mock('../AssistantService', () => ({
  getDefaultAssistant: () => ({
    id: 'default',
    name: 'Default',
    prompt: '',
    topics: [],
    type: 'assistant',
    settings: {}
  }),
  getDefaultModel: () => ({ id: 'default-model', name: 'Default Model', provider: 'p1' }),
  getProviderByModel: (model: Model) => ({ id: model.provider, name: 'Provider One', type: 'openai' }),
  getQuickModel: () => h.quickModel
}))
vi.mock('../ConversationService', () => ({
  ConversationService: {
    prepareMessagesForModel: async (messages: Message[]) => {
      h.log.push({ prepare: messages.map((m) => m.id) })
      return {
        modelMessages: messages.map((m: any) => ({ role: m.role, content: m.text ?? '' })),
        uiMessages: messages
      }
    }
  }
}))
vi.mock('../EasyIdeaAiService', () => ({
  EasyIdeaAiService: {
    generate: async (input: unknown) => {
      h.log.push({ easyIdeaGenerate: input })
      return h.generateFails ? { error: h.generateFails, text: '' } : { text: '# "Topic" title*' }
    }
  }
}))
vi.mock('../EasyIdeaLanguagePromptService', () => ({
  appendEasyIdeaUserLanguageInstruction: (prompt: string, language: string) => `${prompt}<lang:${language}>`
}))
vi.mock('../OpenCodeChatModeService', () => ({
  buildAssistantOpenCodeSurfaceKey: (topicId: string, mode: string) => `assistant:${topicId}:${mode}`,
  buildResearchClawOpenCodeSurfaceKey: (topicId: string, mode: string) => `claw:${topicId}:${mode}`,
  resolveOpenCodeAgentForChatMode: (mode: string) => `agent-${mode}`
}))
vi.mock('../OpenCodeInteractionDirectiveService', () => ({
  appendOpenCodeInteractionDirective: (prompt: string, options: unknown) =>
    `${prompt}<directive:${JSON.stringify(options)}>`
}))
vi.mock('../OpenCodeSessionNamingPromptService', () => ({
  appendOpenCodeSessionNamingPrompt: (prompt: string, options: any) => `${prompt}<naming:${options.currentTitle}>`,
  isGenericOpenCodeSessionTitle: (title?: string) => !title || title === '新会话',
  prependOpenCodeSessionRenameFirstPrompt: (prompt: string) => `<rename-first>${prompt}`
}))
vi.mock('@renderer/services/EasyIdeaDomainMcpRendererService', () => ({
  listHiddenDomainToolNamesForModule: (moduleKey?: string) => [`hidden-for-${moduleKey}`]
}))
vi.mock('@renderer/aiCore/chunk/handleToolCallChunk', () => ({
  ToolCallChunkHandler: class {
    constructor(private readonly emit: (chunk: unknown) => void) {}
    handleToolCall(part: any) {
      h.log.push({ toolCall: part })
      this.emit({ type: 'tool-call-relayed', id: part.toolCallId })
    }
    handleToolResult(part: any) {
      h.log.push({ toolResult: part })
    }
    handleToolError(part: any) {
      h.log.push({ toolError: part })
    }
  }
}))
vi.mock('../OpenCodeConversationBridge', () => ({
  buildOpenCodeModelId: (modelId: string, providerId: string) => `${providerId}/${modelId}`,
  openCodeConversationBridge: {
    canUse: () => h.canUse,
    getSession: async (input: unknown) => {
      h.log.push({ getSession: input })
      return h.sessionTitle === undefined ? null : { title: h.sessionTitle }
    },
    reset: async (key: string) => h.log.push({ reset: key }),
    generate: async (input: any) => {
      const { onChunk, onEvent, onText, abortSignal, ...rest } = input
      h.log.push({ generate: { ...rest, hasSignal: abortSignal instanceof AbortSignal } })
      if (h.generateFails) throw h.generateFails
      onChunk?.({ type: 'tool-call', toolCallId: 'c1', toolName: 'read', input: { path: 'a' } })
      onChunk?.({ type: 'tool-result', toolCallId: 'c1', toolName: 'read', output: 'ok' })
      onChunk?.({ type: 'tool-error', toolCallId: 'c2', toolName: 'write', error: 'denied' })
      onChunk?.({ type: 'tool-call' })
      onChunk?.({ type: 'text-delta', toolCallId: 'x', toolName: 'y' })
      onEvent?.({ type: 'started' })
      for (const piece of h.reply ? [h.reply.slice(0, 3), h.reply] : []) await onText(piece)
      return { text: h.reply }
    }
  }
}))
vi.mock('../../aiCore/index_new', () => ({
  default: class {
    constructor(...args: unknown[]) {
      h.log.push({ newAi: args })
    }
    async models() {
      h.log.push({ models: true })
      return [{ id: 'listed' }]
    }
    async getEmbeddingDimensions(model: Model) {
      h.log.push({ embedding: model.id })
      if (h.embeddingFails) throw new Error('embedding down')
      return 3
    }
    async completions(modelId: string, params: any, config: any) {
      const { onChunk, assistant, ...rest } = config
      h.log.push({
        completions: {
          modelId,
          params: { ...params, abortSignal: !!params.abortSignal },
          config: rest,
          prompt: assistant.prompt
        }
      })
      for (const chunk of h.completionChunks) onChunk(chunk)
      if (h.completionThrows) throw h.completionThrows
    }
  }
}))

const model = (id = 'm1', provider = 'p1'): Model => ({ id, name: id.toUpperCase(), provider, group: 'g' }) as Model
const provider = (extra: Partial<Provider> = {}): Provider =>
  ({
    id: 'p1',
    name: 'Provider One',
    type: 'openai',
    apiKey: 'k1',
    apiHost: 'https://h.test',
    models: [model()],
    isSystem: false,
    ...extra
  }) as Provider
const assistantWith = (extra: Partial<Assistant> = {}): Assistant =>
  ({
    id: 'a1',
    name: 'Helper',
    prompt: 'Be kind.',
    topics: [],
    type: 'assistant',
    model: model(),
    ...extra
  }) as Assistant
const message = (id: string, role: 'user' | 'assistant', extra: Record<string, unknown> = {}) =>
  ({
    id,
    role,
    topicId: 't1',
    assistantId: 'a1',
    blocks: [],
    createdAt: 'now',
    status: 'success',
    ...extra
  }) as unknown as Message

const scrub = (value: unknown) =>
  JSON.parse(JSON.stringify(value, (_key, v) => (v instanceof AbortSignal ? '<signal>' : v)))

let chunks: unknown[] = []
const collect = async (chunk: unknown) => {
  chunks.push(scrub(chunk))
}

const keyv = new Map<string, string>()

beforeEach(() => {
  h.log = []
  h.servers = []
  h.canUse = true
  h.capable = true
  h.sessionTitle = 'Old title'
  h.reply = 'Hello there'
  h.generateFails = null
  h.settings = {}
  h.quickModel = undefined
  h.apiServer = { running: true, config: { host: '127.0.0.1', port: 23333, apiKey: 'local-key' } }
  h.embeddingFails = false
  h.completionChunks = []
  h.completionThrows = null
  chunks = []
  keyv.clear()
  Object.assign(window, {
    keyv: { get: (key: string) => keyv.get(key), set: (key: string, value: string) => keyv.set(key, value) },
    toast: { error: (text: string) => h.log.push({ toast: text }) },
    api: {
      apiServer: {
        getStatus: async () => (h.log.push({ apiServer: 'status' }), h.apiServer),
        start: async () => {
          h.log.push({ apiServer: 'start' })
          h.apiServer = { running: true, config: { host: '10.0.0.1', port: 4000, apiKey: '' } }
        }
      },
      file: { base64Image: async (name: string) => ({ data: `data:image/png;base64,${name}` }) }
    }
  })
})

describe('chat through OpenCode', () => {
  it('turns UI messages into an OpenCode request and relays text and tool chunks', async () => {
    h.servers = [
      {
        id: 's-url',
        name: 'Url',
        isActive: true,
        baseUrl: 'http://mcp.test',
        headers: { a: '1' },
        type: 'streamableHttp',
        timeout: 9
      },
      { id: 's-cmd', name: 'Cmd', isActive: true, command: 'npx', args: ['x'], env: { E: '1' } },
      { id: 's-off', name: 'Off', isActive: false, baseUrl: 'http://off.test' },
      { id: 'hub', name: 'hub', isActive: true, baseUrl: 'http://hub' }
    ] as MCPServer[]
    const assistant = assistantWith({ mcpMode: 'auto' })
    await api.transformMessagesAndFetch(
      {
        messages: [
          message('u1', 'user', { text: 'Hi' }),
          message('a0', 'assistant', { text: 'Hey' }),
          message('u2', 'user', { text: 'More' })
        ],
        assistant,
        assistantMsgId: 'r1',
        topicId: 't1',
        chatMode: 'plan',
        surface: 'research-claw',
        projectId: ' proj ',
        moduleKey: 'writing',
        remoteChannel: 'dingtalk',
        remoteConversationId: 'conv-1',
        mcpServers: [{ id: 'extra', name: 'Extra', baseUrl: 'http://extra' } as MCPServer],
        options: { signal: new AbortController().signal, timeout: 30000 }
      },
      collect
    )
    expect(assistant.prompt).toBe('Be kind.<vars:M1>')
    expect(h.log).toMatchSnapshot('calls')
    expect(chunks).toMatchSnapshot('chunks')
  })

  it('sends attachments from UI messages and resets a shortened conversation', async () => {
    const assistant = assistantWith({ mcpMode: 'disabled' })
    const withFiles = message('u1', 'user', {
      text: 'See these',
      images: [{ url: 'data:image/png;base64,AAA' }, { file: { id: 'img', ext: 'png' } }],
      files: [{ file: { path: 'D:/work/notes.md', name: 'notes.md' } }]
    })
    const request = {
      assistant,
      assistantMsgId: 'r1',
      topicId: 't2',
      surface: 'assistant' as const,
      options: {}
    }
    await api.transformMessagesAndFetch(
      { ...request, messages: [withFiles, message('a1', 'assistant', { text: 'ok' }), withFiles] },
      collect
    )
    await api.transformMessagesAndFetch({ ...request, messages: [withFiles] }, collect)
    expect(h.log).toMatchSnapshot('calls')
    expect(chunks).toMatchSnapshot('chunks')
  })

  it('reports failures as error chunks', async () => {
    const base = { assistantMsgId: 'r', topicId: 't', options: {} }
    const ask = [message('u1', 'user', { text: 'x' })]
    h.canUse = false
    await api.transformMessagesAndFetch({ ...base, messages: ask, assistant: assistantWith() }, collect)
    h.canUse = true
    h.capable = false
    await api.transformMessagesAndFetch({ ...base, messages: ask, assistant: assistantWith() }, collect)
    h.capable = true
    await api.transformMessagesAndFetch(
      { ...base, messages: ask, assistant: assistantWith({ model: model('dall-e') }) },
      collect
    )
    await api.transformMessagesAndFetch(
      {
        ...base,
        messages: ask,
        assistant: assistantWith({ mcpMode: 'manual', mcpServers: [{ id: 'm' } as MCPServer] })
      },
      collect
    )
    h.servers = [{ id: 'm', name: 'Manual', isActive: true, baseUrl: 'http://m', disabledTools: ['t'] }]
    await api.transformMessagesAndFetch(
      {
        ...base,
        messages: ask,
        assistant: assistantWith({ mcpMode: 'manual', mcpServers: [{ id: 'm' } as MCPServer] })
      },
      collect
    )
    await api.transformMessagesAndFetch({ ...base, messages: [], assistant: assistantWith() }, collect)
    h.generateFails = new Error('upstream 500')
    await api.transformMessagesAndFetch({ ...base, messages: ask, assistant: assistantWith() }, collect)
    h.generateFails = Object.assign(new DOMException('stopped', 'AbortError'))
    await api.transformMessagesAndFetch({ ...base, messages: ask, assistant: assistantWith() }, collect)
    expect(chunks).toMatchSnapshot()
  })

  it('answers a direct prompt without text when the model says nothing, and starts the API server when needed', async () => {
    h.reply = ''
    h.sessionTitle = undefined
    h.apiServer = { running: false }
    await api.fetchChatCompletion({
      prompt: 'Just this',
      assistant: assistantWith({ prompt: '' }),
      onChunkReceived: collect,
      surface: 'assistant',
      sessionId: 'ses-1',
      surfaceSessionKey: 'surf',
      workingDirectory: ' D:/proj ',
      agentOverride: 'build',
      memory: { enabled: true } as any
    })
    expect(h.log).toMatchSnapshot('calls')
    expect(chunks).toMatchSnapshot('chunks')
  })
})

describe('summaries', () => {
  it('names a topic from its last five messages with the quick model and the naming prompt', async () => {
    h.settings.topicNamingPrompt = 'Name it {{model_name}}'
    h.quickModel = model('quick')
    const messages = ['1', '2', '3', '4', '5', '6'].map((n) =>
      message(`m${n}`, Number(n) % 2 ? 'user' : 'assistant', {
        text: `text ${n} ![img](x.png)`,
        files: n === '6' ? [{ file: { origin_name: 'a.pdf' } }] : []
      })
    )
    expect(await api.fetchMessagesSummary({ messages, assistant: assistantWith() })).toBe('Topic title')
    h.settings = {}
    h.quickModel = undefined
    h.generateFails = new Error('no quota')
    expect(await api.fetchMessagesSummary({ messages: messages.slice(0, 1), assistant: assistantWith() })).toBeNull()
    expect(h.log).toMatchSnapshot()
  })
})

describe('providers', () => {
  it('knows which providers need a key', () => {
    expect(api.hasApiKey(undefined as unknown as Provider)).toBe(false)
    expect(api.hasApiKey(provider({ id: 'easyidea', apiKey: '' }))).toBe(true)
    expect(api.hasApiKey(provider({ id: 'ollama', isSystem: true, apiKey: '' }))).toBe(true)
    expect(api.hasApiKey(provider({ type: 'vertexai', apiKey: '' } as any))).toBe(true)
    expect(api.hasApiKey(provider({ apiKey: '' }))).toBe(false)
    expect(api.hasApiKey(provider())).toBe(true)
  })

  it('rotates through comma-separated keys when listing models', async () => {
    const many = provider({ apiKey: 'k1, k2 ,k3' })
    for (let i = 0; i < 4; i++) await api.fetchModels(many)
    await api.fetchModels(provider({ apiKey: ' ' }))
    await api.fetchModels(provider({ apiKey: 'solo' }))
    keyv.set('provider:p1:last_used_key', 'gone')
    await api.fetchModels(many)
    expect(h.log).toMatchSnapshot()
  })

  it('validates a provider before checking it', () => {
    expect(() => api.checkApiProvider(provider({ apiKey: '' }))).toThrow('message.error.enter.api.label')
    expect(() => api.checkApiProvider(provider({ apiHost: '' }))).toThrow('message.error.enter.api.host')
    expect(() => api.checkApiProvider(provider({ type: 'vertexai', apiHost: '' } as any))).not.toThrow()
    expect(() => api.checkApiProvider(provider({ models: [] }))).toThrow('message.error.enter.model')
    expect(() => api.checkApiProvider(provider({ id: 'ollama', isSystem: true, apiKey: '' }))).not.toThrow()
    expect(h.log).toMatchSnapshot()
  })

  it('checks a chat model with a tiny request and an embedding model by its vector', async () => {
    h.completionChunks = [{ type: ChunkType.TEXT_DELTA, text: 'h' }]
    await api.checkApi(provider(), model())
    h.completionChunks = [{ type: ChunkType.ERROR, error: { message: 'bad key' } }]
    h.completionThrows = new Error('wrapped')
    await expect(api.checkApi(provider(), model())).rejects.toEqual({ message: 'bad key' })
    h.completionChunks = []
    h.completionThrows = new DOMException('aborted', 'AbortError')
    await api.checkApi(provider(), model())
    h.completionThrows = new Error('timeout')
    await expect(api.checkApi(provider(), model())).rejects.toThrow('timeout')
    await api.checkApi(provider(), model('embed-small'))
    h.embeddingFails = true
    await expect(api.checkApi(provider(), model('embed-small'))).rejects.toThrow('embedding down')
    expect(h.log).toMatchSnapshot()
  })
})
