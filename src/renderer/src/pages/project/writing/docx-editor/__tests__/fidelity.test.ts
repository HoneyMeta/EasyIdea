/**
 * Visual fidelity details: document-grid line heights, Wingdings / Symbol characters, drop caps,
 * custom footnote marks and section columns / grid read from the package.
 */
import './nodeTextCodec'

import { p, r } from '@shared/docx-engine/__tests__/helpers'
import { afterEach, describe, expect, it } from 'vitest'

import { EngineAdapter } from '../engine/docxEngineAdapter'
import type { SectionModel } from '../engine/types'
import { paragraphCss, StyleContext } from '../styleContext'
import { symbolFontChar, twipsToPx } from '../units'
import { buildPackage, destroyMounted, mountEditor } from './mounted'

afterEach(() => destroyMounted())

const SECT_GRID =
  '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="851" w:footer="992" w:gutter="0"/><w:cols w:num="2" w:space="425" w:sep="1"/><w:docGrid w:type="lines" w:linePitch="312"/></w:sectPr>'

const px = (value: string | undefined) => Number.parseFloat(value ?? '')

describe('single line height per font', () => {
  const para = (font: string | undefined) => ({
    props: { spacing: { line: 276, lineRule: 'auto' as const } },
    run: { size: 22, fontAscii: font },
    headingLevel: null
  })

  it("uses the Latin font's own single-line height without a grid", () => {
    // Cambria 1.1724 x 1.15 multiple; Calibri via the default theme 1.2207 x 1.15
    expect(paragraphCss(para('Cambria'))['line-height']).toBe((1.1724 * 1.15).toFixed(3))
    expect(paragraphCss(para('theme:minorHAnsi'))['line-height']).toBe((1.2207 * 1.15).toFixed(3))
    expect(paragraphCss(para('theme:minorHAnsi'), { themeFonts: { minorHAnsi: 'Cambria' } })['line-height']).toBe(
      (1.1724 * 1.15).toFixed(3)
    )
  })

  it('keeps the general factor for unknown Latin fonts', () => {
    expect(paragraphCss(para('宋体'))['line-height']).toBe((1.25 * 1.15).toFixed(3))
    expect(paragraphCss(para(undefined))['line-height']).toBe((1.25 * 1.15).toFixed(3))
  })

  it('sizes lines with CJK text by the East-Asian font, as measured in Word', () => {
    // SimSun (also Word's substitute when the East-Asian font is a Latin one) 1.3; YaHei 1.7167
    expect(paragraphCss(para('Cambria'), { hasCjk: true })['line-height']).toBe((1.3 * 1.15).toFixed(3))
    const yahei = { ...para('Arial'), run: { size: 22, fontAscii: 'Arial', fontEastAsia: '微软雅黑' } }
    expect(paragraphCss(yahei, { hasCjk: true })['line-height']).toBe((1.7167 * 1.15).toFixed(3))
  })

  it('collapses paragraph spacing like Word unless the document adds it up', () => {
    const spaced = { props: { spacing: { before: 120, after: 240 } }, run: { size: 24 }, headingLevel: null }
    const collapsed = paragraphCss(spaced)
    expect([collapsed['margin-top'], collapsed['margin-bottom'], collapsed['padding-top']]).toEqual([
      '8.00px',
      '16.00px',
      undefined
    ])
    const added = paragraphCss(spaced, { addSpacing: true })
    expect([added['padding-top'], added['padding-bottom'], added['margin-top']]).toEqual([
      '8.00px',
      '16.00px',
      undefined
    ])
  })
})

describe('document grid line heights', () => {
  const grid = { linePitchPx: twipsToPx(312) } // 15.6 pt

  it('multiplies the grid pitch for "auto" spacing and snaps larger text to more pitches', () => {
    const base = { props: { spacing: { line: 300, lineRule: 'auto' as const } }, run: { size: 21 }, headingLevel: null }
    expect(px(paragraphCss(base, { grid })['line-height'])).toBeCloseTo(grid.linePitchPx * 1.25, 1)
    // a 20 pt run needs two pitches
    expect(px(paragraphCss(base, { grid, maxFontPx: (20 * 96) / 72 })['line-height'])).toBeCloseTo(
      grid.linePitchPx * 2 * 1.25,
      1
    )
    // exact spacing ignores the grid; at-least spacing never goes below one pitch
    const exact = { ...base, props: { spacing: { line: 240, lineRule: 'exact' as const } } }
    expect(px(paragraphCss(exact, { grid })['line-height'])).toBeCloseTo(16, 1)
    const atLeast = { ...base, props: { spacing: { line: 100, lineRule: 'atLeast' as const } } }
    expect(px(paragraphCss(atLeast, { grid })['line-height'])).toBeCloseTo(grid.linePitchPx, 1)
    // without a grid: unitless multiple as before
    expect(paragraphCss(base)['line-height']).toBe('1.563')
  })

  it('takes the grid when most sections use it', () => {
    const section = (docGrid?: SectionModel['docGrid']): SectionModel => ({
      index: 0,
      pageWidth: 11906,
      pageHeight: 16838,
      orientation: 'portrait',
      margins: { top: 1440, right: 1800, bottom: 1440, left: 1800, header: 851, footer: 992, gutter: 0 },
      headers: {},
      footers: {},
      docGrid
    })
    const model = { styles: [], numbering: {}, docDefaults: {} }
    const lines = { type: 'lines', linePitch: 312 }
    expect(new StyleContext({ ...model, sections: [section(lines)] }).docGrid?.linePitchPx).toBeCloseTo(20.8, 1)
    expect(new StyleContext({ ...model, sections: [section(), section(), section(lines)] }).docGrid).toBeNull()
    expect(new StyleContext({ ...model, sections: [section({ type: 'default' })] }).docGrid).toBeNull()
  })
})

describe('symbol fonts', () => {
  it('maps Wingdings / Symbol characters to Unicode', () => {
    expect(symbolFontChar('', 'Wingdings')).toBe('■')
    expect(symbolFontChar('', null)).toBe('▪')
    expect(symbolFontChar('§', 'Wingdings')).toBe('▪')
    expect(symbolFontChar('', 'Wingdings')).toBe('➢')
    expect(symbolFontChar('', 'Wingdings')).toBe('✓')
    expect(symbolFontChar('', 'Symbol')).toBe('•')
    expect(symbolFontChar('', 'Symbol')).toBe(' ')
    expect(symbolFontChar('a', null)).toBeNull()
    expect(symbolFontChar('中', 'Wingdings')).toBeNull()
  })
})

describe('package details shown in the editor', () => {
  const body =
    `<w:p w14:paraId="00000001"><w:pPr><w:framePr w:dropCap="drop" w:lines="3" w:wrap="around" w:vAnchor="text" w:hAnchor="text"/><w:spacing w:line="720" w:lineRule="exact"/></w:pPr>${r('U')}</w:p>` +
    p(r('NDERWATER acoustic target recognition'), '00000002') +
    `<w:p w14:paraId="00000003"><w:pPr><w:textAlignment w:val="center"/></w:pPr><w:r><w:footnoteReference w:customMarkFollows="1" w:id="1"/><w:sym w:font="Symbol" w:char="F02A"/></w:r>${r('署名')}</w:p>` +
    SECT_GRID

  it('reads columns and the document grid of a section', () => {
    const engine = new EngineAdapter()
    const [section] = engine.getEditorModel(engine.open(buildPackage(body))).sections
    expect(section.columns).toMatchObject({ count: 2, space: 425, separator: true })
    expect(section.docGrid).toEqual({ type: 'lines', linePitch: 312 })
  })

  it('floats drop caps, keeps custom footnote marks unnumbered and maps symbols', () => {
    const { view } = mountEditor(buildPackage(body))
    const paragraphs = Array.from(view.dom.querySelectorAll<HTMLElement>(':scope > p'))
    expect(paragraphs[0].dataset.dropCap).toBe('drop')
    expect(paragraphs[0].getAttribute('style')).toMatch(/float:\s*left/)
    expect(paragraphs[2].dataset.textAlignV).toBe('center')
    const ref = paragraphs[2].querySelector<HTMLElement>('.docx-note-ref')
    expect(ref?.dataset.customMark).toBe('1')
    expect(paragraphs[2].querySelector('.docx-sym')?.textContent).toBe('*')
  })
})
