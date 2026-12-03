import { describe, expect, it } from 'vitest'

import { modelToDoc, paragraphPlainText, pmBlocksToModel, pmTableToModel } from '../convert'
import type { EditorTable } from '../engine/types'
import { setup, syntheticModel } from './fixtures'

describe('docx editor conversion', () => {
  it('round-trips the synthetic model through ProseMirror unchanged', () => {
    const { schema, model } = setup()
    const doc = modelToDoc(schema, model.blocks)
    expect(pmBlocksToModel(doc)).toEqual(model.blocks)
  })

  it('maps run marks, revisions and links onto text nodes', () => {
    const { view } = setup()
    const paragraph = view.state.doc.child(1)
    const bold = paragraph.child(2)
    expect(bold.text).toBe('重要')
    expect(bold.marks.map((mark) => mark.type.name).sort()).toEqual(['bold', 'color'])
    const third = view.state.doc.child(2)
    const names: string[] = []
    third.forEach((child) =>
      names.push(child.isText ? `text:${child.marks.map((m) => m.type.name).join('+')}` : child.type.name)
    )
    expect(names).toEqual([
      'docx_marker',
      'text:font+size',
      'docx_marker',
      'docx_marker',
      'docx_inline',
      'text:deletion',
      'text:insertion',
      'docx_inline',
      'text:link+underline'
    ])
  })

  it('keeps atoms with their handles and display data', () => {
    const { view } = setup()
    const paragraph = view.state.doc.child(1)
    const field = paragraph.child(4)
    expect(field.type.name).toBe('docx_atom')
    expect(field.attrs).toMatchObject({ kind: 'field', handle: 'f1', data: { text: '[1]', fieldType: 'ADDIN' } })
    expect(paragraphPlainText(paragraph)).toBe('水声目标识别是重要的研究方向[1]。H2O 与 E=mc21')
  })

  it('folds vMerge continuation cells into rowspan and restores them on write-back', () => {
    const { view, model } = setup()
    const table = view.state.doc.child(5)
    expect(table.type.name).toBe('table')
    const firstCell = table.child(0).child(0)
    expect(firstCell.attrs.rowspan).toBe(2)
    expect(table.child(1).childCount).toBe(2)
    expect(pmTableToModel(table)).toEqual(model.blocks[5] as EditorTable)
  })

  it('handles an empty model by creating one empty paragraph', () => {
    const { schema } = setup()
    const doc = modelToDoc(schema, [])
    expect(doc.childCount).toBe(1)
    expect(doc.child(0).type.name).toBe('paragraph')
  })

  it('converts a large synthetic document quickly', () => {
    const model = syntheticModel()
    const template = model.blocks.slice(0, 5)
    const blocks = Array.from({ length: 800 }, (_, index) =>
      template.map((block) =>
        block.type === 'paragraph'
          ? { ...block, paraId: (0x20000000 + index * 10 + template.indexOf(block)).toString(16).toUpperCase() }
          : block
      )
    ).flat()
    const { schema } = setup()
    const started = performance.now()
    const doc = modelToDoc(schema, blocks)
    const back = pmBlocksToModel(doc)
    const ms = performance.now() - started
    expect(back.length).toBe(4000)
    expect(ms).toBeLessThan(3000)
  })
})
