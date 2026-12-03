import type { VertexProvider } from '@renderer/types'
import { getTrailingApiVersion, withoutTrailingApiVersion } from '@shared/utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from '../api'

const vertexSettings = vi.hoisted(() => ({ current: { projectId: 'test-project', location: 'us-central1' } }))
vi.mock('@renderer/store', () => ({
  default: { getState: () => ({ llm: { settings: { vertexai: vertexSettings.current } } }) }
}))

const vertex = (apiHost: string) =>
  ({ id: 'v', type: 'vertexai', name: 'Vertex', apiKey: '', apiHost, models: [] }) as unknown as VertexProvider

beforeEach(() => {
  vertexSettings.current = { projectId: 'test-project', location: 'us-central1' }
})

/** Runs `fn` over [input, expected] pairs. */
const table = <I, O>(fn: (input: I) => O, rows: [I, O][]) =>
  rows.forEach(([input, out]) => expect(fn(input)).toEqual(out))

describe('API host formatting', () => {
  it('appends /v1 to a plain host after trimming', () => {
    table(api.formatApiHost, [
      ['https://api.example.com', 'https://api.example.com/v1'],
      ['http://localhost:5173/', 'http://localhost:5173/v1'],
      [' https://api.openai.com ', 'https://api.openai.com/v1'],
      ['', ''],
      [undefined, '']
    ])
  })

  it('keeps hosts that already have a version, or when versions are off', () => {
    table(api.formatApiHost, [
      ['https://api.volces.com/api/v3', 'https://api.volces.com/api/v3'],
      ['http://localhost:5173/v2beta', 'http://localhost:5173/v2beta']
    ])
    expect(api.formatApiHost('https://api.example.com', true, 'v2')).toBe('https://api.example.com/v2')
    expect(api.formatApiHost('https://api.example.com', false)).toBe('https://api.example.com')
  })

  it('takes a host ending in # literally', () => {
    table(api.formatApiHost, [
      ['https://api.example.com#', 'https://api.example.com'],
      ['http://localhost:5173/#', 'http://localhost:5173/'],
      [' https://api.openai.com/# ', 'https://api.openai.com/'],
      ['https://api.example.com/v2#', 'https://api.example.com/v2'],
      ['https://api.example.com/v3beta#', 'https://api.example.com/v3beta'],
      ['  https://api.example.com#  ', 'https://api.example.com'],
      ['\thttps://api.example.com#\n', 'https://api.example.com']
    ])
    expect(api.formatApiHost('https://api.example.com#', true, 'v2')).toBe('https://api.example.com')
    expect(api.formatApiHost('https://api.example.com#', false, 'v2')).toBe('https://api.example.com')
  })

  it('formats Ollama hosts to their /api root', () => {
    table(api.formatOllamaApiHost, [
      ['https://api.ollama.com/', 'https://api.ollama.com/api'],
      ['http://localhost:11434', 'http://localhost:11434/api'],
      ['https://api.ollama.com/v1', 'https://api.ollama.com/api'],
      ['http://localhost:11434/v1/', 'http://localhost:11434/api'],
      ['http://localhost:11434/api/', 'http://localhost:11434/api'],
      ['https://api.ollama.com/chat', 'https://api.ollama.com/api'],
      ['http://localhost:11434/chat/', 'http://localhost:11434/api'],
      ['https://api.ollama.com/v1/chat', 'https://api.ollama.com/v1/api'],
      ['https://api.ollama.com/chat/v1', 'https://api.ollama.com/api'],
      ['https://api.ollama.com/api/chat', 'https://api.ollama.com/api/api'],
      ['https://api.ollama.com/custom/path/', 'https://api.ollama.com/custom/path/api'],
      ['https://api.ollama.com/custom/path/v1', 'https://api.ollama.com/custom/path/api'],
      ['https://api.ollama.com//', 'https://api.ollama.com//api'],
      ['https://api.ollama.com///v1///', 'https://api.ollama.com///v1///api'],
      ['https://10.0.0.1:8080/v1/', 'https://10.0.0.1:8080/api'],
      ['', '/api'],
      ['/', '/api'],
      ['HTTPS://API.OLLAMA.COM', 'HTTPS://API.OLLAMA.COM/api'],
      ['HTTP://localhost:11434/V1/', 'HTTP://localhost:11434/V1/api']
    ])
  })

  it('formats Azure OpenAI hosts to /openai', () => {
    table(api.formatAzureOpenAIApiHost, [
      ['https://example.openai.azure.com/', 'https://example.openai.azure.com/openai'],
      ['https://example.openai.azure.com/openai/', 'https://example.openai.azure.com/openai'],
      ['https://example.openai.azure.com/v1', 'https://example.openai.azure.com/openai']
    ])
  })

  it('builds Vertex AI endpoints from the project settings', () => {
    const regional = 'https://us-central1-aiplatform.googleapis.com/v1/projects/test-project/locations/us-central1'
    expect(api.formatVertexApiHost(vertex(''))).toBe(regional)
    expect(api.formatVertexApiHost(vertex('https://aiplatform.googleapis.com'))).toBe(regional)
    expect(api.formatVertexApiHost(vertex('https://custom.googleapis.com/vertex'))).toBe(
      'https://custom.googleapis.com/vertex/v1'
    )
    vertexSettings.current = { projectId: 'global-project', location: 'global' }
    expect(api.formatVertexApiHost(vertex(''))).toBe(
      'https://aiplatform.googleapis.com/v1/projects/global-project/locations/global'
    )
  })
})

describe('version and # helpers', () => {
  it('finds version segments in URLs and paths', () => {
    table(api.hasAPIVersion, [
      ['https://api.example.com/v1', true],
      ['http://localhost:3000/v2beta', true],
      ['/v3alpha/resources', true],
      ['https://api.example.com', false],
      ['', false],
      [undefined, false],
      ['https://api.example.com/a1v', false],
      ['/av1/users', false],
      ['https://api.example.com/vendor', false]
    ])
  })

  it('detects and strips exactly one trailing #', () => {
    table(api.isWithTrailingSharp, [
      ['https://api.example.com#', true],
      ['#', true],
      [' #', true],
      ['path#', true],
      ['https://api.example.com##', true],
      ['https://api.example.com#path#', true],
      ['  https://api.example.com#', true],
      ['https://api.example.com', false],
      ['', false],
      ['https://api.example.com#path', false],
      ['https://api.example.com# ', false],
      ['# ', false]
    ])
    table(api.withoutTrailingSharp, [
      ['https://api.example.com#', 'https://api.example.com'],
      ['https://api.example.com', 'https://api.example.com'],
      ['https://api.example.com#path#', 'https://api.example.com#path'],
      ['https://api.example.com#section/path', 'https://api.example.com#section/path'],
      ['', ''],
      ['#', ''],
      ['  https://api.example.com#  ', '  https://api.example.com#  '],
      [' https://api.example.com#', ' https://api.example.com'],
      ['https://api.example.com###', 'https://api.example.com##']
    ])
  })

  it('reads and removes a trailing version segment (shared utils)', () => {
    table(getTrailingApiVersion, [
      ['https://api.example.com/v1', 'v1'],
      ['https://api.example.com/v2alpha', 'v2alpha'],
      ['https://api.example.com/v2beta/', 'v2beta'],
      ['https://gateway.ai.cloudflare.com/v1/xxx/google-ai-studio/v1beta', 'v1beta'],
      ['https://api.example.com/v1/service/v2', 'v2'],
      ['https://api.example.com/v1/chat', undefined],
      ['https://api.example.com/api', undefined],
      ['', undefined],
      ['https://api.example.com/v1#', undefined],
      ['https://api.example.com/v1/#', undefined],
      ['https://api.example.com/v2beta#chat/completions', undefined],
      ['https://api.example.com/v1/service#', undefined]
    ])
    table(withoutTrailingApiVersion, [
      ['https://api.example.com/v1', 'https://api.example.com'],
      ['https://api.example.com/v3beta', 'https://api.example.com'],
      ['https://api.example.com/v2beta/', 'https://api.example.com'],
      ['https://api.example.com/v1/chat', 'https://api.example.com/v1/chat'],
      ['https://api.example.com/service/v1', 'https://api.example.com/service'],
      ['https://api.example.com/v1/service/v2', 'https://api.example.com/v1/service'],
      ['', '']
    ])
  })
})

describe('endpoint routing', () => {
  it.each([
    [' https://api.example.com/v1 ', 'https://api.example.com/v1', ''],
    ['https://api.example.com/v1/chat/completions#', 'https://api.example.com/v1', 'chat/completions'],
    ['https://api.example.com/v1/custom#', 'https://api.example.com/v1/custom', ''],
    ['https://api.example.com/v1/streamGenerateContent#', 'https://api.example.com/v1', 'streamGenerateContent'],
    [
      'https://officialsite.honeymeta.com/v1/images/generations#',
      'https://officialsite.honeymeta.com/v1',
      'images/generations'
    ],
    [
      'https://officialsite.honeymeta.com/v1beta/models/imagen-4.0-generate-001:predict#',
      'https://officialsite.honeymeta.com/v1beta/models/imagen-4.0-generate-001',
      'predict'
    ]
  ])('%s', (host, baseURL, endpoint) => {
    expect(api.routeToEndpoint(host)).toEqual({ baseURL, endpoint })
  })

  it('accepts empty hosts and http(s) URLs only', () => {
    table(api.validateApiHost, [
      ['', true],
      ['   ', true],
      ['https://api.example.com/v1/chat/completions#', true],
      ['https://api.example.com/v1/unknown#', true],
      ['ftp://api.example.com', false],
      ['not a url', false]
    ])
  })
})

describe('API keys', () => {
  it('masks the middle of a key depending on its length', () => {
    table(api.maskApiKey, [
      ['', ''],
      [null as unknown as string, ''],
      ['1234567890abcdefghijklmnopqrstuvwxyz', '12345678****stuvwxyz'],
      ['123456789012345678901234', '1234****1234'],
      ['1234567890abcdefgh', '1234****efgh'],
      ['1234567890123456', '12****56'],
      ['1234567890', '12****90'],
      ['12345678', '12345678'],
      ['123', '123']
    ])
  })

  it('splits key lists, honouring escaped commas', () => {
    table(api.splitApiKeyString, [
      ['key1,key2,key3', ['key1', 'key2', 'key3']],
      [' key1 , key2 ,key3 ', ['key1', 'key2', 'key3']],
      ['key1,key2\\,withcomma,key3', ['key1', 'key2,withcomma', 'key3']],
      ['key1\\,withcomma1,key2\\,withcomma2', ['key1,withcomma1', 'key2,withcomma2']],
      ['key1,,key2, ,key3', ['key1', 'key2', 'key3']],
      ['', []],
      ['singlekey', ['singlekey']],
      ['key\\,withcomma', ['key,withcomma']]
    ])
  })

  it('normalises pasted key lists', () => {
    expect(api.formatApiKeys('key1，key2\nkey3')).toBe('key1,key2,key3')
    expect(api.formatApiKeys('')).toBe('')
  })
})
