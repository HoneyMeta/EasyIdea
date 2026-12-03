import { describe, expect, it } from 'vitest'

import reducer, { setDefaultHeaders, updateCopilotState } from '../copilot'

const start = () => reducer(undefined, { type: '@init' })

describe('copilot slice', () => {
  it('starts signed out without default headers', () => {
    expect(start()).toEqual({ username: '', avatar: '' })
  })

  it('stores the account and the headers', () => {
    let state = reducer(start(), updateCopilotState({ username: 'octo', avatar: 'a.png' }))
    state = reducer(state, setDefaultHeaders({ 'Editor-Version': '1' }))
    expect(state).toEqual({ username: 'octo', avatar: 'a.png', defaultHeaders: { 'Editor-Version': '1' } })
    state = reducer(state, updateCopilotState({ username: 'cat' }))
    expect(state).toEqual({ username: 'cat', avatar: 'a.png', defaultHeaders: { 'Editor-Version': '1' } })
  })
})
