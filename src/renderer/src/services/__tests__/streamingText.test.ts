import type { Model } from '@renderer/types'
import { describe, expect, it } from 'vitest'

import { getStreamingTextMode, mergeStreamingText } from '../streamingText'

function createModel(overrides: Partial<Model> = {}): Model {
  return {
    id: 'test-model',
    name: 'Test Model',
    provider: 'openai',
    group: 'Test',
    ...overrides
  }
}

describe('streamingText', () => {
  it('treats service-layer streaming text as cumulative', () => {
    expect(getStreamingTextMode(createModel({ supported_text_delta: false }))).toBe('cumulative')
    expect(getStreamingTextMode(createModel({ supported_text_delta: true }))).toBe('cumulative')
  })

  it('keeps previous text when incoming text is empty', () => {
    expect(mergeStreamingText('Hello', '', createModel())).toBe('Hello')
  })

  it('replaces with the latest cumulative text snapshot', () => {
    let text = ''
    text = mergeStreamingText(text, 'H', createModel())
    text = mergeStreamingText(text, 'He', createModel())
    text = mergeStreamingText(text, 'Hello', createModel())
    expect(text).toBe('Hello')
  })
})
