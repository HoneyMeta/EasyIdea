/**
 * The one-line notice under an AI answer ("filed in the daily mind map …"): which answer belongs to
 * which typed question, and which recorded question a chat message is. The lookup uses the text key
 * and the conversation id, so it works again after the panel reloads. Everything here is pure.
 */
import type { MindMapQuestionRecord } from '@renderer/types/mindMap'

import { questionTextKey } from './questionFilter'

export interface ChatMessageLike {
  id: string
  role: string
  content?: string
  timestamp?: number
  sessionId?: string
}

/** A user message and the last answer before the next user message. */
export interface QuestionTurn {
  question: ChatMessageLike
  answerId: string
}

/** The turns of a conversation; a turn whose answer is still being written is left out when `busy`. */
export function questionTurns(messages: readonly ChatMessageLike[], busy = false): QuestionTurn[] {
  const turns: QuestionTurn[] = []
  let question: ChatMessageLike | null = null
  let answerId = ''
  const close = () => {
    if (question && answerId) turns.push({ question, answerId })
  }
  for (const message of messages) {
    if (message.role === 'user') {
      close()
      question = message
      answerId = ''
    } else if (message.role === 'assistant' && question) {
      answerId = message.id
    }
  }
  if (!busy) close()
  return turns
}

/** A recorded question may be matched to a chat message this far apart in time (queued sends wait). */
export const NOTICE_TIME_WINDOW_MS = 30 * 60 * 1000

/**
 * The recorded question a chat message is: same text key, then the same conversation, else the one
 * closest in time within NOTICE_TIME_WINDOW_MS.
 */
export function matchQuestion(
  message: ChatMessageLike,
  candidates: readonly MindMapQuestionRecord[],
  conversationId?: string
): MindMapQuestionRecord | null {
  const key = questionTextKey(message.content || '')
  const sameText = candidates.filter((candidate) => candidate.textKey === key)
  if (sameText.length === 0) return null
  const sessionId = conversationId || message.sessionId
  const when = message.timestamp ?? 0
  const sameSession = sessionId ? sameText.filter((candidate) => candidate.sessionId === sessionId) : []
  // a fresh conversation shows a placeholder id until its first turn is saved, so fall back to time
  const pool = sameSession.length > 0 ? sameSession : sameText
  let best: MindMapQuestionRecord | null = null
  let bestGap = Number.POSITIVE_INFINITY
  for (const candidate of pool) {
    const gap = when ? Math.abs(candidate.createdAt - when) : 0
    if (sameSession.length === 0 && when && gap > NOTICE_TIME_WINDOW_MS) continue
    if (gap < bestGap) {
      best = candidate
      bestGap = gap
    }
  }
  return best
}

export interface FiledNotice {
  questionId: string
  mapId: string
  nodeId: string
  /** the parent topic and the leaf title */
  path: string[]
}

/** The text keys to look up for a list of turns. */
export const turnKeys = (turns: readonly QuestionTurn[]) => [
  ...new Set(turns.map((turn) => questionTextKey(turn.question.content || '')))
]
