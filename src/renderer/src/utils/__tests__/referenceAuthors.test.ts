import { describe, expect, it } from 'vitest'

import { normalizeAuthorsJson, parseReferenceAuthors } from '../referenceAuthors'

describe('parseReferenceAuthors', () => {
  it('keeps plain string arrays', () => {
    expect(parseReferenceAuthors('["Vitjan Zavrtanik", " Matej Kristan "]')).toEqual([
      'Vitjan Zavrtanik',
      'Matej Kristan'
    ])
  })

  it('reads names from author objects written by AI tools', () => {
    const raw = JSON.stringify([
      { name: 'Jing Yang' },
      { given: 'Shaobo', family: 'Li' },
      { display_name: 'Zheng Wang' }
    ])
    expect(parseReferenceAuthors(raw)).toEqual(['Jing Yang', 'Shaobo Li', 'Zheng Wang'])
  })

  it('accepts arrays and nested author fields directly', () => {
    expect(parseReferenceAuthors([{ author: { name: 'A. Researcher' } }, 'B. Researcher', 42, null])).toEqual([
      'A. Researcher',
      'B. Researcher'
    ])
  })

  it('splits plain text that is not JSON', () => {
    expect(parseReferenceAuthors('Yang J, Li S; Wang Z')).toEqual(['Yang J', 'Li S', 'Wang Z'])
  })

  it('returns an empty list for empty or unusable input', () => {
    expect(parseReferenceAuthors(undefined)).toEqual([])
    expect(parseReferenceAuthors('')).toEqual([])
    expect(parseReferenceAuthors('[]')).toEqual([])
    expect(parseReferenceAuthors('{}')).toEqual([])
  })
})

describe('normalizeAuthorsJson', () => {
  it('stores a JSON array of names', () => {
    expect(normalizeAuthorsJson([{ name: 'Jing Yang' }])).toBe('["Jing Yang"]')
    expect(normalizeAuthorsJson(undefined)).toBe('[]')
  })
})
