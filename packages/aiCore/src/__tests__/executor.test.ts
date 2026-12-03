/**
 * `createExecutor` as the app uses it (no plugins, a model object): the three AI SDK calls get the call's
 * params with the model, errors and aborts reach the caller, and a call without a usable model fails.
 */
import type { ImageModelV2, LanguageModelV2CallOptions, LanguageModelV2StreamPart } from '@ai-sdk/provider'
import type { TextStreamPart, ToolSet } from 'ai'
import { convertArrayToReadableStream, MockImageModelV2, MockLanguageModelV2 } from 'ai/test'
import { describe, expect, it } from 'vitest'

import { createExecutor } from '../index'

const TOKENS = { inputTokens: 1, outputTokens: 2, totalTokens: 3 }

/** A language model answering `reply`, as one generated text or as a stream of one delta per word. */
function answering(reply: string) {
  const parts: LanguageModelV2StreamPart[] = [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 'a' },
    ...reply.split(/(?<= )/).map((delta) => ({ type: 'text-delta' as const, id: 'a', delta })),
    { type: 'text-end', id: 'a' },
    { type: 'finish', finishReason: 'stop', usage: TOKENS }
  ]
  return new MockLanguageModelV2({
    doGenerate: async () => ({
      content: [{ type: 'text', text: reply }],
      finishReason: 'stop',
      usage: TOKENS,
      warnings: []
    }),
    doStream: async () => ({ stream: convertArrayToReadableStream(parts) })
  })
}

/** An image model returning `n` images and keeping the options of each call. */
function painter() {
  const received: Array<Parameters<ImageModelV2['doGenerate']>[0]> = []
  const model = new MockImageModelV2({
    maxImagesPerCall: 4,
    doGenerate: async (options) => {
      received.push(options)
      return {
        images: Array.from({ length: options.n }, (_, index) => btoa(`picture ${index}`)),
        warnings: [],
        response: { timestamp: new Date(0), modelId: 'painter', headers: undefined }
      }
    }
  })
  return { model, received }
}

const executor = () => createExecutor('openai', { apiKey: 'key' })

async function collect<T>(stream: AsyncIterable<T>): Promise<T[]> {
  const parts: T[] = []
  for await (const part of stream) parts.push(part)
  return parts
}

describe('generateText', () => {
  it('calls the model with the params of the call', async () => {
    const model = answering('two words')
    const result = await executor().generateText({ model, system: 'be brief', prompt: 'hi' })
    expect(result.text).toBe('two words')
    const [call] = model.doGenerateCalls as LanguageModelV2CallOptions[]
    expect(call.prompt.map((message) => message.role)).toEqual(['system', 'user'])
    expect(call.prompt[0]).toEqual({ role: 'system', content: 'be brief' })
  })

  it('rejects with the error of the model', async () => {
    const broken = new Error('model down')
    const model = new MockLanguageModelV2({
      doGenerate: async () => {
        throw broken
      }
    })
    await expect(executor().generateText({ model, prompt: 'x' })).rejects.toBe(broken)
  })

  it('hands the abort signal to the model and rejects when it fires', async () => {
    const abort = new AbortController()
    abort.abort()
    const model = new MockLanguageModelV2({
      doGenerate: async ({ abortSignal }) => {
        if (abortSignal?.aborted) throw new DOMException('aborted', 'AbortError')
        return { content: [], finishReason: 'stop', usage: TOKENS, warnings: [] }
      }
    })
    await expect(executor().generateText({ model, prompt: 'x', abortSignal: abort.signal })).rejects.toMatchObject({
      name: 'AbortError'
    })
    expect(model.doGenerateCalls[0].abortSignal).toBe(abort.signal)
  })
})

describe('streamText', () => {
  it('streams the parts of the model', async () => {
    const result = await executor().streamText({ model: answering('one two'), prompt: 'p' })
    const kinds = (await collect(result.fullStream)).map((part) => part.type)
    expect(kinds).toEqual([
      'start',
      'start-step',
      'text-start',
      'text-delta',
      'text-delta',
      'text-end',
      'finish-step',
      'finish'
    ])
    expect(await result.text).toBe('one two')
  })

  it('applies the transform the call brings', async () => {
    const shout = () =>
      new TransformStream<TextStreamPart<ToolSet>, TextStreamPart<ToolSet>>({
        transform(part, controller) {
          controller.enqueue(part.type === 'text-delta' ? { ...part, text: part.text.toUpperCase() } : part)
        }
      })
    const result = await executor().streamText({
      model: answering('quiet please'),
      prompt: 'p',
      experimental_transform: shout
    })
    expect(await result.text).toBe('QUIET PLEASE')
  })

  it('reports a failing model as an error part of the stream', async () => {
    const model = new MockLanguageModelV2({
      doStream: async () => {
        throw new Error('stream broke')
      }
    })
    const result = await executor().streamText({ model, prompt: 'p' })
    const error = (await collect(result.fullStream)).find((part) => part.type === 'error')
    expect(error).toMatchObject({ error: { message: 'stream broke' } })
  })

  it('hands the abort signal to the model', async () => {
    const abort = new AbortController()
    const model = answering('x')
    const result = await executor().streamText({ model, prompt: 'p', abortSignal: abort.signal })
    await result.consumeStream()
    expect(model.doStreamCalls[0].abortSignal).toBe(abort.signal)
  })
})

describe('generateImage', () => {
  it('asks the image model for the images of the call', async () => {
    const { model, received } = painter()
    const abort = new AbortController()
    const result = await executor().generateImage({ model, prompt: 'a cat', n: 2, abortSignal: abort.signal })
    expect(result.images.map((image) => image.base64)).toEqual([btoa('picture 0'), btoa('picture 1')])
    expect(received[0]).toMatchObject({ prompt: 'a cat', n: 2 })
    expect(received[0].abortSignal).toBe(abort.signal)
  })

  it('rejects with the error of the image model', async () => {
    const failure = new Error('no picture')
    const model = new MockImageModelV2({
      doGenerate: async () => {
        throw failure
      }
    })
    await expect(executor().generateImage({ model, prompt: 'p' })).rejects.toBe(failure)
  })
})

describe('without a usable model', () => {
  it('rejects a model given by name', async () => {
    await expect(executor().generateText({ model: 'gpt-4.1', prompt: 'x' })).rejects.toThrow(
      'Failed to resolve model: gpt-4.1'
    )
    await expect(executor().streamText({ model: 'gpt-4.1', prompt: 'x' })).rejects.toThrow(
      'Failed to resolve model: gpt-4.1'
    )
    await expect(executor().generateImage({ model: 'dall-e' as never, prompt: 'x' })).rejects.toThrow(
      'Failed to resolve image model: dall-e'
    )
  })

  it('rejects a call without a model', async () => {
    const missing = undefined as never
    await expect(executor().generateText({ model: missing, prompt: 'x' })).rejects.toThrow(
      'Model resolution failed: no model available'
    )
    await expect(executor().generateImage({ model: missing, prompt: 'x' })).rejects.toThrow(
      'Image model resolution failed: no model available'
    )
  })
})

describe('createExecutor', () => {
  it('makes an executor for the given provider', () => {
    expect(createExecutor('openai', {}).providerId).toBe('openai')
  })
})
