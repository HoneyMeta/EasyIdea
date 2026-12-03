import { APICallError, InvalidToolInputError, NoSuchToolError, ToolCallRepairError } from 'ai'
import { describe, expect, it, vi } from 'vitest'
import * as z from 'zod'

import * as errors from '../error'

vi.mock('i18next', () => ({ t: (key: string) => `<${key}>` }))

describe('error details', () => {
  it('returns primitives and null unchanged', () => {
    expect(errors.getErrorDetails(null)).toBeNull()
    expect(errors.getErrorDetails('string error')).toBe('string error')
    expect(errors.getErrorDetails(123)).toBe(123)
  })

  it('copies non-enumerable Error fields and nested errors, skipping functions', () => {
    const details = errors.getErrorDetails({ message: 'Outer error', cause: new Error('Inner error'), retry: () => 1 })
    expect(details.message).toBe('Outer error')
    expect(details.cause.message).toBe('Inner error')
    expect(details.cause.stack).toBeDefined()
    expect('retry' in details).toBe(false)
  })

  it('stops at cycles and survives throwing getters', () => {
    const loop: Record<string, unknown> = {}
    loop.self = loop
    expect(errors.getErrorDetails(loop)).toEqual({ self: loop })
    const hostile = {
      get message(): string {
        throw new Error('nope')
      }
    }
    expect(errors.getErrorDetails(hostile).message).toBe('<Unable to access property>')
  })
})

describe('user-facing error messages', () => {
  it('prefers the message, hiding headers, stack and request id', () => {
    expect(errors.formatErrorMessage(new Error('Test error'))).toBe('Test error')
    expect(errors.formatErrorMessage({ message: 'API error', headers: { a: 1 }, stack: 's', request_id: '1' })).toBe(
      'API error'
    )
    const hostile = {
      get message(): string {
        throw new Error('nope')
      }
    }
    expect(errors.formatErrorMessage(hostile)).toBe('<Unable to access property>')
  })

  it('falls back to indented JSON of the details', () => {
    const text = errors.formatErrorMessage({ code: 500, status: 'Internal Server Error', stack: 'hidden' })
    expect(text).toBe('Error Details:\n  {\n    "code": 500,\n    "status": "Internal Server Error"\n  }')
    expect(errors.formatErrorMessage('')).toBe('')
  })

  it('formats Zod and agent-server errors', () => {
    const zodError = z.object({ a: z.string() }).safeParse({ a: 1 }).error!
    expect(errors.formatErrorMessage(zodError)).toMatch(/^a: /)
    expect(errors.formatZodError(zodError, 'Config')).toMatch(/^Config: \na: /)
    expect(errors.formatErrorMessage({ error: { message: 'boom', type: 'x', code: 'E1' } })).toBe(
      '<common.error>: E1 boom'
    )
  })

  it('gives Error messages and a localised fallback', () => {
    expect(errors.getErrorMessage(new Error('x'))).toBe('x')
    expect(errors.getErrorMessage('x')).toBe('<error.unknown>')
  })
})

describe('abort detection', () => {
  it.each([
    [{ message: 'Request was aborted.' }, true],
    [new DOMException('The operation was aborted', 'AbortError'), true],
    [{ message: 'The operation was aborted because signal is aborted without reason' }, true],
    [new Error('Generic error'), false],
    [{ message: 'Not an abort error' }, false],
    ['String error', false],
    [null, false]
  ])('%o -> %s', (error, expected) => {
    expect(errors.isAbortError(error)).toBe(expected)
  })
})

describe('safe text', () => {
  it('renders any value without throwing', () => {
    const loop: Record<string, unknown> = { a: 1 }
    loop.loop = loop
    expect([null, undefined, 'x', 3, true].map(errors.safeToString)).toEqual(['null', 'null', 'x', '3', 'true'])
    expect(errors.safeToString({ a: [1] })).toBe('{"a":[1]}')
    expect(errors.safeToString(loop)).toBe('{"a":1,"loop":"[Circular]"}')
    expect(errors.safeToString({ big: 1n })).toMatch(/^\[Unserializable: /)
  })
})

describe('stored error formatting', () => {
  const base = { name: 'AI_APICallError', message: 'failed', stack: 'trace' }

  it('lists name, message and stack, then the API call details that exist', () => {
    expect(errors.formatError(base)).toBe(
      '<error.name>: AI_APICallError\n<error.message>: failed\n<error.stack>: trace'
    )
    const api = {
      ...base,
      cause: 'socket',
      url: 'https://x',
      requestBodyValues: { a: 1 },
      statusCode: 500,
      responseHeaders: null,
      responseBody: 'bad',
      isRetryable: true,
      data: null
    }
    expect(errors.formatAiSdkError(api).split('\n')).toEqual([
      '<error.name>: AI_APICallError',
      '<error.message>: failed',
      '<error.stack>: trace',
      '<error.cause>: socket',
      '<error.statusCode>: 500',
      '<error.requestUrl>: https://x',
      '<error.requestBodyValues>: {"a":1}',
      '<error.responseBody>: bad'
    ])
    expect(errors.formatAiSdkError({ ...base, cause: null })).toBe(errors.formatError(base))
  })
})

describe('error serialisation', () => {
  it('keeps API call details and folds the body message into the message', () => {
    const error = new APICallError({
      message: 'Bad Request',
      url: 'https://api.example.com',
      requestBodyValues: { model: 'm' },
      statusCode: 400,
      responseHeaders: { 'x-id': '1' },
      responseBody: '{"msg":"quota exceeded"}',
      isRetryable: false
    })
    const stored = errors.serializeError(error)
    expect(stored).toMatchObject({
      name: 'AI_APICallError',
      message: 'Bad Request quota exceeded',
      url: 'https://api.example.com',
      requestBodyValues: JSON.stringify({ model: 'm' }, null, 2),
      statusCode: 400,
      responseHeaders: { 'x-id': '1' },
      responseBody: JSON.stringify({ msg: 'quota exceeded' }, null, 2),
      isRetryable: false
    })
    expect(stored.cause).toBe('"[undefined]"')
  })

  it('keeps a non-JSON body as text', () => {
    const error = new APICallError({
      message: 'x',
      url: 'u',
      requestBodyValues: {},
      responseBody: '<html>',
      isRetryable: true
    })
    expect(errors.serializeError(error).responseBody).toBe('<html>')
  })

  it('serialises the cause of a tool-call repair failure', () => {
    const noTool = new NoSuchToolError({ toolName: 'search', availableTools: ['fetch'] })
    const repair = errors.serializeError(new ToolCallRepairError({ cause: new Error('c'), originalError: noTool }))
    expect(repair.originalError).toMatchObject({
      name: 'AI_NoSuchToolError',
      toolName: 'search',
      availableTools: ['fetch'],
      cause: null
    })

    const badInput = new InvalidToolInputError({ toolName: 'search', toolInput: '{', cause: new Error('json') })
    const repair2 = errors.serializeError(new ToolCallRepairError({ cause: new Error('c'), originalError: badInput }))
    expect(repair2.originalError).toMatchObject({ toolName: 'search', toolInput: '{', cause: 'Error: json' })
  })

  it('wraps anything else for health checks', () => {
    expect(errors.serializeHealthCheckError({ reason: 'down' })).toEqual({
      name: null,
      message: '{"reason":"down"}',
      stack: null
    })
    expect(
      errors.serializeHealthCheckError(new APICallError({ message: 'm', url: 'u', requestBodyValues: {} })).url
    ).toBe('u')
  })
})
