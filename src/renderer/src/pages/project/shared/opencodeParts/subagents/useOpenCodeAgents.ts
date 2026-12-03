import { loggerService } from '@logger'
import type { OpenCodeAgentInfo } from '@shared/openCodeAgents'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'

import type { SubagentAgentNames } from './subagentModel'

const logger = loggerService.withContext('useOpenCodeAgents')

let agents: OpenCodeAgentInfo[] | null = null
let pending: Promise<void> | null = null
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
  return agents
}

export function loadOpenCodeAgents(force = false): Promise<void> {
  if (pending) return pending
  if (agents && !force) return Promise.resolve()
  if (!window.api?.openCodeAgents?.list) {
    if (!agents) {
      agents = []
      emit()
    }
    return Promise.resolve()
  }

  pending = window.api.openCodeAgents
    .list()
    .then((list) => {
      agents = Array.isArray(list) ? list : []
      emit()
    })
    .catch((error) => {
      logger.warn('Failed to load sub-agent list', error as Error)
      agents = agents ?? []
      emit()
    })
    .finally(() => {
      pending = null
    })
  return pending
}

/** Call after creating, editing or deleting an agent so cards and panels pick up the new names. */
export function invalidateOpenCodeAgents() {
  void loadOpenCodeAgents(true)
}

/** Test helper. */
export function setOpenCodeAgentsForTest(list: OpenCodeAgentInfo[] | null) {
  agents = list
  pending = null
  emit()
}

export function useOpenCodeAgents(): OpenCodeAgentInfo[] {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  useEffect(() => {
    if (!snapshot) void loadOpenCodeAgents()
  }, [snapshot])
  return snapshot ?? []
}

/** Agent id → display name in the UI language, including OpenCode's own agents. */
export function useOpenCodeAgentNames(): SubagentAgentNames {
  const { t, i18n } = useTranslation()
  const list = useOpenCodeAgents()
  const english = (i18n.resolvedLanguage || i18n.language || '').toLowerCase().startsWith('en')

  return useMemo(() => {
    const names: Record<string, string> = {
      build: t('subagents.agentNames.build'),
      'code-reviewer': t('subagents.agentNames.codeReviewer'),
      explore: t('subagents.agentNames.explore'),
      general: t('subagents.agentNames.general'),
      plan: t('subagents.agentNames.plan')
    }
    for (const agent of list) {
      names[agent.id] = (english && agent.nameEn) || agent.name || agent.id
    }
    return names
  }, [english, list, t])
}

export function useOpenCodeAgentColors(): Readonly<Record<string, string>> {
  const list = useOpenCodeAgents()
  return useMemo(() => {
    const colors: Record<string, string> = {}
    for (const agent of list) {
      if (agent.color) colors[agent.id] = agent.color
    }
    return colors
  }, [list])
}
