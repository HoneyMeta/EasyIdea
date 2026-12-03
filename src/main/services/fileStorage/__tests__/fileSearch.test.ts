import { describe, expect, it, vi } from 'vitest'

vi.mock('@main/utils/ripgrep', () => ({ getRipgrepPath: () => null }))

import { chunkScore, fuzzyGlob, fuzzyScore, isChunkMatch, isSubsequence } from '../fileSearch'

describe('isSubsequence', () => {
  it('matches characters in order, ignoring case', () => {
    expect(isSubsequence('packages/update/src/node/updateController.ts', 'updater')).toBe(true)
    expect(isSubsequence('README.md', 'rdm')).toBe(true)
    expect(isSubsequence('README.md', 'mdr')).toBe(false)
  })
})

describe('fuzzyScore', () => {
  const rank = (query: string, files: string[]) =>
    [...files].sort((a, b) => fuzzyScore(b, query) - fuzzyScore(a, query))

  it('puts a file whose name starts with the query first', () => {
    expect(rank('main', ['src/domain/notes.ts', 'docs/remain.md', 'src/main.ts'])[0]).toBe('src/main.ts')
  })

  it('prefers a name that contains the query over a scattered match', () => {
    expect(rank('updater', ['src/u/p/d/a/t/e/r.ts', 'lib/RCUpdater.js'])[0]).toBe('lib/RCUpdater.js')
  })

  it('prefers the shorter of two otherwise equal paths', () => {
    expect(fuzzyScore('a/report.md', 'report')).toBeGreaterThan(fuzzyScore('a/very/deep/folder/report.md', 'report'))
  })

  it('adds the documented bonuses', () => {
    // segment "notes.md" matches (60) + name starts with query (100) + run of 5 (75) + word start (20)
    const expected = 60 + 100 + 5 * 15 + 20 - Math.log('notes.md'.length + 1) * 4
    expect(fuzzyScore('notes.md', 'notes')).toBeCloseTo(expected)
  })
})

describe('chunk matching', () => {
  it('covers the query with pieces found in order', () => {
    expect(isChunkMatch('src/updater/controller.ts', 'updatercontroller')).toBe(true)
    expect(isChunkMatch('src/updateController.ts', 'controllerupdate')).toBe(false)
  })

  it('scores one tight piece above several loose ones', () => {
    expect(chunkScore('src/updater.ts', 'updater')).toBeGreaterThan(chunkScore('src/update/r.ts', 'updater'))
    expect(chunkScore('src/x.ts', 'zzz')).toBe(-Infinity)
  })
})

describe('fuzzyGlob', () => {
  it('spreads the query between wildcards', () => {
    expect(fuzzyGlob('abc')).toBe('*a*b*c*')
    // Escapes are spread too, so such a query never matches the glob and falls back to chunk matching.
    expect(fuzzyGlob('a.b')).toBe('*a*\\*.*b*')
  })
})
