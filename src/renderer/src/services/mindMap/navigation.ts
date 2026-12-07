/**
 * Getting around from and to the mind maps: the notes route that opens a map at a node (also from
 * the Research Claw window, which brings the main window forward), and opening the conversation a
 * filed question came from (a module panel's session, or a Research Claw topic).
 */
import { loggerService } from '@logger'
import { backgroundTaskCenter } from '@renderer/services/BackgroundTaskCenter'
import NavigationService from '@renderer/services/NavigationService'
import { setResearchClawActiveTopicId } from '@renderer/services/ResearchClawSharedSession'
import type { MindMapQuestionRecord } from '@renderer/types/mindMap'
import { useEffect, useRef } from 'react'

const logger = loggerService.withContext('MindMapNavigation')

/** `/notes?mindmap=<id>[&node=<id>]` */
export function mindMapRoute(mapId: string, nodeId?: string): string {
  const query = new URLSearchParams({ mindmap: mapId })
  if (nodeId) query.set('node', nodeId)
  return `/notes?${query.toString()}`
}

/** Opens a main-window route: directly in the main window, through the main process from other windows. */
export function openMainWindowRoute(route: string): void {
  const navigate = NavigationService.navigate
  if (navigate) {
    navigate(route)
    return
  }
  void window.api?.researchClaw?.navigateMainWindow(route, { focus: true })?.catch?.((error: unknown) => {
    logger.warn('Opening the main window route failed', error as Error)
  })
}

/** True when the app can show the conversation the question was asked in. */
export function canOpenConversation(
  question: Pick<MindMapQuestionRecord, 'source' | 'sessionId' | 'route' | 'moduleKey'>
) {
  if (!question.sessionId) return false
  return question.source === 'claw' || Boolean(question.route && question.moduleKey)
}

/** Opens the conversation of a filed question; false when it cannot. */
export function openConversation(question: MindMapQuestionRecord): boolean {
  if (!canOpenConversation(question)) return false
  if (question.source === 'claw') {
    openResearchClawTopic(question.sessionId!)
    return true
  }
  openMainWindowRoute(question.route!)
  // the module panel picks this up when it mounts (or at once when it is already showing)
  backgroundTaskCenter.requestFocus({
    id: `mindmap:${question.id}`,
    module: question.moduleKey!,
    projectId: question.projectId,
    sessionScopeKey: question.sessionScopeKey,
    sessionId: question.sessionId,
    title: '',
    startedAt: question.createdAt,
    status: 'done'
  })
  return true
}

/** localStorage key the main window writes to ask the Research Claw window for a topic. */
export const CLAW_TOPIC_REQUEST_KEY = 'easyidea:mindmap:open-claw-topic'

/** A request older than this is stale when the Claw window starts. */
const REQUEST_FRESH_MS = 15_000

/** Shows the Research Claw window on `topicId`. */
export function openResearchClawTopic(topicId: string): void {
  // a Claw window that is not running yet opens the stored active topic when it starts
  setResearchClawActiveTopicId(topicId)
  try {
    window.localStorage.setItem(CLAW_TOPIC_REQUEST_KEY, JSON.stringify({ topicId, at: Date.now() }))
  } catch (error) {
    logger.warn('Asking the Research Claw window for a topic failed', error as Error)
  }
  void window.api?.researchClaw?.showDialogWindow()?.catch?.((error: unknown) => {
    logger.warn('Showing the Research Claw window failed', error as Error)
  })
}

/** The topic of a stored request, when it is fresh. */
export function readClawTopicRequest(raw: string | null, now: number): string | null {
  if (!raw) return null
  try {
    const request = JSON.parse(raw) as { topicId?: unknown; at?: unknown }
    if (typeof request.topicId !== 'string' || !request.topicId) return null
    if (typeof request.at !== 'number' || now - request.at > REQUEST_FRESH_MS) return null
    return request.topicId
  } catch {
    return null
  }
}

/**
 * For the Research Claw window: calls `open` with the topic the main window asks for while the
 * window runs. A window that starts opens the stored active topic by itself, so a request waiting
 * at start is only cleared.
 */
export function useClawTopicRequests(open: (topicId: string) => void | Promise<void>): void {
  const latest = useRef(open)
  useEffect(() => {
    latest.current = open
  })
  useEffect(() => {
    window.localStorage.removeItem(CLAW_TOPIC_REQUEST_KEY)
    const onStorage = (event: StorageEvent) => {
      if (event.key !== CLAW_TOPIC_REQUEST_KEY) return
      const topicId = readClawTopicRequest(event.newValue, Date.now())
      if (!topicId) return
      window.localStorage.removeItem(CLAW_TOPIC_REQUEST_KEY)
      void Promise.resolve(latest.current(topicId)).catch((error) =>
        logger.warn('Opening the requested Research Claw topic failed', error as Error)
      )
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
}
