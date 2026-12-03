import { describe, expect, it } from 'vitest'

import { cancelToolAction, confirmToolAction, isToolPending, requestToolConfirmation } from '../userConfirmation'

describe('tool approvals', () => {
  it('resolves true on confirm and false on cancel', async () => {
    const approved = requestToolConfirmation('t1')
    const rejected = requestToolConfirmation('t2')
    expect(isToolPending('t1')).toBe(true)
    confirmToolAction('t1')
    cancelToolAction('t2')
    await expect(approved).resolves.toBe(true)
    await expect(rejected).resolves.toBe(false)
    expect(isToolPending('t1')).toBe(false)
  })

  it('resolves false when the request is aborted, before or while waiting', async () => {
    const early = new AbortController()
    early.abort()
    await expect(requestToolConfirmation('t3', early.signal)).resolves.toBe(false)
    expect(isToolPending('t3')).toBe(false)

    const late = new AbortController()
    const waiting = requestToolConfirmation('t4', late.signal)
    late.abort()
    await expect(waiting).resolves.toBe(false)
    expect(isToolPending('t4')).toBe(false)
  })

  it('ignores an abort after the user already decided', async () => {
    const controller = new AbortController()
    const waiting = requestToolConfirmation('t5', controller.signal)
    confirmToolAction('t5')
    controller.abort()
    await expect(waiting).resolves.toBe(true)
  })

  it('does nothing for unknown ids', () => {
    expect(() => confirmToolAction('never')).not.toThrow()
    expect(() => cancelToolAction('never')).not.toThrow()
  })
})
