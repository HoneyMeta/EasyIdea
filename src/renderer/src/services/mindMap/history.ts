/**
 * "Build from the last 30 days": collects the questions the user typed in past module panel and
 * Research Claw conversations, records the ones not recorded yet and files them in batches.
 *
 * What is reliable: user messages of module chat sessions (all projects) and Research Claw topics
 * that changed in the period, minus trivial replies, bare slash commands and the app's one-click
 * prompts. What is not: a few automatic messages the app sent as the user (plan hand-offs, edited
 * resends) cannot be told apart from typed ones in the stored history.
 */
import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import i18n from '@renderer/i18n'
import { parseModuleChatSessionTitle } from '@renderer/pages/project/shared/moduleChatSessionIdentity'
import { openCodeConversationBridge } from '@renderer/services/OpenCodeConversationBridge'
import { projectOpenCodeSessionMessages } from '@renderer/services/OpenCodeMessageProjectionService'
import { openCodeSurfaceSessionService } from '@renderer/services/OpenCodeSurfaceSessionService'
import { listResearchClawTopics } from '@renderer/services/ResearchClawSharedSession'
import type { MindMapQuestionRecord, MindMapQuestionSource } from '@renderer/types/mindMap'

import { type BatchProgress, filePendingQuestions } from './filer'
import { capQuestionText, judgeQuestion, questionTextKey } from './questionFilter'
import { moduleChatRoute } from './recorder'
import { newMindMapId } from './store'

const logger = loggerService.withContext('MindMapHistory')

const DAY_MS = 24 * 60 * 60 * 1000

/** Module chat sessions are titled "EasyIdea · module-chat · <project> · <module>::<scope> · …". */
const MODULE_CHAT_TITLE_PREFIX = 'EasyIdea · module-chat · '

/** Project pages a module panel lives on, by moduleType. */
const MODULE_ROUTES: Record<string, string> = {
  idea: 'idea',
  coding: 'coding',
  writing: 'writing',
  report: 'report',
  datahub: 'datahub',
  references: 'references',
  git: 'git',
  journals: 'journals',
  skills: 'skills'
}

export interface CollectedQuestion {
  text: string
  createdAt: number
  source: MindMapQuestionSource
  sessionId: string
  moduleKey?: string
  sessionScopeKey?: string
  projectId?: string
  route?: string
}

interface SessionToRead {
  sessionId: string
  workingDirectory?: string
  source: MindMapQuestionSource
  moduleKey?: string
  sessionScopeKey?: string
  projectId?: string
  route?: string
}

/** "[图片: x]" / "[附件: path]" lines the panel puts before the typed text. */
const ATTACHMENT_LINE = /^\[(?:图片|附件|Image|File|Attachment): [^\]]*\]$/

/** The typed part of a stored user message. */
export function typedPartOf(content: string): string {
  return String(content || '')
    .split(/\r?\n/)
    .filter((line) => !ATTACHMENT_LINE.test(line.trim()))
    .join('\n')
    .trim()
}

/** The route of a module chat session's page; undefined when the scope has no page of its own. */
export function moduleSessionRoute(projectId: string, moduleType: string, scopeKey: string): string | undefined {
  if (scopeKey.startsWith('notes:')) return moduleChatRoute('', scopeKey) || undefined
  if (scopeKey !== 'default') return undefined
  const page = MODULE_ROUTES[moduleType]
  return page ? `/project/${projectId}/${page}` : undefined
}

/** The app's one-click prompts in both UI languages, so sending one is not taken for a question. */
export function cannedPromptsForHistory(modulePrompts: readonly string[]): string[] {
  const keys = [
    'notesPage.quickOrganizePrompt',
    'notesPage.quickExtractPrompt',
    'notesPage.quickReviewPrompt',
    'mindMap.quick.studyPathPrompt',
    'mindMap.quick.summaryPrompt',
    'mindMap.quick.gapsPrompt',
    'openclaw.miniview.quick.weeklyDigestPrompt',
    'openclaw.miniview.quick.askLibraryPrompt',
    'chat.tool_stall.recovery_message',
    ...['recommend', 'design', 'translate', 'bindings', 'search'].map(
      (name) => `projects.skills.quickPhrases.${name}.prompt`
    )
  ]
  const prompts = new Set(modulePrompts)
  for (const language of ['zh-CN', 'en-US']) {
    const t = i18n.getFixedT(language)
    for (const key of keys) {
      const value = t(key)
      if (value && value !== key) prompts.add(value)
    }
  }
  return [...prompts]
}

async function sessionsSince(since: number): Promise<SessionToRead[]> {
  const sessions: SessionToRead[] = []
  const moduleSessions = await openCodeSurfaceSessionService
    .listSessionsWithTitlePrefix(MODULE_CHAT_TITLE_PREFIX, { includeAllDirectories: true }, 500)
    .catch((error) => {
      logger.warn('Listing module chat sessions failed', error as Error)
      return []
    })
  for (const session of moduleSessions) {
    if ((session.updatedAt ?? 0) < since) continue
    const parsed = parseModuleChatSessionTitle(session.title)
    if (!parsed) continue
    sessions.push({
      sessionId: session.id,
      workingDirectory: session.directory,
      source: parsed.scopeKey.startsWith('notes:') ? 'notes' : 'module',
      moduleKey: parsed.moduleType,
      sessionScopeKey: parsed.scopeKey === 'default' ? undefined : parsed.scopeKey,
      projectId: parsed.projectId,
      route: moduleSessionRoute(parsed.projectId, parsed.moduleType, parsed.scopeKey)
    })
  }
  const clawTopics = await listResearchClawTopics().catch((error) => {
    logger.warn('Listing Research Claw topics failed', error as Error)
    return []
  })
  for (const topic of clawTopics) {
    const updated = Date.parse(String(topic.updatedAt || ''))
    if (Number.isFinite(updated) && updated < since) continue
    sessions.push({ sessionId: topic.id, workingDirectory: topic.sessionDirectory, source: 'claw' })
  }
  return sessions
}

/**
 * The typed questions of the last `days` days, oldest first. Sessions are read one by one;
 * `onProgress` reports how many have been read.
 */
export async function collectRecentQuestions(options: {
  days?: number
  modulePrompts?: readonly string[]
  signal?: AbortSignal
  onProgress?: (read: number, total: number) => void
  now?: number
}): Promise<CollectedQuestion[]> {
  const since = (options.now ?? Date.now()) - (options.days ?? 30) * DAY_MS
  const canned = cannedPromptsForHistory(options.modulePrompts ?? [])
  const sessions = await sessionsSince(since)
  const collected: CollectedQuestion[] = []
  options.onProgress?.(0, sessions.length)
  for (const [at, session] of sessions.entries()) {
    if (options.signal?.aborted) break
    try {
      const raw = await openCodeConversationBridge.listMessages({
        sessionId: session.sessionId,
        workingDirectory: session.workingDirectory,
        limit: 300
      })
      for (const message of projectOpenCodeSessionMessages(raw)) {
        if (message.role !== 'user' || message.timestamp < since) continue
        const text = typedPartOf(message.content)
        if (judgeQuestion(text, canned) !== 'record') continue
        collected.push({
          text: capQuestionText(text),
          createdAt: message.timestamp,
          source: session.source,
          sessionId: session.sessionId,
          ...(session.moduleKey ? { moduleKey: session.moduleKey } : {}),
          ...(session.sessionScopeKey ? { sessionScopeKey: session.sessionScopeKey } : {}),
          ...(session.projectId ? { projectId: session.projectId } : {}),
          ...(session.route ? { route: session.route } : {})
        })
      }
    } catch (error) {
      logger.warn('Reading a past conversation failed', { sessionId: session.sessionId, error: String(error) })
    }
    options.onProgress?.(at + 1, sessions.length)
  }
  return collected.sort((left, right) => left.createdAt - right.createdAt)
}

/** The collected questions not recorded yet (same text in the same conversation), each once. */
export async function unrecordedQuestions(collected: readonly CollectedQuestion[]): Promise<CollectedQuestion[]> {
  const sessionIds = [...new Set(collected.map((question) => question.sessionId))]
  // the typed text, not the stored key: a live-recorded key may include attachment lines
  const known = new Set(
    (await db.mind_map_questions.where('sessionId').anyOf(sessionIds).toArray()).map(
      (question) => `${question.sessionId}|${questionTextKey(question.text)}`
    )
  )
  const fresh: CollectedQuestion[] = []
  for (const question of collected) {
    const identity = `${question.sessionId}|${questionTextKey(question.text)}`
    if (known.has(identity)) continue
    known.add(identity)
    fresh.push(question)
  }
  return fresh
}

/** Records the collected questions that are not recorded yet; returns their ids. */
export async function recordCollectedQuestions(collected: readonly CollectedQuestion[]): Promise<string[]> {
  const fresh = await unrecordedQuestions(collected)
  if (fresh.length === 0) return []
  const projects = new Map((await db.projects.toArray()).map((project) => [project.id, project.name]))
  const rows: MindMapQuestionRecord[] = fresh.map((question) => {
    const projectName = question.projectId ? projects.get(question.projectId) : undefined
    return {
      id: newMindMapId(),
      text: question.text,
      textKey: questionTextKey(question.text),
      createdAt: question.createdAt,
      source: question.source,
      status: 'pending',
      sessionId: question.sessionId,
      ...(question.moduleKey ? { moduleKey: question.moduleKey } : {}),
      ...(question.sessionScopeKey ? { sessionScopeKey: question.sessionScopeKey } : {}),
      ...(question.projectId ? { projectId: question.projectId } : {}),
      ...(projectName ? { projectName } : {}),
      ...(question.route ? { route: question.route } : {})
    }
  })
  await db.mind_map_questions.bulkAdd(rows)
  return rows.map((row) => row.id)
}

/** Records and files the collected questions, 20 per model call. */
export async function importCollectedQuestions(
  collected: readonly CollectedQuestion[],
  options: { signal?: AbortSignal; onProgress?: (progress: BatchProgress) => void } = {}
): Promise<BatchProgress> {
  const ids = await recordCollectedQuestions(collected)
  return filePendingQuestions({ ids, kind: 'import', signal: options.signal, onProgress: options.onProgress })
}
