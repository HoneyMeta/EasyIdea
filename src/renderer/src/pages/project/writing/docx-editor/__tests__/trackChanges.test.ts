import { joinBackward, splitBlock } from '@tiptap/pm/commands'
import { type EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'
import { describe, expect, it } from 'vitest'

import type { EditorParagraph } from '../engine/types'
import { findParagraphPos } from '../sync'
import { resolveRevisions, trackTransaction } from '../trackChanges'
import { para, setup } from './fixtures'

function tracked(view: ReturnType<typeof setup>['view'], author = '我') {
  return {
    get state(): EditorState {
      return view.state
    },
    dispatch(tr: Transaction): void {
      view.dispatch(trackTransaction(tr, view.state, { author, date: '2026-11-22T00:00:00Z' }) ?? tr)
    }
  }
}

function simpleSetup() {
  const result = setup({
    ...setup().model,
    blocks: [para('00000001', 'abcdef'), para('00000002', 'ghij')]
  })
  return result
}

const pos = (state: EditorState, paraId: string, offset: number): number =>
  (findParagraphPos(state.doc, paraId) as number) + 1 + offset

describe('track changes', () => {
  it('marks typed text as an insertion by the current author', () => {
    const { view, sync, engine, doc } = simpleSetup()
    const t = tracked(view)
    t.dispatch(t.state.tr.insertText('XY', pos(t.state, '00000001', 3)))
    sync.flush(view)
    expect((engine.getBlock(doc, '00000001') as EditorParagraph).items).toEqual([
      { type: 'text', text: 'abc' },
      { type: 'text', text: 'XY', insertion: { author: '我', date: '2026-11-22T00:00:00Z' } },
      { type: 'text', text: 'def' }
    ])
  })

  it('keeps deleted text visible as a deletion and moves the cursor on backspace', () => {
    const { view, sync, engine, doc } = simpleSetup()
    const t = tracked(view)
    const at = pos(t.state, '00000001', 4)
    t.dispatch(t.state.tr.setSelection(TextSelection.create(t.state.doc, at)))
    t.dispatch(t.state.tr.delete(at - 1, at))
    expect(t.state.selection.head).toBe(at - 1)
    sync.flush(view)
    expect((engine.getBlock(doc, '00000001') as EditorParagraph).items).toEqual([
      { type: 'text', text: 'abc' },
      { type: 'text', text: 'd', deletion: { author: '我', date: '2026-11-22T00:00:00Z' } },
      { type: 'text', text: 'ef' }
    ])
  })

  it('really removes text the same author inserted in this session', () => {
    const { view, sync, engine, doc } = simpleSetup()
    const t = tracked(view)
    const at = pos(t.state, '00000001', 2)
    t.dispatch(t.state.tr.insertText('ZZ', at))
    t.dispatch(t.state.tr.delete(at, at + 1))
    sync.flush(view)
    expect((engine.getBlock(doc, '00000001') as EditorParagraph).items).toEqual([
      { type: 'text', text: 'ab' },
      { type: 'text', text: 'Z', insertion: { author: '我', date: '2026-11-22T00:00:00Z' } },
      { type: 'text', text: 'cdef' }
    ])
  })

  it('replacing a selection shows the deletion followed by the insertion', () => {
    const { view } = simpleSetup()
    const t = tracked(view)
    const from = pos(t.state, '00000001', 1)
    t.dispatch(t.state.tr.insertText('Q', from, from + 2))
    const paragraph = t.state.doc.child(0)
    const parts: string[] = []
    paragraph.forEach((child) => parts.push(`${child.text}:${child.marks.map((mark) => mark.type.name).join(',')}`))
    expect(parts).toEqual(['a:', 'bc:deletion', 'Q:insertion', 'def:'])
  })

  it('splitting a paragraph records an inserted paragraph mark; joining records a deleted one', () => {
    const { view } = simpleSetup()
    const t = tracked(view)
    t.dispatch(t.state.tr.setSelection(TextSelection.create(t.state.doc, pos(t.state, '00000001', 3))))
    splitBlock(t.state, t.dispatch)
    expect(t.state.doc.childCount).toBe(3)
    expect(t.state.doc.child(0).attrs.markInsertion).toMatchObject({ author: '我' })
    // join paragraph 2 onto 1 by backspace at the start of "ghij"
    const start = pos(t.state, '00000002', 0)
    t.dispatch(t.state.tr.setSelection(TextSelection.create(t.state.doc, start)))
    joinBackward(t.state, t.dispatch)
    expect(t.state.doc.childCount).toBe(3)
    expect(t.state.doc.child(1).attrs.markDeletion).toMatchObject({ author: '我' })
  })

  it('accepting and rejecting resolve inline revisions', () => {
    const { view, sync, engine, doc } = setup()
    // paragraph 00000003 contains a deletion "旧文本" (id 3) and insertion "新文本" (id 4)
    expect(resolveRevisions(view.state, view.dispatch, true, (_kind, attrs) => attrs.id === '3')).toBe(true)
    expect(resolveRevisions(view.state, view.dispatch, false, (_kind, attrs) => attrs.id === '4')).toBe(true)
    sync.flush(view)
    const items = (engine.getBlock(doc, '00000003') as EditorParagraph).items
    expect(items.some((item) => item.type === 'text' && (item.text === '旧文本' || item.text === '新文本'))).toBe(false)
  })
})
