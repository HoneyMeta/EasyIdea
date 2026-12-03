import { describe, expect, it } from 'vitest'

import type { DocxDocument } from '../document'
import { applyParagraphEdit } from '../editor/apply'
import { type EditorInlineItem, type EditorParagraph, getEditorModel } from '../editor/model'
import { computeLayout } from '../layout'
import { canonicalXml, serializeXml } from '../xml'
import { mainXml, openSpec, p, r, reopen, SECT } from './helpers'

const tracked = { author: 'Editor', date: '2026-01-01T00:00:00Z' }

function para(doc: DocxDocument, index = 0): EditorParagraph {
  return getEditorModel(doc).blocks.filter((block) => block.type === 'paragraph')[index] as EditorParagraph
}

function text(doc: DocxDocument, index = 0): string {
  const entry = doc.resolveParagraph({ index })
  return computeLayout(entry.el, entry.fieldsIn).text
}

const FIELD = `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ADDIN CITE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t>[3]</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`
const RICH = p(
  `<w:bookmarkStart w:id="0" w:name="b1"/>${r('Hello ', '<w:b/>')}${r('world')}<w:bookmarkEnd w:id="0"/><w:hyperlink r:id="rId9">${r('link', '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink>${FIELD}<w:r><w:tab/></w:r><m:oMath><m:r><m:t>x</m:t></m:r></m:oMath><w:ins w:id="5" w:author="A">${r(' ins')}</w:ins><w:del w:id="6" w:author="A"><w:r><w:delText> del</w:delText></w:r></w:del>${r(' end', '<w:i/>')}`,
  'AAAA0001'
)

describe('editor model', () => {
  it('exposes items with resolved marks and atoms', () => {
    const doc = openSpec(RICH + SECT)
    const block = para(doc)
    const kinds = block.items.map((item) => (item.type === 'text' ? `t:${item.text}` : `a:${item.kind}`))
    expect(kinds).toEqual([
      'a:bookmarkStart',
      't:Hello ',
      't:world',
      'a:bookmarkEnd',
      't:link',
      'a:field',
      'a:tab',
      'a:math',
      't: ins',
      't: del',
      't: end'
    ])
    const hello = block.items[1] as Extract<EditorInlineItem, { type: 'text' }>
    expect(hello.marks.bold).toBe(true)
    expect(hello.marks.sizeHalfPoints).toBe(21)
    const field = block.items[5] as Extract<EditorInlineItem, { type: 'atom' }>
    expect(field.display).toBe('[3]')
    expect(field.data?.instr).toBe('ADDIN CITE')
    const ins = block.items[8] as Extract<EditorInlineItem, { type: 'text' }>
    expect(ins.revision?.type).toBe('insertion')
    expect((block.items[4] as Extract<EditorInlineItem, { type: 'text' }>).link?.relId).toBe('rId9')
  })

  it('unchanged items give identical XML', () => {
    const doc = openSpec(RICH + SECT)
    const before = serializeXml(doc.resolveParagraph({ index: 0 }).el)
    applyParagraphEdit(doc, 'AAAA0001', para(doc).items)
    expect(canonicalXml(serializeXml(doc.resolveParagraph({ index: 0 }).el))).toBe(canonicalXml(before))
  })

  it('edits text and marks while keeping atoms', () => {
    const doc = openSpec(RICH + SECT)
    const items = para(doc).items.map((item) => ({ ...item })) as EditorInlineItem[]
    const world = items[2] as Extract<EditorInlineItem, { type: 'text' }>
    world.text = 'big world'
    world.marks = { ...world.marks, italic: true }
    const end = items[10] as Extract<EditorInlineItem, { type: 'text' }>
    end.text = ' the end!'
    applyParagraphEdit(doc, 'AAAA0001', items)
    expect(text(doc)).toBe('Hello big worldlink[3]\tx ins the end!')
    const xml = mainXml(doc)
    expect(xml).toContain('ADDIN CITE')
    expect(xml).toContain('<w:bookmarkStart w:id="0" w:name="b1"/>')
    expect(xml).toMatch(/<w:r><w:rPr><w:i\/><\/w:rPr><w:t[^>]*>big world<\/w:t><\/w:r>/)
    expect(text(reopen(doc))).toBe('Hello big worldlink[3]\tx ins the end!')
  })

  it('tracked edits, atom deletion and moves', () => {
    const doc = openSpec(RICH + SECT)
    let items = para(doc).items.map((item) => ({ ...item })) as EditorInlineItem[]
    ;(items[1] as Extract<EditorInlineItem, { type: 'text' }>).text = 'Hi '
    ;(items[1] as Extract<EditorInlineItem, { type: 'text' }>).marks = { bold: false }
    items = items.filter((item) => !(item.type === 'atom' && item.kind === 'tab'))
    const result = applyParagraphEdit(doc, 'AAAA0001', items, { tracked })
    expect(result.revisionIds.length).toBeGreaterThan(0)
    const xml = mainXml(doc)
    expect(xml).toMatch(
      /<w:del [^>]*w:author="Editor"[^>]*><w:r><w:rPr><w:b\/><\/w:rPr><w:delText[^>]*>ello<\/w:delText>/
    )
    expect(xml).toMatch(/<w:ins [^>]*w:author="Editor"[^>]*><w:r><w:t[^>]*>i<\/w:t>/)
    // the kept "H" loses bold as a tracked formatting change
    expect(xml).toMatch(
      /<w:rPrChange [^>]*w:author="Editor"[^>]*><w:rPr><w:b\/><\/w:rPr><\/w:rPrChange><\/w:rPr><w:t[^>]*>H<\/w:t>/
    )
    expect(text(doc)).toBe('Hi worldlink[3]x ins end')
    // move the field atom to the start
    const now = para(doc).items
    const fieldIndex = now.findIndex((item) => item.type === 'atom' && item.kind === 'field')
    const moved = [now[fieldIndex], ...now.filter((_, i) => i !== fieldIndex)]
    applyParagraphEdit(doc, 'AAAA0001', moved)
    expect(text(doc).startsWith('[3]')).toBe(true)
    expect((mainXml(doc).match(/ADDIN CITE/g) ?? []).length).toBe(1)
  })

  it('creates new tab / page break atoms', () => {
    const doc = openSpec(p(r('a') + r('b'), 'BBBB0001') + SECT)
    const items = para(doc).items
    applyParagraphEdit(doc, 'BBBB0001', [
      items[0],
      { type: 'atom', kind: 'tab' },
      { type: 'atom', kind: 'pageBreak' },
      items[1]
    ])
    expect(text(doc)).toBe('a\t\nb')
    expect(mainXml(doc)).toContain('<w:br w:type="page"/>')
  })

  it('rejects stale handles', () => {
    const doc = openSpec(p(r('a'), 'CCCC0001') + SECT)
    expect(() => applyParagraphEdit(doc, 'CCCC0001', [{ type: 'atom', kind: 'drawing', handle: 'h999999' }])).toThrow(
      /handle/
    )
  })
})

import {
  deleteBlocks,
  deleteTableColumn,
  insertParagraphAfter,
  insertTableColumn,
  insertTableRow,
  mergeParagraphs,
  mergeTableCells,
  moveBlocks,
  setParagraphProps,
  setTableCellProps,
  splitParagraph,
  splitTableCell
} from '../editor/blocks'
import { insertTable, readTable } from '../tables'
import { validateDocx } from '../validate'

describe('editor structure ops', () => {
  it('paragraph props, split, merge, insert, move, delete', () => {
    const doc = openSpec({
      body:
        p(r('alpha ') + `<w:hyperlink r:id="rId9">${r('beta gamma')}</w:hyperlink>`, 'DDDD0001') +
        p(r('second'), 'DDDD0002') +
        SECT,
      rels: [
        ['rId9', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink', 'https://example.com']
      ]
    })
    setParagraphProps(doc, 'DDDD0001', {
      alignment: 'center',
      indent: { firstLineChars: 200 },
      spacing: { before: 120, line: 360, lineRule: 'auto' },
      keepNext: true
    })
    const props = para(doc).props
    expect(props.alignment).toBe('center')
    expect(props.indent.firstLineChars).toBe(200)
    expect(props.spacing.line).toBe(360)
    expect(props.keepNext).toBe(true)
    const split = splitParagraph(doc, 'DDDD0001', 11)
    expect(text(doc, 0)).toBe('alpha beta ')
    expect(text(doc, 1)).toBe('gamma')
    expect((mainXml(doc).match(/<w:hyperlink /g) ?? []).length).toBe(2)
    mergeParagraphs(doc, 'DDDD0001', split.newParaId)
    expect(text(doc, 0)).toBe('alpha beta gamma')
    const inserted = insertParagraphAfter(doc, 'DDDD0001', { text: 'inserted' })
    moveBlocks(doc, ['DDDD0002'], { before: 'DDDD0001' })
    expect([text(doc, 0), text(doc, 1), text(doc, 2)]).toEqual(['second', 'alpha beta gamma', 'inserted'])
    deleteBlocks(doc, [inserted.paraId])
    expect(doc.index().paragraphs.length).toBe(2)
    deleteBlocks(doc, ['DDDD0002'], { tracked })
    expect(mainXml(doc)).toMatch(/<w:pPr><w:rPr><w:del /)
    expect(validateDocx(reopen(doc)).filter((issue) => issue.level === 'error')).toEqual([])
  })

  it('table structure', () => {
    const doc = openSpec(p(r('x'), 'EEEE0001') + SECT)
    insertTable(doc, {
      after: 'EEEE0001',
      rows: 2,
      cols: 2,
      data: [
        ['a', 'b'],
        ['c', 'd']
      ]
    })
    insertTableRow(doc, 0, 0, 'below')
    insertTableColumn(doc, 0, 1)
    expect(readTable(doc, 0)).toEqual([
      ['a', '', 'b'],
      ['', '', ''],
      ['c', '', 'd']
    ])
    deleteTableColumn(doc, 0, 1)
    mergeTableCells(doc, 0, 0, 0, 1, 2)
    expect(readTable(doc, 0)[0]).toEqual(['a\nb'])
    splitTableCell(doc, 0, 0, 0)
    expect(readTable(doc, 0)[0].length).toBe(2)
    mergeTableCells(doc, 0, 1, 0, 2, 1)
    setTableCellProps(doc, 0, 0, 0, { shading: 'FFEEDD', vAlign: 'center', width: 3000 })
    const model = getEditorModel(doc)
    const table = model.blocks.find((block) => block.type === 'table')
    expect(table && table.type === 'table' && table.rows[1].cells[0].vMerge).toBe('restart')
    expect(validateDocx(reopen(doc)).filter((issue) => issue.level === 'error')).toEqual([])
  })
})
