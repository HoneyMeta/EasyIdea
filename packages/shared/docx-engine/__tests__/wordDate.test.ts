/**
 * w:date follows Word / WPS: local wall-clock time with a `Z` suffix (they display the digits as is),
 * while w16cex:dateUtc stays real UTC. Run under a fixed UTC+8 zone.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { addComment } from '../comments'
import { revisionDate, wordDate, wordDateToUtc } from '../inline'
import { replaceParagraphText } from '../text'
import { openSpec, p, r, SECT } from './helpers'

const INSTANT = Date.UTC(2026, 10, 23, 11, 12, 46) // 19:12:46 in Shanghai

let previousTz: string | undefined
beforeAll(() => {
  previousTz = process.env.TZ
  process.env.TZ = 'Asia/Shanghai'
})
afterAll(() => {
  if (previousTz === undefined) delete process.env.TZ
  else process.env.TZ = previousTz
})
afterEach(() => {
  vi.useRealTimers()
})

describe('Word-style dates', () => {
  it('formats local wall-clock time with Z and converts back to real UTC', () => {
    expect(new Date(INSTANT).getTimezoneOffset()).toBe(-480)
    expect(wordDate(new Date(INSTANT))).toBe('2026-11-23T19:12:46Z')
    expect(wordDateToUtc('2026-11-23T19:12:46Z')).toBe('2026-11-23T11:12:46Z')
    expect(revisionDate({ author: 'A', date: '2025-01-02T03:04:05Z' })).toBe('2025-01-02T03:04:05Z')
  })

  it('writes local time into comments and tracked changes by default', () => {
    vi.useFakeTimers()
    vi.setSystemTime(INSTANT)
    const doc = openSpec(p(r('The quick brown fox jumps.'), 'AAAA0001') + SECT)
    addComment(doc, { anchor: { paragraph: 'AAAA0001', start: 4, end: 9 }, text: '注', author: '审阅' })
    replaceParagraphText(doc, 'AAAA0001', 'The quick red fox jumps.', { tracked: { author: '审阅' } })
    const comments = doc.pkg.getText('word/comments.xml')
    expect(comments).toContain('w:date="2026-11-23T19:12:46Z"')
    const body = doc.pkg.getText(doc.mainPart)
    expect(body).toMatch(/<w:(ins|del) [^>]*w:date="2026-11-23T19:12:46Z"/)
    expect(body).not.toContain('T11:12:46Z')
    if (doc.pkg.hasPart('word/commentsExtensible.xml')) {
      expect(doc.pkg.getText('word/commentsExtensible.xml')).toContain('w16cex:dateUtc="2026-11-23T11:12:46Z"')
    }
  })
})
