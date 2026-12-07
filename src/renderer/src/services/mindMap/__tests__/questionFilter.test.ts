import { describe, expect, it } from 'vitest'

import { capQuestionText, isTrivialQuestion, judgeQuestion, questionTextKey } from '../questionFilter'

describe('which typed messages are questions', () => {
  it('skips trivial replies in Chinese and English, however punctuated', () => {
    for (const reply of ['继续', '好的！', '谢谢~', '嗯嗯', 'OK.', 'Thanks!', 'go on', 'continue…', '👍', '在吗？']) {
      expect(judgeQuestion(reply)).toBe('trivial')
    }
    expect(isTrivialQuestion('ab')).toBe(true)
    expect(isTrivialQuestion('为什么')).toBe(false)
  })

  it('records real questions, short ones included', () => {
    for (const question of ['什么是 p 值', 'Why is my loss NaN?', '帮我润色一下引言第二段', 'what is RAG']) {
      expect(judgeQuestion(question)).toBe('record')
    }
  })

  it('skips empty text, a bare slash command and the panel’s one-click prompts', () => {
    expect(judgeQuestion('   ')).toBe('empty')
    expect(judgeQuestion('/compact')).toBe('slash-command')
    expect(judgeQuestion('/review 这段代码有什么问题')).toBe('record')
    const canned = ['请帮我整理这篇笔记的要点。']
    expect(judgeQuestion(' 请帮我整理这篇笔记的要点。 ', canned)).toBe('canned')
    expect(judgeQuestion('请帮我整理这篇笔记的要点，并列出参考文献', canned)).toBe('record')
  })

  it('caps the stored text and keys texts regardless of spacing', () => {
    expect(capQuestionText('x'.repeat(2500))).toHaveLength(2000)
    expect(questionTextKey('what  is\nRAG ')).toBe(questionTextKey('what is RAG'))
    expect(questionTextKey('what is RAG')).not.toBe(questionTextKey('what is rag'))
  })
})
