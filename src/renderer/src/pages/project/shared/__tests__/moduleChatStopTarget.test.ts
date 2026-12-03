import { describe, expect, it } from 'vitest'

import { findModuleChatStopTarget } from '../moduleChatStopTarget'

const SURFACE = 'module-chat:project-1:report:default'

describe('findModuleChatStopTarget', () => {
  it('stops the turn the panel itself sent', () => {
    const own = new AbortController()
    const target = findModuleChatStopTarget({
      activeSessionId: 'ses_1',
      controllers: new Map([['ses_1', own]]),
      ownController: own,
      surfaceSessionKey: SURFACE
    })
    expect(target).toEqual({ kind: 'controller', controller: own, keys: ['ses_1'] })
  })

  it('finds a fresh-conversation turn from a panel mounted again while it ran', () => {
    // The turn was sent before its session existed, so it is filed under the surface key; the new
    // panel instance has no controller of its own and already shows the session the turn created.
    const running = new AbortController()
    const target = findModuleChatStopTarget({
      activeSessionId: 'ses_created_by_turn',
      controllers: new Map([[SURFACE, running]]),
      ownController: null,
      surfaceSessionKey: SURFACE
    })
    expect(target).toEqual({ kind: 'controller', controller: running, keys: [SURFACE] })
  })

  it('falls back to the request id of the run when no controller is left', () => {
    const target = findModuleChatStopTarget({
      activeSessionId: 'ses_1',
      controllers: new Map(),
      ownController: null,
      runRequestId: ' 05b83a9d-fdf5-4a90-b8c2-4a3f525fcefa ',
      surfaceSessionKey: SURFACE
    })
    expect(target).toEqual({ kind: 'request', requestId: '05b83a9d-fdf5-4a90-b8c2-4a3f525fcefa' })
  })

  it('skips controllers that were already aborted', () => {
    const stale = new AbortController()
    stale.abort()
    expect(
      findModuleChatStopTarget({
        activeSessionId: 'ses_1',
        controllers: new Map([['ses_1', stale]]),
        ownController: stale,
        runRequestId: 'request-2',
        surfaceSessionKey: SURFACE
      })
    ).toEqual({ kind: 'request', requestId: 'request-2' })
  })

  it('has nothing to stop when no turn is running', () => {
    expect(
      findModuleChatStopTarget({
        activeSessionId: null,
        controllers: new Map(),
        ownController: null,
        surfaceSessionKey: SURFACE
      })
    ).toBeNull()
  })
})
