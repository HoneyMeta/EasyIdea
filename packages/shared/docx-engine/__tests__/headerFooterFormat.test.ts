import { describe, expect, it } from 'vitest'

import { executeDocxAction } from '../actions'
import { DocxDocument } from '../document'
import { validateDocx } from '../validate'
import { buildDocx, openSpec, p, r, SECT } from './helpers'

const BODY = p(r('正文第一段'), '00000001') + SECT

function headerXml(doc: DocxDocument): string {
  const part = doc.pkg.partNames().find((name) => /word\/header\d*\.xml$/.test(name))
  expect(part).toBeTruthy()
  return doc.pkg.getText(part as string)
}

describe('header/footer set: requested properties are applied and verified', () => {
  it('applies paragraph.alignment and reports it as verified', () => {
    const doc = openSpec(BODY)
    const result = executeDocxAction(doc, 'docx.offline.header.set', {
      text: '学位论文 页眉',
      sectionIndex: 0,
      paragraph: { alignment: 'center' }
    })
    expect(result.status).toBe('success')
    expect(result.data).toMatchObject({
      exactSectionTargetVerified: true,
      textVerified: true,
      formatVerified: true,
      requestedFormat: { alignment: 'center' }
    })
    expect(headerXml(doc)).toMatch(/<w:jc w:val="center"\/>/)
  })

  it('applies run formatting with 字号 names and CJK fonts', () => {
    const doc = openSpec(BODY)
    const result = executeDocxAction(doc, 'word.header.set', {
      text: '第3章 实验',
      sectionIndexes: [0],
      fontFamily: '宋体',
      fontSize: '小五',
      bold: true,
      align: 'right'
    })
    expect(result.status).toBe('success')
    expect(result.data).toMatchObject({ formatVerified: true, textVerified: true })
    const xml = headerXml(doc)
    expect(xml).toMatch(/<w:jc w:val="right"\/>/)
    expect(xml).toContain('w:eastAsia="宋体"')
    expect(xml).toContain('<w:sz w:val="18"/>')
    expect(xml).toMatch(/<w:b\/>/)
  })

  it('refuses an unknown alignment instead of silently ignoring it', () => {
    const doc = openSpec(BODY)
    const result = executeDocxAction(doc, 'docx.offline.header.set', {
      text: 'x',
      paragraph: { alignment: 'diagonal' }
    })
    expect(result.status).toBe('failed')
  })

  it('treats variants "all" as the variants that exist (no first/even page switch is added)', () => {
    const doc = openSpec(BODY)
    const result = executeDocxAction(doc, 'docx.offline.footer.set', { text: '页脚', variants: 'all' })
    expect(result.status).toBe('success')
    expect(result.data).toMatchObject({ variants: ['default'] })
    expect(doc.pkg.getText(doc.mainPart)).not.toContain('titlePg')
  })
})

describe('validateDocx', () => {
  it('does not parse binary parts (embedded OLE objects) as XML', () => {
    const bytes = buildDocx({
      body: BODY,
      parts: { 'word/embeddings/oleObject1.bin': '\u0000\u0001ÐÏ binary <not xml' },
      overrides: {
        '/word/embeddings/oleObject1.bin': 'application/vnd.openxmlformats-officedocument.oleObject'
      }
    })
    const issues = validateDocx(DocxDocument.open(bytes))
    expect(issues.filter((issue) => issue.code === 'xml-not-well-formed')).toEqual([])
  })

  it('still reports malformed XML parts', () => {
    const bytes = buildDocx({
      body: BODY,
      parts: { 'customXml/item9.xml': '<root><unclosed></root>' },
      overrides: { '/customXml/item9.xml': 'application/xml' }
    })
    const issues = validateDocx(DocxDocument.open(bytes))
    expect(issues.some((issue) => issue.code === 'xml-not-well-formed' && issue.part === 'customXml/item9.xml')).toBe(
      true
    )
  })
})
