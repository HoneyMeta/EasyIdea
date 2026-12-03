import { describe, expect, it } from 'vitest'

import { applyHunks, diffText } from '../diff'

describe('diffText', () => {
  const cases: Array<[string, string]> = [
    ['The quick brown fox', 'The quick red fox'],
    ['hello world', 'hello brave new world'],
    ['abc def ghi', 'def'],
    ['', 'new text'],
    ['old text', ''],
    ['我们提出了一种新方法。', '我们提出了一种改进的新方法，效果更好。'],
    ['see [12] for details', 'see [12] for more details'],
    ['a b c d e f g', 'g f e d c b a']
  ]
  it.each(cases)('round-trips %s -> %s', (oldText, newText) => {
    const hunks = diffText(oldText, newText)
    expect(applyHunks(oldText, hunks)).toBe(newText)
  })

  it('produces word-level minimal hunks', () => {
    expect(diffText('The quick brown fox', 'The quick red fox')).toEqual([{ start: 10, end: 15, text: 'red' }])
  })

  it('keeps atomic ranges aligned as one token', () => {
    const oldText = 'value x+y=1 here'
    const hunks = diffText(oldText, 'value x+y=1 there', [{ start: 6, end: 11 }])
    expect(hunks.every((h) => h.end <= 6 || h.start >= 11)).toBe(true)
    expect(applyHunks(oldText, hunks)).toBe('value x+y=1 there')
  })

  it('handles long random edits', () => {
    const words = Array.from({ length: 800 }, (_, i) => `w${i % 37}`)
    const oldText = words.join(' ')
    const newWords = words.filter((_, i) => i % 7 !== 0).map((w, i) => (i % 11 === 0 ? `${w}x` : w))
    const newText = newWords.join(' ')
    expect(applyHunks(oldText, diffText(oldText, newText))).toBe(newText)
  })
})
