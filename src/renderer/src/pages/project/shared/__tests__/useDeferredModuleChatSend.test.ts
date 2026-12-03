import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ModuleChatPanelHandle } from '../ModuleChatPanel'
import { decideDeferredSendRecovery, useDeferredModuleChatSend } from '../useDeferredModuleChatSend'

/** A chat pane whose readiness and recovery follow the same rules as ModuleChatPanel. */
function fakePanel(initial: { loading?: boolean; currentSessionId?: string; freshSessionPending?: boolean }) {
  const state = {
    loading: initial.loading ?? false,
    currentSessionId: initial.currentSessionId ?? '',
    freshSessionPending: initial.freshSessionPending ?? false
  }
  const panel = {
    state,
    isReadyForDeferredSend: vi.fn((_mode?: string, target?: string) =>
      target ? state.currentSessionId === target : Boolean(state.currentSessionId || state.freshSessionPending)
    ),
    recoverForDeferredSend: vi.fn((_mode?: string, target?: string) => {
      const decision = decideDeferredSendRecovery(
        {
          idle: !state.loading,
          modeMatches: true,
          currentSessionId: state.currentSessionId,
          freshSessionPending: state.freshSessionPending
        },
        target
      )
      if (decision === 'select' && target) state.currentSessionId = target
      if (decision === 'fresh') state.freshSessionPending = true
      return decision !== 'none'
    }),
    createFreshSessionForDeferredSend: vi.fn(async () => true),
    sendText: vi.fn(async () => undefined)
  }
  return panel
}

function setup(panel: ReturnType<typeof fakePanel>) {
  const ref = { current: panel as unknown as ModuleChatPanelHandle }
  return renderHook(() => useDeferredModuleChatSend({ chatPanelRef: ref, ready: true }))
}

/** Each retry is a re-render: step the clock one retry at a time. */
async function advance(ms: number) {
  for (let elapsed = 0; elapsed < ms; elapsed += 200) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
  }
}

describe('decideDeferredSendRecovery', () => {
  const idleEmpty = { idle: true, modeMatches: true, currentSessionId: '', freshSessionPending: false }

  it('starts a fresh conversation only when the pane is idle and definitively has none', () => {
    expect(decideDeferredSendRecovery(idleEmpty)).toBe('fresh')
    expect(decideDeferredSendRecovery({ ...idleEmpty, idle: false })).toBe('none')
    expect(decideDeferredSendRecovery({ ...idleEmpty, modeMatches: false })).toBe('none')
    expect(decideDeferredSendRecovery({ ...idleEmpty, currentSessionId: 's1' })).toBe('none')
    expect(decideDeferredSendRecovery({ ...idleEmpty, freshSessionPending: true })).toBe('none')
  })

  it('selects a targeted existing conversation instead of creating one', () => {
    expect(decideDeferredSendRecovery({ ...idleEmpty, currentSessionId: 's1' }, 's2')).toBe('select')
    expect(decideDeferredSendRecovery(idleEmpty, 's2')).toBe('select')
    expect(decideDeferredSendRecovery({ ...idleEmpty, currentSessionId: 's2' }, 's2')).toBe('none')
    expect(decideDeferredSendRecovery({ ...idleEmpty, idle: false }, 's2')).toBe('none')
  })
})

describe('useDeferredModuleChatSend', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('sends at once into the active conversation', async () => {
    const panel = fakePanel({ currentSessionId: 's1' })
    const { result } = setup(panel)
    act(() => result.current.queueSend('请润色当前 DOCX 全文'))
    await advance(200)
    expect(panel.sendText).toHaveBeenCalledWith('请润色当前 DOCX 全文', expect.any(Object))
    expect(panel.state.freshSessionPending).toBe(false)
  })

  it('starts a conversation without user action when the idle pane has lost its own', async () => {
    const panel = fakePanel({})
    const { result } = setup(panel)
    act(() => result.current.queueSend('请润色当前 DOCX 标注', { requireFreshSession: true }))
    await advance(400)
    expect(panel.state.freshSessionPending).toBe(true)
    expect(panel.createFreshSessionForDeferredSend).toHaveBeenCalled()
    expect(panel.sendText).toHaveBeenCalledTimes(1)
  })

  it('never creates a conversation while the pane is still loading, however long it takes', async () => {
    const panel = fakePanel({ loading: true })
    const { result } = setup(panel)
    act(() => result.current.queueSend('请润色当前 DOCX 全文'))
    await advance(12_000)
    expect(panel.recoverForDeferredSend).toHaveBeenCalled()
    expect(panel.state.freshSessionPending).toBe(false)
    expect(panel.sendText).not.toHaveBeenCalled()
    // the load finishes and selects the latest conversation: the send goes there
    panel.state.loading = false
    panel.state.currentSessionId = 's-latest'
    await advance(400)
    expect(panel.state.freshSessionPending).toBe(false)
    expect(panel.sendText).toHaveBeenCalledTimes(1)
  })

  it('selects the conversation a send targets instead of creating one', async () => {
    const panel = fakePanel({ currentSessionId: 's-other' })
    const { result } = setup(panel)
    act(() => result.current.queueSend('继续处理', { targetSessionId: 's-target', requireFreshSession: true }))
    await advance(400)
    expect(panel.state.currentSessionId).toBe('s-target')
    expect(panel.state.freshSessionPending).toBe(false)
    expect(panel.createFreshSessionForDeferredSend).not.toHaveBeenCalled()
    expect(panel.sendText).toHaveBeenCalledTimes(1)
  })
})
