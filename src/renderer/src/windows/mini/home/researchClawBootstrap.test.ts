import { describe, expect, it } from 'vitest'

import { shouldBootstrapResearchClawTopic } from './researchClawBootstrap'

const ready = { workingDirectoryResolved: true, suppressed: false, hasActiveTopic: false, modelId: 'easyidea:gpt' }

describe('Research Claw first-conversation bootstrap', () => {
  it('runs once the folder is known and a model is there', () => {
    expect(shouldBootstrapResearchClawTopic(ready)).toBe(true)
  })

  it('waits for a model instead of asking the engine for a session without one (before sign-in)', () => {
    expect(shouldBootstrapResearchClawTopic({ ...ready, modelId: '' })).toBe(false)
    expect(shouldBootstrapResearchClawTopic({ ...ready, modelId: '  ' })).toBe(false)
  })

  it('never replaces an open conversation and waits for the folder', () => {
    expect(shouldBootstrapResearchClawTopic({ ...ready, hasActiveTopic: true })).toBe(false)
    expect(shouldBootstrapResearchClawTopic({ ...ready, suppressed: true })).toBe(false)
    expect(shouldBootstrapResearchClawTopic({ ...ready, workingDirectoryResolved: false })).toBe(false)
  })
})
