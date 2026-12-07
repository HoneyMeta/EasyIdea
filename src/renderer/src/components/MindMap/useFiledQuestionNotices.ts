/**
 * For a chat's message list: which AI answers get the "filed in the daily mind map" line, and
 * where it points. One live query covers the whole list, so a reload of the panel finds the notices
 * again and a question filed while the answer was still streaming shows up when it is done.
 */
import { db } from '@renderer/databases'
import {
  type ChatMessageLike,
  type FiledNotice,
  matchQuestion,
  questionTurns,
  turnKeys
} from '@renderer/services/mindMap/notices'
import type { MindMapNodeRecord, MindMapQuestionRecord } from '@renderer/types/mindMap'
import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo } from 'react'

interface FiledQuestion {
  question: MindMapQuestionRecord
  node: MindMapNodeRecord
  parent?: MindMapNodeRecord
}

const NONE: ReadonlyMap<string, FiledNotice> = new Map()

async function loadFiled(keys: string[]): Promise<FiledQuestion[]> {
  if (keys.length === 0) return []
  const questions = (await db.mind_map_questions.where('textKey').anyOf(keys).toArray()).filter(
    (question) => question.status === 'placed' && question.nodeId
  )
  if (questions.length === 0) return []
  const nodes = await db.mind_map_nodes.bulkGet(questions.map((question) => question.nodeId!))
  const parentIds = [...new Set(nodes.map((node) => node?.parentId).filter((id): id is string => !!id))]
  const parents = new Map(
    (await db.mind_map_nodes.bulkGet(parentIds))
      .filter((node): node is MindMapNodeRecord => !!node)
      .map((node) => [node.id, node])
  )
  return questions.flatMap((question, at) => {
    const node = nodes[at]
    return node ? [{ question, node, parent: parents.get(node.parentId) }] : []
  })
}

/**
 * Answer message id → notice. `busy` leaves out the turn still being answered; `conversationId`
 * overrides the messages' own session ids (the Research Claw window knows only its topic id).
 */
export function useFiledQuestionNotices(
  messages: readonly ChatMessageLike[],
  options: { busy?: boolean; conversationId?: string } = {}
): ReadonlyMap<string, FiledNotice> {
  const turns = useMemo(() => questionTurns(messages, options.busy), [messages, options.busy])
  const keys = useMemo(() => turnKeys(turns), [turns])
  const signature = keys.join('|')
  // the key list is compared by its joined text, so a new array with the same keys runs no new query
  const filed = useLiveQuery(() => loadFiled(keys), [signature])
  return useMemo(() => {
    if (!Array.isArray(filed) || filed.length === 0) return NONE
    const byQuestion = new Map(filed.map((entry) => [entry.question.id, entry]))
    const candidates = filed.map((entry) => entry.question)
    const notices = new Map<string, FiledNotice>()
    for (const turn of turns) {
      const question = matchQuestion(turn.question, candidates, options.conversationId)
      const entry = question ? byQuestion.get(question.id) : undefined
      if (!entry) continue
      notices.set(turn.answerId, {
        questionId: entry.question.id,
        mapId: entry.node.mapId,
        nodeId: entry.node.id,
        path: [entry.parent?.title, entry.node.title].filter((title): title is string => !!title)
      })
    }
    return notices
  }, [filed, options.conversationId, turns])
}
