/**
 * A DocxEditorController mounted in jsdom on the real engine, for end-to-end editor tests.
 * Import this module first (it fixes jsdom's text codecs before fflate loads).
 */
import './nodeTextCodec'

import { documentXml, STYLES_XML } from '@shared/docx-engine/__tests__/helpers'
import { createZipEntry, writeZip } from '@shared/docx-engine/zip'

import { DocxEditorController } from '../controller'
import { EngineAdapter } from '../engine/docxEngineAdapter'

// jsdom has no layout: give ranges empty rects so scrollIntoView works
if (typeof Range !== 'undefined' && !Range.prototype.getClientRects) {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () =>
    ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
}

/** Minimal package written with the engine's own ZIP writer (fflate misbehaves under jsdom). */
export function buildPackage(
  body: string,
  extra: { parts?: Record<string, string>; documentRels?: string; overrides?: string } = {}
): Uint8Array {
  const text = (value: string) => new Uint8Array(Buffer.from(value, 'utf8'))
  const files: Record<string, string> = {
    '[Content_Types].xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      (extra.overrides ?? '') +
      '</Types>',
    '_rels/.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml': documentXml(body),
    'word/_rels/document.xml.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      (extra.documentRels ?? '') +
      '</Relationships>',
    'word/styles.xml': STYLES_XML,
    ...extra.parts
  }
  return writeZip(Object.entries(files).map(([name, xml]) => createZipEntry(name, text(xml))))
}

const mounted: DocxEditorController[] = []

export function destroyMounted(): void {
  for (const controller of mounted.splice(0)) controller.destroy()
}

export function mountEditor(bytes: Uint8Array) {
  const saved: Uint8Array[] = []
  const controller = new DocxEditorController({
    engine: new EngineAdapter(),
    bytes,
    author: '我',
    onSave: (data) => {
      saved.push(data)
    }
  })
  mounted.push(controller)
  const host = document.createElement('div')
  document.body.appendChild(host)
  controller.mount(host)
  const view = controller.view!
  const save = async (): Promise<Uint8Array> => {
    if (!(await controller.save())) throw new Error(`save failed: ${controller.lastError}`)
    return saved[saved.length - 1]
  }
  /** Document position at a visible-text offset inside the paragraph with this id. */
  const posIn = (paraId: string, offset = 0): number => {
    let at = -1
    view.state.doc.descendants((node, pos) => {
      if (at >= 0) return false
      if (node.type.name === 'paragraph') {
        if (node.attrs.paraId === paraId) at = pos + 1 + offset
        return false
      }
      return true
    })
    if (at < 0) throw new Error(`no paragraph ${paraId}`)
    return at
  }
  return { controller, view, save, posIn }
}
