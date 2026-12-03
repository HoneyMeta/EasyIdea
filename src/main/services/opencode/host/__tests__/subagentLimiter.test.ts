import { describe, expect, it } from 'vitest'

import { SubagentLimiter } from '../subagentLimiter'
import { V1EventTranslator } from '../v1compat/events'

const ev = (type: string, data: Record<string, unknown>) => ({ type, data, created: 1 })

describe('sub-agent tree in the event translator', () => {
  it('counts running sub-agents across depths of one tree', () => {
    const t = new V1EventTranslator()
    for (const event of [
      ev('session.created', { sessionID: 'child1', parentID: 'root' }),
      ev('session.created', { sessionID: 'child2', parentID: 'root' }),
      ev('session.created', { sessionID: 'grand', parentID: 'child1' }),
      ev('session.created', { sessionID: 'other', parentID: 'root2' }),
      ev('session.execution.started', { sessionID: 'child2' }),
      ev('session.execution.succeeded', { sessionID: 'child2' })
    ]) {
      t.translate(event)
    }
    expect(t.rootOf('grand')).toBe('root')
    // child1 and grand still run; child2 finished; `other` belongs to a different tree.
    expect(t.runningInTree('root')).toBe(2)
    expect(t.runningInTree('grand')).toBe(2)
    expect(t.runningInTree('root2')).toBe(1)
  })
})

describe('SubagentLimiter', () => {
  it('refuses new sub-agents at the limit and reserves slots for calls in flight', () => {
    let running = 1
    const limiter = new SubagentLimiter(3)
    limiter.attach({ rootOf: () => 'root', runningInTree: () => running })

    expect(limiter.admit('root', 'call-a')).toBeUndefined() // 1 running + 1 reserved
    expect(limiter.admit('root', 'call-b')).toBeUndefined() // + 1 reserved = 3
    expect(limiter.admit('root', 'call-c')).toMatch(/limit reached: 3 of 3/)

    // call-a's child is now visible as running; its reservation is released.
    running = 2
    limiter.release('call-a')
    expect(limiter.admit('root', 'call-c')).toMatch(/limit reached/)

    limiter.setLimit(5)
    expect(limiter.admit('root', 'call-c')).toBeUndefined()
  })
})
