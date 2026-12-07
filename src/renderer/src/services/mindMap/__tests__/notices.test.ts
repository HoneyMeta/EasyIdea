import type { MindMapQuestionRecord } from '@renderer/types/mindMap'
import { describe, expect, it } from 'vitest'

import { matchQuestion, NOTICE_TIME_WINDOW_MS, questionTurns, turnKeys } from '../notices'
import { questionTextKey } from '../questionFilter'

const question = (id: string, text: string, extra: Partial<MindMapQuestionRecord> = {}): MindMapQuestionRecord => ({
  id,
  text,
  textKey: questionTextKey(text),
  createdAt: 1000,
  source: 'module',
  status: 'placed',
  ...extra
})

describe('question turns', () => {
  const messages = [
    { id: 'u1', role: 'user', content: 'first' },
    { id: 'a1', role: 'assistant', content: 'thinking' },
    { id: 'a2', role: 'assistant', content: 'answer' },
    { id: 'u2', role: 'user', content: 'second' },
    { id: 'u3', role: 'user', content: 'third' },
    { id: 'a3', role: 'assistant', content: 'streaming' }
  ]

  it('pairs each user message with the last answer before the next one', () => {
    expect(questionTurns(messages).map((turn) => [turn.question.id, turn.answerId])).toEqual([
      ['u1', 'a2'],
      ['u3', 'a3']
    ])
  })

  it('leaves out the answer still being written', () => {
    expect(questionTurns(messages, true).map((turn) => turn.answerId)).toEqual(['a2'])
    expect(turnKeys(questionTurns(messages))).toEqual([questionTextKey('first'), questionTextKey('third')])
  })
})

describe('matching a chat message to a recorded question', () => {
  const message = { id: 'u1', role: 'user', content: 'What is RAG?', timestamp: 5000 }

  it('needs the same text', () => {
    expect(matchQuestion(message, [question('x', 'What is LoRA?')])).toBeNull()
  })

  it('prefers the same conversation, then the closest time within the window', () => {
    const candidates = [
      question('other-session', 'What is RAG?', { sessionId: 's2', createdAt: 5000 }),
      question('same-session', 'What is RAG?', { sessionId: 's1', createdAt: 1000 })
    ]
    expect(matchQuestion(message, candidates, 's1')?.id).toBe('same-session')
    expect(matchQuestion(message, candidates, 's-new')?.id).toBe('other-session')
  })

  it('ignores same-text questions from other conversations asked too long ago', () => {
    const old = question('old', 'What is RAG?', { sessionId: 's2', createdAt: 5000 - NOTICE_TIME_WINDOW_MS - 1 })
    expect(matchQuestion(message, [old], 's1')).toBeNull()
    expect(matchQuestion(message, [{ ...old, sessionId: 's1' }], 's1')?.id).toBe('old')
  })
})
