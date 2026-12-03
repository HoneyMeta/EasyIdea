// @vitest-environment node
import { buildDocx, p, r, SECT } from '@shared/docx-engine/__tests__/helpers'
import { splitBlock } from '@tiptap/pm/commands'
import { history } from '@tiptap/pm/history'
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'
import { describe, expect, it } from 'vitest'

import * as cmd from '../commands'
import { modelToDoc, pmBlocksToModel } from '../convert'
import { EngineAdapter } from '../engine/docxEngineAdapter'
import type { EditorParagraph, EditorTable } from '../engine/types'
import { createDocxSchema } from '../schema'
import { StyleContext } from '../styleContext'
import { DocSync, findParagraphPos, type SyncView } from '../sync'
import { trackTransaction } from '../trackChanges'

const BODY = [
  p(r('第一章 绪论'), '00000001', '<w:pPr><w:pStyle w:val="Heading1"/></w:pPr>'),
  p(r('普通文本，') + r('加粗', '<w:b/>') + r('结束。'), '00000002'),
  p(r('没有 paraId 的段落')),
  `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders><w:top w:val="single" w:sz="12" w:space="0" w:color="auto"/><w:bottom w:val="single" w:sz="12" w:space="0" w:color="auto"/></w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr>${p(r('A1'), '00000011')}</w:tc><w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr>${p(r('B1'), '00000012')}</w:tc></w:tr><w:tr><w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr>${p(r('A2'), '00000021')}</w:tc><w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr>${p(r('B2'), '00000022')}</w:tc></w:tr></w:tbl>`,
  p(r('最后一段'), '00000003'),
  SECT
].join('')

function setup() {
  const bytes = buildDocx({ body: BODY })
  const adapter = new EngineAdapter()
  const doc = adapter.open(bytes)
  const model = adapter.getEditorModel(doc)
  const styles = new StyleContext(model)
  const schema = createDocxSchema({ styles, mediaUrl: () => null })
  const pmDoc = modelToDoc(schema, model.blocks)
  let state = EditorState.create({ doc: pmDoc, plugins: [history()] })
  const view: SyncView = {
    get state() {
      return state
    },
    dispatch(tr) {
      state = state.apply(tr)
    }
  }
  const sync = new DocSync(adapter, doc)
  sync.setBaseline(pmDoc)
  return { bytes, adapter, doc, model, styles, schema, view, sync }
}

const reopen = (adapter: EngineAdapter, bytes: Uint8Array) => {
  const doc = adapter.open(bytes)
  return { doc, model: adapter.getEditorModel(doc) }
}

const textOf = (block: EditorParagraph) => block.items.map((item) => (item.type === 'text' ? item.text : '')).join('')

describe('docx editor on the real engine', () => {
  it('model → ProseMirror → model is the identity and a no-op save is byte-identical', () => {
    const { bytes, adapter, doc, model, view, sync } = setup()
    expect(pmBlocksToModel(view.state.doc)).toEqual(model.blocks)
    const stats = sync.flush(view)
    expect(stats.paragraphEdits + stats.inserted + stats.deleted + stats.tablesReplaced).toBe(0)
    expect(adapter.save(doc)).toEqual(bytes)
  })

  it('keeps direct formatting as marks relative to the paragraph style', () => {
    const { model } = setup()
    const heading = model.blocks[0] as EditorParagraph
    expect(heading.props.styleId).toBe('Heading1')
    // bold comes from the heading style: no direct mark
    expect(heading.items).toEqual([{ type: 'text', text: '第一章 绪论' }])
    const body = model.blocks[1] as EditorParagraph
    expect(body.items.map((item) => item.type === 'text' && [item.text, item.marks])).toEqual([
      ['普通文本，', undefined],
      ['加粗', { bold: true }],
      ['结束。', undefined]
    ])
    // the paragraph without w14:paraId got one in memory
    expect((model.blocks[2] as EditorParagraph).paraId).toMatch(/^[0-9A-F]{8}$/)
    const table = model.blocks[3] as EditorTable
    expect(table.props.borders?.top).toMatchObject({ style: 'single', size: 12 })
  })

  it('writes back one edited paragraph and leaves the others byte-identical', () => {
    const { adapter, doc, view, sync, bytes } = setup()
    const before = reopen(adapter, bytes)
    const pos = (findParagraphPos(view.state.doc, '00000002') as number) + 1
    view.dispatch(view.state.tr.insertText('前缀', pos))
    sync.flush(view)
    const after = reopen(adapter, adapter.save(doc))
    expect(textOf(after.model.blocks[1] as EditorParagraph)).toBe('前缀普通文本，加粗结束。')
    // the bold run is still bold
    expect(
      (after.model.blocks[1] as EditorParagraph).items.find((item) => item.type === 'text' && item.text === '加粗')
    ).toMatchObject({
      marks: { bold: true }
    })
    for (const index of [0, 4]) expect(after.model.blocks[index]).toEqual(before.model.blocks[index])
  })

  it('splits a paragraph into a new paraId and keeps run formatting on both sides', () => {
    const { adapter, doc, view, sync } = setup()
    const pos = (findParagraphPos(view.state.doc, '00000002') as number) + 1 + '普通文本，加'.length
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)))
    splitBlock(view.state, view.dispatch)
    const stats = sync.flush(view)
    expect(stats.errors).toEqual([])
    const after = reopen(adapter, adapter.save(doc))
    const first = after.model.blocks[1] as EditorParagraph
    const second = after.model.blocks[2] as EditorParagraph
    expect(textOf(first)).toBe('普通文本，加')
    expect(textOf(second)).toBe('粗结束。')
    expect(second.paraId).not.toBe(first.paraId)
    expect(second.items[0]).toMatchObject({ text: '粗', marks: { bold: true } })
  })

  it('toggles bold as direct formatting and edits table cells in place', () => {
    const { adapter, doc, view, sync, styles } = setup()
    const start = (findParagraphPos(view.state.doc, '00000003') as number) + 1
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, start, start + 2)))
    cmd.toggleFlag(styles, 'bold')(view.state, view.dispatch)
    const cell = (findParagraphPos(view.state.doc, '00000022') as number) + 3
    view.dispatch(view.state.tr.insertText('!', cell))
    expect(sync.flush(view).errors).toEqual([])
    const after = reopen(adapter, adapter.save(doc))
    const last = after.model.blocks[4] as EditorParagraph
    expect(last.items[0]).toMatchObject({ text: '最后', marks: { bold: true } })
    const table = after.model.blocks[3] as EditorTable
    expect(textOf(table.rows[1].cells[1].blocks[0] as EditorParagraph)).toBe('B2!')
  })

  it('writes tracked insertions and deletions made in the editor as w:ins / w:del', () => {
    const { adapter, doc, view, sync } = setup()
    const at = (findParagraphPos(view.state.doc, '00000003') as number) + 1
    const track = (tr: Transaction) => view.dispatch(trackTransaction(tr, view.state, { author: '导师' }) ?? tr)
    track(view.state.tr.insertText('新增', at))
    track(view.state.tr.delete(at + 2, at + 4))
    expect(sync.flush(view).errors).toEqual([])
    const xml = new TextDecoder().decode(adapter.save(doc))
    void xml
    const after = reopen(adapter, adapter.save(doc))
    const items = (after.model.blocks[4] as EditorParagraph).items
    expect(items.find((item) => item.insertion)).toMatchObject({
      type: 'text',
      text: '新增',
      insertion: { author: '导师' }
    })
    expect(items.find((item) => item.deletion)).toMatchObject({
      type: 'text',
      text: '最后',
      deletion: { author: '导师' }
    })
  })

  it('anchors a comment through the engine and inserts a table from the editor', () => {
    const { adapter, doc, view, sync, schema } = setup()
    const { commentId } = adapter.addCommentAt(
      doc,
      { startParaId: '00000003', startOffset: 0, endParaId: '00000003', endOffset: 2 },
      { author: '我', text: '请核对' }
    )
    const table = cmd.createTableNode(schema, 2, 3, 9000, () => 'ABCDEF01')
    const end = view.state.doc.content.size
    view.dispatch(view.state.tr.insert(end, table))
    const stats = sync.flush(view)
    expect(stats.errors).toEqual([])
    const after = reopen(adapter, adapter.save(doc))
    expect(after.model.comments).toEqual([expect.objectContaining({ id: commentId, text: '请核对', author: '我' })])
    const markers = (after.model.blocks[4] as EditorParagraph).items
      .filter((item) => item.type === 'atom')
      .map((item) => item.type === 'atom' && item.kind)
    expect(markers).toEqual(['commentStart', 'commentEnd', 'commentRef'])
    const inserted = after.model.blocks.find((block, index) => index > 4 && block.type === 'table') as EditorTable
    expect(inserted.rows).toHaveLength(2)
    expect(inserted.rows[0].cells).toHaveLength(3)
  })

  it('writes an in-memory paraId only into the paragraph that is edited', () => {
    const { adapter, doc, view, sync, model } = setup()
    const virtualId = (model.blocks[2] as EditorParagraph).paraId
    const pos = (findParagraphPos(view.state.doc, virtualId) as number) + 1
    view.dispatch(view.state.tr.insertText('改', pos))
    expect(sync.flush(view).errors).toEqual([])
    const after = reopen(adapter, adapter.save(doc))
    // the edited paragraph now carries that id in the XML
    expect((after.model.blocks[2] as EditorParagraph).paraId).toBe(virtualId)
    expect(textOf(after.model.blocks[2] as EditorParagraph)).toBe('改没有 paraId 的段落')
  })

  it('edits comment text, inserts SEQ fields and section breaks through the engine', () => {
    const { adapter, doc } = setup()
    const { commentId } = adapter.addCommentAt(
      doc,
      { startParaId: '00000003', startOffset: 0, endParaId: '00000003', endOffset: 2 },
      { author: '我', text: '旧' }
    )
    adapter.upsertComment(doc, { id: commentId, author: '我', text: '新批注' })
    adapter.insertFieldAt(doc, { paraId: '00000003', offset: 0 }, 'SEQ 图 \\* ARABIC', '1')
    const action = adapter.runAction(doc, 'word.section.insertBreak', { paraId: '00000002', breakType: 'nextPage' })
    expect(action.ok).toBe(true)
    const after = reopen(adapter, adapter.save(doc))
    expect(after.model.comments.find((comment) => comment.id === commentId)?.text).toBe('新批注')
    const last = after.model.blocks.find(
      (block) => block.type === 'paragraph' && block.paraId === '00000003'
    ) as EditorParagraph
    expect(last.items.find((item) => item.type === 'atom' && item.kind === 'field')).toMatchObject({
      data: { fieldType: 'SEQ' }
    })
    expect(after.model.sections).toHaveLength(2)
    expect((after.model.blocks[1] as EditorParagraph).sectionIndex).toBe(0)
  })
})
