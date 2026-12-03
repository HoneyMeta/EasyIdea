/**
 * Layout rules measured against Microsoft Word (PDF export of probe documents): the default style
 * without a w:default flag, contextual spacing, CJK / Latin spacing, autofit tables with placeholder
 * grids and cell borders of "none".
 */
import './nodeTextCodec'

import { p, r, W_DECLS } from '@shared/docx-engine/__tests__/helpers'
import { afterEach, describe, expect, it } from 'vitest'

import { isPlaceholderGrid } from '../schema'
import { buildPackage, destroyMounted, mountEditor } from './mounted'

afterEach(() => destroyMounted())

const styles = (extra = '') =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W_DECLS}><w:docDefaults><w:rPrDefault/><w:pPrDefault/></w:docDefaults>` +
  // generated documents (docx.js) define Normal without w:default="1"; Word still uses it
  '<w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial"/><w:sz w:val="24"/></w:rPr></w:style>' +
  `${extra}</w:styles>`

const LIST =
  '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="120" w:after="120"/><w:contextualSpacing/></w:pPr></w:style>'

function mount(body: string, extraStyles = '') {
  return mountEditor(buildPackage(body, { parts: { 'word/styles.xml': styles(extraStyles) } }))
}

describe('Word layout rules', () => {
  it('uses "Normal" for unstyled paragraphs when no style is flagged default', () => {
    const { view } = mount(p(r('正文 text'), '00000001'))
    const para = view.dom.querySelector<HTMLElement>(':scope > p')
    expect(Number.parseFloat(para?.style.fontSize ?? '')).toBe(16)
    expect(para?.getAttribute('style')).toMatch(/Arial/)
  })

  it('collapses paragraph spacing and drops it between same-style contextual paragraphs', () => {
    const list = '<w:pPr><w:pStyle w:val="ListParagraph"/></w:pPr>'
    const { view } = mount(p(r('一'), '00000001', list) + p(r('二'), '00000002', list) + p(r('三'), '00000003'), LIST)
    const [first, second, third] = Array.from(view.dom.querySelectorAll<HTMLElement>(':scope > p'))
    const px = (value: string) => Number.parseFloat(value || '0')
    // spacing is margins (they collapse to the larger one, as in Word), not padding
    expect(px(first.style.marginTop)).toBe(8)
    expect(px(first.style.paddingTop)).toBe(0)
    // same style next to each other: no space between them
    expect(px(first.style.marginBottom)).toBe(0)
    expect(px(second.style.marginTop)).toBe(0)
    // the next paragraph has another style: the list paragraph keeps its space after
    expect(px(second.style.marginBottom)).toBe(8)
    expect(px(third.style.marginTop)).toBe(0)
  })

  it('puts a quarter em between CJK and Latin letters or digits, not around punctuation or math', () => {
    const { view } = mount(p(r('中文ABC中文123，中,文'), '00000001'))
    const spaced = Array.from(view.dom.querySelectorAll('.docx-autospace')).map((el) => el.textContent)
    // 文|A, C|中, 文|1 — not after the full-width comma, nor around the ASCII one
    expect(spaced).toEqual(['A', '中', '1'])
  })

  it('lays out tables with placeholder grids automatically at their pct width', () => {
    expect(isPlaceholderGrid([100, 100, 100, 100])).toBe(true)
    expect(isPlaceholderGrid([2000, 3000])).toBe(false)
    const cell = (text: string) =>
      `<w:tc><w:tcPr><w:tcBorders><w:top w:val="none"/><w:bottom w:val="none"/></w:tcBorders></w:tcPr>${p(r(text))}</w:tc>`
    const table =
      '<w:tbl><w:tblPr><w:tblW w:type="pct" w:w="100%"/><w:tblBorders><w:top w:val="single" w:sz="1" w:color="000000"/><w:bottom w:val="single" w:sz="1" w:color="000000"/></w:tblBorders></w:tblPr>' +
      '<w:tblGrid><w:gridCol w:w="100"/><w:gridCol w:w="100"/></w:tblGrid>' +
      `<w:tr>${cell('单位代码')}${cell('10475')}</w:tr></w:tbl>${p(r('后'))}`
    const { view } = mount(table)
    const el = view.dom.querySelector<HTMLTableElement>('table.docx-table')
    expect(el?.dataset.autofit).toBe('1')
    expect(el?.style.tableLayout).toBe('auto')
    expect(el?.style.width).toBe('100%')
    // a cell border of "none" does not hide the table's own edge rule (Word draws it)
    const td = el?.querySelector<HTMLElement>('td')
    expect(td?.style.getPropertyValue('--bt-edge')).toMatch(/solid/)
    expect(td?.style.getPropertyValue('--bb-edge')).toMatch(/solid/)
  })
})
