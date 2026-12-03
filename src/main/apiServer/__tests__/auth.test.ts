import type { NextFunction, Request, Response } from 'express'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const settings = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('../config', () => ({ config: settings }))

import { authMiddleware } from '../middleware/auth'

const KEY = 'cs-sk-0123456789abcdef'

/** Runs the middleware with the given request headers and reports what it did. */
async function check(headers: Record<string, string>) {
  const sent: { status?: number; body?: unknown } = {}
  const res = {
    status: vi.fn((code: number) => {
      sent.status = code
      return res
    }),
    json: vi.fn((body: unknown) => {
      sent.body = body
      return res
    })
  } as unknown as Response
  const req = { header: (name: string) => headers[name.toLowerCase()] } as unknown as Request
  const next = vi.fn() as unknown as NextFunction
  await authMiddleware(req, res, next)
  return { passed: (next as unknown as ReturnType<typeof vi.fn>).mock.calls.length === 1, ...sent }
}

describe('authMiddleware', () => {
  beforeEach(() => {
    settings.get.mockReset()
    settings.get.mockResolvedValue({ apiKey: KEY })
  })

  describe('without credentials', () => {
    it.each<Record<string, string>>([{}, { 'x-api-key': '', authorization: '' }])(
      'answers 401 and never reads the settings (%o)',
      async (headers) => {
        const outcome = await check(headers)
        expect(outcome).toMatchObject({
          passed: false,
          status: 401,
          body: { error: 'Unauthorized: missing credentials' }
        })
        expect(settings.get).not.toHaveBeenCalled()
      }
    )
  })

  it('answers 403 when the server has no key to compare with', async () => {
    for (const apiKey of ['', null, undefined]) {
      settings.get.mockResolvedValueOnce({ apiKey })
      expect(await check({ 'x-api-key': KEY })).toMatchObject({
        passed: false,
        status: 403,
        body: { error: 'Forbidden' }
      })
    }
  })

  describe('x-api-key', () => {
    it('lets the right key through, ignoring surrounding whitespace', async () => {
      expect((await check({ 'x-api-key': KEY })).passed).toBe(true)
      expect((await check({ 'x-api-key': `  ${KEY}\t` })).passed).toBe(true)
    })

    it('answers 403 for a wrong key, also one of a different length', async () => {
      for (const wrong of [`${KEY.slice(0, -1)}x`, 'short', `${KEY}-longer`]) {
        expect(await check({ 'x-api-key': wrong })).toMatchObject({
          passed: false,
          status: 403,
          body: { error: 'Forbidden' }
        })
      }
    })

    it('answers 401 for a header that is only whitespace', async () => {
      expect(await check({ 'x-api-key': '   ' })).toMatchObject({
        passed: false,
        status: 401,
        body: { error: 'Unauthorized: empty x-api-key' }
      })
    })

    it('wins over Authorization when both are sent', async () => {
      expect((await check({ 'x-api-key': KEY, authorization: 'Bearer nope' })).passed).toBe(true)
      expect(await check({ 'x-api-key': 'nope', authorization: `Bearer ${KEY}` })).toMatchObject({
        passed: false,
        status: 403
      })
    })

    it('does not throw for a key of equal length but different byte length', async () => {
      const sameLength = `${KEY.slice(0, -1)}é`
      expect(sameLength.length).toBe(KEY.length)
      expect(await check({ 'x-api-key': sameLength })).toMatchObject({ passed: false, status: 403 })
    })
  })

  describe('Authorization: Bearer', () => {
    it('lets the right key through, with any prefix casing and extra whitespace', async () => {
      for (const value of [`Bearer ${KEY}`, `bearer ${KEY}`, `BEARER ${KEY}`, `  Bearer    ${KEY}  `]) {
        expect((await check({ authorization: value })).passed).toBe(true)
      }
    })

    it('answers 403 for a wrong key', async () => {
      expect(await check({ authorization: 'Bearer wrong' })).toMatchObject({
        passed: false,
        status: 403,
        body: { error: 'Forbidden' }
      })
    })

    it('answers 401 for anything that is not "Bearer <key>"', async () => {
      for (const value of [KEY, `Basic ${KEY}`, `Bearer${KEY}`, 'Bearer   ', 'Invalid format']) {
        expect(await check({ authorization: value })).toMatchObject({
          passed: false,
          status: 401,
          body: { error: 'Unauthorized: invalid authorization format' }
        })
      }
    })
  })

  it('lets a failure to read the settings propagate', async () => {
    settings.get.mockRejectedValueOnce(new Error('store unavailable'))
    await expect(check({ 'x-api-key': KEY })).rejects.toThrow('store unavailable')
  })
})
