/**
 * "How many sub-agents may run at once in one conversation" (all depths together), shared by the
 * settings page and the agent map header so both controls always show the same value.
 *
 * Over the limit the engine refuses a NEW sub-agent and tells the model to wait; follow-ups to an
 * existing sub-agent are not limited.
 */
import { loggerService } from '@logger'
import { clampSubagentLimit, OPENCODE_SUBAGENT_LIMIT_DEFAULT } from '@shared/openCodeAgents'
import { useEffect, useSyncExternalStore } from 'react'

const logger = loggerService.withContext('useSubagentLimit')

/** Typing "12" in a number box fires 1 then 12; only the last value is saved. */
const SAVE_DELAY_MS = 300

let limit: number | null = null
let loading: Promise<void> | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot() {
  return limit
}

export function loadSubagentLimit(force = false): Promise<void> {
  if (loading) return loading
  if (limit !== null && !force) return Promise.resolve()
  const api = window.api?.openCodeAgents
  if (!api?.getSubagentLimit) {
    if (limit === null) {
      limit = OPENCODE_SUBAGENT_LIMIT_DEFAULT
      emit()
    }
    return Promise.resolve()
  }

  loading = api
    .getSubagentLimit()
    .then((value) => {
      limit = clampSubagentLimit(value)
    })
    .catch((error) => {
      logger.warn('Failed to load the sub-agent limit', error as Error)
      limit = limit ?? OPENCODE_SUBAGENT_LIMIT_DEFAULT
    })
    .finally(() => {
      loading = null
      emit()
    })
  return loading
}

async function persist(value: number) {
  const api = window.api?.openCodeAgents
  if (!api?.setSubagentLimit) return
  try {
    const saved = clampSubagentLimit(await api.setSubagentLimit(value))
    if (saved !== limit) {
      limit = saved
      emit()
    }
  } catch (error) {
    logger.warn('Failed to save the sub-agent limit', error as Error)
    window.toast?.error?.(error instanceof Error ? error.message : String(error))
    void loadSubagentLimit(true)
  }
}

/** Shows the new value at once in every control and saves it shortly after the last change. */
export function updateSubagentLimit(value: unknown) {
  if (value === null || value === undefined || value === '') return
  const next = clampSubagentLimit(value)
  if (next !== limit) {
    limit = next
    emit()
  }
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = null
    void persist(next)
  }, SAVE_DELAY_MS)
}

/** Test helper. */
export function resetSubagentLimitForTest(value: number | null = null) {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = null
  loading = null
  limit = value
  emit()
}

export function useSubagentLimit(): { limit: number; loaded: boolean; setLimit: (value: unknown) => void } {
  const value = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  useEffect(() => {
    if (value === null) void loadSubagentLimit()
  }, [value])
  return { limit: value ?? OPENCODE_SUBAGENT_LIMIT_DEFAULT, loaded: value !== null, setLimit: updateSubagentLimit }
}

export type SubagentActivity = {
  /** Sub-agents running right now, all depths. */
  running: number
  /** All sub-agents of the session, all depths. */
  total: number
  /** running ≥ limit: the engine makes the main agent wait before starting another one. */
  atLimit: boolean
  /** Badge number: running ones while anything runs, otherwise the total (0 = no badge). */
  badge: number
  state: 'running' | 'idle' | 'empty'
}

export function describeSubagentActivity(
  tree: { running: number; total: number } | undefined,
  limitValue: number
): SubagentActivity {
  const running = Math.max(0, tree?.running ?? 0)
  const total = Math.max(running, tree?.total ?? 0)
  const state = running > 0 ? 'running' : total > 0 ? 'idle' : 'empty'
  return {
    atLimit: running >= clampSubagentLimit(limitValue),
    badge: running > 0 ? running : total,
    running,
    state,
    total
  }
}

export function formatBadgeCount(value: number): string {
  return value > 99 ? '99+' : String(value)
}
