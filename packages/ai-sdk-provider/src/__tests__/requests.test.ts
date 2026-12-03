/**
 * The requests the EasyIdea provider sends: URL, method, headers in their order, and the exact body, for
 * every kind of model it creates. The EasyIdea server API is not public, so these must not change; the
 * snapshot file holds the requests as they were before this provider was rewritten.
 */
import type { JSONObject, LanguageModelV2CallOptions } from '@ai-sdk/provider'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createEasyIdea, DEFAULT_EASYIDEA_BASE_URL, easyIdea, type EasyIdeaProviderSettings } from '../index'

interface Captured {
  url: string
  method: string | undefined
  headers: Array<[string, string]>
  body: unknown
}

/** FormData and Blob bodies as plain data (text parts verbatim, files by name, type and content). */
async function describeBody(body: unknown): Promise<unknown> {
  if (typeof body === 'string' || body === undefined || body === null) return body
  if (body instanceof FormData) {
    const parts: unknown[] = []
    for (const [key, value] of body.entries()) {
      parts.push(
        typeof value === 'string'
          ? [key, value]
          : [key, { name: (value as File).name, type: value.type, text: await value.text() }]
      )
    }
    return { formData: parts }
  }
  return { other: Object.prototype.toString.call(body) }
}

function headerList(headers: unknown): Array<[string, string]> {
  const entries: Array<[string, string]> =
    headers instanceof Headers ? [...headers.entries()] : Object.entries((headers ?? {}) as Record<string, string>)
  // the user agent names the Node version; only its presence is part of the contract
  return entries.map(([key, value]) => [key, key.toLowerCase() === 'user-agent' ? '<user-agent>' : String(value)])
}

let requests: Captured[] = []

const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  requests.push({
    url: String(input),
    method: init?.method,
    headers: headerList(init?.headers),
    body: await describeBody(init?.body)
  })
  return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
})

const prompt: LanguageModelV2CallOptions['prompt'] = [
  { role: 'system', content: 'Answer briefly.' },
  { role: 'user', content: [{ type: 'text', text: 'Say "hi"' }] }
]

const callOptions: LanguageModelV2CallOptions = { prompt, temperature: 0.2, maxOutputTokens: 64 }

/** Only provider-defined tools: the chat API then gets `tools: []` together with a tool_choice. */
const nativeToolOnly: LanguageModelV2CallOptions = {
  ...callOptions,
  tools: [{ type: 'provider-defined', id: 'openai.web_search', name: 'web_search', args: {} }],
  toolChoice: { type: 'auto' }
}

const functionTool: LanguageModelV2CallOptions = {
  ...callOptions,
  tools: [
    {
      type: 'function',
      name: 'weather',
      description: 'Weather for a city',
      inputSchema: { type: 'object', properties: { city: { type: 'string' } } }
    }
  ],
  toolChoice: { type: 'required' }
}

/** Runs a call and keeps only the request; the fake server's empty answer may make the call itself fail. */
async function capture(run: () => PromiseLike<unknown>): Promise<Captured[]> {
  requests = []
  try {
    await run()
  } catch {
    // the response is not what the model expects; only the request matters here
  }
  return requests
}

const settings: EasyIdeaProviderSettings = {
  apiKey: 'test-key',
  baseURL: 'https://api.example.test/v1/',
  anthropicBaseURL: 'https://api.example.test/anthropic/v1',
  geminiBaseURL: 'https://api.example.test/v1beta/models',
  headers: { 'X-Client': 'easyidea-test' },
  fetch: fakeFetch as any
}

beforeEach(() => {
  fakeFetch.mockClear()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('language models by model id', () => {
  const provider = createEasyIdea(settings)

  it.each([
    ['an OpenAI id (Responses API)', 'gpt-4.1'],
    ['an anthropic/ id', 'anthropic/claude-sonnet-4'],
    ['a google/ id', 'google/gemini-2.5-pro'],
    ['an upper-case Anthropic/ id', 'Anthropic/claude-3']
  ])('%s', async (_label, modelId) => {
    const model = provider.languageModel(modelId, { headers: { 'X-Model-Header': 'm' } } as any)
    const generate = await capture(() => model.doGenerate(callOptions))
    const stream = await capture(() => model.doStream(callOptions))
    expect({ provider: model.provider, generate, stream }).toMatchSnapshot()
  })

  it('calls the provider function like languageModel', async () => {
    const model = provider('gpt-4.1')
    expect({ provider: model.provider, generate: await capture(() => model.doGenerate(callOptions)) }).toMatchSnapshot()
  })

  it('refuses to be called with new', () => {
    expect(() => new (provider as any)('gpt-4.1')).toThrow(
      'EasyIdea provider function cannot be called with the new keyword.'
    )
  })
})

describe('language models by endpoint type', () => {
  it.each(['openai', 'openai-response', 'anthropic', 'gemini', 'image-generation', 'jina-rerank'] as const)(
    '%s',
    async (endpointType) => {
      const model = createEasyIdea({ ...settings, endpointType }).languageModel('some-model', {
        headers: { 'X-Model-Header': 'm' }
      } as any)
      const generate = await capture(() => model.doGenerate(functionTool))
      const stream = await capture(() => model.doStream(callOptions))
      expect({ provider: model.provider, generate, stream }).toMatchSnapshot()
    }
  )

  it('drops tool_choice when the chat API gets an empty tool list', async () => {
    const model = createEasyIdea({ ...settings, endpointType: 'openai' }).languageModel('some-model')
    const [request] = await capture(() => model.doGenerate(nativeToolOnly))
    const body = JSON.parse(request.body as string)
    expect(body.tools).toEqual([])
    expect(body).not.toHaveProperty('tool_choice')
    expect(request).toMatchSnapshot()
  })
})

describe('the other model kinds', () => {
  const provider = createEasyIdea(settings)

  it('chat', async () => {
    const model = provider.chat('gpt-4o')
    const generate = await capture(() => model.doGenerate(functionTool))
    const stream = await capture(() => model.doStream(callOptions))
    const emptyTools = await capture(() => model.doGenerate(nativeToolOnly))
    expect({ provider: model.provider, generate, stream, emptyTools }).toMatchSnapshot()
  })

  it('responses', async () => {
    const model = provider.responses('gpt-4o')
    const generate = await capture(() => model.doGenerate(callOptions))
    expect({ provider: model.provider, generate }).toMatchSnapshot()
  })

  it('completion', async () => {
    const model = provider.completion('gpt-3.5-turbo-instruct')
    const generate = await capture(() => model.doGenerate(callOptions))
    expect({ provider: model.provider, generate }).toMatchSnapshot()
  })

  it('embeddings, under all three names', async () => {
    for (const make of [provider.embedding, provider.textEmbedding, provider.textEmbeddingModel]) {
      const model = make('text-embedding-3-small')
      const embed = await capture(() => model.doEmbed({ values: ['one', 'two'] }))
      expect({ provider: model.provider, embed }).toMatchSnapshot()
    }
  })

  it('images, under both names', async () => {
    for (const make of [provider.image, provider.imageModel]) {
      const model = make('gpt-image-1')
      const generate = await capture(() =>
        model.doGenerate({
          prompt: 'a lighthouse',
          n: 2,
          size: '1024x1024',
          aspectRatio: undefined,
          seed: undefined,
          providerOptions: { openai: { quality: 'high' } as JSONObject }
        })
      )
      expect({ provider: model.provider, maxImagesPerCall: model.maxImagesPerCall, generate }).toMatchSnapshot()
    }
  })

  it('transcription, under both names', async () => {
    for (const make of [provider.transcription, provider.transcriptionModel]) {
      const model = make('whisper-1')
      const generate = await capture(() =>
        model.doGenerate({ audio: new Uint8Array([1, 2, 3, 4]), mediaType: 'audio/wav' })
      )
      expect({ provider: model.provider, generate }).toMatchSnapshot()
    }
  })

  it('speech, under both names', async () => {
    for (const make of [provider.speech, provider.speechModel]) {
      const model = make('tts-1')
      const generate = await capture(() =>
        model.doGenerate({ text: 'Hello there', voice: 'alloy', outputFormat: 'mp3' })
      )
      expect({ provider: model.provider, generate }).toMatchSnapshot()
    }
  })
})

describe('settings', () => {
  it('uses the EasyIdea defaults for URLs', async () => {
    const provider = createEasyIdea({ apiKey: 'k', fetch: fakeFetch as any })
    const urls: string[] = []
    for (const id of ['gpt-4.1', 'anthropic/claude', 'google/gemini']) {
      const [request] = await capture(() => provider.languageModel(id).doGenerate(callOptions))
      urls.push(request.url)
    }
    expect(urls).toMatchSnapshot()
    expect(DEFAULT_EASYIDEA_BASE_URL).toBe('https://officialsite.honeymeta.com/v1')
  })

  it('reads the key from EASYIDEA_API_KEY when none is given, at request time', async () => {
    const provider = createEasyIdea({ fetch: fakeFetch as any })
    vi.stubEnv('EASYIDEA_API_KEY', 'from-env')
    const [request] = await capture(() => provider.chat('gpt').doGenerate(callOptions))
    expect(request.headers).toContainEqual(['authorization', 'Bearer from-env'])
  })

  it('fails without any key', async () => {
    vi.stubEnv('EASYIDEA_API_KEY', undefined)
    const model = createEasyIdea({ fetch: fakeFetch as any }).chat('gpt')
    await expect(model.doGenerate(callOptions)).rejects.toThrow(/EasyIdea API key is missing/)
    expect(fakeFetch).not.toHaveBeenCalled()
  })

  it('takes headers from a function, which may replace Authorization', async () => {
    const headers = vi.fn(() => ({ Authorization: 'Bearer override', 'X-From-Function': '1' }))
    const provider = createEasyIdea({ apiKey: 'k', fetch: fakeFetch as any, headers })
    const anthropic = await capture(() => provider.languageModel('anthropic/claude').doGenerate(callOptions))
    const gemini = await capture(() => provider.languageModel('google/gemini').doGenerate(callOptions))
    const transcription = await capture(() =>
      provider.transcription('whisper-1').doGenerate({ audio: new Uint8Array([9]), mediaType: 'audio/mpeg' })
    )
    expect({ anthropic, gemini, transcription }).toMatchSnapshot()
    expect(headers).toHaveBeenCalled()
  })

  it('asks the header function again for every request of the same model', async () => {
    let token = 'first'
    const provider = createEasyIdea({ apiKey: 'k', fetch: fakeFetch as any, headers: () => ({ 'X-Token': token }) })
    const model = provider.languageModel('gpt-4.1')
    const [before] = await capture(() => model.doGenerate(callOptions))
    token = 'second'
    const [after] = await capture(() => model.doGenerate(callOptions))
    expect(before.headers).toContainEqual(['x-token', 'first'])
    expect(after.headers).toContainEqual(['x-token', 'second'])
  })

  it('has a default provider instance', () => {
    expect(easyIdea.languageModel('gpt-4.1').provider).toBe('easyidea.openai')
  })
})
