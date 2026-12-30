/**
 * Characterisation of what ModernAiProvider sends and reports, end to end: the real provider config,
 * factory, middlewares, ai-core executor and AI SDK, with `fetch` faked. Each case records the HTTP
 * requests (URL, method, headers, JSON body) and the chunks the caller's onChunk received. Recorded on
 * the code inherited from the fork; the rewrite must give the same recordings.
 */
import { SYSTEM_PROVIDERS } from '@renderer/config/providers'
import type { Model, Provider } from '@renderer/types'
import type { Chunk } from '@renderer/types/chunk'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Recorded = { url: string; method: string; headers: Record<string, string>; body: unknown }
type Responder = (request: Recorded, index: number) => Response | Promise<Response>

const h = vi.hoisted(() => ({
  state: {
    settings: { openAI: { streamOptions: { includeUsage: undefined as boolean | undefined } } },
    copilot: { defaultHeaders: { 'X-Stored-Copilot': 'kept' } as Record<string, string> },
    llm: {
      settings: {
        vertexai: { projectId: '', location: '', serviceAccount: { clientEmail: '', privateKey: '' } },
        awsBedrock: {
          authType: 'iam' as 'iam' | 'apiKey',
          accessKeyId: 'AKIDTEST',
          secretAccessKey: 'secret-test',
          apiKey: 'bedrock-api-key',
          region: 'us-west-2'
        }
      }
    }
  },
  providers: [] as Provider[]
}))

vi.mock('@renderer/store', () => ({
  default: { getState: () => h.state, dispatch: vi.fn(), subscribe: vi.fn() },
  useAppDispatch: vi.fn(),
  useAppSelector: vi.fn()
}))
vi.mock('@renderer/services/ProviderService', () => ({
  getProviderById: (id: string) => h.providers.find((provider) => provider.id === id)
}))
vi.mock('@renderer/services/AssistantService', () => ({
  getProviderByModel: (model: Model) => h.providers.find((provider) => provider.id === model.provider)
}))

import ModernAiProvider, { type ModernAiProviderConfig } from '../index_new'

let requests: Recorded[] = []
let respond: Responder = () => jsonError()
const originalFetch = globalThis.fetch

function jsonError() {
  return new Response(JSON.stringify({ error: { message: 'recorded', type: 'invalid_request_error' } }), {
    status: 400,
    headers: { 'content-type': 'application/json' }
  })
}

function sse(events: unknown[], { done = true } = {}) {
  const text = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('') + (done ? 'data: [DONE]\n\n' : '')
  return new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

/** The OpenAI SDK names the computer it runs on; the recording must be the same on all of them. */
const MACHINE_HEADERS: Record<string, string> = {
  'x-stainless-arch': '[arch]',
  'x-stainless-os': '[os]',
  'x-stainless-runtime-version': '[runtime version]'
}

function headerRecord(headers: HeadersInit | undefined): Record<string, string> {
  const entries: Array<[string, string]> = []
  if (headers instanceof Headers) headers.forEach((value, key) => entries.push([key, value]))
  else if (Array.isArray(headers)) entries.push(...(headers as Array<[string, string]>))
  else if (headers) for (const [key, value] of Object.entries(headers)) if (value != null) entries.push([key, value])
  return Object.fromEntries(
    entries.map(([key, value]) => [key.toLowerCase(), MACHINE_HEADERS[key.toLowerCase()] ?? String(value)]).sort()
  )
}

function bodyRecord(body: BodyInit | null | undefined): unknown {
  if (body == null) return null
  if (typeof body !== 'string') return '[binary]'
  try {
    return JSON.parse(body)
  } catch {
    return body
  }
}

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit) {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const request: Recorded = {
    url,
    method: init?.method ?? (input instanceof Request ? input.method : 'GET'),
    headers: headerRecord(init?.headers ?? (input instanceof Request ? input.headers : undefined)),
    body: bodyRecord(init?.body as BodyInit | undefined)
  }
  requests.push(request)
  return respond(request, requests.length - 1)
}

/** Errors become plain records so the snapshot does not depend on how they print. */
function plain(value: unknown, depth = 0): unknown {
  if (value instanceof Error) {
    const error = value as Error & { statusCode?: number }
    return {
      name: error.name,
      message: error.message,
      ...(error.statusCode ? { statusCode: error.statusCode } : {})
    }
  }
  if (depth > 6) return '[deep]'
  if (Array.isArray(value)) return value.map((inner) => plain(inner, depth + 1))
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, inner]) => inner !== undefined)
        .map(([key, inner]) => [key, plain(inner, depth + 1)])
    )
  }
  return value
}

const model = (id: string, provider: string, extra: Partial<Model> = {}): Model => ({
  id,
  name: id,
  provider,
  group: 'test',
  ...extra
})

const withKey = (provider: Provider): Provider => ({ ...provider, apiKey: 'sk-test', models: [] })

const system = (id: string) => withKey(SYSTEM_PROVIDERS.find((candidate) => candidate.id === id)!)

const custom = (extra: Partial<Provider>): Provider =>
  ({
    id: 'custom',
    name: 'Custom',
    type: 'openai',
    apiKey: 'sk-custom',
    apiHost: 'https://custom.test',
    models: [],
    isSystem: false,
    ...extra
  }) as Provider

const switchedOff = {
  streamOutput: true,
  enableReasoning: false,
  isSupportedToolUse: false,
  isImageGenerationEndpoint: false,
  enableWebSearch: false,
  enableGenerateImage: false,
  isPromptToolUse: false,
  enableUrlContext: false
}

/** One completion as the API check and the small helpers make it. */
async function complete(
  provider: Provider,
  target: Model,
  params: Record<string, unknown> = { system: 'test', prompt: 'hi' },
  extra: Partial<ModernAiProviderConfig> = {}
) {
  requests = []
  const chunks: unknown[] = []
  const ai = new ModernAiProvider(target, provider)
  const config: ModernAiProviderConfig = {
    ...switchedOff,
    assistant: { id: 'probe', name: 'probe', prompt: 'test', topics: [], type: 'assistant' } as any,
    callType: 'check',
    onChunk: (chunk: Chunk) => chunks.push(plain(chunk)),
    ...extra
  }
  let text: unknown
  let thrown: unknown
  try {
    text = (await ai.completions(target.id, { ...params } as any, config)).getText()
  } catch (error) {
    thrown = plain(error)
  }
  // request bodies are plain JSON already and are kept whole
  return { requests, ...(plain({ chunks, text, thrown }) as object) }
}

function defaultModelFor(provider: Provider): string {
  if (provider.type === 'anthropic') return 'claude-sonnet-4-5'
  if (provider.type === 'gemini') return 'gemini-2.5-pro'
  if (provider.type === 'aws-bedrock') return 'anthropic.claude-3-5-sonnet-20241022-v2:0'
  return 'gpt-4o'
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-02T03:04:05.000Z') })
  globalThis.fetch = fakeFetch as typeof fetch
  // the factory registers the extra provider configs when it is first loaded
  await Promise.resolve()
})

afterAll(() => {
  globalThis.fetch = originalFetch
  vi.useRealTimers()
})

beforeEach(() => {
  respond = () => jsonError()
  h.state.llm.settings.awsBedrock.authType = 'iam'
  h.providers = SYSTEM_PROVIDERS.map(withKey)
  localStorage.setItem('auth_access_token', 'login-access-token')
  Object.assign(window, {
    api: {
      ...(window as any).api,
      copilot: { getToken: vi.fn(async () => ({ token: 'copilot-session-token' })) }
    }
  })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

describe('requests of the API check (recorded)', () => {
  for (const entry of SYSTEM_PROVIDERS) {
    if (entry.id === 'vertexai') continue
    it(`system provider ${entry.id}`, async () => {
      const provider = withKey(entry)
      const results: Record<string, unknown> = {
        [defaultModelFor(provider)]: await complete(provider, model(defaultModelFor(provider), provider.id))
      }
      if (['aihubmix', 'openai', 'azure-openai', 'new-api', 'easyidea'].includes(provider.id)) {
        for (const id of ['claude-sonnet-4-5', 'gemini-2.5-pro', 'o3']) {
          results[id] = await complete(provider, model(id, provider.id))
        }
      }
      expect(results).toMatchSnapshot()
    })
  }

  it('AWS Bedrock with an API key', async () => {
    h.state.llm.settings.awsBedrock.authType = 'apiKey'
    const provider = system('aws-bedrock')
    expect(await complete(provider, model(defaultModelFor(provider), provider.id))).toMatchSnapshot()
  })

  it('EasyIdea models by endpoint type, personal and enterprise', async () => {
    const results: Record<string, unknown> = {}
    for (const id of ['easyidea', 'easyidea-enterprise']) {
      for (const endpoint of ['openai', 'anthropic', 'gemini', 'openai-response']) {
        results[`${id}/${endpoint}`] = await complete(
          system(id),
          model('easy-model', id, { endpoint_type: endpoint as Model['endpoint_type'] })
        )
      }
    }
    expect(results).toMatchSnapshot()
  })

  it('custom providers', async () => {
    const cases: Record<string, [Provider, string]> = {
      openaiCompatible: [custom({}), 'gpt-4o'],
      reasoningModel: [custom({}), 'o3'],
      noDeveloperRole: [custom({ apiOptions: { isNotSupportDeveloperRole: true } }), 'o3'],
      headers: [custom({ extra_headers: { 'X-Team': 'blue' } }), 'gpt-4o'],
      responses: [custom({ id: 'custom-resp', type: 'openai-response' }), 'gpt-4o'],
      anthropic: [custom({ id: 'my-claude', type: 'anthropic', apiHost: 'https://claude.test' }), 'claude-x'],
      gemini: [custom({ id: 'my-gemini', type: 'gemini', apiHost: 'https://gem.test' }), 'gemini-2.5-pro'],
      ollama: [custom({ id: 'my-ollama', type: 'ollama', apiHost: 'http://localhost:11434', apiKey: '' }), 'qwen3'],
      azureDeployment: [
        custom({
          id: 'azure-openai',
          type: 'azure-openai',
          apiHost: 'https://res.openai.azure.com',
          apiVersion: '2024-10-21'
        }),
        'gpt-4o'
      ],
      azureV1: [
        custom({ id: 'azure-openai', type: 'azure-openai', apiHost: 'https://res.openai.azure.com', apiVersion: 'v1' }),
        'gpt-4o'
      ],
      azureClaude: [
        custom({
          id: 'azure-openai',
          type: 'azure-openai',
          apiHost: 'https://res.services.ai.azure.com/',
          apiVersion: 'v1'
        }),
        'claude-sonnet-4-5'
      ]
    }
    const results: Record<string, unknown> = {}
    for (const [label, [provider, id]] of Object.entries(cases))
      results[label] = await complete(provider, model(id, provider.id))
    expect(results).toMatchSnapshot()
  })

  it('the prompt optimiser and the selection explainer', async () => {
    const provider = custom({})
    expect({
      optimiser: await complete(
        provider,
        model('gpt-4o', 'custom'),
        { system: 'rewrite', prompt: 'make it short', maxOutputTokens: 512, temperature: 0.2 },
        { callType: 'input-optimize', surface: 'assistant' }
      ),
      explainer: await complete(
        provider,
        model('gpt-4o', 'custom'),
        { system: 'explain', prompt: 'what is x' },
        { callType: 'selection-explain', surface: 'research-claw', moduleKey: 'research' }
      )
    }).toMatchSnapshot()
  })

  it('calls an Anthropic provider still marked with the removed Claude sign-in with its API key', async () => {
    const target = model('claude-sonnet-4-5', 'anthropic')
    const stale = await complete({ ...system('anthropic'), authType: 'oauth' } as unknown as Provider, target)
    expect(stale.requests).toHaveLength(1)
    expect((stale.requests[0] as any).headers['x-api-key']).toBe('sk-test')
    expect((stale.requests[0] as any).body.system).toEqual([{ type: 'text', text: 'test' }])
    expect(stale).toEqual(await complete(system('anthropic'), target))
  })

  it('a host that ends in an image endpoint refuses chat', async () => {
    const provider = custom({ apiHost: 'https://custom.test/v1/images/generations#' })
    const gateway = system('gateway')
    expect({
      custom: await complete(provider, model('gpt-image-1', 'custom')),
      gateway: await complete(
        { ...gateway, apiHost: 'https://ai-gateway.test/v1/images/generations#' },
        model('x/y', 'gateway')
      )
    }).toMatchSnapshot()
  })
})

describe('streamed answers (recorded)', () => {
  const chatChunk = (delta: Record<string, unknown>, finish: string | null = null, usage?: unknown) => ({
    id: 'chatcmpl-1',
    object: 'chat.completion.chunk',
    created: 1_700_000_000,
    model: 'gpt-4o',
    choices: [{ index: 0, delta, finish_reason: finish }],
    ...(usage ? { usage } : {})
  })
  const usage = { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }

  it('OpenAI chat with reasoning in think tags', async () => {
    respond = () =>
      sse([
        chatChunk({ role: 'assistant', content: '<think>pondering' }),
        chatChunk({ content: ' more</think>Hello' }),
        chatChunk({ content: ' world' }, 'stop', usage)
      ])
    expect(await complete(custom({}), model('gpt-4o', 'custom'))).toMatchSnapshot()
  })

  it('an OpenAI-compatible provider with reasoning_content', async () => {
    respond = () =>
      sse([
        chatChunk({ role: 'assistant', reasoning_content: 'step one' }),
        chatChunk({ reasoning_content: ', step two' }),
        chatChunk({ content: 'Answer' }),
        chatChunk({}, 'stop', usage)
      ])
    expect(await complete(system('silicon'), model('deepseek-ai/DeepSeek-R1', 'silicon'))).toMatchSnapshot()
  })

  it('a model without incremental text deltas', async () => {
    respond = () =>
      sse([
        chatChunk({ role: 'assistant', content: 'He' }),
        chatChunk({ content: 'llo' }),
        chatChunk({}, 'stop', usage)
      ])
    const target = model('plain-model', 'silicon', { supported_text_delta: false })
    expect(await complete(system('silicon'), target)).toMatchSnapshot()
  })

  it('Anthropic with a thinking block', async () => {
    const events = [
      {
        type: 'message_start',
        message: {
          id: 'msg_1',
          type: 'message',
          role: 'assistant',
          model: 'claude-sonnet-4-5',
          content: [],
          usage: { input_tokens: 9, output_tokens: 1 }
        }
      },
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Consider.' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Claude says hi' } },
      { type: 'content_block_stop', index: 1 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 6 } },
      { type: 'message_stop' }
    ]
    respond = () =>
      new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), {
        status: 200,
        headers: { 'content-type': 'text/event-stream' }
      })
    expect(await complete(system('anthropic'), model('claude-sonnet-4-5', 'anthropic'))).toMatchSnapshot()
  })

  it('an empty answer is asked for once more', async () => {
    respond = (_request, index) =>
      index === 0
        ? sse([chatChunk({ role: 'assistant', content: '' }), chatChunk({}, 'stop', usage)])
        : sse([chatChunk({ role: 'assistant', content: 'second try' }), chatChunk({}, 'stop', usage)])
    expect(await complete(custom({}), model('gpt-4o', 'custom'))).toMatchSnapshot()
  })

  it('two empty answers are reported as they are', async () => {
    respond = () => sse([chatChunk({ role: 'assistant', content: '' }), chatChunk({}, 'stop', usage)])
    expect(await complete(custom({}), model('gpt-4o', 'custom'))).toMatchSnapshot()
  })

  it('a server error', async () => {
    respond = () =>
      new Response('{"error":{"message":"overloaded"}}', {
        status: 503,
        headers: { 'content-type': 'application/json' }
      })
    const result = (await complete(custom({}), model('gpt-4o', 'custom'))) as { requests: unknown[] }
    expect(result).toMatchSnapshot()
  })
})

describe('models, embeddings and images (recorded)', () => {
  it('lists the models of an OpenAI-compatible provider', async () => {
    requests = []
    respond = () =>
      new Response(
        JSON.stringify({
          object: 'list',
          data: [
            { id: 'gpt-4o', object: 'model', owned_by: 'openai' },
            { id: 'text-embedding-3-small', object: 'model', owned_by: 'openai' }
          ]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    const models = await new ModernAiProvider(custom({ apiHost: 'https://custom.test/v1' })).models()
    expect({ requests, models: plain(models) }).toMatchSnapshot()
  })

  it('measures the embedding size', async () => {
    const results: Record<string, unknown> = {}
    const cases: Record<string, [Provider, string]> = {
      openaiCompatible: [custom({}), 'text-embedding-3-small'],
      gemini: [custom({ id: 'my-gemini', type: 'gemini', apiHost: 'https://gem.test' }), 'gemini-embedding-001'],
      ollama: [custom({ id: 'my-ollama', type: 'ollama', apiHost: 'http://localhost:11434', apiKey: '' }), 'bge-m3']
    }
    for (const [label, [provider, id]] of Object.entries(cases)) {
      requests = []
      respond = (request) => {
        const body = request.url.includes('batchEmbedContents')
          ? { embeddings: [{ values: [0.1, 0.2, 0.3] }] }
          : request.url.includes('11434')
            ? { model: id, embeddings: [[0.1, 0.2, 0.3, 0.4]] }
            : {
                object: 'list',
                data: [{ object: 'embedding', index: 0, embedding: [0.5, 0.25] }],
                usage: { prompt_tokens: 1, total_tokens: 1 }
              }
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      const target = model(id, provider.id)
      let size: unknown
      try {
        size = await new ModernAiProvider(target, provider).getEmbeddingDimensions(target)
      } catch (error) {
        size = plain(error)
      }
      results[label] = { requests, size: plain(size) }
    }
    expect(results).toMatchSnapshot()
  })

  it('generates images', async () => {
    const results: Record<string, unknown> = {}
    respond = () =>
      new Response(
        JSON.stringify({ created: 1, data: [{ b64_json: 'aW1hZ2U=' }, { url: 'https://img.test/x.png' }] }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' }
        }
      )
    const cases: Record<string, [Provider, string]> = {
      openai: [system('openai'), 'gpt-image-1'],
      easyidea: [system('easyidea'), 'easy-image'],
      custom: [custom({}), 'dall-e-3']
    }
    for (const [label, [provider, id]] of Object.entries(cases)) {
      requests = []
      const controller = new AbortController()
      let images: unknown
      try {
        images = await new ModernAiProvider(model(id, provider.id), provider).generateImage({
          model: id,
          prompt: 'a red square',
          imageSize: label === 'custom' ? '512x512' : '',
          batchSize: label === 'custom' ? 2 : 0,
          signal: controller.signal
        } as any)
      } catch (error) {
        images = plain(error)
      }
      results[label] = { requests, images: plain(images) }
    }
    expect(results).toMatchSnapshot()
  })

  it('refuses image generation for providers without an AI SDK provider', async () => {
    const provider = { ...system('vertexai') }
    let outcome: unknown
    try {
      outcome = await new ModernAiProvider(model('imagen-4.0', 'vertexai'), provider).generateImage({
        model: 'imagen-4.0',
        prompt: 'x'
      } as any)
    } catch (error) {
      outcome = plain(error)
    }
    expect(outcome).toMatchSnapshot()
  })
})
