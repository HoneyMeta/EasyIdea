/**
 * Regression tests for structural edits through a mounted editor on the real engine (E2E bugs found
 * on build e3d01ec01): a write-back must apply exactly once and leave editor and package agreeing.
 *
 *   P0-1 insert table, save twice  -> one table, every cell has a paragraph, no write-back error
 *   P1-3 Enter                     -> no hidden empty paragraphs piling up in the package
 *   P1-4 select all, type, Enter   -> no "block null not found"
 */
import './nodeTextCodec'

import { openDocx, validateDocx } from '@shared/docx-engine'
import { p, r, SECT } from '@shared/docx-engine/__tests__/helpers'
import { baseKeymap } from '@tiptap/pm/commands'
import type { Node as PMNode } from '@tiptap/pm/model'
import { AllSelection, TextSelection } from '@tiptap/pm/state'
import { afterEach, describe, expect, it } from 'vitest'

import { EngineAdapter } from '../engine/docxEngineAdapter'
import { buildPackage, destroyMounted, mountEditor } from './mounted'

afterEach(() => destroyMounted())

const BODY = [p(r('第一段'), '00000001'), p(r('第二段'), '00000002'), p(r('第三段'), '00000003'), SECT].join('')

/** Top-level block kinds of a saved package, in order (via the editor model of a fresh engine). */
function savedBlocks(bytes: Uint8Array): string[] {
  const engine = new EngineAdapter()
  const model = engine.getEditorModel(engine.open(bytes))
  return model.blocks.map((block) => block.type)
}

/** Top-level block kinds currently in the editor. */
function editorBlocks(doc: PMNode): string[] {
  const kinds: string[] = []
  doc.forEach((node) => kinds.push(node.type.name))
  return kinds
}

const count = (kinds: string[], kind: string) => kinds.filter((value) => value === kind).length

function cellTexts(doc: PMNode): string[] {
  const texts: string[] = []
  doc.descendants((node) => {
    if (node.type.name === 'table_cell' || node.type.name === 'table_header') {
      texts.push(node.textContent)
      return false
    }
    return true
  })
  return texts
}

describe('write-back of structural edits', () => {
  const bytes = buildPackage(BODY)

  it('P0-1: inserting a table and saving twice writes exactly one valid table', async () => {
    const { controller, view, save, posIn } = mountEditor(bytes)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, posIn('00000002', 3))))
    controller.insertTable(2, 2)
    expect(count(editorBlocks(view.state.doc), 'table')).toBe(1)

    const first = await save()
    expect(controller.lastError).toBeNull()
    expect(controller.isDirty()).toBe(false)
    expect(count(savedBlocks(first), 'table')).toBe(1)

    // type into the first cell, then save again: still one table, nothing duplicated
    let cellPos = -1
    view.state.doc.descendants((node, pos) => {
      if (cellPos >= 0) return false
      if (node.type.name === 'paragraph' && pos > 0 && view.state.doc.resolve(pos).parent.type.name !== 'doc')
        cellPos = pos + 1
      return true
    })
    expect(cellPos).toBeGreaterThan(0)
    view.dispatch(view.state.tr.insertText('单元格', cellPos))
    const second = await save()
    expect(controller.lastError).toBeNull()
    expect(controller.isDirty()).toBe(false)

    const kinds = savedBlocks(second)
    expect(count(kinds, 'table')).toBe(1)
    expect(kinds).toEqual(editorBlocks(view.state.doc))
    const issues = validateDocx(openDocx(second))
    expect(issues.filter((issue) => issue.code === 'empty-cell')).toEqual([])
    expect(cellTexts(view.state.doc)).toContain('单元格')
  })

  it('P1-3: Enter does not leave hidden empty paragraphs in the package', async () => {
    const { controller, view, save, posIn } = mountEditor(bytes)
    const enter = () => controller.run(baseKeymap.Enter)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, posIn('00000001', 3))))
    expect(enter()).toBe(true)
    view.dispatch(view.state.tr.insertText('新一'))
    controller.flush()
    expect(enter()).toBe(true)
    view.dispatch(view.state.tr.insertText('新二'))
    controller.flush()
    expect(enter()).toBe(true)

    const paragraphs = count(editorBlocks(view.state.doc), 'paragraph')
    expect(paragraphs).toBe(6)
    const first = await save()
    expect(controller.lastError).toBeNull()
    expect(count(savedBlocks(first), 'paragraph')).toBe(paragraphs)
    const second = await save()
    expect(count(savedBlocks(second), 'paragraph')).toBe(paragraphs)
  })

  it('P1-4: select all, type, Enter flushes without a missing block', async () => {
    const { controller, view, save } = mountEditor(bytes)
    view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)))
    view.dispatch(view.state.tr.insertText('全新内容'))
    controller.flush()
    expect(controller.lastError).toBeNull()
    expect(controller.run(baseKeymap.Enter)).toBe(true)
    view.dispatch(view.state.tr.insertText('第二行'))
    controller.flush()
    expect(controller.lastError).toBeNull()

    const saved = await save()
    expect(controller.lastError).toBeNull()
    const engine = new EngineAdapter()
    const model = engine.getEditorModel(engine.open(saved))
    const texts = model.blocks
      .filter((block) => block.type === 'paragraph')
      .map((block) =>
        block.type === 'paragraph' ? block.items.map((item) => (item.type === 'text' ? item.text : '')).join('') : ''
      )
    expect(texts).toEqual(['全新内容', '第二行'])
  })
})
