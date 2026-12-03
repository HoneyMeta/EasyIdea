import {
  optimizePromptInput,
  type PromptInputOptimizationContext
} from '@renderer/services/PromptInputOptimizationService'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

export type InputOptimizationStatus = 'idle' | 'loading' | 'optimized'

interface InputOptimizationSnapshot {
  optimizedText: string
  originalText: string
}

export interface UseInputOptimizationOptions {
  disabled?: boolean
  getContext: () => PromptInputOptimizationContext
  onTextUpdated?: () => void
  resetKey?: string | number | null
  setText: (text: string) => void
  text: string
}

export function useInputOptimization({
  disabled = false,
  getContext,
  onTextUpdated,
  resetKey,
  setText,
  text
}: UseInputOptimizationOptions) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [snapshot, setSnapshot] = useState<InputOptimizationSnapshot | null>(null)
  const runningRequest = useRef<AbortController | null>(null)
  const latestTextRef = useRef(text)

  useEffect(() => {
    latestTextRef.current = text
    if (!text.trim()) {
      setSnapshot(null)
    }
  }, [text])

  useEffect(() => {
    setSnapshot(null)
  }, [resetKey])

  useEffect(() => {
    return () => {
      runningRequest.current?.abort()
    }
  }, [])

  /** Forgets the optimisation and cancels one still running. */
  const reset = useCallback(() => {
    setSnapshot(null)
    runningRequest.current?.abort()
    runningRequest.current = null
    setBusy(false)
  }, [])

  const revert = useCallback(() => {
    if (!snapshot) {
      return
    }
    setText(snapshot.originalText)
    setSnapshot(null)
    onTextUpdated?.()
  }, [onTextUpdated, setText, snapshot])

  const optimize = useCallback(async () => {
    const originalText = latestTextRef.current
    if (disabled || busy || !originalText.trim()) {
      return
    }

    const request = new AbortController()
    runningRequest.current?.abort()
    runningRequest.current = request
    setBusy(true)
    setSnapshot(null)

    try {
      const optimizedText = await optimizePromptInput({
        context: getContext(),
        signal: request.signal,
        text: originalText
      })

      if (request.signal.aborted || latestTextRef.current !== originalText) {
        return
      }

      if (optimizedText.trim() === originalText.trim()) {
        window.toast?.info(t('chat.input.optimize.already_clear'))
        return
      }

      setText(optimizedText)
      setSnapshot({ optimizedText, originalText })
      onTextUpdated?.()
    } catch {
      if (!request.signal.aborted) {
        window.toast?.error(t('chat.input.optimize.failed'))
      }
    } finally {
      if (runningRequest.current === request) runningRequest.current = null
      setBusy(false)
    }
  }, [disabled, getContext, busy, onTextUpdated, setText, t])

  const status: InputOptimizationStatus = busy ? 'loading' : snapshot ? 'optimized' : 'idle'

  return useMemo(
    () => ({
      canOptimize: !disabled && !busy && text.trim().length > 0,
      optimize,
      reset,
      revert,
      snapshot,
      status
    }),
    [disabled, busy, optimize, reset, revert, snapshot, status, text]
  )
}
