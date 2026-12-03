/**
 * Behavioural tests for the native action layer, ported from the contract of the old offline
 * engine (DesktopEditorsBridgeService tests / SPEC §9) — including regressions for the old
 * engine's known bugs (SPEC App-B §7) that must not come back.
 */
import { describe, expect, it } from 'vitest'

import { executeDocxAction } from '../actions'
import { addComment, listComments } from '../comments'
import type { DocxDocument } from '../document'
import { computeLayout } from '../layout'
import { listRevisions } from '../revisions'
import { getHeaderFooter, listSections } from '../sections'
import { validateDocx } from '../validate'
import { mainXml, openSpec, p, r, reopen, SECT } from './helpers'

const HDR = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/header'
const HDR_CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml'

function text(doc: DocxDocument, index: number): string {
  const entry = doc.resolveParagraph({ index })
  return computeLayout(entry.el, entry.fieldsIn).text
}

function valid(doc: DocxDocument): void {
  expect(validateDocx(reopen(doc)).filter((issue) => issue.level === 'error')).toEqual([])
}

describe('executeDocxAction: structure and plain text', () => {
  it('pages paragraphs with locators', () => {
    const doc = openSpec(p(r('one'), 'AAAA0001') + p(r('two'), 'AAAA0002') + p(r('three'), 'AAAA0003') + SECT)
    const res = executeDocxAction(doc, 'docx.offline.getStructure', { paragraphOffset: 1, paragraphLimit: 1 })
    expect(res.status).toBe('success')
    const data = res.data as { paragraphs: Array<{ text: string; locator: { paraId: string } }>; hasMore: boolean }
    expect(data.paragraphs.map((para) => para.text)).toEqual(['two'])
    expect(data.paragraphs[0].locator.paraId).toBe('AAAA0002')
    expect(data.hasMore).toBe(true)
    expect((executeDocxAction(doc, 'docx.text.getPlainText').data as { text: string }).text).toBe('one\ntwo\nthree')
  })

  it('reports live-only actions as unsupported', () => {
    const doc = openSpec(p(r('x')) + SECT)
    expect(executeDocxAction(doc, 'word.viewport.get').status).toBe('unsupported')
  })
})

describe('replaceByLocator / replaceManyByLocator', () => {
  const body =
    p(
      `${r('Prior work ')}<w:bookmarkStart w:id="1" w:name="_Ref1"/>${r('used CNNs')}<w:bookmarkEnd w:id="1"/>${r(' for ')}<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="2"/></w:r>${r('sonar [12].')}`,
      'BBBB0001'
    ) + SECT

  it('replaces exactly and keeps bookmarks / footnote references between runs', () => {
    const doc = openSpec(body)
    const res = executeDocxAction(doc, 'docx.offline.text.replaceByLocator', {
      locator: { paraId: 'BBBB0001' },
      sourceText: 'used CNNs for sonar',
      replacementText: 'applied deep networks to sonar'
    })
    expect(res.status).toBe('success')
    expect(res.data).toMatchObject({
      replacementVerified: true,
      originalTextRemoved: true,
      locationVerified: true,
      candidateCreated: false,
      commentCreated: false
    })
    expect(text(doc, 0)).toBe('Prior work applied deep networks to sonar [12].')
    const xml = mainXml(doc)
    expect(xml).toContain('<w:bookmarkStart w:id="1" w:name="_Ref1"/>')
    expect(xml).toContain('<w:bookmarkEnd w:id="1"/>')
    expect(xml).toContain('<w:footnoteReference w:id="2"/>')
    valid(doc)
  })

  it('preserves a citation field inside the replaced range and reports it', () => {
    const field = `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ADDIN CITE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${r('[7]')}<w:r><w:fldChar w:fldCharType="end"/></w:r>`
    const doc = openSpec(p(`${r('As shown in prior studies ')}${field}${r(', the method works.')}`, 'BBBB0009') + SECT)
    const res = executeDocxAction(doc, 'docx.offline.text.replaceByLocator', {
      locator: { paraId: 'BBBB0009' },
      sourceText: 'As shown in prior studies [7], the method works.',
      replacementText: 'Earlier work demonstrated that the approach is effective.'
    })
    expect(res.status).toBe('success')
    const data = res.data as { preservedAtoms: Array<{ kind: string; text: string }> }
    expect(data.preservedAtoms.map((atom) => [atom.kind, atom.text])).toEqual([['field', '[7]']])
    expect(mainXml(doc)).toContain('ADDIN CITE')
    expect(text(doc, 0)).toContain('[7]')
    valid(doc)
  })

  it('matches loosely (dashes, full-width brackets, whitespace)', () => {
    const doc = openSpec(p(r('范围为 1–5（含）的整数'), 'BBBB0002') + SECT)
    const res = executeDocxAction(doc, 'docx.offline.text.replaceByLocator', {
      locator: { paraId: 'BBBB0002' },
      sourceText: '1-5 (含)',
      replacementText: '1 到 5（含端点）'
    })
    expect(res.status).toBe('success')
    expect((res.data as { results: Array<{ matchKind: string }> }).results[0].matchKind).toBe('loose')
    expect(text(doc, 0)).toBe('范围为 1 到 5（含端点）的整数')
  })

  it('refuses formatting arguments and batches over 20', () => {
    const doc = openSpec(body)
    expect(
      executeDocxAction(doc, 'docx.offline.text.replaceByLocator', {
        locator: { paraId: 'BBBB0001' },
        sourceText: 'Prior',
        replacementText: 'Earlier',
        bold: true
      }).status
    ).toBe('failed')
    const many = Array.from({ length: 21 }, () => ({
      locator: { paraId: 'BBBB0001' },
      sourceText: 'Prior',
      replacementText: 'x'
    }))
    expect(executeDocxAction(doc, 'docx.offline.text.replaceManyByLocator', { replacements: many }).status).toBe(
      'failed'
    )
  })

  it('applies several replacements in one paragraph without losing any', () => {
    const doc = openSpec(p(r('alpha ') + r('beta ', '<w:b/>') + r('gamma ') + r('delta'), 'BBBB0003') + SECT)
    const res = executeDocxAction(doc, 'docx.offline.text.replaceManyByLocator', {
      replacements: [
        { locator: { paraId: 'BBBB0003' }, sourceText: 'alpha', replacementText: 'A' },
        { locator: { paraId: 'BBBB0003' }, sourceText: 'gamma', replacementText: 'G' },
        { locator: { paraId: 'BBBB0003' }, sourceText: 'delta', replacementText: 'D' }
      ]
    })
    expect(res.status).toBe('success')
    expect(text(doc, 0)).toBe('A beta G D')
    expect(mainXml(doc)).toContain('<w:b/>')
  })

  it('multi-run find/replace keeps every replacement', () => {
    const doc = openSpec(p(r('net') + r('work and net') + r('work'), 'BBBB0004') + p(r('network'), 'BBBB0005') + SECT)
    const res = executeDocxAction(doc, 'word.findReplace', { find: 'network', replace: 'graph' })
    expect((res.data as { replacements: number }).replacements).toBe(3)
    expect([text(doc, 0), text(doc, 1)]).toEqual(['graph and graph', 'graph'])
  })
})

describe('formatByLocator', () => {
  it('uses points for fontSize and half-points only when explicit', () => {
    const doc = openSpec(p(r('Make this bigger please'), 'CCCC0001') + SECT)
    const res = executeDocxAction(doc, 'docx.offline.text.formatByLocator', {
      locator: { paraId: 'CCCC0001' },
      sourceText: 'bigger',
      fontSize: 24,
      bold: true
    })
    expect(res.status).toBe('success')
    expect(res.data).toMatchObject({ formatVerified: true, allTargetRunsFormatted: true, selectionTextPreserved: true })
    expect(mainXml(doc)).toContain('<w:sz w:val="48"/>')
    executeDocxAction(doc, 'docx.offline.text.formatByLocator', {
      locator: { paraId: 'CCCC0001' },
      sourceText: 'Make',
      fontSizeHalfPoints: 24
    })
    expect(mainXml(doc)).toContain('<w:sz w:val="24"/>')
    expect(text(doc, 0)).toBe('Make this bigger please')
    valid(doc)
  })
})

describe('comments, targets and proposals', () => {
  it('removing an EasyIdea target never strips other comments', () => {
    const doc = openSpec(p(r('改写 the 原文 sentence with 候选 words.'), 'DDDD0001') + SECT)
    const user = addComment(doc, {
      anchor: { paragraph: 'DDDD0001', quote: 'sentence' },
      text: '原文：请改写这里（候选）',
      author: 'Advisor'
    })
    const marked = executeDocxAction(doc, 'word.comment.markTarget', {
      locator: { paraId: 'DDDD0001' },
      sourceText: 'the 原文 sentence',
      kind: 'ai_rate',
      score: 87
    })
    expect(marked.status).toBe('success')
    const targetId = (marked.data as { target: { targetId: string } }).target.targetId
    expect(listComments(doc).map((comment) => comment.text)).toEqual(['原文：请改写这里（候选）', 'AI率：87%'])
    const cleared = executeDocxAction(doc, 'word.comment.clearTargetAnnotation', { targetId })
    expect(cleared.status).toBe('success')
    const remaining = listComments(doc)
    expect(remaining.map((comment) => comment.id)).toEqual([user.commentId])
    expect(remaining[0].anchorText).toBe('sentence')
    expect(mainXml(doc)).toContain(`<w:commentReference w:id="${user.commentId}"/>`)
    expect(mainXml(doc)).not.toContain('w:highlight')
    valid(doc)
  })

  it('proposeByLocator writes tracked changes + comment; accept via revision action', () => {
    const doc = openSpec(p(r('The model is very good at detection.'), 'DDDD0002') + SECT)
    const res = executeDocxAction(doc, 'docx.offline.text.proposeByLocator', {
      locator: { paraId: 'DDDD0002' },
      sourceText: 'very good',
      replacementText: 'highly effective',
      sourceKind: 'polish'
    })
    expect(res.status).toBe('success')
    expect(listRevisions(doc).map((rev) => rev.author)).toEqual(['EasyIdea AI', 'EasyIdea AI'])
    const targets = executeDocxAction(doc, 'word.comment.listTargets', { status: 'proposal' }).data as {
      targets: Array<{ targetId: string }>
    }
    expect(targets.targets.length).toBe(1)
    const accepted = executeDocxAction(doc, 'word.revision.accept', { targetId: targets.targets[0].targetId })
    expect(accepted.status).toBe('success')
    expect(text(doc, 0)).toBe('The model is highly effective at detection.')
    expect(listRevisions(doc)).toEqual([])
    expect(listComments(doc)).toEqual([])
  })
})

describe('sections: headers/footers/page setup/inserts', () => {
  const hdr = (t: string) =>
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:hdr>`
  const spec = {
    body:
      `<w:p w14:paraId="EEEE0001"><w:pPr><w:sectPr><w:headerReference w:type="default" r:id="rIdH1"/><w:headerReference w:type="first" r:id="rIdH2"/><w:headerReference w:type="even" r:id="rIdH3"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="851" w:footer="992" w:gutter="0"/><w:titlePg/></w:sectPr></w:pPr>${r('Section one')}</w:p>` +
      p(r('Section two'), 'EEEE0002') +
      SECT,
    parts: { 'word/header1.xml': hdr('D'), 'word/header2.xml': hdr('F'), 'word/header3.xml': hdr('E') },
    rels: [
      ['rIdH1', HDR, 'header1.xml'],
      ['rIdH2', HDR, 'header2.xml'],
      ['rIdH3', HDR, 'header3.xml']
    ] as Array<[string, string, string]>,
    overrides: { '/word/header1.xml': HDR_CT, '/word/header2.xml': HDR_CT, '/word/header3.xml': HDR_CT }
  }

  it('header write for one variant keeps first/even headers and does not orphan parts', () => {
    const doc = openSpec(spec)
    const partsBefore = doc.pkg.partNames().filter((name) => /header\d/.test(name)).length
    const res = executeDocxAction(doc, 'word.header.set', { sectionIndex: 0, variant: 'default', text: 'New default' })
    expect(res.status).toBe('success')
    expect(res.data).toMatchObject({
      requestedSectionIndexes: [0],
      appliedSectionIndexes: [0],
      exactSectionTargetVerified: true
    })
    expect(getHeaderFooter(doc, 0, 'header', 'first').text).toBe('F')
    expect(getHeaderFooter(doc, 0, 'header', 'even').text).toBe('E')
    expect(getHeaderFooter(doc, 1, 'header', 'default').text).toBe('D')
    const partsAfter = doc.pkg.partNames().filter((name) => /header\d/.test(name)).length
    expect(partsAfter).toBe(partsBefore + 1)
    expect(executeDocxAction(doc, 'word.header.set', { sectionScope: 'current', text: 'x' }).status).toBe('failed')
    valid(doc)
  })

  it('page setup and page numbers apply to every section', () => {
    const doc = openSpec(spec)
    executeDocxAction(doc, 'word.pageSetup.set', { orientation: 'landscape', margins: { top: '20mm' } })
    expect(listSections(doc).map((section) => section.pageSize.orientation)).toEqual(['landscape', 'landscape'])
    const res = executeDocxAction(doc, 'word.pageNumber.insert', { template: '{PAGE}' })
    expect(res.status).toBe('success')
    expect((res.data as { appliedSectionIndexes: number[] }).appliedSectionIndexes).toEqual([0, 1])
    valid(doc)
  })

  it('inserts after a locator in a later section, never inside a section break', () => {
    const doc = openSpec(spec)
    executeDocxAction(doc, 'word.table.insert', {
      locator: { paraId: 'EEEE0002' },
      rows: 1,
      cols: 2,
      data: [['a', 'b']]
    })
    executeDocxAction(doc, 'docx.offline.text.appendParagraphs', {
      locator: { paraId: 'EEEE0002' },
      paragraphs: ['after two']
    })
    const xml = mainXml(doc)
    expect(xml.indexOf('<w:tbl>')).toBeGreaterThan(xml.indexOf('Section two'))
    expect(doc.index().tables[0].el.parentNode?.nodeName).toBe('w:body')
    expect(text(doc, 2)).toBe('after two')
    valid(doc)
  })
})

describe('equations and tables', () => {
  it('replaces by equation number and preserves it', () => {
    const omml = (t: string) => `<m:oMath><m:r><m:t>${t}</m:t></m:r></m:oMath>`
    const doc = openSpec(
      `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="6000"/><w:gridCol w:w="1000"/></w:tblGrid><w:tr><w:tc><w:p>${omml('a+b')}</w:p></w:tc><w:tc><w:p>${r('(3-1)')}</w:p></w:tc></w:tr></w:tbl>${p(r('x'))}${SECT}`
    )
    const res = executeDocxAction(doc, 'word.equation.replaceByLocator', {
      equationNumberText: '(3-1)',
      mathml: '<math><msup><mi>x</mi><mn>2</mn></msup></math>'
    })
    expect(res.status).toBe('success')
    expect(res.data).toMatchObject({ mathObjectVerified: true, numberPreserved: true })
    expect(
      executeDocxAction(doc, 'word.equation.replaceByLocator', { equationNumberText: '(3-1)', latex: 'x^2' }).status
    ).toBe('failed')
    const withLatex = executeDocxAction(
      doc,
      'word.equation.replaceByLocator',
      { equationNumberText: '(3-1)', latex: 'y' },
      { latexToMathml: () => '<math><mi>y</mi></math>' }
    )
    expect(withLatex.status).toBe('success')
  })

  it('sets cells with verification', () => {
    const doc = openSpec(p(r('x'), 'FFFF0001') + SECT)
    executeDocxAction(doc, 'word.table.insert', { locator: { paraId: 'FFFF0001' }, rows: 2, cols: 2 })
    const res = executeDocxAction(doc, 'word.table.cell.set', { tableIndex: 0, rowIndex: 1, columnIndex: 1, text: 'v' })
    expect(res.data).toMatchObject({ cellVerified: true })
    const range = executeDocxAction(doc, 'word.table.range.replace', {
      tableIndex: 0,
      startRow: 0,
      startColumn: 0,
      values: [['1', '2']]
    })
    expect(range.status).toBe('success')
    expect(
      (
        executeDocxAction(doc, 'word.table.cell.get', { tableIndex: 0, rowIndex: 0, columnIndex: 1 }).data as {
          text: string
        }
      ).text
    ).toBe('2')
  })
})
