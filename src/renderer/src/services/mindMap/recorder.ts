/**
 * Records the questions the user types to the AI (module side panels, the notes AI and the
 * Research Claw window) and files each into the daily mind map right away when auto-filing is on.
 * Recording is fire-and-forget: it never delays or breaks sending, and failures are only logged.
 */
import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import i18n from '@renderer/i18n'
import type { MindMapQuestionRecord, MindMapQuestionSource } from '@renderer/types/mindMap'

import { fileQuestion } from './filer'
import { capQuestionText, judgeQuestion, questionTextKey } from './questionFilter'
import { addQuestion, newMindMapId, readMindMapSettings, updateQuestion } from './store'

const logger = loggerService.withContext('MindMapRecorder')

export interface TypedQuestionInput {
  /** what the user typed */
  text: string
  /** the message as sent (attachment lines and all), when it differs from `text` */
  sentText?: string
  source: MindMapQuestionSource
  moduleKey?: string
  sessionScopeKey?: string
  projectId?: string
  projectName?: string
  sessionId?: string
  route?: string
  /** the quick phrases of the panel: sending one of them unchanged is not a question */
  cannedPrompts?: readonly string[]
}

export interface RecordedQuestion {
  /** Adds the conversation id once a fresh conversation has one. */
  settle: (sessionId?: string) => void
}

const NOTHING_RECORDED: RecordedQuestion = { settle: () => undefined }

/** The same text sent again this soon in the same conversation is a double send, not a new question. */
const DUPLICATE_WINDOW_MS = 10_000
const recentlyRecorded = new Map<string, number>()

function isDoubleSend(key: string, now: number): boolean {
  for (const [entry, at] of recentlyRecorded) if (now - at > DUPLICATE_WINDOW_MS) recentlyRecorded.delete(entry)
  if (recentlyRecorded.has(key)) return true
  recentlyRecorded.set(key, now)
  return false
}

/**
 * The project a question was asked in. The notes page's AI panel always works in some project (the
 * first one when the note has none), so a notes question takes only the project of its own note.
 */
async function questionProjectId(input: TypedQuestionInput): Promise<string | undefined> {
  if (input.source !== 'notes') return input.projectId || undefined
  const noteId = /^notes:note:(.+)$/.exec(input.sessionScopeKey || '')?.[1]
  return noteId ? (await db.reading_notes.get(noteId))?.projectId || undefined : undefined
}

/** Records a typed question unless it is trivial, canned or a slash command, or recording is paused. */
export function recordTypedQuestion(input: TypedQuestionInput): RecordedQuestion {
  try {
    if (judgeQuestion(input.text, input.cannedPrompts) !== 'record') return NOTHING_RECORDED
    const id = newMindMapId()
    const text = capQuestionText(input.text)
    const textKey = questionTextKey(input.sentText?.trim() || input.text)
    const now = Date.now()
    if (isDoubleSend(`${input.sessionId || input.sessionScopeKey || input.source}|${textKey}`, now))
      return NOTHING_RECORDED

    const written = (async () => {
      const settings = await readMindMapSettings()
      if (!settings.recordQuestions) return false
      const projectId = await questionProjectId(input)
      const projectName =
        input.projectName || (projectId ? (await db.projects.get(projectId))?.name : undefined) || undefined
      const record: MindMapQuestionRecord = {
        id,
        text,
        textKey,
        createdAt: now,
        source: input.source,
        status: 'pending',
        ...(input.moduleKey ? { moduleKey: input.moduleKey } : {}),
        ...(input.sessionScopeKey ? { sessionScopeKey: input.sessionScopeKey } : {}),
        ...(projectId ? { projectId } : {}),
        ...(projectName ? { projectName } : {}),
        ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        ...(input.route ? { route: input.route } : {})
      }
      await addQuestion(record)
      if (settings.autoPlace) void fileQuestion(id)
      return true
    })().catch((error) => {
      logger.warn('Recording a question failed', error as Error)
      return false
    })

    return {
      settle: (sessionId) => {
        const value = sessionId?.trim()
        if (!value || value === input.sessionId) return
        void written
          .then((recorded) => (recorded ? updateQuestion(id, { sessionId: value }) : undefined))
          .catch((error) => logger.warn('Saving the conversation of a question failed', error as Error))
      }
    }
  } catch (error) {
    logger.warn('Recording a question failed', error as Error)
    return NOTHING_RECORDED
  }
}

/** The main-window route that shows a module chat conversation again. */
export function moduleChatRoute(hashRoute: string, sessionScopeKey?: string): string {
  const scope = String(sessionScopeKey || '')
  if (scope.startsWith('notes:note:')) return `/notes?note=${encodeURIComponent(scope.slice('notes:note:'.length))}`
  if (scope.startsWith('notes:mindmap:'))
    return `/notes?mindmap=${encodeURIComponent(scope.slice('notes:mindmap:'.length))}`
  if (scope.startsWith('notes:')) return '/notes'
  return hashRoute
}

/** Records a question typed in a module's AI panel (the notes page uses the same panel). */
export function recordModuleChatQuestion(input: {
  text: string
  sentText?: string
  moduleType: string
  projectId?: string
  sessionScopeKey?: string
  sessionId?: string
  cannedPrompts?: readonly string[]
}): RecordedQuestion {
  const isNotes = String(input.sessionScopeKey || '').startsWith('notes:')
  const hashRoute = typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '') : ''
  return recordTypedQuestion({
    text: input.text,
    sentText: input.sentText,
    source: isNotes ? 'notes' : 'module',
    moduleKey: input.moduleType,
    sessionScopeKey: input.sessionScopeKey,
    projectId: input.projectId,
    sessionId: input.sessionId || undefined,
    route: moduleChatRoute(hashRoute, input.sessionScopeKey),
    cannedPrompts: input.cannedPrompts
  })
}

/** The one-click prompts of the Research Claw window. */
const clawCannedPrompts = () => [
  i18n.t('openclaw.miniview.quick.weeklyDigestPrompt'),
  i18n.t('openclaw.miniview.quick.askLibraryPrompt')
]

/** Records a question typed in the Research Claw window; `topicId` is the conversation. */
export function recordResearchClawQuestion(input: {
  text: string
  topicId?: string
  projectId?: string | null
  projectName?: string | null
}): RecordedQuestion {
  return recordTypedQuestion({
    text: input.text,
    source: 'claw',
    sessionId: input.topicId || undefined,
    projectId: input.projectId || undefined,
    projectName: input.projectName || undefined,
    cannedPrompts: clawCannedPrompts()
  })
}
