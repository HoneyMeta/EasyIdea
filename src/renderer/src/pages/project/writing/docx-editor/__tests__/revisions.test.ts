/**
 * Accept / reject of tracked changes through a mounted editor on the real engine: the saved package
 * must contain exactly the revisions that were not resolved (synthetic documents, and the private
 * tracked-change corpus files when DOCX_CORPUS_DIR is set).
 */
import './nodeTextCodec'

import fs from 'node:fs'
import path from 'node:path'

import { listRevisions, openDocx } from '@shared/docx-engine'
import { documentXml, p, r, SECT, STYLES_XML } from '@shared/docx-engine/__tests__/helpers'
import { createZipEntry, writeZip } from '@shared/docx-engine/zip'
import { TextSelection } from '@tiptap/pm/state'
import { afterEach, describe, expect, it } from 'vitest'

import { DocxEditorController } from '../controller'
import { EngineAdapter } from '../engine/docxEngineAdapter'

// jsdom has no layout: give ranges empty rects so scrollIntoView (undo/redo) works
if (typeof Range !== 'undefined' && !Range.prototype.getClientRects) {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () =>
    ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
}

const controllers: DocxEditorController[] = []
afterEach(() => {
  for (const controller of controllers.splice(0)) controller.destroy()
})

const ins = (id: number, text: string, author = '导师') =>
  `<w:ins w:id="${id}" w:author="${author}" w:date="2026-01-01T00:00:00Z">${r(text)}</w:ins>`
const del = (id: number, text: string, author = '导师') =>
  `<w:del w:id="${id}" w:author="${author}" w:date="2026-01-01T00:00:00Z"><w:r><w:delText xml:space="preserve">${text}</w:delText></w:r></w:del>`

const BODY = [
  p(r('甲') + ins(11, '插入一') + r('乙') + del(12, '删除一') + r('丙'), '00000001'),
  p(r('丁') + ins(13, '插入二') + del(14, '删除二'), '00000002'),
  p(
    `<w:r><w:rPr><w:b/><w:rPrChange w:id="15" w:author="导师" w:date="2026-01-01T00:00:00Z"><w:rPr/></w:rPrChange></w:rPr><w:t>改格式</w:t></w:r>`,
    '00000003'
  ),
  p(r('戊') + `<w:hyperlink w:anchor="_Toc1">${r('链接')}</w:hyperlink>`, '00000004'),
  SECT
].join('')

async function open(bytes: Uint8Array) {
  const saved: Uint8Array[] = []
  const controller = new DocxEditorController({
    engine: new EngineAdapter(),
    bytes,
    author: '我',
    onSave: (data) => {
      saved.push(data)
    }
  })
  controllers.push(controller)
  const host = document.createElement('div')
  document.body.appendChild(host)
  controller.mount(host)
  const view = controller.view!
  const save = async () => {
    expect(await controller.save()).toBe(true)
    return saved[saved.length - 1]
  }
  /**
   * Editor revision marks carry the engine's unique revision key (w:id can be shared by several
   * revisions); map a w:id of these fixtures to the key of the (first) revision using it.
   */
  const keyOf = (id: string): string =>
    listRevisions((controller.doc as { doc: Parameters<typeof listRevisions>[0] }).doc).find((info) => info.id === id)
      ?.revisionKey ?? id
  /** Put the cursor inside the first text carrying a revision mark with this w:id. */
  const cursorOn = (id: string): boolean => {
    const key = keyOf(id)
    let found = -1
    view.state.doc.descendants((node, pos) => {
      if (found >= 0) return false
      if (node.isText && node.marks.some((mark) => mark.attrs.id === key)) found = node.nodeSize > 1 ? pos + 1 : pos
      return true
    })
    if (found < 0) return false
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, found)))
    return true
  }
  return { controller, view, save, cursorOn, keyOf }
}

/** Minimal package written with the engine's own ZIP writer (fflate misbehaves under jsdom). */
function buildPackage(body: string): Uint8Array {
  const text = (value: string) => new Uint8Array(Buffer.from(value, 'utf8'))
  const files: Record<string, string> = {
    '[Content_Types].xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
    '_rels/.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml': documentXml(body),
    'word/_rels/document.xml.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    'word/styles.xml': STYLES_XML
  }
  return writeZip(Object.entries(files).map(([name, xml]) => createZipEntry(name, text(xml))))
}

const ids = (bytes: Uint8Array) => [...new Set(listRevisions(openDocx(bytes)).map((info) => info.id))].sort()

describe('accept / reject reaches the package', () => {
  const bytes = buildPackage(BODY)

  it('accepts one insertion and rejects one deletion by cursor', async () => {
    const { controller, save, cursorOn } = await open(bytes)
    expect(cursorOn('11')).toBe(true)
    expect(controller.resolveRevisionAtSelection(true)).toBe(true)
    expect(cursorOn('12')).toBe(true)
    expect(controller.resolveRevisionAtSelection(false)).toBe(true)
    const saved = await save()
    expect(ids(saved)).toEqual(['13', '14', '15'])

    const model = new EngineAdapter()
    const doc = model.open(saved)
    const first = model.getBlock(doc, '00000001')
    expect(
      first?.type === 'paragraph' && first.items.map((item) => (item.type === 'text' ? item.text : '')).join('')
    ).toBe('甲插入一乙删除一丙')
  })

  it('rejects an insertion and accepts a deletion by selection, incl. a formatting change', async () => {
    const { controller, view, save } = await open(bytes)
    // select paragraphs 2 and 3 entirely
    let from = 0
    let to = 0
    view.state.doc.forEach((node, pos, index) => {
      if (index === 1) from = pos + 1
      if (index === 2) to = pos + node.nodeSize - 1
    })
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)))
    expect(controller.resolveRevisionAtSelection(false)).toBe(true)
    expect(ids(await save())).toEqual(['11', '12'])
  })

  it('accepts all revisions of every kind', async () => {
    const { controller, save } = await open(bytes)
    controller.acceptAllRevisions()
    expect(ids(await save())).toEqual([])
  })

  it('write-back applies mark-only revision changes made by any transaction (undo, plugins, API)', async () => {
    const { controller, view, save, keyOf } = await open(bytes)
    const wanted = new Map([
      [keyOf('11'), '11'],
      [keyOf('12'), '12']
    ])
    const ranges = new Map<string, { from: number; to: number }>()
    view.state.doc.descendants((node, pos) => {
      for (const mark of node.marks) {
        const id = wanted.get(mark.attrs.id)
        if (node.isText && id) ranges.set(id, { from: pos, to: pos + node.nodeSize })
      }
      return true
    })
    const tr = view.state.tr
    const ins = ranges.get('11') as { from: number; to: number }
    const del = ranges.get('12') as { from: number; to: number }
    tr.removeMark(ins.from, ins.to, controller.schema.marks.insertion) // = accept insertion 11
    tr.removeMark(del.from, del.to, controller.schema.marks.deletion) // = reject deletion 12
    tr.setMeta('docx-no-track', true)
    view.dispatch(tr)
    controller.flush()
    expect(controller.lastError).toBeNull()
    expect(ids(await save())).toEqual(['13', '14', '15'])
  })
  it('refuses nothing silently: removing a link in the editor removes the w:hyperlink', async () => {
    const { controller, view, save } = await open(bytes)
    let start = -1
    view.state.doc.descendants((node, pos) => {
      if (start < 0 && node.isText && node.marks.some((mark) => mark.type.name === 'link')) start = pos
      return start < 0
    })
    view.dispatch(view.state.tr.removeMark(start, start + 2, controller.schema.marks.link))
    controller.flush()
    expect(controller.lastError).toBeNull()
    const saved = await save()
    expect(new TextDecoder().decode(saved).length).toBeGreaterThan(0)
    const adapter = new EngineAdapter()
    const reopened = adapter.getBlock(adapter.open(saved), '00000004')
    expect(reopened?.type === 'paragraph' && reopened.items.some((item) => item.link)).toBe(false)
  })
})

const dir = process.env.DOCX_CORPUS_DIR
const tracked = ['15-tracked-thesis-zh.docx', '16-tracked-ieee.docx'].filter(
  (name) => dir && fs.existsSync(path.join(dir, name))
)

describe.skipIf(!tracked.length)('accept / reject on tracked corpus documents', () => {
  for (const name of tracked) {
    it(`accept one, reject one, accept all: ${name}`, async () => {
      const bytes = new Uint8Array(fs.readFileSync(path.join(dir as string, name)))
      const before = listRevisions(openDocx(bytes))
      // documents reuse w:id values; the editor resolves by revision key, but these w:id based
      // expectations need revisions whose id is unique
      const unique = (info: (typeof before)[number]) => before.filter((other) => other.id === info.id).length === 1
      const insertion = before.find((info) => info.type === 'insertion' && info.text && unique(info))
      const deletion = before.find((info) => info.type === 'deletion' && info.text && unique(info))
      expect(insertion && deletion).toBeTruthy()
      const { controller, save, cursorOn } = await open(bytes)
      const t0 = performance.now()
      expect(cursorOn(insertion!.id)).toBe(true)
      expect(controller.resolveRevisionAtSelection(true)).toBe(true)
      expect(cursorOn(deletion!.id)).toBe(true)
      expect(controller.resolveRevisionAtSelection(false)).toBe(true)
      const resolveMs = performance.now() - t0
      const afterOne = ids(await save())
      const expected = before
        .map((info) => info.id)
        .filter((id) => id !== insertion!.id && id !== deletion!.id)
        .sort()
      const wanted = [...new Set(expected)]
      expect({
        missing: wanted.filter((id) => !afterOne.includes(id)),
        extra: afterOne.filter((id) => !wanted.includes(id)),
        picked: [insertion!.id, deletion!.id]
      }).toEqual({ missing: [], extra: [], picked: [insertion!.id, deletion!.id] })
      controller.acceptAllRevisions()
      expect(ids(await save())).toEqual([])
      console.log(name, `revisions=${before.length} acceptOne+rejectOne=${Math.round(resolveMs)}ms`)
    }, 120000)
  }
})

const signature = (bytes: Uint8Array) =>
  listRevisions(openDocx(bytes))
    .map((info) => `${info.type}:${info.id}:${info.author ?? ''}:${info.text ?? ''}`)
    .sort()

const paragraphText = (bytes: Uint8Array, paraId: string): string => {
  const adapter = new EngineAdapter()
  const block = adapter.getBlock(adapter.open(bytes), paraId)
  return block?.type === 'paragraph'
    ? block.items.map((item) => (item.type === 'text' && !item.deletion ? item.text : '')).join('')
    : ''
}

describe('undo / redo of accept and reject', () => {
  const bytes = buildPackage(BODY)

  it('accept one → undo → redo, with text edits on both sides staying intact', async () => {
    const { controller, view, save, cursorOn } = await open(bytes)
    const typeAt = (paraId: string, text: string) => {
      let at = -1
      view.state.doc.forEach((node, pos) => {
        if (node.attrs.paraId === paraId) at = pos + 1
      })
      view.dispatch(view.state.tr.insertText(text, at))
      controller.closeGroup()
    }
    typeAt('00000004', 'A前')
    expect(cursorOn('11')).toBe(true)
    expect(controller.resolveRevisionAtSelection(true)).toBe(true)
    typeAt('00000004', 'B后')
    let saved = await save()
    expect(ids(saved)).toEqual(['12', '13', '14', '15'])
    expect(paragraphText(saved, '00000004')).toBe('B后A前戊链接')

    controller.undo() // the second edit
    controller.undo() // the accept
    saved = await save()
    expect(ids(saved)).toEqual(['11', '12', '13', '14', '15'])
    expect(paragraphText(saved, '00000004')).toBe('A前戊链接')
    expect(controller.lastError).toBeNull()

    controller.redo() // accept again
    controller.redo() // the second edit again
    saved = await save()
    expect(ids(saved)).toEqual(['12', '13', '14', '15'])
    expect(paragraphText(saved, '00000004')).toBe('B后A前戊链接')
    expect(paragraphText(saved, '00000001')).toBe('甲插入一乙丙')
  })

  it('reject by selection and accept all are single undo steps', async () => {
    const { controller, view, save } = await open(bytes)
    let from = 0
    let to = 0
    view.state.doc.forEach((node, pos, index) => {
      if (index === 1) from = pos + 1
      if (index === 2) to = pos + node.nodeSize - 1
    })
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)))
    expect(controller.resolveRevisionAtSelection(false)).toBe(true)
    expect(ids(await save())).toEqual(['11', '12'])
    controller.acceptAllRevisions()
    expect(ids(await save())).toEqual([])
    controller.undo()
    expect(ids(await save())).toEqual(['11', '12'])
    expect(controller.lastError).toBeNull()
    controller.undo()
    expect(ids(await save())).toEqual(['11', '12', '13', '14', '15'])
    controller.redo()
    controller.redo()
    expect(ids(await save())).toEqual([])
    expect(controller.lastError).toBeNull()
  })

  it('accepting an AI proposal target can be undone (proposal, comment and target come back) and redone', async () => {
    const { controller, save } = await open(bytes)
    const target = controller.proposeReplacement({ sourceText: '戊', replacementText: '己', summary: 'test' })
    const proposed = await save()
    const aiRevisions = (data: Uint8Array) =>
      listRevisions(openDocx(data)).filter((info) => info.author === 'EasyIdea AI').length
    expect(aiRevisions(proposed)).toBe(2)
    expect(controller.listComments()).toHaveLength(1)

    expect(controller.acceptTarget(target.id)).toBe(true)
    let saved = await save()
    expect(aiRevisions(saved)).toBe(0)
    expect(paragraphText(saved, '00000004')).toBe('己链接')
    expect(controller.listComments()).toHaveLength(0)

    controller.undo()
    saved = await save()
    expect(aiRevisions(saved)).toBe(2)
    expect(controller.listComments()).toHaveLength(1)
    expect(controller.listTargets()[0]).toMatchObject({ status: 'proposal', revisionState: 'pending' })
    expect(controller.listTargets()[0].commentId).toBe(controller.listComments()[0].id)

    controller.redo()
    saved = await save()
    expect(aiRevisions(saved)).toBe(0)
    expect(paragraphText(saved, '00000004')).toBe('己链接')
    expect(controller.listComments()).toHaveLength(0)
    expect(controller.listTargets()[0]).toMatchObject({ status: 'accepted' })
    expect(controller.lastError).toBeNull()
  })
})

describe.skipIf(!tracked.includes('15-tracked-thesis-zh.docx'))('undo / redo on a tracked corpus document', () => {
  it('accept one and accept all, each undone and redone: 15-tracked-thesis-zh.docx', async () => {
    const bytes = new Uint8Array(fs.readFileSync(path.join(dir as string, '15-tracked-thesis-zh.docx')))
    const original = signature(bytes)
    const before = listRevisions(openDocx(bytes))
    const unique = (info: (typeof before)[number]) => before.filter((other) => other.id === info.id).length === 1
    const insertion = before.find((info) => info.type === 'insertion' && info.text && unique(info))
    const { controller, save, cursorOn } = await open(bytes)
    expect(cursorOn(insertion!.id)).toBe(true)
    const t0 = performance.now()
    expect(controller.resolveRevisionAtSelection(true)).toBe(true)
    const acceptMs = performance.now() - t0
    const afterOne = signature(await save())
    expect(afterOne.length).toBe(original.length - 1)
    const t1 = performance.now()
    controller.undo()
    const undoMs = performance.now() - t1
    expect(signature(await save())).toEqual(original)
    controller.redo()
    expect(signature(await save())).toEqual(afterOne)
    controller.acceptAllRevisions()
    expect(signature(await save())).toEqual([])
    controller.undo()
    expect(signature(await save())).toEqual(afterOne)
    controller.redo()
    expect(signature(await save())).toEqual([])
    expect(controller.lastError).toBeNull()
    console.log(`15: accept=${Math.round(acceptMs)}ms undo=${Math.round(undoMs)}ms`)
  }, 120000)
})
