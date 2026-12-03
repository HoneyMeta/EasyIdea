import { describe, expect, it } from 'vitest'

import type { DocxDocument } from '../document'
import { applyParagraphEdit } from '../editor/apply'
import { type EditorParagraph, getEditorModel } from '../editor/model'
import { computeLayout } from '../layout'
import {
  acceptRevision,
  listRevisions,
  rejectRevisionByKey,
  resolveAllRevisions,
  resolveRevisionsByKey,
  restoreParagraphs
} from '../revisions'
import { replaceParagraphText } from '../text'
import { validateDocx } from '../validate'
import { canonicalXml } from '../xml'
import { openSpec, p, r, reopen, SECT } from './helpers'

const tracked = { author: 'Editor', date: '2026-01-01T00:00:00Z' }

function text(doc: DocxDocument, index = 0): string {
  const entry = doc.resolveParagraph({ index })
  return computeLayout(entry.el, entry.fieldsIn).text
}

function revs(doc: DocxDocument): Array<[string, string]> {
  return listRevisions(doc).map((rev) => [rev.type, rev.text ?? ''])
}

// LibreOffice-style document: every revision has w:id="0"
const DUP =
  p(
    `${r('Keep ')}<w:ins w:id="0" w:author="张导师" w:date="2026-01-01T00:00:00Z">${r('added ')}</w:ins><w:del w:id="0" w:author="张导师"><w:r><w:delText>removed </w:delText></w:r></w:del>${r('end', '<w:b/><w:rPrChange w:id="0" w:author="张导师"><w:rPr/></w:rPrChange>')}`,
    'AAAA0001'
  ) +
  `<w:p w14:paraId="AAAA0002"><w:pPr><w:rPr><w:del w:id="0" w:author="张导师"/></w:rPr></w:pPr>${r('joined')}</w:p>` +
  p(r(' next'), 'AAAA0003') +
  SECT

describe('revision keys', () => {
  it('gives every revision a unique key even when w:id is shared', () => {
    const doc = openSpec(DUP)
    const list = listRevisions(doc)
    expect(list.map((rev) => rev.id)).toEqual(['0', '0', '0', '0'])
    expect(new Set(list.map((rev) => rev.revisionKey)).size).toBe(4)
    expect(() => acceptRevision(doc, '0')).toThrow(/used by 4 revisions/)
    const model = getEditorModel(doc)
    const first = model.blocks[0] as EditorParagraph
    const keys = first.items.flatMap((item) => (item.revision?.revisionKey ? [item.revision.revisionKey] : []))
    expect(keys).toEqual([list[0].revisionKey, list[1].revisionKey])
    expect((model.blocks[1] as EditorParagraph).props.markRevision?.revisionKey).toBe(list[3].revisionKey)
  })

  it('resolves exactly one revision by key', () => {
    const doc = openSpec(DUP)
    const [ins, del] = listRevisions(doc)
    resolveRevisionsByKey(doc, [ins.revisionKey], true)
    expect(text(doc)).toBe('Keep added end')
    expect(listRevisions(doc).length).toBe(3)
    rejectRevisionByKey(doc, del.revisionKey)
    expect(text(doc)).toBe('Keep added removed end')
    expect(listRevisions(doc).map((rev) => rev.type)).toEqual(['runFormatChange', 'paragraphMarkDeletion'])
    expect(validateDocx(reopen(doc)).filter((issue) => issue.level === 'error')).toEqual([])
  })

  it('new revisions get ids unique against existing ones', () => {
    const doc = openSpec(DUP)
    replaceParagraphText(doc, 'AAAA0003', ' next one', { tracked })
    const ids = listRevisions(doc).map((rev) => rev.id)
    const fresh = ids.filter((id) => id !== '0')
    expect(fresh.length).toBe(1)
    expect(Number(fresh[0])).toBeGreaterThan(0)
  })
})

describe('undo of accept/reject', () => {
  it('accept → restore gives canonically identical document.xml', () => {
    const doc = openSpec(DUP)
    const before = canonicalXml(doc.pkg.getXml(doc.mainPart))
    const keys = listRevisions(doc).map((rev) => rev.revisionKey)
    const result = resolveRevisionsByKey(doc, keys, true)
    expect(listRevisions(doc)).toEqual([])
    expect(text(doc, 1)).toBe('joined next')
    const restored = restoreParagraphs(doc, result.snapshot)
    expect(canonicalXml(doc.pkg.getXml(doc.mainPart))).toBe(before)
    expect(restored.paraIds).toContain('AAAA0002')
    // redo through the inverse snapshot, then undo again
    restoreParagraphs(doc, restored.inverse)
    expect(listRevisions(doc)).toEqual([])
    restoreParagraphs(doc, result.snapshot)
    expect(canonicalXml(doc.pkg.getXml(doc.mainPart))).toBe(before)
  })

  it('reject-all → restore', () => {
    const doc = openSpec(DUP)
    const before = canonicalXml(doc.pkg.getXml(doc.mainPart))
    const result = resolveAllRevisions(doc, false)
    expect(text(doc)).toBe('Keep removed end')
    restoreParagraphs(doc, result.snapshot)
    expect(canonicalXml(doc.pkg.getXml(doc.mainPart))).toBe(before)
    expect(validateDocx(reopen(doc)).filter((issue) => issue.level === 'error')).toEqual([])
  })
})

describe('minimal tracked diff', () => {
  const cases: Array<[string, string, string, Array<[string, string]>]> = [
    ['insert before Latin word', 'ABCD here', 'XYABCD here', [['insertion', 'XY']]],
    ['insert after Latin word', 'ABCD here', 'ABCDXY here', [['insertion', 'XY']]],
    ['insert inside Latin word', 'ABCD here', 'ABXYCD here', [['insertion', 'XY']]],
    ['CJK + Latin before a word', 'Data here', '冒烟测试ABCDData here', [['insertion', '冒烟测试ABCD']]],
    ['insert inside CJK', '测试数据完成', '测试新数据完成', [['insertion', '新']]],
    ['delete at word start', 'ABCDEF end', 'CDEF end', [['deletion', 'AB']]],
    ['delete at word end', 'ABCDEF end', 'ABCD end', [['deletion', 'EF']]],
    ['delete CJK char', '测试数据完成', '测试据完成', [['deletion', '数']]],
    ['replace inside word', 'colour wheel', 'color wheel', [['deletion', 'u']]],
    [
      'replace whole word',
      'the brown fox',
      'the red fox',
      [
        ['deletion', 'brown'],
        ['insertion', 'red']
      ]
    ],
    ['append word', 'one two', 'one two three', [['insertion', ' three']]]
  ]
  it.each(cases)('%s', (_name, oldText, newText, expected) => {
    const doc = openSpec(p(r(oldText), 'BBBB0001') + SECT)
    replaceParagraphText(doc, 'BBBB0001', newText, { tracked })
    expect(text(doc)).toBe(newText)
    expect(revs(doc)).toEqual(expected)
  })

  it('editor path: typing before a Latin word inserts only the typed text', () => {
    const doc = openSpec(p(r('中文Data here'), 'BBBB0002') + SECT)
    const block = getEditorModel(doc).blocks[0] as EditorParagraph
    const items = block.items.map((item) =>
      item.type === 'text' ? { ...item, text: '中文冒烟测试ABCDData here' } : item
    )
    applyParagraphEdit(doc, 'BBBB0002', items, { tracked })
    expect(revs(doc)).toEqual([['insertion', '冒烟测试ABCD']])
  })
})
