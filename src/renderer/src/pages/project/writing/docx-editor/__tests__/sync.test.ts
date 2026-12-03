import { splitBlock } from '@tiptap/pm/commands'
import { redo, undo } from '@tiptap/pm/history'
import type { Node as PMNode } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import { addRowAfter, CellSelection, mergeCells } from '@tiptap/pm/tables'
import { describe, expect, it } from 'vitest'

import { pmBlocksToModel } from '../convert'
import type { EditorParagraph, EditorTable } from '../engine/types'
import { findParagraphPos } from '../sync'
import { setup, writes } from './fixtures'

function textPos(doc: PMNode, paraId: string, offset: number): number {
  const pos = findParagraphPos(doc, paraId)
  if (pos === null) throw new Error(`no paragraph ${paraId}`)
  return pos + 1 + offset
}

describe('docx editor write-back', () => {
  it('writes nothing when nothing changed', () => {
    const { view, sync, doc } = setup()
    const stats = sync.flush(view)
    expect(stats.paragraphEdits + stats.inserted + stats.deleted + stats.tablesReplaced).toBe(0)
    expect(writes(doc)).toEqual([])
  })

  it('rewrites only the edited paragraph and keeps its atoms by handle', () => {
    const { view, sync, doc, engine } = setup()
    const pos = textPos(view.state.doc, '00000002', 2)
    view.dispatch(view.state.tr.insertText('（水下）', pos))
    const stats = sync.flush(view)
    expect(stats.paragraphEdits).toBe(1)
    expect(writes(doc)).toEqual([{ op: 'applyParagraphEdit', id: '00000002' }])
    const block = engine.getBlock(doc, '00000002') as EditorParagraph
    expect(
      block.items.filter((item) => item.type === 'atom').map((item) => item.type === 'atom' && item.handle)
    ).toEqual(['bm1', 'f1', 'fn1', 'bm1e'])
    const call = doc.calls.find((entry) => entry.op === 'applyParagraphEdit') as {
      detail: { edit: Record<string, unknown> }
    }
    expect(Object.keys(call.detail.edit)).toEqual(['items'])
  })

  it('writes paragraph props without items when only formatting of the paragraph changed', () => {
    const { view, sync, doc } = setup()
    const pos = findParagraphPos(view.state.doc, '00000001') as number
    const node = view.state.doc.nodeAt(pos)!
    view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, props: { styleId: 'Heading2' } }))
    sync.flush(view)
    const call = doc.calls.find((entry) => entry.op === 'applyParagraphEdit') as {
      detail: { edit: Record<string, unknown> }
    }
    expect(call.detail.edit).toEqual({ props: { styleId: 'Heading2' } })
  })

  it('splitting a paragraph inserts a new paraId after it and edits the original', () => {
    const { view, sync, doc, engine } = setup()
    const pos = textPos(view.state.doc, '00000001', 3)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)))
    splitBlock(view.state, view.dispatch)
    const stats = sync.flush(view)
    expect(stats.inserted).toBe(1)
    expect(stats.paragraphEdits).toBe(1)
    const ops = writes(doc)
    expect(ops[0].op).toBe('insertParagraph')
    expect(ops[1]).toEqual({ op: 'applyParagraphEdit', id: '00000001' })
    const model = engine.getEditorModel(doc)
    expect((model.blocks[0] as EditorParagraph).items).toEqual([{ type: 'text', text: '第一章' }])
    expect((model.blocks[1] as EditorParagraph).items).toEqual([{ type: 'text', text: ' 绪论' }])
    expect((model.blocks[1] as EditorParagraph).paraId).toMatch(/^[0-9A-F]{8}$/)
    expect((model.blocks[1] as EditorParagraph).paraId).not.toBe('00000001')
    // PM and engine agree after the flush
    expect(pmBlocksToModel(view.state.doc).map((block) => block.type === 'paragraph' && block.paraId)).toEqual(
      model.blocks.map((block) => block.type === 'paragraph' && block.paraId)
    )
  })

  it('deleting a paragraph deletes exactly that block', () => {
    const { view, sync, doc } = setup()
    const pos = findParagraphPos(view.state.doc, '00000004') as number
    const node = view.state.doc.nodeAt(pos)!
    view.dispatch(view.state.tr.delete(pos, pos + node.nodeSize))
    sync.flush(view)
    expect(writes(doc)).toEqual([{ op: 'deleteBlock', id: '00000004' }])
  })

  it('undo after a flushed edit writes the original content back', () => {
    const { view, sync, doc, engine, model } = setup()
    const pos = textPos(view.state.doc, '00000002', 0)
    view.dispatch(view.state.tr.insertText('X', pos))
    sync.flush(view)
    undo(view.state, view.dispatch)
    sync.flush(view)
    expect(engine.getBlock(doc, '00000002')).toEqual(model.blocks[1])
    redo(view.state, view.dispatch)
    sync.flush(view)
    const items = (engine.getBlock(doc, '00000002') as EditorParagraph).items
    expect(items[0]).toEqual({ type: 'text', text: 'X' })
  })

  it('applies a bold mark as run formatting of the selected range only', () => {
    const { view, sync, doc, engine, schema } = setup()
    const from = textPos(view.state.doc, '00000008', 0)
    view.dispatch(view.state.tr.insertText('abcdef', from))
    view.dispatch(view.state.tr.addMark(from + 2, from + 4, schema.marks.bold.create({ value: true })))
    sync.flush(view)
    expect((engine.getBlock(doc, '00000008') as EditorParagraph).items).toEqual([
      { type: 'text', text: 'ab' },
      { type: 'text', text: 'cd', marks: { bold: true } },
      { type: 'text', text: 'ef' }
    ])
    expect(writes(doc)).toEqual([{ op: 'applyParagraphEdit', id: '00000008' }])
  })

  it('editing text in a table cell writes only that cell paragraph', () => {
    const { view, sync, doc } = setup()
    const pos = textPos(view.state.doc, '10000022', 2)
    view.dispatch(view.state.tr.insertText('!', pos))
    sync.flush(view)
    expect(writes(doc)).toEqual([{ op: 'applyParagraphEdit', id: '10000022' }])
  })

  it('adding a table row replaces the table structure and keeps vMerge cells', () => {
    const { view, sync, doc, engine } = setup()
    const pos = textPos(view.state.doc, '10000033', 0)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)))
    addRowAfter(view.state, view.dispatch)
    const stats = sync.flush(view)
    expect(stats.tablesReplaced).toBe(1)
    expect(stats.paragraphEdits).toBe(0)
    const table = engine.getBlock(doc, 'tbl1') as EditorTable
    expect(table.rows).toHaveLength(4)
    expect(table.rows[1].cells[0]).toMatchObject({ cellHandle: 'c21', props: { vMerge: 'continue' } })
    const newRow = table.rows[3]
    expect(newRow.cells).toHaveLength(3)
    // every paragraph in the table has a unique valid paraId on both sides
    const ids = table.rows.flatMap((row) =>
      row.cells.flatMap((cell) => cell.blocks.map((block) => (block as EditorParagraph).paraId))
    )
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('merging cells becomes a gridSpan in the engine table', () => {
    const { view, sync, doc, engine } = setup()
    const a3 = textPos(view.state.doc, '10000031', 0)
    const b3 = textPos(view.state.doc, '10000032', 0)
    const $a = view.state.doc.resolve(a3)
    const $b = view.state.doc.resolve(b3)
    const cellA = $a.before($a.depth - 1)
    const cellB = $b.before($b.depth - 1)
    view.dispatch(view.state.tr.setSelection(CellSelection.create(view.state.doc, cellA, cellB)))
    expect(mergeCells(view.state, view.dispatch)).toBe(true)
    sync.flush(view)
    const table = engine.getBlock(doc, 'tbl1') as EditorTable
    expect(table.rows[2].cells).toHaveLength(2)
    expect(table.rows[2].cells[0].props.gridSpan).toBe(2)
  })

  it('pasting a duplicate paragraph gets a fresh paraId', () => {
    const { view, sync, doc, engine } = setup()
    const pos = findParagraphPos(view.state.doc, '00000001') as number
    const node = view.state.doc.nodeAt(pos)!
    const end = view.state.doc.content.size
    view.dispatch(view.state.tr.insert(end, node))
    sync.flush(view)
    const model = engine.getEditorModel(doc)
    const last = model.blocks[model.blocks.length - 1] as EditorParagraph
    expect(last.paraId).not.toBe('00000001')
    expect(last.items).toEqual([{ type: 'text', text: '第一章 绪论' }])
    expect(writes(doc).map((op) => op.op)).toEqual(['insertParagraph'])
  })
})
