import type { OpenCodeSurfaceSupplementalFile } from '@renderer/services/OpenCodeSurfaceService'
import type { SelectedSkillReference } from '@renderer/types/plugin'
import type { RefObject } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'

import type { ChatMode } from '../plan-mode/planTypes'
import type { ModuleChatPanelHandle } from './ModuleChatPanel'

export type QueueModuleChatSendOptions = {
  beforeSend?: () => void | Promise<void>
  assistantTextMode?: 'full' | 'tools_only'
  includeCurrentContext?: boolean
  internalSystemPrompt?: string
  requireFreshSession?: boolean
  selectedSkills?: SelectedSkillReference[]
  supplementalFiles?: OpenCodeSurfaceSupplementalFile[]
  mode?: ChatMode
  /** The send continues this existing conversation: it is sent there (selected if needed), never to a new one. */
  targetSessionId?: string
}

/**
 * What a chat pane should do for a queued send it is not ready for. State-based only: nothing happens
 * while the pane is busy or still loading; a send for an existing conversation selects it; a fresh
 * conversation is started only when the pane definitively has none.
 */
export function decideDeferredSendRecovery(
  state: { idle: boolean; modeMatches: boolean; currentSessionId: string; freshSessionPending: boolean },
  targetSessionId?: string
): 'select' | 'fresh' | 'none' {
  if (!state.idle || !state.modeMatches) return 'none'
  if (targetSessionId) return state.currentSessionId === targetSessionId ? 'none' : 'select'
  return state.currentSessionId || state.freshSessionPending ? 'none' : 'fresh'
}

type DeferredModuleChatSend = {
  beforeSend?: () => void | Promise<void>
  id: number
  mode?: ChatMode
  options?: Omit<QueueModuleChatSendOptions, 'beforeSend' | 'mode'>
  requireFreshSession?: boolean
  sessionPrepared?: boolean
  targetSessionId?: string
  text: string
}

export function useDeferredModuleChatSend(input: {
  chatPanelRef: RefObject<ModuleChatPanelHandle | null>
  onModeChange?: (mode: ChatMode) => void
  onShowChat?: () => void
  ready?: boolean
}) {
  const [pendingSend, setPendingSend] = useState<DeferredModuleChatSend | null>(null)
  const [retryTick, setRetryTick] = useState(0)
  const preparingSendIdRef = useRef<number | null>(null)
  const sendingSendIdRef = useRef<number | null>(null)
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
    }
  }, [])

  const scheduleRetry = useCallback(() => {
    if (retryTimerRef.current) {
      return
    }

    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null
      setRetryTick((tick) => tick + 1)
    }, 150)
  }, [])

  const queueSend = useCallback(
    (text: string, options?: QueueModuleChatSendOptions) => {
      const normalizedText = text.trim()
      if (!normalizedText) {
        return
      }

      if (options?.mode) {
        input.onModeChange?.(options.mode)
      }
      input.onShowChat?.()
      setPendingSend({
        beforeSend: options?.beforeSend,
        id: Date.now(),
        mode: options?.mode,
        options: {
          assistantTextMode: options?.assistantTextMode,
          includeCurrentContext: options?.includeCurrentContext,
          internalSystemPrompt: options?.internalSystemPrompt,
          selectedSkills: options?.selectedSkills,
          supplementalFiles: options?.supplementalFiles
        },
        requireFreshSession: options?.targetSessionId
          ? false
          : (options?.requireFreshSession ?? Boolean(options?.mode)),
        sessionPrepared: false,
        targetSessionId: options?.targetSessionId?.trim() || undefined,
        text: normalizedText
      })
    },
    [input]
  )

  const queueInternalTask = useCallback(
    (visibleText: string, internalSystemPrompt: string, options?: QueueModuleChatSendOptions) => {
      queueSend(visibleText, {
        ...options,
        internalSystemPrompt
      })
    },
    [queueSend]
  )

  useEffect(() => {
    if (!pendingSend || input.ready === false) {
      return
    }

    const chatPanel = input.chatPanelRef.current
    if (!chatPanel) {
      scheduleRetry()
      return
    }

    if (!chatPanel.isReadyForDeferredSend(pendingSend.mode, pendingSend.targetSessionId)) {
      // Not ready: the pane may still be loading, or it lost its active conversation (welcome screen).
      // The pane decides from its own state: it selects the targeted conversation, or starts a fresh one
      // only when it is idle and definitively has none; while it is loading nothing happens.
      chatPanel.recoverForDeferredSend?.(pendingSend.mode, pendingSend.targetSessionId)
      scheduleRetry()
      return
    }

    if (pendingSend.requireFreshSession && !pendingSend.sessionPrepared) {
      if (preparingSendIdRef.current === pendingSend.id) {
        return
      }

      const currentSendId = pendingSend.id
      preparingSendIdRef.current = currentSendId
      void chatPanel
        .createFreshSessionForDeferredSend(pendingSend.mode)
        .then((created) => {
          setPendingSend((current) =>
            current?.id === currentSendId
              ? created
                ? {
                    ...current,
                    requireFreshSession: false,
                    sessionPrepared: true
                  }
                : null
              : current
          )
        })
        .finally(() => {
          if (preparingSendIdRef.current === currentSendId) {
            preparingSendIdRef.current = null
          }
        })
      return
    }

    const currentSendId = pendingSend.id
    if (sendingSendIdRef.current === currentSendId) {
      return
    }

    sendingSendIdRef.current = currentSendId
    clearRetryTimer()
    setPendingSend((current) => (current?.id === currentSendId ? null : current))
    void Promise.resolve(pendingSend.beforeSend?.())
      .then(() => chatPanel.sendText(pendingSend.text, pendingSend.options))
      .finally(() => {
        if (sendingSendIdRef.current === currentSendId) {
          sendingSendIdRef.current = null
        }
      })
  }, [clearRetryTimer, input, pendingSend, retryTick, scheduleRetry])

  useEffect(() => {
    return () => {
      clearRetryTimer()
    }
  }, [clearRetryTimer])

  return {
    hasPendingSend: !!pendingSend,
    queueInternalTask,
    queueSend
  }
}
