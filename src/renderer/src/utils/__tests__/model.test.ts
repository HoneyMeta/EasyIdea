import type { Model } from '@renderer/types'
import { describe, expect, it } from 'vitest'

import { isFreeModel } from '../model'

const model = (id: string, name = 'test', provider = 'test'): Model => ({ id, name, provider, group: 'test' })

describe('free models', () => {
  it.each([
    [model('free-model'), true],
    [model('model', 'FreePlan'), true],
    [model('model', 'notfree'), true],
    [model('model'), false],
    [model('', 'free'), true],
    [model('free', ''), true],
    [model('', ''), false],
    [model('anything', 'x', 'easyidea'), true]
  ])('%o -> %s', (m, expected) => {
    expect(isFreeModel(m)).toBe(expected)
  })
})
