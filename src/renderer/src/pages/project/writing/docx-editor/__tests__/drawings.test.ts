/**
 * Shapes and text boxes (cover banners): position, fill and text-box content are read for display
 * only; the package stays byte-identical on a no-op save. Synthetic DrawingML and VML shapes, plus the
 * private corpus cover when DOCX_CORPUS_DIR is set.
 */
import './nodeTextCodec'

import fs from 'node:fs'
import path from 'node:path'

import { p, r, SECT } from '@shared/docx-engine/__tests__/helpers'
import { afterEach, describe, expect, it } from 'vitest'

import { EngineAdapter } from '../engine/docxEngineAdapter'
import type { AtomData, EditorBlock } from '../engine/types'
import { buildPackage, destroyMounted, mountEditor } from './mounted'

afterEach(() => destroyMounted())

const WPS = 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape'

const DRAWINGML_TEXT_BOX = `<w:r><w:drawing><wp:anchor behindDoc="0" distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="1" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:align>right</wp:align></wp:positionH><wp:positionV relativeFrom="margin"><wp:align>top</wp:align></wp:positionV><wp:extent cx="1828800" cy="914400"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="5" name="Text Box 5"/><a:graphic><a:graphicData uri="${WPS}"><wps:wsp xmlns:wps="${WPS}"><wps:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="1F4E79"/></a:solidFill></wps:spPr><wps:txbx><w:txbxContent><w:p><w:r><w:t>框内文字</w:t></w:r></w:p></w:txbxContent></wps:txbx><wps:bodyPr anchor="ctr"/></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`

const VML_BANNER = `<w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml" id="s1" style="position:absolute;left:0;margin-left:-44.8pt;margin-top:19.1pt;width:395.2pt;height:45.5pt;z-index:251657728;mso-position-horizontal-relative:text;mso-position-vertical-relative:text;v-text-anchor:middle" fillcolor="#d7000f" stroked="f"><v:textbox><w:txbxContent><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:color w:val="FFFFFF"/><w:sz w:val="28"/></w:rPr><w:t>标题横幅</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r>`

const VML_INVISIBLE = `<w:r><w:pict><v:rect xmlns:v="urn:schemas-microsoft-com:vml" style="position:absolute;margin-left:14.15pt;margin-top:182.6pt;width:7.15pt;height:22.75pt;z-index:251656704;mso-position-horizontal-relative:page;mso-position-vertical-relative:page" filled="f" stroked="f"/></w:pict></w:r>`

const BODY = [
  p(r('封面') + DRAWINGML_TEXT_BOX, '00000001'),
  p(VML_BANNER + r('正文') + VML_INVISIBLE, '00000002'),
  SECT
].join('')

function drawingData(blocks: EditorBlock[]): AtomData[] {
  const out: AtomData[] = []
  const visit = (list: EditorBlock[]) => {
    for (const block of list) {
      if (block.type === 'paragraph') {
        for (const item of block.items) if (item.type === 'atom' && item.kind === 'drawing') out.push(item.data)
      } else if (block.type === 'table') {
        for (const row of block.rows) for (const cell of row.cells) visit(cell.blocks)
      }
    }
  }
  visit(blocks)
  return out
}

describe('shapes and text boxes', () => {
  const bytes = buildPackage(BODY)

  it('reads position, fill and text of DrawingML and VML shapes', () => {
    const engine = new EngineAdapter()
    const [box, banner, helper] = drawingData(engine.getEditorModel(engine.open(bytes)).blocks)
    expect(box.anchor).toMatchObject({
      hRelative: 'page',
      hAlign: 'right',
      vRelative: 'margin',
      vAlign: 'top',
      wrap: 'none',
      behindText: false
    })
    expect(box.fill).toBe('#1f4e79')
    expect(box.textAnchor).toBe('middle')
    expect(box.textBox).toEqual([{ text: '框内文字' }])

    expect(banner.floating).toBe(true)
    expect(banner.anchor).toMatchObject({
      hRelative: 'column',
      hOffsetEmu: Math.round(-44.8 * 12700),
      vRelative: 'paragraph',
      vOffsetEmu: Math.round(19.1 * 12700),
      wrap: 'none'
    })
    expect(banner.widthEmu).toBe(Math.round(395.2 * 12700))
    expect(banner.fill).toBe('#d7000f')
    expect(banner.textAnchor).toBe('middle')
    expect(banner.textBox).toEqual([{ text: '标题横幅', align: 'center', bold: true, size: 28, color: '#ffffff' }])
    // a layout helper without fill or outline draws nothing
    expect(helper.invisible).toBe(true)
    expect(helper.anchor).toMatchObject({ hRelative: 'page', vRelative: 'page', wrap: 'none' })
    expect(helper.fill).toBeUndefined()
  })

  it('renders text boxes read-only out of the flow and saves byte-identical', async () => {
    const { view, save } = mountEditor(bytes)
    const shapes = Array.from(view.dom.querySelectorAll<HTMLElement>('.docx-shape'))
    expect(shapes.map((shape) => shape.textContent)).toEqual(['框内文字', '标题横幅'])
    for (const shape of shapes) {
      expect(shape.classList.contains('docx-drawing-anchored')).toBe(true)
      expect(shape.getAttribute('contenteditable')).toBe('false')
    }
    expect(shapes[0].dataset).toMatchObject({ hRel: 'page', hAlign: 'right', vRel: 'margin', vAlign: 'top' })
    expect(shapes[1].getAttribute('style')).toMatch(/background:\s*(#d7000f|rgb\(215, 0, 15\))/)
    expect(view.dom.querySelector('.docx-drawing-placeholder')).toBeNull()
    expect(view.dom.querySelectorAll('.docx-drawing-invisible')).toHaveLength(1)
    const saved = await save()
    expect(Buffer.from(saved).equals(Buffer.from(bytes))).toBe(true)
  })

  const corpus = process.env.DOCX_CORPUS_DIR
  const cover =
    corpus && fs.existsSync(corpus) ? fs.readdirSync(corpus).find((name) => name.startsWith('09')) : undefined
  it.skipIf(!cover)('corpus cover: shapes with text and floating pictures are positioned', () => {
    const engine = new EngineAdapter()
    const drawings = drawingData(
      engine.getEditorModel(engine.open(new Uint8Array(fs.readFileSync(path.join(corpus as string, cover as string)))))
        .blocks
    )
    // a filled shape carrying text, and a floating picture placed against the page
    expect(drawings.some((data) => data.fill && data.textBox?.some((para) => para.text.trim()))).toBe(true)
    expect(drawings.some((data) => data.mediaPart && data.anchor?.hRelative === 'page')).toBe(true)
  })
})
