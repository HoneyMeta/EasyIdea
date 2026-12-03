import { describe, expect, it } from 'vitest'

import { addComment, listComments, replyToComment, updateCommentText } from '../comments'
import { DocxDocument } from '../document'
import { applyParagraphEdit } from '../editor/apply'
import { mergeParagraphs, splitParagraph } from '../editor/blocks'
import {
  ensureNumbering,
  getNoteStories,
  getParagraphBlock,
  getSectionSummaries,
  getTableBlock,
  insertField,
  insertParagraphAt,
  insertSectionBreak,
  replaceTableFromModel,
  resizeDrawing
} from '../editor/extras'
import { type EditorInlineItem, type EditorParagraph, type EditorTable, getEditorModel } from '../editor/model'
import { insertImage } from '../images'
import { computeLayout } from '../layout'
import { ommlToMathml } from '../math/omml2mathml'
import { addFootnote } from '../notes'
import { listRevisions, rejectAllRevisions } from '../revisions'
import { listSections } from '../sections'
import { getStyleSheet, Numbering } from '../styles'
import { insertTable } from '../tables'
import { validateDocx } from '../validate'
import { parseXml } from '../xml'
import { buildDocx, mainXml, openSpec, p, r, reopen, SECT } from './helpers'

const tracked = { author: 'Editor', date: '2026-01-01T00:00:00Z' }
const PNG = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0)
)

function text(doc: DocxDocument, index: number): string {
  const entry = doc.resolveParagraph({ index })
  return computeLayout(entry.el, entry.fieldsIn).text
}

function valid(doc: DocxDocument): void {
  expect(validateDocx(reopen(doc)).filter((issue) => issue.level === 'error')).toEqual([])
}

function paragraphs(doc: DocxDocument): EditorParagraph[] {
  return getEditorModel(doc).blocks.filter((block): block is EditorParagraph => block.type === 'paragraph')
}

describe('package', () => {
  it('no-op save returns the original archive byte-for-byte', () => {
    const bytes = buildDocx({ body: p(r('x'), 'AAAA0001') + SECT })
    const doc = DocxDocument.open(bytes)
    getEditorModel(doc)
    expect(Array.from(doc.save())).toEqual(Array.from(bytes))
  })
})

describe('drawings', () => {
  it('resizes a drawing by handle keeping aspect and sets alt text', () => {
    const doc = openSpec(p(r('pic'), 'BBBB0001') + SECT)
    insertImage(doc, { data: PNG, paragraph: 'BBBB0001', width: 914400, height: 457200 })
    const atom = paragraphs(doc)[0].items.find((item) => item.type === 'atom' && item.kind === 'drawing') as Extract<
      EditorInlineItem,
      { type: 'atom' }
    >
    const result = resizeDrawing(doc, atom.handle as string, { cx: 1828800, altText: 'logo' })
    expect(result).toMatchObject({ cx: 1828800, cy: 914400 })
    const xml = mainXml(doc)
    expect(xml).toContain('<wp:extent cx="1828800" cy="914400"/>')
    expect(xml).toContain('<a:ext cx="1828800" cy="914400"/>')
    expect(xml).toContain('descr="logo"')
    valid(doc)
  })
})

describe('comments', () => {
  it('edits comment and reply text, keeping threading', () => {
    const doc = openSpec(p(r('alpha beta'), 'CCCC0001') + SECT)
    const c = addComment(doc, { anchor: { paragraph: 'CCCC0001', quote: 'beta' }, text: 'old', author: 'A' })
    const reply = replyToComment(doc, c.commentId, { text: 'old reply', author: 'B' })
    updateCommentText(doc, c.commentId, 'new line 1\nnew line 2')
    updateCommentText(doc, reply.commentId, 'new reply')
    const comments = listComments(reopen(doc))
    expect(comments.find((item) => item.id === c.commentId)?.text).toBe('new line 1\nnew line 2')
    const r2 = comments.find((item) => item.id === reply.commentId)
    expect(r2?.text).toBe('new reply')
    expect(r2?.parentId).toBe(c.commentId)
    valid(doc)
  })
})

describe('sections', () => {
  it('inserts a section break copying the current section', () => {
    const doc = openSpec(p(r('one'), 'DDDD0001') + p(r('two'), 'DDDD0002') + SECT)
    const result = insertSectionBreak(doc, 'DDDD0001', 'nextPage')
    expect(result.sectionIndex).toBe(0)
    const sections = listSections(doc)
    expect(sections.length).toBe(2)
    expect(sections[0].pageSize).toEqual(sections[1].pageSize)
    expect(sections[1].breakType).toBe('nextPage')
    expect(() => insertSectionBreak(doc, 'DDDD0001')).toThrow(/already ends a section/)
    expect(getSectionSummaries(doc).length).toBe(2)
    valid(doc)
  })
})

describe('math', () => {
  it('converts OMML to MathML', () => {
    const dom = parseXml(
      '<m:oMathPara xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:oMath><m:f><m:num><m:r><m:t>a</m:t></m:r></m:num><m:den><m:r><m:t>2</m:t></m:r></m:den></m:f><m:r><m:t>+</m:t></m:r><m:sSup><m:e><m:r><m:t>x</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup><m:nary><m:naryPr><m:chr m:val="∑"/></m:naryPr><m:sub><m:r><m:t>i=1</m:t></m:r></m:sub><m:sup><m:r><m:t>n</m:t></m:r></m:sup><m:e><m:r><m:t>i</m:t></m:r></m:e></m:nary><m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e><m:r><m:t>y</m:t></m:r></m:e></m:rad><m:d><m:e><m:r><m:t>z</m:t></m:r></m:e></m:d></m:oMath></m:oMathPara>'
    )
    const mathml = ommlToMathml(dom.documentElement as never)
    expect(mathml).toContain('display="block"')
    expect(mathml).toContain('<mfrac><mi>a</mi><mn>2</mn></mfrac>')
    expect(mathml).toContain('<msup><mi>x</mi><mn>2</mn></msup>')
    expect(mathml).toContain('<munderover><mo largeop="true" movablelimits="false">∑</mo>')
    expect(mathml).toContain('<msqrt><mi>y</mi></msqrt>')
    expect(mathml).toContain('<mo fence="true" stretchy="true">(</mo><mi>z</mi>')
    expect(() => parseXml(mathml)).not.toThrow()
  })
})

describe('tracked paragraph marks', () => {
  it('tracked split marks an inserted paragraph mark; rejecting joins back', () => {
    const doc = openSpec(p(r('first second'), 'EEEE0001') + SECT)
    const split = splitParagraph(doc, 'EEEE0001', 6, { tracked })
    expect(listRevisions(doc).map((rev) => rev.type)).toEqual(['paragraphMarkInsertion'])
    expect(getParagraphBlock(doc, 'EEEE0001').props.markRevision?.type).toBe('insertion')
    rejectAllRevisions(doc)
    expect(text(doc, 0)).toBe('first second')
    const merged = openSpec(p(r('a'), 'EEEE0002') + p(r('b'), 'EEEE0003') + SECT)
    mergeParagraphs(merged, 'EEEE0002', 'EEEE0003', { tracked })
    expect(listRevisions(merged).map((rev) => rev.type)).toEqual(['paragraphMarkDeletion'])
    void split
    valid(doc)
  })
})

describe('applyParagraphEdit with moved handles', () => {
  it('moves an atom from another paragraph into the edited one', () => {
    const doc = openSpec(
      p(
        r('see ') +
          `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> REF x </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${r('[1]')}<w:r><w:fldChar w:fldCharType="end"/></w:r>`,
        'FFFF0001'
      ) +
        p(r('other'), 'FFFF0002') +
        SECT
    )
    const [first, second] = paragraphs(doc)
    const field = first.items.find((item) => item.type === 'atom' && item.kind === 'field') as EditorInlineItem
    applyParagraphEdit(doc, 'FFFF0002', [...second.items, field])
    expect(text(doc, 1)).toBe('other[1]')
    expect(text(doc, 0)).toBe('see ')
    expect((mainXml(doc).match(/REF x/g) ?? []).length).toBe(1)
    valid(doc)
  })
})

describe('tables, paragraphs, numbering, fields', () => {
  it('replaces a whole table from the editor model and inserts paragraphs after it', () => {
    const doc = openSpec(p(r('intro'), 'GGGG0001') + SECT)
    insertTable(doc, {
      after: 'GGGG0001',
      rows: 2,
      cols: 2,
      data: [
        ['a', 'b'],
        ['c', 'd']
      ]
    })
    const model = getTableBlock(doc, { tableIndex: 0 })
    const next: EditorTable = structuredClone(model)
    // drop row 2, add a column cell with new text, edit existing text, merge header cells
    next.rows = [next.rows[0]]
    const cell = next.rows[0].cells[1]
    ;(cell.blocks[0] as EditorParagraph).items = [{ type: 'text', text: 'B!', marks: { bold: true } }]
    next.rows[0].cells.push({
      handle: 'new',
      gridSpan: 1,
      vMerge: null,
      width: 1000,
      shading: 'FFEECC',
      vAlign: 'center',
      blocks: [
        {
          type: 'paragraph',
          paraId: null,
          paragraphIndex: -1,
          props: (cell.blocks[0] as EditorParagraph).props,
          items: [{ type: 'text', text: 'new cell', marks: {} }]
        }
      ]
    })
    next.gridColumns = [...next.gridColumns, 1000]
    const result = replaceTableFromModel(doc, model.handle, next)
    expect(result.tableIndex).toBe(0)
    const after = getTableBlock(doc, { tableIndex: 0 })
    expect(after.rows.length).toBe(1)
    expect(
      after.rows[0].cells.map((c) =>
        (c.blocks[0] as EditorParagraph).items.map((i) => (i.type === 'text' ? i.text : '')).join('')
      )
    ).toEqual(['a', 'B!', 'new cell'])
    expect(after.rows[0].cells[2].shading).toBe('FFEECC')
    const inserted = insertParagraphAt(doc, { afterTable: { tableIndex: 0 } }, { text: 'after table' })
    const atStart = insertParagraphAt(doc, { atStartOf: 'body' }, { text: 'first!', tracked })
    expect(text(doc, 0)).toBe('first!')
    expect(
      getParagraphBlock(doc, inserted.paraId)
        .items.map((i) => (i.type === 'text' ? i.text : ''))
        .join('')
    ).toBe('after table')
    void atStart
    valid(doc)
  })

  it('creates numbering definitions and labels', () => {
    const doc = openSpec({ body: p(r('one'), 'HHHH0001') + p(r('two'), 'HHHH0002') + SECT })
    const bullets = ensureNumbering(doc, 'bullet')
    expect(ensureNumbering(doc, 'bullet').numId).toBe(bullets.numId)
    const multi = ensureNumbering(doc, 'multilevel')
    expect(multi.numId).not.toBe(bullets.numId)
    const numbering = new Numbering(doc.numberingDom())
    expect(numbering.next(multi.numId, 0)).toBe('1.')
    expect(numbering.next(multi.numId, 1)).toBe('1.1')
    const chinese = ensureNumbering(doc, 'chinese')
    expect(new Numbering(doc.numberingDom()).next(chinese.numId, 0)).toBe('一、')
    void getStyleSheet
    valid(doc)
  })

  it('inserts PAGE, REF and SEQ fields', () => {
    const doc = openSpec(
      p(`<w:bookmarkStart w:id="5" w:name="fig1"/>${r('Figure A')}<w:bookmarkEnd w:id="5"/>`, 'IIII0001') +
        p(r('Figure '), 'IIII0002') +
        p(r('Figure '), 'IIII0003') +
        SECT
    )
    insertField(doc, { paragraph: 'IIII0002' }, { kind: 'SEQ', identifier: 'Figure' })
    const second = insertField(doc, { paragraph: 'IIII0003' }, { kind: 'SEQ', identifier: 'Figure' })
    expect(second.result).toBe('2')
    const ref = insertField(doc, { paragraph: 'IIII0001', offset: 0 }, { kind: 'REF', bookmark: 'fig1' })
    expect(ref.result).toBe('Figure A')
    insertField(doc, { paragraph: 'IIII0003', offset: 0 }, { kind: 'PAGE' })
    expect(text(doc, 2)).toBe('1Figure 2')
    valid(doc)
  })
})

describe('notes and getters', () => {
  it('returns footnotes as note stories', () => {
    const doc = openSpec(p(r('body text'), 'JJJJ0001') + SECT)
    addFootnote(doc, { paragraph: 'JJJJ0001', text: 'a note' })
    const notes = getNoteStories(doc)
    const normal = notes.filter((note) => note.noteType === 'normal')
    expect(normal.length).toBe(1)
    const block = normal[0].blocks[0] as EditorParagraph
    expect(block.items.map((i) => (i.type === 'text' ? i.text : '')).join('')).toBe(' a note')
    const model = getEditorModel(
      doc,
      doc.relatedPart('http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes') as string
    )
    expect(model.notes?.length).toBe(3)
  })
})
