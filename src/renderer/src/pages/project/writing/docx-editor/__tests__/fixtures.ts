import { history } from '@tiptap/pm/history'
import { EditorState } from '@tiptap/pm/state'

import { modelToDoc } from '../convert'
import { emptyModel, MemoryEngine } from '../engine/memoryEngine'
import type { EditorModel, EditorParagraph, EditorTable } from '../engine/types'
import { createDocxSchema } from '../schema'
import { StyleContext } from '../styleContext'
import { DocSync, type SyncView } from '../sync'

export function para(paraId: string, text: string, extra: Partial<EditorParagraph> = {}): EditorParagraph {
  return { type: 'paragraph', paraId, props: {}, items: text ? [{ type: 'text', text }] : [], ...extra }
}

export function syntheticModel(): EditorModel {
  const model = emptyModel()
  const table: EditorTable = {
    type: 'table',
    tableId: 'tbl1',
    props: { borders: { top: { style: 'single', size: 12 }, bottom: { style: 'single', size: 12 } } },
    gridCols: [2000, 2000, 2000],
    rows: [
      {
        rowHandle: 'r1',
        props: { header: true },
        cells: [
          { cellHandle: 'c11', props: { vMerge: 'restart' }, blocks: [para('10000011', '合并')] },
          { cellHandle: 'c12', props: { gridSpan: 2 }, blocks: [para('10000012', 'Header span')] }
        ]
      },
      {
        rowHandle: 'r2',
        props: {},
        cells: [
          { cellHandle: 'c21', props: { vMerge: 'continue' }, blocks: [para('10000021', '')] },
          { cellHandle: 'c22', props: {}, blocks: [para('10000022', 'B2')] },
          { cellHandle: 'c23', props: { shading: 'EEEEEE' }, blocks: [para('10000023', 'C2')] }
        ]
      },
      {
        rowHandle: 'r3',
        props: {},
        cells: [
          { cellHandle: 'c31', props: {}, blocks: [para('10000031', 'A3')] },
          { cellHandle: 'c32', props: {}, blocks: [para('10000032', 'B3')] },
          { cellHandle: 'c33', props: {}, blocks: [para('10000033', 'C3')] }
        ]
      }
    ]
  }
  model.blocks = [
    para('00000001', '第一章 绪论', { props: { styleId: 'Heading1' } }),
    {
      type: 'paragraph',
      paraId: '00000002',
      props: { indent: { firstLineChars: 200 }, spacing: { line: 360, lineRule: 'auto' }, align: 'both' },
      items: [
        { type: 'atom', kind: 'bookmarkStart', handle: 'bm1', data: { bookmarkName: '_Toc1', bookmarkId: '1' } },
        { type: 'text', text: '水声目标识别是' },
        { type: 'text', text: '重要', marks: { bold: true, color: 'FF0000' } },
        { type: 'text', text: '的研究方向' },
        {
          type: 'atom',
          kind: 'field',
          handle: 'f1',
          data: { text: '[1]', instr: ' ADDIN ZOTERO_ITEM {}', fieldType: 'ADDIN' }
        },
        { type: 'text', text: '。H' },
        { type: 'text', text: '2', marks: { vertAlign: 'subscript' } },
        { type: 'text', text: 'O 与 E=mc' },
        { type: 'text', text: '2', marks: { vertAlign: 'superscript' } },
        { type: 'atom', kind: 'footnoteRef', handle: 'fn1', data: { noteId: '1', text: '1' } },
        { type: 'atom', kind: 'bookmarkEnd', handle: 'bm1e', data: { bookmarkId: '1' } }
      ]
    },
    {
      type: 'paragraph',
      paraId: '00000003',
      props: {},
      items: [
        { type: 'atom', kind: 'commentStart', handle: 'cs1', data: { commentId: '7' } },
        { type: 'text', text: '被批注的文字', marks: { fontEastAsia: '黑体', size: 24 } },
        { type: 'atom', kind: 'commentEnd', handle: 'ce1', data: { commentId: '7' } },
        { type: 'atom', kind: 'commentRef', handle: 'cr1', data: { commentId: '7' } },
        { type: 'atom', kind: 'tab', handle: 't1', data: {} },
        { type: 'text', text: '旧文本', deletion: { id: '3', author: '导师', date: '2026-01-01T00:00:00Z' } },
        { type: 'text', text: '新文本', insertion: { id: '4', author: '导师', date: '2026-01-01T00:00:00Z' } },
        { type: 'atom', kind: 'break', handle: 'br1', data: { breakType: 'textWrapping' } },
        {
          type: 'text',
          text: '链接',
          link: { href: 'https://example.com', handle: 'hl1' },
          marks: { underline: 'single' }
        }
      ]
    },
    {
      type: 'paragraph',
      paraId: '00000004',
      props: { align: 'center' },
      items: [
        {
          type: 'atom',
          kind: 'drawing',
          handle: 'd1',
          data: { mediaPart: 'word/media/image1.png', widthEmu: 1905000, heightEmu: 952500 }
        }
      ]
    },
    {
      type: 'paragraph',
      paraId: '00000005',
      props: {},
      items: [
        { type: 'atom', kind: 'math', handle: 'm1', data: { linear: 'E=mc^2', display: true } },
        { type: 'text', text: '(1)' }
      ],
      sectionIndex: 0
    },
    table,
    para('00000006', '列表项一', { props: { numbering: { numId: '1', ilvl: 0 } } }),
    para('00000007', '列表项二', { props: { numbering: { numId: '1', ilvl: 0 } } }),
    para('00000008', '')
  ]
  model.sections = [
    { ...model.sections[0], index: 0 },
    { ...model.sections[0], index: 1, orientation: 'landscape', pageWidth: 16838, pageHeight: 11906 }
  ]
  model.numbering = {
    '1': {
      numId: '1',
      abstractId: '1',
      levels: [{ ilvl: 0, format: 'decimal', text: '%1.', start: 1, indent: { left: 420, hanging: 420 } }]
    }
  }
  model.comments = [{ id: '7', author: '导师', text: '这里需要引用', date: '2026-01-02T00:00:00Z' }]
  return model
}

export function setup(model: EditorModel = syntheticModel()) {
  const engine = new MemoryEngine()
  const doc = engine.create(model)
  const engineModel = engine.getEditorModel(doc)
  const styles = new StyleContext(engineModel)
  const schema = createDocxSchema({ styles, mediaUrl: () => null })
  const pmDoc = modelToDoc(schema, engineModel.blocks)
  let state = EditorState.create({ doc: pmDoc, plugins: [history()] })
  const view: SyncView = {
    get state() {
      return state
    },
    dispatch(tr) {
      state = state.apply(tr)
    }
  }
  const sync = new DocSync(engine, doc)
  sync.setBaseline(pmDoc)
  return { engine, doc, schema, styles, view, sync, model: engineModel }
}

export function writes(doc: { calls: Array<{ op: string; id?: string }> }): Array<{ op: string; id?: string }> {
  return doc.calls.filter((call) => call.op !== 'save').map(({ op, id }) => ({ op, id }))
}
