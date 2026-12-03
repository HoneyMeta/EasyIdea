/**
 * Shared cache of child (sub-agent) sessions: the card in the conversation and the viewer drawer read the
 * same snapshot, so they never disagree and a session is fetched once per poll tick however many views
 * show it.
 */
import { openCodeConversationBridge } from '@renderer/services/OpenCodeConversationBridge'
import { useCallback, useEffect, useSyncExternalStore } from 'react'

import { countSubagentToolCalls, readChildSessionStatus } from './subagentModel'

export const SUBAGENT_POLL_INTERVAL_MS = 2000

export type SubagentSessionSnapshot = {
  error?: string
  loadedAt: number
  messages?: Record<string, unknown>[]
  session?: Record<string, unknown>
  toolCallCount?: number
}

const snapshots = new Map<string, SubagentSessionSnapshot>()
const listeners = new Map<string, Set<() => void>>()
const inflight = new Map<string, Promise<void>>()

function emit(sessionId: string) {
  for (const listener of listeners.get(sessionId) ?? []) {
    listener()
  }
}

export function getSubagentSessionSnapshot(sessionId: string | undefined): SubagentSessionSnapshot | undefined {
  return sessionId ? snapshots.get(sessionId) : undefined
}

export function subscribeSubagentSession(sessionId: string, listener: () => void): () => void {
  let set = listeners.get(sessionId)
  if (!set) {
    set = new Set()
    listeners.set(sessionId, set)
  }
  set.add(listener)
  return () => {
    set?.delete(listener)
    if (set && set.size === 0) {
      listeners.delete(sessionId)
    }
  }
}

/** Loads the child session and its messages. Concurrent calls for the same id share one request. */
export function refreshSubagentSession(
  sessionId: string,
  options: { minAgeMs?: number; workingDirectory?: string } = {}
): Promise<void> {
  const existing = inflight.get(sessionId)
  if (existing) return existing

  const current = snapshots.get(sessionId)
  if (current && options.minAgeMs && Date.now() - current.loadedAt < options.minAgeMs) {
    return Promise.resolve()
  }

  const request = (async () => {
    const input = { sessionId, workingDirectory: options.workingDirectory || undefined }
    const [sessionResult, messagesResult] = await Promise.allSettled([
      openCodeConversationBridge.getSession(input),
      openCodeConversationBridge.listMessages(input)
    ])
    const previous = snapshots.get(sessionId)
    const session = sessionResult.status === 'fulfilled' ? sessionResult.value : previous?.session
    const messages =
      messagesResult.status === 'fulfilled' && Array.isArray(messagesResult.value)
        ? messagesResult.value
        : previous?.messages
    const failure =
      sessionResult.status === 'rejected'
        ? sessionResult.reason
        : messagesResult.status === 'rejected'
          ? messagesResult.reason
          : undefined
    snapshots.set(sessionId, {
      error: failure ? (failure instanceof Error ? failure.message : String(failure)) : undefined,
      loadedAt: Date.now(),
      messages,
      session,
      toolCallCount: messages ? countSubagentToolCalls(messages) : previous?.toolCallCount
    })
    emit(sessionId)
  })().finally(() => {
    inflight.delete(sessionId)
  })

  inflight.set(sessionId, request)
  return request
}

/** Test helper. */
export function resetSubagentSessionStore() {
  snapshots.clear()
  inflight.clear()
}

/**
 * Snapshot of a child session. Loads it once when `enabled`, and polls every ~2 s while `live`, the window
 * is visible and the session has not reported a final status (`easyidea.status` idle/failed).
 */
export function useSubagentSession(
  sessionId: string | undefined,
  options: { enabled?: boolean; live?: boolean; workingDirectory?: string }
): SubagentSessionSnapshot | undefined {
  const { enabled = true, live = false, workingDirectory } = options
  const subscribe = useCallback(
    (listener: () => void) => (sessionId ? subscribeSubagentSession(sessionId, listener) : () => undefined),
    [sessionId]
  )
  const getSnapshot = useCallback(() => getSubagentSessionSnapshot(sessionId), [sessionId])
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const hasSnapshot = Boolean(snapshot)
  const childStatus = readChildSessionStatus(snapshot?.session)
  const settled = childStatus === 'done' || childStatus === 'failed'

  useEffect(() => {
    if (!sessionId || !enabled || hasSnapshot) return
    void refreshSubagentSession(sessionId, { workingDirectory })
  }, [enabled, hasSnapshot, sessionId, workingDirectory])

  useEffect(() => {
    if (!sessionId || !enabled || !live || settled) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const tick = async () => {
      if (cancelled) return
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        await refreshSubagentSession(sessionId, {
          minAgeMs: SUBAGENT_POLL_INTERVAL_MS - 500,
          workingDirectory
        }).catch(() => undefined)
      }
      if (!cancelled) {
        timer = setTimeout(() => void tick(), SUBAGENT_POLL_INTERVAL_MS)
      }
    }

    timer = setTimeout(() => void tick(), SUBAGENT_POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [enabled, live, sessionId, settled, workingDirectory])

  return snapshot
}
