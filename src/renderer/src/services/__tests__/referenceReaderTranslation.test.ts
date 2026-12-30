import type { Model } from '@renderer/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  complete: vi.fn(),
  translateModel: undefined as Model | undefined,
  quickModel: undefined as Model | undefined,
  defaultModel: undefined as Model | undefined
}))

vi.mock('@renderer/i18n', () => ({
  default: { t: (key: string) => key }
}))

vi.mock('@renderer/config/models', () => ({
  isValidModel: (candidate?: Model | null) => !!candidate && !!candidate.id
}))

vi.mock('../AssistantService', () => ({
  getTranslateModel: () => mocks.translateModel,
  getQuickModel: () => mocks.quickModel,
  getDefaultModel: () => mocks.defaultModel
}))

vi.mock('../directCompletion', () => ({ completeDirectly: mocks.complete }))

import {
  chunkTranslationBlocks,
  isReaderTranslationModelMissingError,
  requestReaderBlockTranslations,
  TRANSLATION_BATCH_CHAR_LIMIT
} from '../referenceReaderTranslation'

const model = (id: string): Model => ({ id, name: id, provider: 'test', group: 'test' }) as Model
const marked = (entries: Array<[string, string]>) =>
  entries.map(([id, text]) => `[[[BLOCK:${id}]]]\n${text}\n[[[END:${id}]]]`).join('\n\n')

describe('requestReaderBlockTranslations', () => {
  beforeEach(() => {
    mocks.complete.mockReset()
    mocks.translateModel = undefined
    mocks.quickModel = undefined
    mocks.defaultModel = undefined
  })

  it('translates with the configured translate model through the app model plumbing', async () => {
    mocks.translateModel = model('translate-model')
    mocks.defaultModel = model('default-model')
    mocks.complete.mockResolvedValue(
      marked([
        ['b1', '你好'],
        ['b2', '世界']
      ])
    )

    const result = await requestReaderBlockTranslations([
      { blockId: 'b1', text: 'Hello' },
      { blockId: 'b2', text: 'World' }
    ])

    expect(result).toEqual([
      { blockId: 'b1', translation: '你好' },
      { blockId: 'b2', translation: '世界' }
    ])
    expect(mocks.complete).toHaveBeenCalledTimes(1)
    const options = mocks.complete.mock.calls[0][0]
    expect(options.model.id).toBe('translate-model')
    expect(options.showDialogs).toBe(true)
    expect(options.userPrompt).toContain('[[[BLOCK:b1]]]\nHello\n[[[END:b1]]]')
  })

  it('falls back to the quick model, then the default model', async () => {
    mocks.defaultModel = model('default-model')
    mocks.complete.mockResolvedValue(marked([['b1', '译文']]))
    await requestReaderBlockTranslations([{ blockId: 'b1', text: 'x' }])
    expect(mocks.complete.mock.calls[0][0].model.id).toBe('default-model')

    mocks.quickModel = model('quick-model')
    await requestReaderBlockTranslations([{ blockId: 'b1', text: 'x' }])
    expect(mocks.complete.mock.calls[1][0].model.id).toBe('quick-model')
  })

  it('fails with a clear error and no request when no model is configured', async () => {
    const error = await requestReaderBlockTranslations([{ blockId: 'b1', text: 'x' }]).catch((e) => e)

    expect(isReaderTranslationModelMissingError(error)).toBe(true)
    expect((error as Error).message).toBe('translate.error.not_configured')
    expect(mocks.complete).not.toHaveBeenCalled()
  })

  it('surfaces model errors', async () => {
    mocks.defaultModel = model('default-model')
    mocks.complete.mockRejectedValue(new Error('quota exceeded'))

    await expect(requestReaderBlockTranslations([{ blockId: 'b1', text: 'x' }])).rejects.toThrow('quota exceeded')
  })

  it('retries block by block when the batch reply cannot be parsed', async () => {
    mocks.defaultModel = model('default-model')
    mocks.complete
      .mockResolvedValueOnce('not marked at all')
      .mockResolvedValueOnce(marked([['b1', '一']]))
      .mockResolvedValueOnce(marked([['b2', '二']]))

    const result = await requestReaderBlockTranslations([
      { blockId: 'b1', text: 'one' },
      { blockId: 'b2', text: 'two' }
    ])

    expect(result).toEqual([
      { blockId: 'b1', translation: '一' },
      { blockId: 'b2', translation: '二' }
    ])
    expect(mocks.complete).toHaveBeenCalledTimes(3)
  })

  it('asks once more for the blocks a cut-off reply left out', async () => {
    mocks.defaultModel = model('default-model')
    const blocks = ['b1', 'b2', 'b3'].map((blockId) => ({ blockId, text: blockId }))
    mocks.complete
      .mockResolvedValueOnce(`${marked([['b1', '一']])}\n\n[[[BLOCK:b2]]]\n二没说完`)
      .mockResolvedValueOnce(marked([['b2', '二']]))

    expect(await requestReaderBlockTranslations(blocks)).toEqual([
      { blockId: 'b1', translation: '一' },
      { blockId: 'b2', translation: '二' }
    ])
    expect(mocks.complete).toHaveBeenCalledTimes(2)
    expect(mocks.complete.mock.calls[1][0].userPrompt).not.toContain('[[[BLOCK:b1]]]')

    // what is already translated is kept when that second request fails
    mocks.complete.mockReset()
    mocks.complete.mockResolvedValueOnce(marked([['b1', '一']])).mockRejectedValue(new Error('rate limit'))
    expect(await requestReaderBlockTranslations(blocks)).toEqual([{ blockId: 'b1', translation: '一' }])
  })

  it('stops when the reader task is aborted', async () => {
    mocks.defaultModel = model('default-model')
    const controller = new AbortController()
    mocks.complete.mockImplementation(async (options: { signal?: AbortSignal }) => {
      expect(options.signal).toBe(controller.signal)
      controller.abort()
      return ''
    })

    await expect(
      requestReaderBlockTranslations([{ blockId: 'b1', text: 'x' }], { aborted: false, controller })
    ).rejects.toThrow('Reader task aborted')
    await expect(requestReaderBlockTranslations([{ blockId: 'b1', text: 'x' }], { aborted: true })).rejects.toThrow(
      'Reader task aborted'
    )
    expect(mocks.complete).toHaveBeenCalledTimes(1)
  })
})

describe('chunkTranslationBlocks', () => {
  it('splits by the character budget and keeps oversized blocks alone', () => {
    const big = 'x'.repeat(TRANSLATION_BATCH_CHAR_LIMIT)
    const chunks = chunkTranslationBlocks([
      { blockId: 'a', text: 'short' },
      { blockId: 'b', text: big },
      { blockId: 'c', text: 'short' },
      { blockId: 'd', text: 'short' }
    ])

    expect(chunks.map((chunk) => chunk.map((entry) => entry.blockId))).toEqual([['a'], ['b'], ['c', 'd']])
  })
})
