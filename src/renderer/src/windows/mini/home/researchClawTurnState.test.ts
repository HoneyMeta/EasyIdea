import { describe, expect, it } from 'vitest'

import { isResearchClawTurnBusy, isResearchClawTurnStoppable } from './researchClawTurnState'

describe('isResearchClawTurnBusy', () => {
  it('returns true while local work is running', () => {
    expect(
      isResearchClawTurnBusy({
        hasActiveOpenCodeRun: false,
        isLocalActionRunning: true,
        loading: false,
        streamingAskCount: 0
      })
    ).toBe(true)
  })

  it('returns true while OpenCode run is still active even after local loading ends', () => {
    expect(
      isResearchClawTurnBusy({
        hasActiveOpenCodeRun: true,
        isLocalActionRunning: false,
        loading: false,
        streamingAskCount: 0
      })
    ).toBe(true)
  })

  it('returns false when no local or OpenCode work remains', () => {
    expect(
      isResearchClawTurnBusy({
        hasActiveOpenCodeRun: false,
        isLocalActionRunning: false,
        loading: false,
        streamingAskCount: 0
      })
    ).toBe(false)
  })
})

describe('isResearchClawTurnStoppable', () => {
  it('returns true while OpenCode run is still active even after local loading ends', () => {
    expect(
      isResearchClawTurnStoppable({
        hasActiveOpenCodeRun: true,
        hasPendingPermission: false,
        hasPendingQuestion: false,
        isLocalActionRunning: false,
        loading: false,
        streamingAskCount: 0
      })
    ).toBe(true)
  })

  it('returns true while waiting on OpenCode interaction', () => {
    expect(
      isResearchClawTurnStoppable({
        hasActiveOpenCodeRun: false,
        hasPendingPermission: false,
        hasPendingQuestion: true,
        isLocalActionRunning: false,
        loading: false,
        streamingAskCount: 0
      })
    ).toBe(true)
  })

  it('returns false when no work or pending interaction remains', () => {
    expect(
      isResearchClawTurnStoppable({
        hasActiveOpenCodeRun: false,
        hasPendingPermission: false,
        hasPendingQuestion: false,
        isLocalActionRunning: false,
        loading: false,
        streamingAskCount: 0
      })
    ).toBe(false)
  })
})
