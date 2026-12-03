import { describe, expect, it } from 'vitest'

import { shouldShowResearchClawAssistantPlaceholder } from './researchClawMessageState'

describe('shouldShowResearchClawAssistantPlaceholder', () => {
  it('shows the placeholder while the current turn is busy and the latest visible content is the user message', () => {
    expect(
      shouldShowResearchClawAssistantPlaceholder({
        activeMessageRoles: ['assistant', 'user'],
        pendingLocalMessageRoles: [],
        pendingUserPreview: null,
        turnBusy: true
      })
    ).toBe(true)
  })

  it('shows the placeholder immediately for a pending user preview before the user message is persisted', () => {
    expect(
      shouldShowResearchClawAssistantPlaceholder({
        activeMessageRoles: ['assistant'],
        pendingLocalMessageRoles: [],
        pendingUserPreview: '扩展这个子节点',
        turnBusy: true
      })
    ).toBe(true)
  })

  it('hides the placeholder as soon as assistant-side content starts arriving', () => {
    expect(
      shouldShowResearchClawAssistantPlaceholder({
        activeMessageRoles: ['assistant', 'user'],
        pendingLocalMessageRoles: ['assistant'],
        pendingUserPreview: null,
        turnBusy: true
      })
    ).toBe(false)
  })

  it('hides the placeholder after abort or error once the turn is no longer busy', () => {
    expect(
      shouldShowResearchClawAssistantPlaceholder({
        activeMessageRoles: ['assistant', 'user'],
        pendingLocalMessageRoles: [],
        pendingUserPreview: null,
        turnBusy: false
      })
    ).toBe(false)
  })
})
