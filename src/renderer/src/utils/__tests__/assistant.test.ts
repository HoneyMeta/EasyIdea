import type { Assistant } from '@renderer/types'
import { describe, expect, it } from 'vitest'

import { isToolUseModeFunction } from '../assistant'

const withSettings = (settings?: Assistant['settings']): Assistant => ({
  id: 'a',
  name: 'a',
  prompt: '',
  topics: [],
  type: '',
  ...(settings ? { settings } : {})
})

describe('tool use mode', () => {
  it('is function mode only when toolUseMode says so', () => {
    expect(isToolUseModeFunction(withSettings({ toolUseMode: 'function' }))).toBe(true)
    expect(isToolUseModeFunction(withSettings({ toolUseMode: 'prompt' }))).toBe(false)
    expect(isToolUseModeFunction(withSettings({}))).toBe(false)
    expect(isToolUseModeFunction(withSettings())).toBe(false)
  })
})
