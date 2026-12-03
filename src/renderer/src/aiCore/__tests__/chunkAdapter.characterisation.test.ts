/**
 * Characterisation of the stream adapter: AI SDK stream parts in, EasyIdea chunks out. The snapshots
 * were recorded on the code inherited from the fork and must keep matching after the rewrite.
 *
 * Time is driven by the stream: Date.now() reads a clock that moves forward when the next part is
 * pulled, so the metrics depend only on where the parts sit in the stream.
 */
import { ChunkType } from '@renderer/types/chunk'
import { APICallError } from 'ai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import AiSdkToChunkAdapter from '../chunk/AiSdkToChunkAdapter'

const clock = { now: 0 }

beforeEach(() => {
  vi.spyOn(Date, 'now').mockImplementation(() => clock.now)
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** A stream that hands out one part per read; each read moves the clock by `step` ms. */
function streamOf(parts: unknown[], step = 100) {
  let next = 0
  clock.now = 1_000
  return new ReadableStream(
    {
      pull(controller) {
        if (next >= parts.length) {
          controller.close()
          return
        }
        clock.now += step
        controller.enqueue(parts[next++])
      }
    },
    { highWaterMark: 0 }
  )
}

/** Errors become plain records so the snapshot does not depend on how they print. */
function plain(value: unknown): unknown {
  if (value instanceof Error || (typeof DOMException !== 'undefined' && value instanceof DOMException)) {
    const error = value as Error & { provider?: string; cause?: unknown; statusCode?: number }
    return {
      class: error.constructor.name,
      name: error.name,
      message: error.message,
      ...(error.provider ? { provider: error.provider } : {}),
      ...(error.statusCode ? { statusCode: error.statusCode } : {}),
      ...(error.cause !== undefined ? { cause: plain(error.cause) } : {})
    }
  }
  if (Array.isArray(value)) return value.map(plain)
  if (value && typeof value === 'object') {
    // deep equality: a member set to undefined counts as missing
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, inner]) => inner !== undefined)
        .map(([key, inner]) => [key, plain(inner)])
    )
  }
  return value
}

async function run(
  parts: unknown[],
  options: { accumulate?: boolean; suppressEmptyFinish?: boolean; step?: number; text?: string } = {}
) {
  const chunks: unknown[] = []
  const adapter = new AiSdkToChunkAdapter((chunk) => chunks.push(plain(chunk)), { accumulate: options.accumulate })
  const text = await adapter.processStream(
    { fullStream: streamOf(parts, options.step), text: Promise.resolve(options.text ?? 'final text') },
    { suppressEmptyFinish: options.suppressEmptyFinish }
  )
  return { chunks, text, endedWithoutVisibleOutput: adapter.didFinishWithoutVisibleOutput() }
}

const usage = { inputTokens: 11, outputTokens: 7, totalTokens: 18 }
const finish = { type: 'finish', finishReason: 'stop', totalUsage: usage }
const finishStep = { type: 'finish-step', finishReason: 'stop', usage, providerMetadata: undefined, response: {} }

const textParts = [
  { type: 'start' },
  { type: 'start-step', request: {}, warnings: [] },
  { type: 'text-start', id: 't1' },
  { type: 'text-delta', id: 't1', text: 'Hel' },
  { type: 'text-delta', id: 't1', text: '' },
  { type: 'text-delta', id: 't1', text: 'lo, ' },
  { type: 'text-delta', id: 't1', text: '世界' },
  { type: 'text-end', id: 't1' },
  finishStep,
  finish
]

describe('AiSdkToChunkAdapter (recorded)', () => {
  it('text, delta by delta', async () => {
    expect(await run(textParts)).toMatchSnapshot()
  })

  it('text, accumulated for models that resend the whole text', async () => {
    expect(await run(textParts, { accumulate: true })).toMatchSnapshot()
  })

  it('reasoning before the answer', async () => {
    const parts = [
      { type: 'reasoning-start', id: 'r1' },
      { type: 'reasoning-delta', id: 'r1', text: 'First ' },
      { type: 'reasoning-delta', id: 'r1', text: '' },
      { type: 'reasoning-delta', id: 'r1', text: 'think.' },
      { type: 'reasoning-end', id: 'r1' },
      { type: 'text-start', id: 't1' },
      { type: 'text-delta', id: 't1', text: 'Answer' },
      { type: 'text-end', id: 't1' },
      finishStep,
      finish
    ]
    expect(await run(parts)).toMatchSnapshot()
  })

  it('reasoning that never ends before the text starts', async () => {
    const parts = [
      { type: 'reasoning-start', id: 'r1' },
      { type: 'reasoning-delta', id: 'r1', text: 'still thinking' },
      { type: 'text-start', id: 't1' },
      { type: 'text-delta', id: 't1', text: 'Done' },
      { type: 'text-end', id: 't1' },
      { type: 'reasoning-start', id: 'r2' },
      { type: 'reasoning-delta', id: 'r2', text: 'after' },
      finish
    ]
    expect(await run(parts, { accumulate: true })).toMatchSnapshot()
  })

  it('text-end that carries the full text in its metadata', async () => {
    const parts = [
      { type: 'text-start', id: 't1' },
      { type: 'text-delta', id: 't1', text: 'partial' },
      { type: 'text-end', id: 't1', providerMetadata: { text: { value: 'the complete text' } } },
      { type: 'text-start', id: 't2' },
      { type: 'text-end', id: 't2' },
      finish
    ]
    expect(await run(parts)).toMatchSnapshot()
  })

  it('an empty answer, with and without holding back the finish', async () => {
    const parts = [{ type: 'start' }, finishStep, finish]
    expect({
      heldBack: await run(parts, { suppressEmptyFinish: true }),
      reported: await run(parts, { suppressEmptyFinish: false })
    }).toMatchSnapshot()
  })

  it('reasoning alone is not a visible answer', async () => {
    const parts = [
      { type: 'reasoning-start', id: 'r1' },
      { type: 'reasoning-delta', id: 'r1', text: 'hmm' },
      { type: 'reasoning-end', id: 'r1' },
      finish
    ]
    expect(await run(parts, { suppressEmptyFinish: true })).toMatchSnapshot()
  })

  it('errors from the API, from elsewhere and as plain values', async () => {
    const apiError = new APICallError({
      message: 'Bad Request',
      url: 'https://api.test/v1/chat/completions',
      requestBodyValues: {},
      statusCode: 400,
      responseBody: '{"error":"bad"}',
      isRetryable: false
    })
    const parts = [
      { type: 'error', error: apiError },
      { type: 'error', error: new Error('socket hang up') },
      { type: 'error', error: 'plain words' },
      { type: 'error', error: { message: 'object with a message' } }
    ]
    expect(await run(parts)).toMatchSnapshot()
  })

  it('an aborted request', async () => {
    const parts = [{ type: 'text-start', id: 't1' }, { type: 'text-delta', id: 't1', text: 'cut' }, { type: 'abort' }]
    expect(await run(parts)).toMatchSnapshot()
  })

  it('a finish without usage, and usage with zero elapsed time', async () => {
    const noUsage = [{ type: 'text-start', id: 't1' }, { type: 'text-delta', id: 't1', text: 'x' }, { type: 'finish' }]
    const instant = [{ type: 'text-start', id: 't1' }, { type: 'text-delta', id: 't1', text: 'x' }, finish]
    const zeroOutput = [
      { type: 'text-start', id: 't1' },
      { type: 'text-delta', id: 't1', text: 'x' },
      { type: 'finish', totalUsage: { inputTokens: 3, outputTokens: 0, totalTokens: 3 } }
    ]
    expect({
      noUsage: await run(noUsage),
      instant: await run(instant, { step: 0 }),
      zeroOutput: await run(zeroOutput, { step: 0 })
    }).toMatchSnapshot()
  })

  it('sources become a web search result at the end of the step', async () => {
    const parts = [
      { type: 'text-start', id: 't1' },
      { type: 'text-delta', id: 't1', text: 'cited' },
      { type: 'source', sourceType: 'url', id: 's1', url: 'https://a.test', title: 'A' },
      { type: 'source', sourceType: 'document', id: 's2', mediaType: 'text/plain', title: 'Doc' },
      { type: 'source', sourceType: 'url', id: 's3', url: 'https://b.test' },
      { ...finishStep, providerMetadata: { perplexity: { usage: {} } } },
      { type: 'source', sourceType: 'url', id: 's4', url: 'https://c.test' },
      { ...finishStep, providerMetadata: { openai: {} } },
      { ...finishStep, providerMetadata: { google: { groundingMetadata: { webSearchQueries: ['q'] } } } },
      finish
    ]
    expect(await run(parts)).toMatchSnapshot()
  })

  it('a generated image file', async () => {
    const parts = [
      { type: 'file', file: { base64: 'iVBORw0KGgo=', mediaType: 'image/png', uint8Array: new Uint8Array() } },
      finish
    ]
    const result = await run(parts, { suppressEmptyFinish: true })
    expect(result.chunks.some((chunk: any) => chunk.type === ChunkType.IMAGE_COMPLETE)).toBe(true)
    expect(result).toMatchSnapshot()
  })

  it('unknown and step-start parts are ignored', async () => {
    const parts = [
      { type: 'start' },
      { type: 'start-step', request: {}, warnings: [] },
      { type: 'something-new', value: 1 },
      { type: 'text-start', id: 't1' },
      { type: 'text-delta', id: 't1', text: 'ok' },
      { type: 'text-end', id: 't1' },
      finish
    ]
    expect(await run(parts)).toMatchSnapshot()
  })

  it('returns the text the result resolves to', async () => {
    expect((await run(textParts, { text: 'resolved by the SDK' })).text).toBe('resolved by the SDK')
  })
})
