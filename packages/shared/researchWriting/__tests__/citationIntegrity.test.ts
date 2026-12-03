import { describe, expect, it } from 'vitest'

import { checkLatexProjectCitations, mergeGengFindings, toGengFindings } from '../citationIntegrity'
import {
  extractCitations,
  joinRelative,
  loadLatexProject,
  parseBibitems,
  parseBibtex,
  stripLatexComments
} from '../latexSource'

const BIB = `
@comment{ignored}
@string{tpami = "IEEE TPAMI"}
@article{smith2020,
  author = {Smith, John and Doe, Jane},
  title = {{Deep} Learning for Things},
  journal = tpami,
  year = 2020,
  doi = {10.1000/xyz}
}
@inproceedings{lee2021,
  author = "Lee, A.",
  title = "Deep learning for things",
  booktitle = {CVPR},
  year = {2021}
}
@article{unused2019, title = {Unused Paper Title Here}, author = {X}, journal = {J}, year = {2019}, doi = {10.1/a}}
@misc{smith2020, title = {Duplicate key}}
`

describe('latexSource', () => {
  it('strips comments but keeps escaped percent signs', () => {
    expect(stripLatexComments('a 50\\% b % comment\n% whole\nc')).toBe('a 50\\% b \n\nc')
  })

  it('parses bibtex entries, skipping @comment/@string', () => {
    const entries = parseBibtex(BIB, 'refs.bib')
    expect(entries.map((entry) => entry.key)).toEqual(['smith2020', 'lee2021', 'unused2019', 'smith2020'])
    expect(entries[0].fields.title).toBe('{Deep} Learning for Things')
    expect(entries[0].fields.year).toBe('2020')
    expect(entries[0].fields.journal).toBe('tpami')
    expect(entries[1].fields.author).toBe('Lee, A.')
  })

  it('extracts keys from cite variants and ignores commented cites', () => {
    const cites = extractCitations([
      {
        path: 'main.tex',
        content: 'See \\cite{a,b} and \\citep[p.~3]{c}.\n% \\cite{hidden}\n\\parencite[see][12]{d} \\nocite{*}'
      }
    ])
    expect(cites.map((item) => item.key)).toEqual(['a', 'b', 'c', 'd', '*'])
    expect(cites[3].line).toBe(3)
  })

  it('parses thebibliography items', () => {
    const items = parseBibitems({
      path: 'main.tex',
      content:
        '\\begin{thebibliography}{9}\n\\bibitem{k1} A. Author. Title one. 2020.\n\\bibitem[B]{k2} B. Title two.\n\\end{thebibliography}'
    })
    expect(items.map((item) => item.key)).toEqual(['k1', 'k2'])
    expect(items[0].fields.raw).toBe('A. Author. Title one. 2020.')
  })

  it('resolves relative paths', () => {
    expect(joinRelative('C:/p/paper', 'chapters/../sec/a.tex')).toBe('C:/p/paper/sec/a.tex')
    expect(joinRelative('C:/p/paper', './refs.bib')).toBe('C:/p/paper/refs.bib')
  })

  it('loads a project with inputs and bibliography, recording missing files', async () => {
    const files: Record<string, string> = {
      'C:/p/main.tex': '\\input{sec/intro}\n\\include{sec/missing}\n\\bibliography{refs}',
      'C:/p/sec/intro.tex': 'Intro \\cite{smith2020}'
    }
    const source = await loadLatexProject('C:\\p\\main.tex', async (path) => {
      if (path in files) return files[path]
      throw new Error('ENOENT')
    })
    expect(source.files.map((file) => file.path)).toEqual(['C:/p/main.tex', 'C:/p/sec/intro.tex'])
    expect(source.missingFiles).toEqual(['C:/p/sec/missing.tex', 'C:/p/refs.bib'])
  })
})

describe('citationIntegrity', () => {
  const source = {
    mainPath: 'main.tex',
    files: [{ path: 'main.tex', content: 'A \\cite{smith2020}. B \\citet{lee2021,ghost}. C \\cite{ghost}.' }],
    bibFiles: [{ path: 'refs.bib', content: BIB }],
    missingFiles: []
  }

  it('reports undefined, unused, duplicate key/title and missing doi', () => {
    const report = checkLatexProjectCitations(source)
    expect(report.undefinedKeys).toEqual(['ghost'])
    expect(report.unusedKeys).toEqual(['unused2019'])
    const types = report.issues.map((issue) => issue.type)
    expect(types).toContain('duplicate_bib_key')
    expect(types).toContain('duplicate_bib_title')
    expect(report.issues.find((issue) => issue.type === 'missing_doi')?.stat).toEqual({ key: 'lee2021' })
    const undefinedIssue = report.issues.find((issue) => issue.type === 'undefined_citation')
    expect(undefinedIssue?.severity).toBe('high')
    expect(undefinedIssue?.stat).toEqual({ key: 'ghost', occurrences: 2 })
    expect(report.verifyRecords.map((record) => record.key)).toEqual(['smith2020', 'lee2021'])
    expect(report.verifyRecords[0].doi).toBe('10.1000/xyz')
  })

  it('treats \\nocite{*} as citing everything', () => {
    const report = checkLatexProjectCitations({
      ...source,
      files: [{ path: 'main.tex', content: '\\nocite{*} \\cite{smith2020}' }]
    })
    expect(report.unusedKeys).toEqual([])
    expect(report.usesNociteAll).toBe(true)
  })

  it('merges findings into a geng findings.json without duplicating on rerun', () => {
    const existing = {
      kind: 'data',
      findings: [{ id: 'data-0001', severity: 'high', type: 'x', location: '', explanation: '', stat: {} }],
      severityCounts: { high: 1 }
    }
    const findings = toGengFindings(checkLatexProjectCitations(source).issues, 'cite')
    const once = mergeGengFindings(existing, findings, 'cite')
    const twice = mergeGengFindings(once, findings, 'cite')
    expect(twice.findings).toHaveLength(1 + findings.length)
    expect(twice.findings[1].id).toBe('cite-0001')
    expect(twice.kind).toBe('data')
    expect(twice.severityCounts.high).toBe(2)
  })
})
