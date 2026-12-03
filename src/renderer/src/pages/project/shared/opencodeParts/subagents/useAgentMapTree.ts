import { loggerService } from '@logger'
import { openCodeConversationBridge } from '@renderer/services/OpenCodeConversationBridge'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  AGENT_MAP_MAX_DEPTH,
  AGENT_MAP_MAX_NODES,
  type AgentMapTree,
  buildAgentMapTree,
  readAgentMapStatus,
  readContextTokens
} from './agentMapModel'

const logger = loggerService.withContext('useAgentMapTree')

export const AGENT_MAP_POLL_INTERVAL_MS = 2000
/** The root's messages are only needed for "tokens in context"; reload them less often. */
const ROOT_MESSAGES_INTERVAL_MS = 10_000

type JsonRecord = Record<string, unknown>

type LoadedState = {
  childrenByParent: Record<string, JsonRecord[]>
  contextTokens?: number
  rootSession?: JsonRecord
  rootSessionId: string
}

function asSessions(value: unknown): JsonRecord[] {
  return Array.isArray(value)
    ? value.filter((item): item is JsonRecord => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    : []
}

/**
 * Loads a session's sub-agent tree level by level with `listChildSessions`. A finished sub-agent cannot
 * start new ones, so its children are listed once and then reused.
 */
export function useAgentMapTree(
  rootSessionId: string | undefined,
  options: {
    enabled?: boolean
    /** Poll every ~2 s while true; polling also runs while any sub-agent is running. */
    live?: boolean
    /** Also load the root session (model) and its messages (tokens in context). */
    withRootDetails?: boolean
    workingDirectory?: string
  } = {}
): { loaded: boolean; refresh: () => Promise<void>; tree: AgentMapTree | undefined } {
  const { enabled = true, live = false, withRootDetails = false, workingDirectory } = options
  const [state, setState] = useState<LoadedState | undefined>(undefined)
  const settledChildrenRef = useRef(new Map<string, JsonRecord[]>())
  const inflightRef = useRef<{ promise: Promise<void>; rootId: string } | null>(null)
  const rootMessagesLoadedAtRef = useRef(0)
  const rootSessionIdRef = useRef(rootSessionId)
  rootSessionIdRef.current = rootSessionId

  useEffect(() => {
    settledChildrenRef.current = new Map()
    rootMessagesLoadedAtRef.current = 0
    setState(undefined)
  }, [rootSessionId, workingDirectory])

  const refresh = useCallback(async () => {
    const rootId = rootSessionId
    if (!rootId) return
    if (inflightRef.current?.rootId === rootId) return inflightRef.current.promise

    const run = async () => {
      const settled = settledChildrenRef.current
      const childrenByParent: Record<string, JsonRecord[]> = {}
      let level: Array<{ id: string; settled: boolean }> = [{ id: rootId, settled: false }]
      let loadedNodes = 0

      for (let depth = 1; depth <= AGENT_MAP_MAX_DEPTH && level.length > 0; depth += 1) {
        const results = await Promise.all(
          level.map(async (node) => {
            const cached = settled.get(node.id)
            if (cached) return [node.id, cached] as const
            try {
              const sessions = asSessions(
                await openCodeConversationBridge.listChildSessions({ sessionId: node.id, workingDirectory })
              )
              if (node.settled) settled.set(node.id, sessions)
              return [node.id, sessions] as const
            } catch (error) {
              logger.warn('Failed to list sub-agent sessions', { sessionId: node.id, error: String(error) })
              return [node.id, [] as JsonRecord[]] as const
            }
          })
        )

        const next: Array<{ id: string; settled: boolean }> = []
        for (const [parentId, sessions] of results) {
          childrenByParent[parentId] = sessions
          for (const session of sessions) {
            if (typeof session.id !== 'string' || !session.id || loadedNodes >= AGENT_MAP_MAX_NODES) continue
            loadedNodes += 1
            next.push({ id: session.id, settled: readAgentMapStatus(session) !== 'running' })
          }
        }
        level = next
      }

      let rootSession: JsonRecord | undefined
      let contextTokens: number | undefined
      if (withRootDetails) {
        const input = { sessionId: rootId, workingDirectory }
        rootSession = await openCodeConversationBridge.getSession(input).catch(() => undefined)
        if (Date.now() - rootMessagesLoadedAtRef.current >= ROOT_MESSAGES_INTERVAL_MS) {
          const messages = await openCodeConversationBridge.listMessages(input).catch(() => undefined)
          if (messages) {
            rootMessagesLoadedAtRef.current = Date.now()
            contextTokens = readContextTokens(messages)
          }
        }
      }

      if (rootSessionIdRef.current !== rootId) return
      setState((previous) => ({
        childrenByParent,
        contextTokens: contextTokens ?? (previous?.rootSessionId === rootId ? previous.contextTokens : undefined),
        rootSession: rootSession ?? (previous?.rootSessionId === rootId ? previous.rootSession : undefined),
        rootSessionId: rootId
      }))
    }

    const promise = run().finally(() => {
      if (inflightRef.current?.promise === promise) inflightRef.current = null
    })
    inflightRef.current = { promise, rootId }
    return promise
  }, [rootSessionId, withRootDetails, workingDirectory])

  useEffect(() => {
    if (enabled) void refresh()
  }, [enabled, refresh])

  const tree = useMemo(
    () =>
      state && state.rootSessionId === rootSessionId
        ? buildAgentMapTree({
            childrenByParent: state.childrenByParent,
            contextTokens: state.contextTokens,
            rootSession: state.rootSession,
            rootSessionId: state.rootSessionId
          })
        : undefined,
    [rootSessionId, state]
  )

  const shouldPoll = Boolean(rootSessionId) && enabled && (live || (tree?.running ?? 0) > 0)
  useEffect(() => {
    if (!shouldPoll) return
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void refresh()
    }, AGENT_MAP_POLL_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [refresh, shouldPoll])

  return { loaded: Boolean(tree), refresh, tree }
}
