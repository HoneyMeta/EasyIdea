import type { Provider } from '@types'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@logger', () => ({
  loggerService: { withContext: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }
}))

import { getSdkClient } from '../index'

type Sent = { url: string; headers: Record<string, string> }

/** Lists the models through a client for `provider` and returns the request it made. */
async function listWith(provider: Partial<Provider>, extraHeaders?: Record<string, string>): Promise<Sent> {
  const sent: Sent[] = []
  const recordingFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ url: String(input), headers: Object.fromEntries(new Headers(init?.headers).entries()) })
    return new Response(JSON.stringify({ data: [], has_more: false, first_id: null, last_id: null }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    })
  }) as typeof fetch
  const full = { id: 'anthropic', type: 'anthropic', name: 'Claude', apiKey: '', apiHost: '', models: [], ...provider }
  await getSdkClient(full as Provider, extraHeaders, recordingFetch).models.list({ path: '/models' } as never)
  expect(sent).toHaveLength(1)
  return sent[0]
}

describe('getSdkClient', () => {
  it('sends the API key as x-api-key and as a bearer token to the native host', async () => {
    const sent = await listWith({ apiKey: 'test-key', apiHost: 'https://api.anthropic.test/v1' })
    expect(sent.url).toBe('https://api.anthropic.test/v1/models')
    expect(sent.headers['x-api-key']).toBe('test-key')
    expect(sent.headers.authorization).toBe('Bearer test-key')
    expect(sent.headers['anthropic-beta']).toBe('output-128k-2025-02-19')
  })

  it('treats a provider still marked with the removed Claude sign-in like any API-key provider', async () => {
    const stale = await listWith({
      apiKey: 'test-key',
      apiHost: 'https://api.anthropic.test/v1',
      authType: 'oauth'
    } as never)
    expect(stale).toEqual(await listWith({ apiKey: 'test-key', apiHost: 'https://api.anthropic.test/v1' }))
  })

  it('uses the separate Anthropic host of other providers, and their API host without one', async () => {
    const withHost = await listWith({
      id: 'moonshot',
      type: 'openai',
      apiKey: 'k',
      apiHost: 'https://moonshot.test/v1',
      anthropicApiHost: ' https://moonshot.test/anthropic '
    })
    expect(withHost.url).toBe('https://moonshot.test/anthropic/models')
    const without = await listWith({ id: 'other', type: 'openai', apiKey: 'k', apiHost: 'https://other.test/v1' })
    expect(without.url).toBe('https://other.test/v1/models')
  })

  it('gives AiHubMix the key only as x-api-key', async () => {
    const sent = await listWith({ id: 'aihubmix', type: 'openai', apiKey: 'hub-key', apiHost: 'https://hub.test' })
    expect(sent.headers['x-api-key']).toBe('hub-key')
    expect(sent.headers.authorization).toBeUndefined()
  })

  it('fills in a placeholder key for local gateways without one', async () => {
    const sent = await listWith({ id: 'local', type: 'anthropic', apiHost: 'http://127.0.0.1:9000/v1' })
    expect(sent.headers['x-api-key']).toBe('easyidea-local-auth')
    expect(sent.headers.authorization).toBe('Bearer easyidea-local-auth')
  })

  it('adds the provider headers and the caller headers last', async () => {
    const sent = await listWith(
      {
        apiKey: 'k',
        apiHost: 'https://api.anthropic.test/v1',
        extra_headers: { 'x-own': 'provider', 'x-both': 'provider' }
      },
      { 'x-both': 'caller' }
    )
    expect(sent.headers['x-own']).toBe('provider')
    expect(sent.headers['x-both']).toBe('caller')
  })
})
