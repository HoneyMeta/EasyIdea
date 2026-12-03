import { describe, expect, it, vi } from 'vitest'

vi.mock('@renderer/config/models', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isSupportedThinkingTokenModel: (model: { id: string }) => model.id.startsWith('think'),
  isSupportedReasoningEffortModel: () => false,
  getThinkModelType: () => 'fam',
  MODEL_SUPPORTED_OPTIONS: { fam: ['none', 'low', 'high'] },
  MODEL_SUPPORTED_REASONING_EFFORT: { fam: ['low', 'high'] }
}))

import { reasoningSettingsAfterModelChange as after } from '../useAssistant'

const thinking = { id: 'think-1' } as any
const plain = { id: 'chat-1' } as any

describe('reasoning settings after a model change', () => {
  it('does nothing without stored settings or with a supported effort', () => {
    expect(after(thinking, undefined)).toBeUndefined()
    expect(after(thinking, { reasoning_effort: 'high' })).toBeUndefined()
  })

  it('restores a supported cached effort first', () => {
    expect(after(thinking, { reasoning_effort: 'medium', reasoning_effort_cache: 'high' })).toEqual({
      reasoning_effort: 'high',
      reasoning_effort_cache: 'high',
      qwenThinkMode: true
    })
  })

  it('falls back to the first effort level, or the first option when none was set', () => {
    expect(after(thinking, { reasoning_effort: 'medium', reasoning_effort_cache: 'xhigh' })).toEqual({
      reasoning_effort: 'low',
      reasoning_effort_cache: 'low',
      qwenThinkMode: true
    })
    expect(after(thinking, {})).toEqual({
      reasoning_effort: undefined,
      reasoning_effort_cache: undefined,
      qwenThinkMode: undefined
    })
  })

  it('clears the effort for models without reasoning control, caching it', () => {
    expect(after(plain, { reasoning_effort: 'low' })).toEqual({
      reasoning_effort: undefined,
      reasoning_effort_cache: 'low',
      qwenThinkMode: undefined
    })
  })
})
