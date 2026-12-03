import { strToU8 } from 'fflate'
import { describe, expect, it } from 'vitest'

import { addComment, listComments, removeComment, replyToComment, resolveComment } from '../comments'
import type { DocxDocument } from '../document'
import { insertEquation, listEquations, replaceEquation } from '../equations'
import { insertImage, listImages, replaceImage } from '../images'
import { computeLayout } from '../layout'
import { addFootnote, addHyperlink } from '../notes'
import { applyParagraphStyle, normalizeHeadings } from '../paragraphs'
import { acceptAllRevisions, acceptRevision, listRevisions, rejectAllRevisions } from '../revisions'
import { getHeaderFooter, insertPageNumber, listSections, setHeaderFooter, setPageSetup } from '../sections'
import { getPlainText, getStructure } from '../structure'
import { insertTable, readTable, replaceCellRange, setCellText } from '../tables'
import { replaceParagraphText } from '../text'
import { insertToc, updateToc } from '../toc'
import { newIssues, validateDocx } from '../validate'
import { mainXml, openSpec, p, r, reopen, SECT } from './helpers'

const tracked = { author: 'Tester', date: '2026-01-01T00:00:00Z' }
const HDR = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/header'
const FTR = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer'

function expectValid(doc: DocxDocument): void {
  const issues = validateDocx(doc).filter((issue) => issue.level === 'error')
  expect(issues).toEqual([])
  const again = reopen(doc)
  expect(validateDocx(again).filter((issue) => issue.level === 'error')).toEqual([])
}

function text(doc: DocxDocument, index: number): string {
  const entry = doc.resolveParagraph({ index })
  return computeLayout(entry.el, entry.fieldsIn).text
}

// 1x1 transparent PNG
const PNG = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0)
)

describe('comments', () => {
  it('adds, replies, resolves, lists and removes comments', () => {
    const doc = openSpec(p(r('The quick brown fox jumps.'), 'AAAA0001') + p(r('Second paragraph.'), 'AAAA0002') + SECT)
    const added = addComment(doc, {
      anchor: { paragraph: 'AAAA0001', quote: 'brown fox' },
      text: 'Check this\nline two',
      author: 'Reviewer'
    })
    expect(added.partsCreated).toContain('word/comments.xml')
    const span = addComment(doc, {
      anchor: { paragraph: 'AAAA0001', start: 4, endParagraph: 'AAAA0002', end: 6 },
      text: 'span',
      author: 'R2'
    })
    replyToComment(doc, added.commentId, { text: 'Agreed', author: 'Author' })
    resolveComment(doc, added.commentId)
    expectValid(doc)
    const comments = listComments(reopen(doc))
    const first = comments.find((comment) => comment.id === added.commentId)
    expect(first?.anchorText).toBe('brown fox')
    expect(first?.text).toBe('Check this\nline two')
    expect(first?.done).toBe(true)
    expect(first?.replyIds.length).toBe(1)
    const reply = comments.find((comment) => comment.parentId === added.commentId)
    expect(reply?.text).toBe('Agreed')
    expect(reply?.anchorText).toBe('brown fox')
    expect(comments.find((comment) => comment.id === span.commentId)?.anchorText).toBe('quick brown fox jumps.\nSecond')
    // text unchanged by markers
    expect(text(doc, 0)).toBe('The quick brown fox jumps.')
    removeComment(doc, added.commentId)
    expect(listComments(doc).map((comment) => comment.id)).toEqual([span.commentId])
    expect(mainXml(doc)).toContain(`w:id="${span.commentId}"`)
    expectValid(doc)
  })

  it('editing text keeps comment markers of other comments', () => {
    const doc = openSpec(p(r('alpha beta gamma delta'), 'AAAA0003') + SECT)
    const c1 = addComment(doc, { anchor: { paragraph: 'AAAA0003', quote: 'beta' }, text: 'c1', author: 'A' })
    replaceParagraphText(doc, 'AAAA0003', 'alpha beta GAMMA delta', { tracked })
    const comments = listComments(doc)
    expect(comments[0].id).toBe(c1.commentId)
    expect(comments[0].anchorText).toBe('beta')
    expectValid(doc)
  })
})

describe('revisions', () => {
  const body =
    p(
      `${r('Keep ')}<w:ins w:id="10" w:author="Adv" w:date="2025-01-01T00:00:00Z">${r('added ')}</w:ins><w:del w:id="11" w:author="Adv"><w:r><w:delText>removed </w:delText></w:r></w:del>${r('end', '<w:b/><w:rPrChange w:id="12" w:author="Adv"><w:rPr/></w:rPrChange>')}`,
      'BBBB0001'
    ) +
    `<w:p w14:paraId="BBBB0002"><w:pPr><w:rPr><w:del w:id="13" w:author="Adv"/></w:rPr></w:pPr>${r('joined')}</w:p>` +
    p(r(' next'), 'BBBB0003') +
    SECT

  it('lists revisions with types and text', () => {
    const doc = openSpec(body)
    const revisions = listRevisions(doc)
    expect(revisions.map((rev) => [rev.id, rev.type, rev.text ?? null])).toEqual([
      ['10', 'insertion', 'added '],
      ['11', 'deletion', 'removed '],
      ['12', 'runFormatChange', null],
      ['13', 'paragraphMarkDeletion', null]
    ])
  })

  it('accept all', () => {
    const doc = openSpec(body)
    const summary = acceptAllRevisions(doc)
    expect(summary.processed).toBe(4)
    expect(listRevisions(doc)).toEqual([])
    expect(text(doc, 0)).toBe('Keep added end')
    expect(text(doc, 1)).toBe('joined next')
    expect(mainXml(doc)).toContain('<w:b/>')
    expectValid(doc)
  })

  it('reject all', () => {
    const doc = openSpec(body)
    rejectAllRevisions(doc)
    expect(text(doc, 0)).toBe('Keep removed end')
    expect(text(doc, 1)).toBe('joined')
    expect(mainXml(doc)).not.toContain('<w:b/>')
    expectValid(doc)
  })

  it('accept one by id and round-trip our own tracked edits', () => {
    const doc = openSpec(body)
    acceptRevision(doc, '11')
    expect(listRevisions(doc).map((rev) => rev.id)).toEqual(['10', '12', '13'])
    const d2 = openSpec(p(r('one two three'), 'CCCC0001') + SECT)
    replaceParagraphText(d2, 'CCCC0001', 'one 2 three four', { tracked })
    const before = text(d2, 0)
    rejectAllRevisions(d2)
    expect(text(d2, 0)).toBe('one two three')
    const d3 = openSpec(p(r('one two three'), 'CCCC0001') + SECT)
    replaceParagraphText(d3, 'CCCC0001', 'one 2 three four', { tracked })
    acceptAllRevisions(d3)
    expect(text(d3, 0)).toBe(before)
    expectValid(d3)
  })
})

describe('headers and footers', () => {
  const twoSections =
    `<w:p w14:paraId="DDDD0001"><w:pPr><w:sectPr><w:headerReference w:type="default" r:id="rIdH1"/><w:headerReference w:type="first" r:id="rIdH2"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="851" w:footer="992" w:gutter="0"/><w:titlePg/></w:sectPr></w:pPr>${r('Sec 1')}</w:p>` +
    p(r('Sec 2'), 'DDDD0002') +
    SECT
  const hdr = (t: string) =>
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t>${t}</w:t></w:r></w:p></w:hdr>`
  const spec = {
    body: twoSections,
    parts: { 'word/header1.xml': hdr('Default H'), 'word/header2.xml': hdr('First H') },
    rels: [
      ['rIdH1', HDR, 'header1.xml'],
      ['rIdH2', HDR, 'header2.xml']
    ] as Array<[string, string, string]>,
    overrides: {
      '/word/header1.xml': 'application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml',
      '/word/header2.xml': 'application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml'
    }
  }

  it('reports inheritance', () => {
    const doc = openSpec(spec)
    const sections = listSections(doc)
    expect(sections.length).toBe(2)
    expect(sections[1].headers.default?.inherited).toBe(true)
    expect(sections[1].headers.default?.text).toBe('Default H')
    expect(sections[0].titlePage).toBe(true)
  })

  it('sets only the requested section and variant', () => {
    const doc = openSpec(spec)
    const summary = setHeaderFooter(doc, {
      kind: 'header',
      variant: 'default',
      sectionIndexes: [1],
      text: 'Chapter 2 header'
    })
    expect(summary.exactSectionTargetVerified).toBe(true)
    expect(summary.appliedSectionIndexes).toEqual([1])
    expect(getHeaderFooter(doc, 0, 'header', 'default').text).toBe('Default H')
    expect(getHeaderFooter(doc, 0, 'header', 'first').text).toBe('First H')
    expect(getHeaderFooter(doc, 1, 'header', 'default').text).toBe('Chapter 2 header')
    // formatting preserved from the inherited part
    const part = getHeaderFooter(doc, 1, 'header', 'default').partName as string
    expect(doc.pkg.getText(part)).toContain('<w:sz w:val="18"/>')
    expect(doc.pkg.getText(part)).toContain('<w:jc w:val="center"/>')
    expectValid(doc)
  })

  it('creates footers with page numbers in every section', () => {
    const doc = openSpec(spec)
    const summary = insertPageNumber(doc, {
      template: '第 {PAGE} 页 共 {NUMPAGES} 页',
      numberFormat: 'decimal',
      start: 1
    })
    expect(summary.appliedSectionIndexes).toEqual([0, 1])
    const footer = getHeaderFooter(doc, 1, 'footer', 'default')
    expect(footer.exists).toBe(true)
    expect(doc.pkg.getText(footer.partName as string)).toContain('NUMPAGES')
    expect(mainXml(doc)).toContain('<w:pgNumType w:fmt="decimal" w:start="1"/>')
    // idempotent
    expect(insertPageNumber(doc).skippedSections).toEqual([0, 1])
    expectValid(doc)
  })

  it('even variant enables evenAndOddHeaders and keeps default on other sections', () => {
    const doc = openSpec(spec)
    setHeaderFooter(doc, { kind: 'header', variant: 'even', sectionIndexes: [0], text: 'Even' })
    expect(doc.pkg.getText('word/settings.xml')).toContain('evenAndOddHeaders')
    expect(getHeaderFooter(doc, 0, 'header', 'even').text).toBe('Even')
    expect(getHeaderFooter(doc, 1, 'header', 'even').text).toBe('Default H')
    expectValid(doc)
  })

  it('page setup per section', () => {
    const doc = openSpec(spec)
    setPageSetup(doc, {
      sectionIndexes: [1],
      size: 'A4',
      orientation: 'landscape',
      margins: { top: '25mm', left: '1in' }
    })
    const sections = listSections(doc)
    expect(sections[0].pageSize.orientation).toBe('portrait')
    expect(sections[1].pageSize).toEqual({ width: 16838, height: 11906, orientation: 'landscape' })
    expect(sections[1].margins.top).toBe(1417)
    expect(sections[1].margins.left).toBe(1440)
    expectValid(doc)
  })
})

describe('tables', () => {
  it('inserts, reads, sets and replaces ranges', () => {
    const doc = openSpec(p(r('Intro'), 'EEEE0001') + p(r('After'), 'EEEE0002') + SECT)
    const inserted = insertTable(doc, { after: 'EEEE0001', rows: 2, cols: 3, headerRow: true, data: [['A', 'B', 'C']] })
    expect(inserted.tableIndex).toBe(0)
    expect(readTable(doc, 0)).toEqual([
      ['A', 'B', 'C'],
      ['', '', '']
    ])
    expect(setCellText(doc, { tableIndex: 0, rowIndex: 1, columnIndex: 1 }, 'x').cellVerified).toBe(true)
    replaceCellRange(doc, {
      tableIndex: 0,
      startRow: 1,
      startColumn: 0,
      data: [
        ['1', '2', '3'],
        ['4', '5', '6']
      ],
      growRows: true
    })
    expect(readTable(reopen(doc), 0)).toEqual([
      ['A', 'B', 'C'],
      ['1', '2', '3'],
      ['4', '5', '6']
    ])
    setCellText(doc, { tableIndex: 0, rowIndex: 2, columnIndex: 2 }, 'six', { tracked })
    expect(readTable(doc, 0)[2][2]).toBe('six')
    const structure = getStructure(doc)
    expect(structure.tables[0].rowCount).toBe(3)
    expect(structure.paragraphs.find((para) => para.text === 'After')?.paragraphIndex).toBe(10)
    expectValid(doc)
  })
})

describe('images, hyperlinks, footnotes', () => {
  it('inserts and replaces images', () => {
    const doc = openSpec(p(r('Figure:'), 'FFFF0001') + SECT)
    const inserted = insertImage(doc, { data: PNG, after: 'FFFF0001', altText: 'dot', width: '20mm' })
    insertImage(doc, { data: PNG, paragraph: 'FFFF0001', offset: 7 })
    const images = listImages(doc)
    expect(images.length).toBe(2)
    expect(images[1].contentType).toBe('image/png')
    expect(new Set(images.map((image) => image.docPrId)).size).toBe(2)
    expect(text(doc, 0)).toBe('Figure:￼')
    // replacing text around an image keeps it
    replaceParagraphText(doc, 'FFFF0001', 'Figure 1:￼')
    expect(text(doc, 0)).toBe('Figure 1:￼')
    const kept = replaceParagraphText(doc, 'FFFF0001', 'Figure 1 (dot):')
    expect(kept.preservedAtoms.map((atom) => atom.kind)).toEqual(['object'])
    expect(text(doc, 0)).toContain('￼')
    const gif = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 2, 0, 1, 0, 0, 0, 0, 0x3b])
    const replaced = replaceImage(doc, { relId: inserted.relId, data: gif, fit: 'keepWidth' })
    expect(replaced.partName).toMatch(/\.gif$/)
    expectValid(doc)
  })

  it('adds hyperlinks and footnotes', () => {
    const doc = openSpec(p(r('See the ') + r('project site', '<w:i/>') + r(' for details.'), 'FFFF0002') + SECT)
    addHyperlink(doc, { paragraph: 'FFFF0002', quote: 'project site', url: 'https://example.com/x?a=1&b=2' })
    const note = addFootnote(doc, { paragraph: 'FFFF0002', quote: 'details', text: 'A footnote.' })
    expect(note.noteId).toBe(1)
    expect(text(doc, 0)).toBe('See the project site for details.')
    const xml = mainXml(doc)
    expect(xml).toMatch(/<w:hyperlink r:id="rId\d+" w:history="1"><w:r><w:rPr><w:rStyle w:val="Hyperlink"\/><w:i\/>/)
    expect(xml).toContain('<w:footnoteReference w:id="1"/>')
    const plain = getPlainText(doc, { includeNotes: true })
    expect(plain.text).toContain('A footnote.')
    expectValid(doc)
  })
})

describe('styles, headings, TOC', () => {
  it('normalizes headings and builds a TOC', () => {
    const doc = openSpec(
      p(r('Title'), 'GGGG0001', '<w:pPr><w:pStyle w:val="MyTitle2"/></w:pPr>') +
        p(r('Intro'), 'GGGG0002', '<w:pPr><w:outlineLvl w:val="0"/></w:pPr>') +
        p(r('Body text'), 'GGGG0003') +
        SECT
    )
    const result = normalizeHeadings(doc)
    expect(result.headings.map((h) => [h.text, h.level])).toEqual([
      ['Title', 2],
      ['Intro', 1]
    ])
    expect(result.createdStyles).toEqual(['Heading2'])
    applyParagraphStyle(doc, 'GGGG0003', 'heading 3')
    const toc = insertToc(doc, { title: '目录', levels: [1, 3] })
    expect(toc.entries).toBe(3)
    const structure = getStructure(doc)
    expect(structure.paragraphs.slice(0, 4).map((para) => para.text)).toEqual([
      '目录',
      'Title\t',
      'Intro\t',
      'Body text\t'
    ])
    updateToc(doc, { levels: [1, 2] })
    const after = getStructure(doc)
    expect(
      after.paragraphs.filter((para) => para.fields.some((f) => f.instr.startsWith('TOC'))).length
    ).toBeGreaterThan(0)
    expect(after.paragraphs.slice(0, 3).map((para) => para.text)).toEqual(['目录', 'Title\t', 'Intro\t'])
    expectValid(doc)
  })
})

describe('equations', () => {
  it('lists equations with numbers and table coordinates, replaces and inserts', () => {
    const omml = (t: string) => `<m:oMath><m:r><m:t>${t}</m:t></m:r></m:oMath>`
    const body =
      `<w:p w14:paraId="HHHH0001"><w:r><w:tab/></w:r>${omml('E=mc^2')}<w:r><w:tab/><w:t>(1)</w:t></w:r></w:p>` +
      `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="6000"/><w:gridCol w:w="1000"/></w:tblGrid><w:tr><w:tc><w:p w14:paraId="HHHH0002"><m:oMathPara>${omml('a+b')}</m:oMathPara></w:p></w:tc><w:tc><w:p w14:paraId="HHHH0003">${r('(2)')}</w:p></w:tc></w:tr></w:tbl>` +
      p(`${r('inline ')}${omml('x')}${r(' here')}`, 'HHHH0004') +
      SECT
    const doc = openSpec(body)
    const equations = listEquations(doc)
    expect(equations.map((eq) => [eq.kind, eq.equationNumberText ?? null, eq.tableIndex ?? null])).toEqual([
      ['display', '(1)', null],
      ['display', '(2)', 0],
      ['inline', null, null]
    ])
    const replaced = replaceEquation(
      doc,
      { equationNumberText: '(2)' },
      { mathml: '<math><mfrac><mi>a</mi><mi>b</mi></mfrac></math>' }
    )
    expect(replaced.mathObjectVerified).toBe(true)
    expect(replaced.numberPreserved).toBe(true)
    expect(mainXml(doc)).toContain('<m:oMathPara><m:oMath><m:f>')
    replaceEquation(doc, { tableIndex: 0, rowIndex: 0, equationColumnIndex: 0 }, { omml: omml('c') })
    insertEquation(doc, { after: 'HHHH0004', mathml: '<math><msqrt><mi>y</mi></msqrt></math>', numberText: '(3)' })
    const after = listEquations(doc)
    expect(after.length).toBe(4)
    expect(after[3].equationNumberText).toBe('(3)')
    expect(text(doc, 3)).toBe('inline x here')
    expectValid(doc)
  })
})

describe('validation', () => {
  it('detects missing relationship targets and content types', () => {
    const doc = openSpec(p(r('x'), 'IIII0001') + SECT)
    const before = validateDocx(doc)
    doc.pkg.rels(doc.mainPart).add(HDR, 'missing.xml')
    doc.pkg.setPartBytes('word/extra.bin', strToU8('x'))
    const issues = newIssues(before, validateDocx(doc))
    expect(issues.map((issue) => issue.code).sort()).toEqual(['missing-content-type', 'missing-rel-target'])
    void FTR
  })
})

describe('header/footer content preservation', () => {
  const drawing =
    '<w:r><w:drawing><wp:inline><wp:extent cx="100" cy="100"/><wp:docPr id="9" name="logo"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="rIdLogo"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>'
  const field = (instr: string, result: string) =>
    `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${instr} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>${result}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`
  const hdr = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:p>${drawing}<w:r><w:t>Old title </w:t></w:r>${field('STYLEREF 1', 'Chapter')}${field('PAGE', '3')}</w:p></w:hdr>`
  const spec = {
    body: `<w:p w14:paraId="JJJJ0001"><w:r><w:t>x</w:t></w:r></w:p><w:sectPr><w:headerReference w:type="default" r:id="rIdH1"/><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>`,
    parts: {
      'word/header1.xml': hdr,
      'word/_rels/header1.xml.rels':
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/></Relationships>',
      'word/media/logo.png': 'png'
    },
    rels: [['rIdH1', HDR, 'header1.xml']] as Array<[string, string, string]>,
    overrides: { '/word/header1.xml': 'application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml' }
  }

  it('keeps logos and non-page fields by default', () => {
    const doc = openSpec(spec)
    const summary = setHeaderFooter(doc, { kind: 'header', sectionIndexes: [0], text: 'New title' })
    expect(summary.preserved.map((item) => [item.kind, item.instr ?? null, item.position])).toEqual([
      ['drawing', null, 'leading'],
      ['field', 'STYLEREF 1', 'trailing']
    ])
    const xml = doc.pkg.getText('word/header1.xml')
    expect(xml).toContain('r:embed="rIdLogo"')
    expect(xml).toContain('STYLEREF 1')
    expect(xml).not.toContain(' PAGE ')
    expect(getHeaderFooter(doc, 0, 'header').text).toBe('￼New titleChapter')
    expectValid(doc)
  })

  it('replaceAll restores the old behaviour', () => {
    const doc = openSpec(spec)
    const summary = setHeaderFooter(doc, { kind: 'header', sectionIndexes: [0], text: 'Only text', replaceAll: true })
    expect(summary.preserved).toEqual([])
    expect(getHeaderFooter(doc, 0, 'header').text).toBe('Only text')
  })
})
