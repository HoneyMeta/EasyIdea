import { describe, expect, it } from 'vitest'

import type { SerializedError } from '../error'
import * as guards from '../error'

const stored = (fields: Record<string, unknown>): SerializedError =>
  ({ name: 'AI_Error', message: 'm', stack: null, cause: null, ...fields }) as SerializedError

describe('serialized error guards', () => {
  it('recognises plain and AI SDK records', () => {
    expect(guards.isSerializedError({ name: null, message: null, stack: null })).toBe(true)
    expect(guards.isSerializedError({ name: 'x', message: 'y' })).toBe(false)
    expect(guards.isSerializedAiSdkError(stored({}))).toBe(true)
    const withoutCause: Record<string, unknown> = { ...stored({}) }
    delete withoutCause.cause
    expect(guards.isSerializedAiSdkError(withoutCause as SerializedError)).toBe(false)
  })

  it.each([
    [
      'isSerializedAiSdkAPICallError',
      {
        url: '',
        requestBodyValues: {},
        statusCode: 1,
        responseHeaders: null,
        responseBody: null,
        isRetryable: false,
        data: null
      }
    ],
    ['isSerializedAiSdkDownloadError', { url: '', statusCode: null, statusText: null }],
    ['isSerializedAiSdkInvalidDataContentError', { content: '' }],
    ['isSerializedAiSdkInvalidMessageRoleError', { role: 'tool' }],
    ['isSerializedAiSdkInvalidPromptError', { prompt: '' }],
    ['isSerializedAiSdkInvalidToolInputError', { toolName: 't', toolInput: '{' }],
    ['isSerializedAiSdkJSONParseError', { text: '' }],
    ['isSerializedAiSdkMessageConversionError', { originalMessage: {} }],
    ['isSerializedAiSdkNoSpeechGeneratedError', { responses: [] }],
    ['isSerializedAiSdkNoObjectGeneratedError', { text: null, response: null, usage: null, finishReason: null }],
    ['isSerializedAiSdkNoSuchModelError', { modelId: 'm', modelType: 'languageModel' }],
    [
      'isSerializedAiSdkNoSuchProviderError',
      { modelId: 'm', modelType: 'languageModel', providerId: 'p', availableProviders: [] }
    ],
    ['isSerializedAiSdkNoSuchToolError', { toolName: 't', availableTools: null }],
    ['isSerializedAiSdkRetryError', { reason: 'r', lastError: null, errors: [] }],
    [
      'isSerializedAiSdkTooManyEmbeddingValuesForCallError',
      { provider: 'p', modelId: 'm', maxEmbeddingsPerCall: 1, values: [] }
    ],
    ['isSerializedAiSdkToolCallRepairError', { originalError: {} }],
    ['isSerializedAiSdkUnsupportedFunctionalityError', { functionality: 'f' }]
  ] as const)('%s needs all of its fields', (guard, fields) => {
    const check = guards[guard] as (error: SerializedError) => boolean
    expect(check(stored(fields))).toBe(true)
    const [first] = Object.keys(fields)
    const partial = { ...fields } as Record<string, unknown>
    delete partial[first]
    expect(check(stored(partial))).toBe(false)
  })

  it('tells invalid-argument and type-validation records apart', () => {
    const invalidArgument = stored({ name: 'AI_InvalidArgumentError', parameter: 'p', value: 1 })
    expect(guards.isSerializedAiSdkInvalidArgumentError(invalidArgument)).toBe(true)
    expect(guards.isSerializedAiSdkTypeValidationError(invalidArgument)).toBe(false)
    expect(guards.isSerializedAiSdkTypeValidationError(stored({ value: 1 }))).toBe(true)
    expect(guards.isSerializedAiSdkInvalidArgumentError(stored({ parameter: 'p', value: 1 }))).toBe(false)
  })

  it('treats the known kinds as the AI SDK error union', () => {
    expect(guards.isSerializedAiSdkErrorUnion(stored({ provider: 'p' }))).toBe(true)
    expect(guards.isSerializedAiSdkErrorUnion(stored({ responses: [] }))).toBe(false)
    expect(guards.isSerializedAiSdkErrorUnion(stored({}))).toBe(false)
  })
})
