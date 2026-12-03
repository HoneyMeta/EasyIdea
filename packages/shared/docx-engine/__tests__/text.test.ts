import { describe, expect, it } from 'vitest'

import { DocxDocument } from '../document'
import { computeLayout } from '../layout'
import { findReplace, replaceMany, replaceParagraphText, replaceRange } from '../text'
import { canonicalXml } from '../xml'
import { buildDocx, mainXml, openSpec, p, r, reopen, SECT } from './helpers'

const tracked = { author: 'Tester', date: '2026-01-01T00:00:00Z' }

function textOf(doc: DocxDocument, index = 0): string {
  const entry = doc.resolveParagraph({ index })
  return computeLayout(entry.el, entry.fieldsIn).text
}

describe('package round trip', () => {
  it('keeps untouched parts byte-identical and parse→serialize canonical', () => {
    const bytes = buildDocx({ body: p(r('Hello') + r(' world', '<w:b/>'), '11111111') + SECT })
    const doc = DocxDocument.open(bytes)
    const saved = doc.save()
    const reopened = DocxDocument.open(saved)
    for (const name of doc.pkg.partNames()) {
      expect(Array.from(reopened.pkg.getBytes(name))).toEqual(Array.from(doc.pkg.getBytes(name)))
    }
    const original = doc.pkg.getText('word/document.xml')
    doc.pkg.getXml('word/document.xml')
    doc.pkg.markDirty('word/document.xml')
    expect(canonicalXml(doc.pkg.getText('word/document.xml'))).toBe(canonicalXml(original))
  })
})

describe('layout', () => {
  it('maps text, atoms, fields, math and drawings', () => {
    const body = p(
      `${r('A')}<w:r><w:tab/></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${r('7')}<w:r><w:fldChar w:fldCharType="end"/></w:r><m:oMath><m:r><m:t>x</m:t></m:r></m:oMath><w:del w:id="1" w:author="a"><w:r><w:delText>gone</w:delText></w:r></w:del><w:ins w:id="2" w:author="a">${r('new')}</w:ins>`
    )
    const doc = openSpec(body)
    const entry = doc.resolveParagraph({ index: 0 })
    const layout = computeLayout(entry.el, entry.fieldsIn)
    expect(layout.text).toBe('A\t7xnew')
    expect(layout.deletedText).toBe('gone')
    expect(layout.spans.map((span) => [span.kind, span.start, span.end])).toEqual([
      ['field', 2, 3],
      ['math', 3, 4]
    ])
    expect(layout.fields[0].instr).toBe('PAGE')
  })
})

describe('replaceParagraphText', () => {
  it('preserves formatting of unchanged runs and inherits for new text', () => {
    const doc = openSpec(p(r('The quick ') + r('brown', '<w:b/>') + r(' fox jumps'), 'AAAA0001'))
    const summary = replaceParagraphText(doc, 'AAAA0001', 'The quick red fox jumps high')
    expect(summary.newText).toBe('The quick red fox jumps high')
    const xml = mainXml(doc)
    expect(xml).toMatch(/<w:b\/><\/w:rPr><w:t[^>]*>red<\/w:t>/)
    expect(xml).toContain('fox jumps high')
    const again = reopen(doc)
    expect(textOf(again)).toBe('The quick red fox jumps high')
  })

  it('works with many runs and keeps citation superscripts', () => {
    const runs = 'Deep learning has been widely used'
      .split(' ')
      .map((w) => r(`${w} `))
      .join('')
    const doc = openSpec(p(runs + r('[12]', '<w:vertAlign w:val="superscript"/>') + r(' in sonar.'), 'AAAA0002'))
    replaceParagraphText(doc, 'AAAA0002', 'Deep learning has been extensively used[12] in sonar, and more.')
    expect(textOf(doc)).toBe('Deep learning has been extensively used[12] in sonar, and more.')
    const xml = mainXml(doc)
    expect(xml).toContain('<w:vertAlign w:val="superscript"/></w:rPr><w:t xml:space="preserve">[12]</w:t>')
    // the appended text must not become superscript
    expect(xml).not.toMatch(/superscript"\/><\/w:rPr><w:t[^>]*>[^<]*more/)
  })

  it('preserves fields and math the new text does not cover', () => {
    const field = `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> ADDIN EN.CITE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${r('[3]')}<w:r><w:fldChar w:fldCharType="end"/></w:r>`
    const body = p(
      r('See ') + field + r(' and ') + '<m:oMath><m:r><m:t>a+b</m:t></m:r></m:oMath>' + r(' here.'),
      'AAAA0003'
    )
    const doc = openSpec(body)
    expect(textOf(doc)).toBe('See [3] and a+b here.')
    // the new text drops the citation and the equation: both are kept and reported
    const summary = replaceParagraphText(doc, 'AAAA0003', 'Please see the results here.')
    expect(summary.preservedAtoms.map((atom) => [atom.kind, atom.text])).toEqual([
      ['field', '[3]'],
      ['math', 'a+b']
    ])
    expect(textOf(doc)).toContain('[3]')
    expect(textOf(doc)).toContain('a+b')
    expect(textOf(doc).replace('[3]', '').replace('a+b', '').replace(/\s+/g, ' ')).toBe('Please see the results here.')
    expect(mainXml(doc)).toContain('ADDIN EN.CITE')
    // unchanged constructs stay aligned
    const d2 = openSpec(body)
    replaceParagraphText(d2, 'AAAA0003', 'Please see [3] and also a+b over here.')
    expect(textOf(d2)).toBe('Please see [3] and also a+b over here.')
    // an explicit range made only of the field is refused, unless deletion is allowed
    expect(() => replaceRange(d2, 'AAAA0003', 11, 14, '[4]')).toThrow(/consists of a protected field/)
    replaceParagraphText(d2, 'AAAA0003', 'Please see and also a+b over here.', { allowDeleteProtected: true })
    expect(mainXml(d2)).not.toContain('ADDIN EN.CITE')
  })

  it('explicit ranges spanning text and atoms keep the atoms', () => {
    const doc = openSpec(
      p(
        `${r('Result ')}<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="1"/></w:r>${r('is good')}<m:oMath><m:r><m:t>x</m:t></m:r></m:oMath>${r(' end')}`,
        'AAAA0009'
      )
    )
    const summary = replaceRange(doc, 'AAAA0009', 0, 15, 'Outcome looks fine')
    expect(textOf(doc)).toBe('Outcome looks finex end')
    expect(summary.preservedAtoms.map((atom) => atom.kind).sort()).toEqual(['footnoteReference', 'math'])
    expect(mainXml(doc)).toContain('<w:footnoteReference w:id="1"/>')
  })

  it('emits minimal tracked changes', () => {
    const doc = openSpec(p(r('The quick ') + r('brown', '<w:b/>') + r(' fox'), 'AAAA0004'))
    const summary = replaceParagraphText(doc, 'AAAA0004', 'The quick red fox', { tracked })
    expect(summary.revisionIds.length).toBe(2)
    const xml = mainXml(doc)
    expect(xml).toMatch(
      /<w:del w:id="\d+" w:author="Tester" w:date="2026-01-01T00:00:00Z"><w:r><w:rPr><w:b\/><\/w:rPr><w:delText[^>]*>brown<\/w:delText>/
    )
    expect(xml).toMatch(
      /<w:ins w:id="\d+" w:author="Tester"[^>]*><w:r><w:rPr><w:b\/><\/w:rPr><w:t>red<\/w:t><\/w:r><\/w:ins>/
    )
    expect(textOf(reopen(doc))).toBe('The quick red fox')
  })

  it('tracked insertion and deletion in the middle of a run', () => {
    const doc = openSpec(p(r('alpha beta gamma'), 'AAAA0005'))
    replaceParagraphText(doc, 'AAAA0005', 'alpha gamma delta', { tracked })
    expect(textOf(doc)).toBe('alpha gamma delta')
    const xml = mainXml(doc)
    expect(xml).toContain('<w:delText xml:space="preserve">beta </w:delText>')
    expect(xml).toMatch(/<w:ins[^>]*><w:r><w:t xml:space="preserve"> delta<\/w:t><\/w:r><\/w:ins>/)
  })

  it('deleting own tracked insertion removes it physically', () => {
    const doc = openSpec(p(r('one two'), 'AAAA0006'))
    replaceParagraphText(doc, 'AAAA0006', 'one big two', { tracked })
    replaceParagraphText(doc, 'AAAA0006', 'one two', { tracked })
    expect(mainXml(doc)).not.toContain('big')
    expect(textOf(doc)).toBe('one two')
  })

  it('handles tabs and line breaks, CJK text', () => {
    const doc = openSpec(p(`${r('第一章')}<w:r><w:tab/></w:r>${r('绪论')}`, 'AAAA0007'))
    replaceParagraphText(doc, 'AAAA0007', '第一章\t引言与背景\n小结')
    expect(textOf(doc)).toBe('第一章\t引言与背景\n小结')
    expect(mainXml(doc)).toContain('<w:br/>')
  })

  it('assigns a paraId when missing', () => {
    const doc = openSpec(p(r('no id')))
    const summary = replaceParagraphText(doc, { index: 0 }, 'has id')
    expect(summary.paraIdAssigned).toBe(true)
    expect(summary.paraId).toMatch(/^[0-7][0-9A-F]{7}$/)
    expect(replaceParagraphText(doc, summary.paraId, 'has id now').changed).toBe(true)
  })

  it('stale hash is refused', () => {
    const doc = openSpec(p(r('text'), 'AAAA0008'))
    expect(() => replaceParagraphText(doc, 'AAAA0008', 'x', { expectedHash: 'deadbeef' })).toThrow(/hash mismatch/)
  })

  it('edits text inside hyperlinks and inline content controls', () => {
    const doc = openSpec(
      p(
        `${r('Visit ')}<w:hyperlink r:id="rId9">${r('our site', '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink><w:sdt><w:sdtPr><w:tag w:val="x"/></w:sdtPr><w:sdtContent>${r(' today')}</w:sdtContent></w:sdt>`,
        'AAAA0009'
      )
    )
    replaceParagraphText(doc, 'AAAA0009', 'Visit our new site tomorrow')
    expect(textOf(doc)).toBe('Visit our new site tomorrow')
    expect(mainXml(doc)).toContain('<w:hyperlink r:id="rId9">')
  })
})

describe('replaceRange / findReplace / replaceMany', () => {
  it('replaceRange across runs', () => {
    const doc = openSpec(p(r('abc') + r('def', '<w:i/>') + r('ghi'), 'BBBB0001'))
    replaceRange(doc, 'BBBB0001', 2, 7, 'XY')
    expect(textOf(doc)).toBe('abXYhi')
  })

  it('findReplace across runs and skips protected', () => {
    const doc = openSpec(
      p(r('neural net') + r('work models'), 'CCCC0001') +
        p(`<w:fldSimple w:instr=" REF x "><w:r><w:t>network</w:t></w:r></w:fldSimple>${r(' network')}`, 'CCCC0002')
    )
    const summary = findReplace(doc, { find: 'network', replace: 'NETWORK' })
    expect(summary.replacements).toBe(2)
    expect(summary.skippedProtected).toBe(1)
    expect(textOf(doc, 0)).toBe('neural NETWORK models')
    expect(textOf(doc, 1)).toBe('network NETWORK')
  })

  it('findReplace tracked with regex', () => {
    const doc = openSpec(p(r('color colour'), 'CCCC0003'))
    findReplace(doc, { find: /colou?r/, replace: 'hue', tracked })
    expect(textOf(doc)).toBe('hue hue')
    expect(mainXml(doc)).toMatch(/<w:delText[^>]*>colour<\/w:delText>/)
  })

  it('replaceMany reports per-item results', () => {
    const doc = openSpec(p(r('one'), 'DDDD0001') + p(r('two'), 'DDDD0002'))
    const result = replaceMany(doc, [
      { paragraph: 'DDDD0001', newText: 'uno' },
      { paragraph: 'DDDD0002', find: 'missing', replace: 'x' },
      { paragraph: 'DDDD0002', start: 0, end: 3, text: 'dos' }
    ])
    expect(result.applied).toBe(2)
    expect(result.failed).toBe(1)
    expect(textOf(doc, 0)).toBe('uno')
    expect(textOf(doc, 1)).toBe('dos')
  })

  it('atomic replaceMany fails without changes', () => {
    const doc = openSpec(p(r('one'), 'DDDD0003') + p(r('two'), 'DDDD0004'))
    expect(() =>
      replaceMany(
        doc,
        [
          { paragraph: 'DDDD0003', newText: 'uno' },
          { paragraph: 'DDDD0004', find: 'missing', replace: 'x' }
        ],
        { atomic: true }
      )
    ).toThrow()
    expect(textOf(doc, 0)).toBe('one')
  })
})
