// @vitest-environment node
/**
 * Private corpus check (runs only with DOCX_CORPUS_DIR): every document goes through
 * engine model → ProseMirror → write-back with no edits and must save byte-identical; then one
 * paragraph edit must save, reopen and read back. Never prints document text.
 */
import fs from 'node:fs'
import path from 'node:path'

import { inflateEntry, readZip } from '@shared/docx-engine/zip'
import { history } from '@tiptap/pm/history'
import type { Node as PMNode } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { describe, expect, it } from 'vitest'

import { modelToDoc, paragraphPlainText, pmBlocksToModel } from '../convert'
import { EngineAdapter } from '../engine/docxEngineAdapter'
import type { EditorBlock, EditorParagraph } from '../engine/types'
import { createDocxSchema } from '../schema'
import { StyleContext } from '../styleContext'
import { DocSync, type SyncView } from '../sync'
import { trackTransaction } from '../trackChanges'

const dir = process.env.DOCX_CORPUS_DIR
const files =
  dir && fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((name) => name.toLowerCase().endsWith('.docx'))
        .sort()
    : []

function countParagraphs(blocks: EditorBlock[]): number {
  let count = 0
  for (const block of blocks) {
    if (block.type === 'paragraph') count++
    else if (block.type === 'table')
      for (const row of block.rows) for (const cell of row.cells) count += countParagraphs(cell.blocks)
  }
  return count
}

/** Normalise what PM legitimately changes: adjacent equal-format spans merge, labels are display-only. */
function normalizeBlocks(blocks: EditorBlock[]): EditorBlock[] {
  return blocks.map((block) => {
    if (block.type === 'paragraph') {
      const items: EditorParagraph['items'] = []
      for (const item of block.items) {
        const prev = items[items.length - 1]
        if (
          item.type === 'text' &&
          prev?.type === 'text' &&
          JSON.stringify([prev.marks, prev.link, prev.insertion, prev.deletion]) ===
            JSON.stringify([item.marks, item.link, item.insertion, item.deletion])
        ) {
          items[items.length - 1] = { ...prev, text: prev.text + item.text }
        } else if (item.type !== 'text' || item.text) items.push(item)
      }
      const rest: EditorParagraph = { ...block }
      delete rest.numberingLabel
      return { ...rest, items }
    }
    if (block.type === 'table') {
      return {
        ...block,
        rows: block.rows.map((row) => ({
          ...row,
          cells: row.cells.map((cell) => ({ ...cell, blocks: normalizeBlocks(cell.blocks) }))
        }))
      }
    }
    return block
  })
}

/** Inflated content of every ZIP entry is identical (container bytes may differ). */
function sameParts(a: Uint8Array, b: Uint8Array): boolean {
  const x = readZip(a)
  const y = readZip(b)
  if (x.length !== y.length) return false
  return x.every((entry) => {
    const other = y.find((item) => item.name === entry.name)
    if (!other) return false
    const ia = inflateEntry(entry)
    const ib = inflateEntry(other)
    return ia.length === ib.length && ia.every((value, index) => value === ib[index])
  })
}

/** Equations that render natively (MathML from the engine) / all equations. */
function mathCoverage(blocks: EditorBlock[]): [number, number] {
  let withMathml = 0
  let total = 0
  const visit = (list: EditorBlock[]): void => {
    for (const block of list) {
      if (block.type === 'paragraph') {
        for (const item of block.items) {
          if (item.type === 'atom' && item.kind === 'math') {
            total++
            if (item.data.mathml?.startsWith('<math')) withMathml++
          }
        }
      } else if (block.type === 'table') for (const row of block.rows) for (const cell of row.cells) visit(cell.blocks)
    }
  }
  visit(blocks)
  return [withMathml, total]
}

function firstDiff(a: unknown, b: unknown, at = ''): string | null {
  if (a === b) return null
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return at || '(root)'
  const keys = new Set([...Object.keys(a as object), ...Object.keys(b as object)])
  for (const key of keys) {
    const diff = firstDiff((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], `${at}.${key}`)
    if (diff) return diff
  }
  return null
}

describe.skipIf(!files.length)('docx editor corpus round-trip', () => {
  const rows: Array<Record<string, string | number | boolean>> = []
  const editMs: number[] = []
  const trackedMs: number[] = []

  for (const name of files) {
    it(`round-trips ${name}`, () => {
      const bytes = new Uint8Array(fs.readFileSync(path.join(dir as string, name)))
      const adapter = new EngineAdapter()
      const t0 = performance.now()
      const doc = adapter.open(bytes)
      const model = adapter.getEditorModel(doc)
      const t1 = performance.now()
      const styles = new StyleContext(model)
      const schema = createDocxSchema({ styles, mediaUrl: () => null })
      const pmDoc = modelToDoc(schema, model.blocks)
      const t2 = performance.now()
      const back = pmBlocksToModel(pmDoc)
      const t3 = performance.now()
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
      const stats = sync.flush(view)
      const saved = adapter.save(doc)
      const t4 = performance.now()
      const identical = saved.length === bytes.length && saved.every((value, index) => value === bytes[index])
      const diffPath = firstDiff(normalizeBlocks(back), normalizeBlocks(model.blocks))
      const contentIdentical = identical || sameParts(saved, bytes)

      // one real edit: append a marker to the longest body paragraph
      let target: { pos: number; node: PMNode } | null = null
      state.doc.forEach((node, pos) => {
        if (node.type.name !== 'paragraph' || !node.attrs.paraId) return
        if (!target || node.textContent.length > target.node.textContent.length) target = { pos, node }
      })
      let editOk = true
      if (target) {
        const { pos, node } = target as { pos: number; node: PMNode }
        const tEdit = performance.now()
        view.dispatch(state.tr.insertText('［EDIT］', pos + node.nodeSize - 1))
        const editStats = sync.flush(view)
        const t5 = performance.now()
        editMs.push(t5 - tEdit)
        // a tracked edit on the same paragraph, plus the paragraph reload the controller does after it
        const end = pos + (state.doc.nodeAt(pos) as PMNode).nodeSize - 1
        const tracked = state.tr.insertText('［T］', end)
        view.dispatch(trackTransaction(tracked, state, { author: '测试' }) ?? tracked)
        const t6 = performance.now()
        const trackedStats = sync.flush(view)
        const reloaded = adapter.getBlock(doc, node.attrs.paraId)
        const t7 = performance.now()
        trackedMs.push(t7 - t6)
        const editedBytes = adapter.save(doc)
        const reopened = adapter.getEditorModel(adapter.open(editedBytes))
        const edited = state.doc.nodeAt(pos)
        const after = findParagraph(reopened.blocks, node.attrs.paraId)
        editOk =
          editStats.errors.length === 0 &&
          editStats.paragraphEdits === 1 &&
          countParagraphs(reopened.blocks) === countParagraphs(model.blocks) &&
          Boolean(after) &&
          (after as EditorParagraph).items
            .map((item) => (item.type === 'text' && !item.deletion ? item.text : ''))
            .join('')
            .endsWith('［EDIT］［T］') &&
          trackedStats.errors.length === 0 &&
          Boolean(
            reloaded &&
              reloaded.type === 'paragraph' &&
              reloaded.items.some((item) => item.insertion?.author === '测试')
          ) &&
          Boolean(edited && paragraphPlainText(edited).includes('［EDIT］'))
        rows.push({
          file: name,
          sizeKB: Math.round(bytes.length / 1024),
          paragraphs: countParagraphs(model.blocks),
          openModelMs: Math.round(t1 - t0),
          toPmMs: Math.round(t2 - t1),
          fromPmMs: Math.round(t3 - t2),
          noopFlushSaveMs: Math.round(t4 - t3),
          editFlushMs: Math.round(t5 - tEdit),
          trackedEditReloadMs: Math.round(t7 - t6),
          mathml: mathCoverage(model.blocks).join('/'),
          roundTrip: diffPath === null,
          noopWrites: stats.paragraphEdits + stats.inserted + stats.deleted + stats.tablesReplaced,
          bytesIdentical: identical,
          partsIdentical: contentIdentical,
          editOk
        })
      }
      expect(diffPath, `PM round-trip differs at ${diffPath}`).toBeNull()
      expect(stats.paragraphEdits + stats.inserted + stats.deleted + stats.tablesReplaced).toBe(0)
      expect(contentIdentical).toBe(true)
      // open in the editor and save without edits: the exact input bytes
      expect(identical).toBe(true)
      expect(editOk).toBe(true)
      expect(editMs[editMs.length - 1]).toBeLessThan(150)
      expect(trackedMs[trackedMs.length - 1]).toBeLessThan(150)
    }, 120000)
  }

  it('reports', () => {
    console.table(rows)
  })
})

function findParagraph(blocks: EditorBlock[], paraId: string): EditorParagraph | null {
  for (const block of blocks) {
    if (block.type === 'paragraph' && block.paraId === paraId) return block
    if (block.type === 'table') {
      for (const row of block.rows) {
        for (const cell of row.cells) {
          const found = findParagraph(cell.blocks, paraId)
          if (found) return found
        }
      }
    }
  }
  return null
}
