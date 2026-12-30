/**
 * The mind map's one-shot completion goes straight to the quick model's provider with only the
 * prompts (no agent, tools or web search). The provider client is a mock: no network.
 */
import type { Model } from '@renderer/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  quick: null as Model | null,
  fallback: null as Model | null,
  temperature: true,
  calls: [] as Array<{ ctor: unknown[]; modelId: string; params: any; config: any }>,
  reply: '' as string,
  fails: null as Error | null
}))

vi.mock('@logger', () => ({
  loggerService: { withContext: () => ({ warn: vi.fn(), info: vi.fn(), debug: vi.fn(), error: vi.fn() }) }
}))
vi.mock('@renderer/services/AssistantService', () => ({
  getQuickModel: () => h.quick,
  getDefaultModel: () => h.fallback,
  getProviderByModel: (model: Model) => ({ id: model.provider, type: 'openai' }),
  getDefaultAssistant: () => ({ id: 'default', prompt: 'default prompt', mcpServers: [{ id: 'mcp' }], settings: {} })
}))
vi.mock('@renderer/config/models', () => ({ isSupportTemperatureModel: () => h.temperature }))
vi.mock('@renderer/aiCore/index_new', () => ({
  default: class {
    private readonly ctor: unknown[]
    constructor(...args: unknown[]) {
      this.ctor = args
    }
    async completions(modelId: string, params: unknown, config: unknown) {
      h.calls.push({ ctor: this.ctor, modelId, params, config })
      if (h.fails) throw h.fails
      return { getText: () => h.reply }
    }
  }
}))
vi.mock('@renderer/services/EasyIdeaAiQuotaDialogService', () => ({
  showEasyIdeaNoValidModelConfiguredDialog: vi.fn(),
  showEasyIdeaTrialQuotaExceededDialog: vi.fn()
}))
vi.mock('@renderer/services/EasyIdeaAiService', () => ({
  EasyIdeaAiService: {
    generate: () => {
      throw new Error('the mind map must not go through the OpenCode agent')
    }
  }
}))

import { completeWithQuickModel, MAX_OUTPUT_TOKENS } from '../quickModel'

const model = (id: string, provider = 'easyidea') => ({ id, name: id, provider, group: 'g' }) as Model

describe('completeWithQuickModel', () => {
  beforeEach(() => {
    h.quick = model('easyidea-expert-agent')
    h.fallback = model('default-model', 'openai')
    h.temperature = true
    h.calls = []
    h.reply = ' {"action":"skip"} '
    h.fails = null
  })

  it('sends only the two prompts to the quick model’s provider, without tools or web search', async () => {
    const signal = new AbortController().signal
    const answer = await completeWithQuickModel({ systemPrompt: 'SYSTEM', userPrompt: 'USER', signal })
    expect(answer).toBe('{"action":"skip"}')
    expect(h.calls).toHaveLength(1)
    const [call] = h.calls
    expect(call.modelId).toBe('easyidea-expert-agent')
    expect(call.ctor).toEqual([h.quick, { id: 'easyidea', type: 'openai' }])
    expect(call.params).toEqual({
      system: 'SYSTEM',
      prompt: 'USER',
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      temperature: 0.2,
      onError: expect.any(Function)
    })
    expect(call.config).toMatchObject({
      abortSignal: signal,
      streamOutput: false,
      isSupportedToolUse: false,
      isPromptToolUse: false,
      enableWebSearch: false,
      enableUrlContext: false,
      enableGenerateImage: false
    })
    expect(call.config.onChunk).toBeUndefined()
    expect(call.config.assistant).toMatchObject({ prompt: 'SYSTEM', mcpServers: undefined, model: h.quick })
  })

  it('falls back to the default model (a user’s own provider) and leaves out an unsupported temperature', async () => {
    h.quick = null
    h.temperature = false
    await completeWithQuickModel({ systemPrompt: 'S', userPrompt: 'U' })
    expect(h.calls[0].modelId).toBe('default-model')
    expect(h.calls[0].ctor[1]).toEqual({ id: 'openai', type: 'openai' })
    expect(h.calls[0].params).not.toHaveProperty('temperature')
  })

  it('gives null without a model, on a failed call and on an empty answer', async () => {
    h.quick = null
    h.fallback = null
    expect(await completeWithQuickModel({ systemPrompt: 'S', userPrompt: 'U' })).toBeNull()
    expect(h.calls).toHaveLength(0)

    h.quick = model('q')
    h.fails = new Error('401')
    expect(await completeWithQuickModel({ systemPrompt: 'S', userPrompt: 'U' })).toBeNull()

    h.fails = null
    h.reply = '   '
    expect(await completeWithQuickModel({ systemPrompt: 'S', userPrompt: 'U' })).toBeNull()
  })
})
