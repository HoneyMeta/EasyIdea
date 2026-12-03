import { describe, expect, it } from 'vitest'

import { diffStats, parseUnifiedDiff } from './OpenCodeDiffView'

describe('parseUnifiedDiff', () => {
  const sample = [
    '--- a.ts',
    '+++ a.ts',
    '@@ -1,4 +1,5 @@',
    ' const x = 1',
    '-const y = 2',
    '+const y = 3',
    '+const z = 4',
    ' const done = true'
  ].join('\n')

  it('counts additions and deletions', () => {
    expect(diffStats(sample)).toEqual({ additions: 2, deletions: 1 })
  })

  it('tracks old/new line numbers and classifies lines', () => {
    const { lines } = parseUnifiedDiff(sample)
    const add = lines.find((line) => line.type === 'add' && line.text === 'const z = 4')
    const del = lines.find((line) => line.type === 'del')
    const ctx = lines.find((line) => line.type === 'context' && line.text === 'const done = true')
    expect(add?.newNo).toBe(3)
    expect(del?.oldNo).toBe(2)
    expect(ctx).toMatchObject({ oldNo: 3, newNo: 4 })
    // File headers are meta, never counted as changes.
    expect(lines.filter((line) => line.type === 'meta')).toHaveLength(2)
  })

  it('does not treat literal +/- inside context as changes', () => {
    const diff = ['@@ -1,1 +1,1 @@', ' a + b - c'].join('\n')
    expect(diffStats(diff)).toEqual({ additions: 0, deletions: 0 })
  })
})
