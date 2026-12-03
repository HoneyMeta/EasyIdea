/**
 * Follow-ups of the E2E report on build e3d01ec01 (P2/P3): comment replies reach the rail, theme fonts
 * resolve, three-line tables keep their outer rules, new rows get widths and borders, body-level
 * markers stay invisible, display equations become their own paragraph.
 */
import './nodeTextCodec'

import { openDocx, validateDocx } from '@shared/docx-engine'
import { p, r, SECT } from '@shared/docx-engine/__tests__/helpers'
import type { Node as PMNode } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import { addRowAfter } from '@tiptap/pm/tables'
import { afterEach, describe, expect, it } from 'vitest'

import * as cmd from '../commands'
import { pmTableToModel } from '../convert'
import { EngineAdapter } from '../engine/docxEngineAdapter'
import { isInvisibleMarker } from '../schema'
import { cssFontList, resolveThemeFont, themeFontVars } from '../units'
import { buildPackage, destroyMounted, mountEditor } from './mounted'

afterEach(() => destroyMounted())

const BODY = [p(r('第一段'), '00000001'), p(r('第二段'), '00000002'), SECT].join('')

const THEME = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="T"><a:themeElements><a:fontScheme name="F"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/><a:font script="Hans" typeface="等线 Light"/></a:majorFont><a:minorFont><a:latin typeface="Cambria"/><a:ea typeface=""/><a:cs typeface=""/><a:font script="Hans" typeface="宋体"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`

function firstTable(doc: PMNode): { node: PMNode; pos: number } {
  let found: { node: PMNode; pos: number } | null = null
  doc.forEach((node, pos) => {
    if (!found && node.type.name === 'table') found = { node, pos }
  })
  if (!found) throw new Error('no table')
  return found
}

describe('E2E follow-ups', () => {
  const bytes = buildPackage(BODY)

  it('P2-8: a comment reply bumps the review version (the rail re-renders)', () => {
    const { controller, view, posIn } = mountEditor(bytes)
    const from = posIn('00000001')
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, from + 3)))
    const id = controller.addComment('请核对')
    expect(id).toBeTruthy()
    const before = controller.reviewVersion
    const reply = controller.replyComment(id as string, '已核对')
    expect(controller.reviewVersion).toBeGreaterThan(before)
    expect(controller.listComments().some((comment) => comment.id === reply && comment.parentId === id)).toBe(true)
    const edited = controller.reviewVersion
    controller.resolveComment(id as string)
    expect(controller.reviewVersion).toBeGreaterThan(edited)
  })

  it('P2-10 / P3: three-line borders render as outer rules; a new row gets widths and borders', async () => {
    const { controller, view, save, posIn } = mountEditor(bytes)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, posIn('00000001', 1))))
    controller.insertTable(2, 2)
    expect(controller.run(cmd.applyTableBorders('threeLine'))).toBe(true)
    const cells = Array.from(view.dom.querySelectorAll('table.docx-table td'))
    expect(cells).toHaveLength(4)
    const style = cells[0].getAttribute('style') ?? ''
    expect(style).toMatch(/--bt:\s*none/)
    expect(style).toMatch(/--bt-edge:\s*[\d.]+px solid/)
    expect(style).toMatch(/--bb:\s*[\d.]+px solid/) // header rule
    expect(cells[3].getAttribute('style')).toMatch(/--bb-edge:\s*[\d.]+px solid/)

    expect(controller.run(addRowAfter)).toBe(true)
    const { node } = firstTable(view.state.doc)
    expect(node.childCount).toBe(3)
    node.forEach((row) => row.forEach((cell) => expect(cell.attrs.tableBorders).toBeTruthy()))
    const model = pmTableToModel(node)
    for (const row of model.rows) for (const cell of row.cells) expect(cell.props.widthTwips).toBeGreaterThan(0)

    const saved = await save()
    expect(controller.lastError).toBeNull()
    expect(validateDocx(openDocx(saved)).filter((issue) => issue.code === 'empty-cell')).toEqual([])
  })

  it('P2-12: body-level markers are invisible', () => {
    expect(isInvisibleMarker('w:bookmarkEnd')).toBe(true)
    expect(isInvisibleMarker('bookmarkStart')).toBe(true)
    expect(isInvisibleMarker('w:sdt')).toBe(false)
  })

  it('P2-13: theme fonts resolve from the theme part', () => {
    const themed = buildPackage(BODY, {
      parts: { 'word/theme/theme1.xml': THEME },
      documentRels:
        '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>',
      overrides:
        '<Override PartName="/word/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>'
    })
    const engine = new EngineAdapter()
    const fonts = engine.getEditorModel(engine.open(themed)).themeFonts
    expect(fonts).toMatchObject({ minorAscii: 'Cambria', minorEastAsia: '宋体', majorEastAsia: '等线 Light' })
    const { controller } = mountEditor(themed)
    expect(controller.styles.themeFonts?.minorEastAsia).toBe('宋体')
    expect(resolveThemeFont('theme:minorEastAsia', fonts)).toBe('宋体')
    expect(resolveThemeFont('theme:minorEastAsia')).toBe('等线')
    expect(resolveThemeFont('宋体', fonts)).toBe('宋体')
    expect(cssFontList('theme:minorEastAsia')).toMatch(/^var\(--docx-theme-minorEastAsia, /)
    expect(themeFontVars(fonts)['--docx-theme-minorEastAsia']).toContain('SimSun')
  })

  it('P3: a display equation becomes its own paragraph', async () => {
    const { controller, view, save, posIn } = mountEditor(bytes)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, posIn('00000001', 3))))
    expect(controller.insertEquation('x^2+y^2=z^2', { display: true })).toBe(true)
    expect(controller.lastError).toBeNull()
    const blocks: PMNode[] = []
    view.state.doc.forEach((node) => blocks.push(node))
    expect(blocks).toHaveLength(3)
    expect(blocks[0].textContent).toBe('第一段')
    let display = false
    blocks[1].forEach((child) => {
      if (child.attrs.kind === 'math' && child.attrs.data?.display) display = true
    })
    expect(display).toBe(true)
    const saved = await save()
    const engine = new EngineAdapter()
    expect(engine.getEditorModel(engine.open(saved)).blocks.filter((block) => block.type === 'paragraph')).toHaveLength(
      3
    )
  })
})
