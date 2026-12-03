import { describe, expect, it } from 'vitest'

import { checkLatexProjectCitations } from '../citationIntegrity'
import { buildCiteKey, buildLibraryBibtex, parseLibraryAuthors } from '../libraryBibtex'

describe('libraryBibtex', () => {
  it('parses author lists in the shapes the reference library stores', () => {
    expect(parseLibraryAuthors({ id: '1', authorsJson: '["Ada Lovelace","Alan Turing"]' })).toEqual([
      'Ada Lovelace',
      'Alan Turing'
    ])
    expect(
      parseLibraryAuthors({ id: '2', authorsJson: '[{"name":"Grace Hopper"},{"family":"Knuth","given":"D."}]' })
    ).toEqual(['Grace Hopper', 'Knuth, D.'])
    expect(parseLibraryAuthors({ id: '3', authorsJson: 'Smith, J.; Doe, A.' })).toEqual(['Smith, J.', 'Doe, A.'])
  })

  it('builds readable keys and falls back for non-latin names', () => {
    expect(buildCiteKey({ id: 'x', authorsJson: '["Kaiming He"]', year: 2016, title: 'Deep Residual Learning' })).toBe(
      'he2016deep'
    )
    expect(buildCiteKey({ id: 'abc-123', authorsJson: '["张三"]', year: '2020', title: '基于深度学习的检测' })).toBe(
      'ref2020'
    )
    expect(buildCiteKey({ id: 'abc-123', title: '' })).toBe('refabc123')
  })

  it('reuses existing bibtex, de-duplicates keys and generates missing entries', () => {
    const entries = buildLibraryBibtex([
      { id: 'a', bibtex: '@article{he2016deep,\n title={Deep Residual Learning},\n year={2016}\n}' },
      {
        id: 'b',
        authorsJson: '["Kaiming He"]',
        year: 2016,
        title: 'Deep residual networks',
        venue: 'CVPR',
        doi: '10.1/x'
      },
      { id: 'c', authorsJson: '["Kaiming He"]', year: 2016, title: 'Deep {Nets}' }
    ])
    expect(entries.map((entry) => entry.key)).toEqual(['he2016deep', 'he2016deepa', 'he2016deepb'])
    expect(entries[0].source).toBe('bibtex')
    expect(entries[1].text).toContain('@article{he2016deepa,')
    expect(entries[1].text).toContain('doi = {10.1/x}')
    expect(entries[2].text).toContain('@misc{he2016deepb,')
    expect(entries[2].text).toContain('title = {{Deep Nets}}')

    // 生成的 .bib 能被引用检查正确解析
    const report = checkLatexProjectCitations({
      mainPath: 'review.tex',
      files: [{ path: 'review.tex', content: '\\cite{he2016deep,he2016deepb,made2020up}' }],
      bibFiles: [{ path: 'review.bib', content: entries.map((entry) => entry.text).join('\n\n') }],
      missingFiles: []
    })
    expect(report.undefinedKeys).toEqual(['made2020up'])
    expect(report.unusedKeys).toEqual(['he2016deepa'])
  })
})
