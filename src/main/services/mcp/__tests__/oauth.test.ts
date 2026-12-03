import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// These tests use the real file system and network stack.
vi.unmock('node:path')
vi.unmock('node:os')
vi.mock('@main/utils/locales', () => ({ t: (key: string) => `<${key}>` }))
vi.mock('@main/utils/file', () => ({ getConfigDir: () => '/unused' }))

import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

import { OAuthRedirectListener } from '../oauth/callback'
import { DesktopOAuthProvider } from '../oauth/provider'
import { JsonFileStorage } from '../oauth/storage'

let dir: string

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ei-oauth-'))
})

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

describe('JsonFileStorage', () => {
  it('creates <hash>_oauth.json on first use and keeps tokens across instances', async () => {
    const first = new JsonFileStorage('abc123', dir)
    expect(await first.read('tokens')).toBeUndefined()

    await first.write({ tokens: { access_token: 'tok', token_type: 'Bearer' } })

    const onDisk = JSON.parse(await fs.readFile(path.join(dir, 'abc123_oauth.json'), 'utf-8'))
    expect(onDisk.tokens).toEqual({ access_token: 'tok', token_type: 'Bearer' })
    expect(typeof onDisk.lastUpdated).toBe('number')

    const second = new JsonFileStorage('abc123', dir)
    expect((await second.read('tokens'))?.access_token).toBe('tok')
  })

  it('clear() deletes the record and tolerates a missing file', async () => {
    const storage = new JsonFileStorage('h', dir)
    await storage.write({ tokens: { access_token: 'x', token_type: 'Bearer' } })
    await storage.clear()
    await storage.clear()
    await expect(fs.access(path.join(dir, 'h_oauth.json'))).rejects.toThrow()
  })
})

describe('DesktopOAuthProvider', () => {
  it('registers as a public client redirecting to the local callback', () => {
    const provider = new DesktopOAuthProvider('h', { configDir: dir })
    expect(provider.redirectUrl).toBe('http://127.0.0.1:12346/oauth/callback')
    expect(provider.clientMetadata).toMatchObject({
      redirect_uris: ['http://127.0.0.1:12346/oauth/callback'],
      token_endpoint_auth_method: 'none',
      client_name: 'EasyIdea'
    })
  })

  it('refuses to hand out a missing code verifier', async () => {
    const provider = new DesktopOAuthProvider('h', { configDir: dir })
    await expect(provider.codeVerifier()).rejects.toThrow('No code verifier saved for session')
    await provider.saveCodeVerifier('v1')
    expect(await provider.codeVerifier()).toBe('v1')
  })

  it("invalidating 'tokens' keeps the client registration", async () => {
    const provider = new DesktopOAuthProvider('h', { configDir: dir })
    await provider.saveClientInformation({ client_id: 'cid' })
    await provider.saveTokens({ access_token: 'x', token_type: 'Bearer' })

    await provider.invalidateCredentials('tokens')

    expect(await provider.tokens()).toBeUndefined()
    expect((await provider.clientInformation())?.client_id).toBe('cid')
  })
})

describe('OAuthRedirectListener', () => {
  const port = 38000 + Math.floor(Math.random() * 1000)
  const get = (url: string) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      http
        .get(`http://127.0.0.1:${port}${url}`, (res) => {
          let body = ''
          res.on('data', (chunk) => (body += chunk))
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
        })
        .on('error', reject)
    })

  it('hands the code from the redirect to the waiter and answers with a page', async () => {
    const server = new OAuthRedirectListener(port, '/oauth/callback')
    try {
      const code = server.nextCode(5000)
      await new Promise((r) => setTimeout(r, 50))

      expect((await get('/elsewhere')).status).toBe(404)
      expect((await get('/oauth/callback')).status).toBe(400)
      const page = await get('/oauth/callback?code=xyz')

      expect(page.status).toBe(200)
      expect(page.body).toContain('&lt;settings.mcp.oauth.callback.title&gt;')
      expect(await code).toBe('xyz')
    } finally {
      await server.close()
    }
  })

  it('gives up after the timeout', async () => {
    const server = new OAuthRedirectListener(port + 1, '/cb')
    try {
      await expect(server.nextCode(30)).rejects.toThrow('OAuth flow timed out')
    } finally {
      await server.close()
    }
  })
})
