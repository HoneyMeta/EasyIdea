/**
 * Editing commands for the ribbon, keyboard shortcuts and the session API.
 *
 * Run formatting is direct formatting: a mark is only written when the value differs from what the
 * paragraph style already gives (so toggling bold off inside a bold heading writes bold=false, and
 * toggling it back on removes the mark).
 */
import type { Attrs, Mark, MarkType, Node as PMNode, Schema } from '@tiptap/pm/model'
import {
  type Command,
  type EditorState,
  NodeSelection,
  Plugin,
  TextSelection,
  type Transaction
} from '@tiptap/pm/state'
import { CellSelection, TableMap } from '@tiptap/pm/tables'

import { pmMarksToRun } from './convert'
import type {
  AtomData,
  AtomKind,
  BorderSet,
  BorderSpec,
  ParagraphProps,
  RunMarks,
  TableCellProps
} from './engine/types'
import { atomNodeTypeName } from './schema'
import type { StyleContext } from './styleContext'
import { stepFontSize } from './units'

export type RunFlag = 'bold' | 'italic' | 'strike' | 'dstrike' | 'caps' | 'smallCaps'

const FLAG_PROP: Record<RunFlag, keyof RunMarks> = {
  bold: 'bold',
  italic: 'italic',
  strike: 'strike',
  dstrike: 'doubleStrike',
  caps: 'caps',
  smallCaps: 'smallCaps'
}

/** Run marks the "clear formatting" command removes. */
const RUN_MARK_NAMES = [
  'charStyle',
  'font',
  'size',
  'bold',
  'italic',
  'underline',
  'strike',
  'dstrike',
  'vertAlign',
  'color',
  'highlight',
  'shading',
  'caps',
  'smallCaps',
  'spacing',
  'hidden'
]

interface TextSegment {
  node: PMNode
  from: number
  to: number
  paragraph: PMNode
}

function selectionSegments(state: EditorState): TextSegment[] {
  const out: TextSegment[] = []
  for (const range of state.selection.ranges) {
    const from = range.$from.pos
    const to = range.$to.pos
    state.doc.nodesBetween(from, to, (node, pos, parent) => {
      if (!node.isInline) return true
      if (!parent) return false
      out.push({ node, from: Math.max(from, pos), to: Math.min(to, pos + node.nodeSize), paragraph: parent })
      return false
    })
  }
  return out
}

/** Effective run formatting at a text node (paragraph style chain + char style + direct). */
export function effectiveRun(styles: StyleContext, paragraph: PMNode, marks: readonly Mark[]): RunMarks {
  const base = styles.resolveParagraph(paragraph.attrs.props ?? {}).run
  const direct = pmMarksToRun(marks) ?? {}
  const charStyle = direct.styleId ? styles.characterStyleRun(direct.styleId) : {}
  return { ...base, ...charStyle, ...direct }
}

function inheritedRun(styles: StyleContext, paragraph: PMNode, marks: readonly Mark[]): RunMarks {
  const base = styles.resolveParagraph(paragraph.attrs.props ?? {}).run
  const styleMark = marks.find((mark) => mark.type.name === 'charStyle')
  const charStyle = styleMark?.attrs.value ? styles.characterStyleRun(styleMark.attrs.value) : {}
  return { ...base, ...charStyle }
}

function cursorContext(state: EditorState): { paragraph: PMNode; marks: readonly Mark[] } {
  const $from = state.selection.$from
  return { paragraph: $from.parent, marks: state.storedMarks ?? $from.marks() }
}

/** Is a boolean run flag on for the whole selection (effective value)? */
export function isFlagActive(state: EditorState, styles: StyleContext, flag: RunFlag): boolean {
  const prop = FLAG_PROP[flag]
  if (state.selection.empty) {
    const { paragraph, marks } = cursorContext(state)
    return Boolean(effectiveRun(styles, paragraph, marks)[prop])
  }
  const segments = selectionSegments(state).filter((segment) => segment.node.isText)
  if (!segments.length) return false
  return segments.every((segment) => Boolean(effectiveRun(styles, segment.paragraph, segment.node.marks)[prop]))
}

function setValueMark(
  tr: Transaction,
  type: MarkType,
  segment: { from: number; to: number },
  attrs: Attrs | null
): void {
  tr.removeMark(segment.from, segment.to, type)
  if (attrs) tr.addMark(segment.from, segment.to, type.create(attrs))
}

/** Toggle a boolean run property, writing explicit off values where the style turns it on. */
export function toggleFlag(styles: StyleContext, flag: RunFlag): Command {
  return (state, dispatch) => {
    const type = state.schema.marks[flag]
    const prop = FLAG_PROP[flag]
    const target = !isFlagActive(state, styles, flag)
    if (!dispatch) return true
    const tr = state.tr
    if (state.selection.empty) {
      const { paragraph, marks } = cursorContext(state)
      const inherited = Boolean(inheritedRun(styles, paragraph, marks)[prop])
      const next = type.removeFromSet(marks)
      tr.setStoredMarks(target === inherited ? next : type.create({ value: target }).addToSet(next))
      dispatch(tr)
      return true
    }
    for (const segment of selectionSegments(state)) {
      const inherited = Boolean(inheritedRun(styles, segment.paragraph, segment.node.marks)[prop])
      setValueMark(tr, type, segment, target === inherited ? null : { value: target })
    }
    dispatch(tr.scrollIntoView())
    return true
  }
}

/** Set (or with `null` remove) a valued run mark: font, size, color, highlight, underline, vertAlign... */
export function setRunMark(name: string, attrs: Attrs | null): Command {
  return (state, dispatch) => {
    const type = state.schema.marks[name]
    if (!type) return false
    if (!dispatch) return true
    const tr = state.tr
    if (state.selection.empty) {
      const marks = state.storedMarks ?? state.selection.$from.marks()
      const next = type.removeFromSet(marks)
      tr.setStoredMarks(attrs ? type.create(attrs).addToSet(next) : next)
      dispatch(tr)
      return true
    }
    for (const range of state.selection.ranges) {
      setValueMark(tr, type, { from: range.$from.pos, to: range.$to.pos }, attrs)
    }
    dispatch(tr.scrollIntoView())
    return true
  }
}

/** Font with East-Asian / Latin separation: `slot` picks which w:rFonts attributes change. */
export function setFont(name: string, slot: 'latin' | 'eastAsia' | 'both'): Command {
  return (state, dispatch) => {
    const type = state.schema.marks.font
    if (!dispatch) return true
    const tr = state.tr
    const apply = (marks: readonly Mark[]): Attrs => {
      const current = marks.find((mark) => mark.type === type)?.attrs ?? {}
      const attrs: Record<string, unknown> = { ascii: null, hAnsi: null, eastAsia: null, cs: null, ...current }
      if (slot !== 'eastAsia') {
        attrs.ascii = name
        attrs.hAnsi = name
      }
      if (slot !== 'latin') attrs.eastAsia = name
      return attrs
    }
    if (state.selection.empty) {
      const marks = state.storedMarks ?? state.selection.$from.marks()
      tr.setStoredMarks(type.create(apply(marks)).addToSet(type.removeFromSet(marks)))
      dispatch(tr)
      return true
    }
    for (const segment of selectionSegments(state)) {
      setValueMark(tr, type, segment, apply(segment.node.marks))
    }
    dispatch(tr.scrollIntoView())
    return true
  }
}

export function toggleUnderline(styles: StyleContext): Command {
  return (state, dispatch) => {
    const active = currentRun(state, styles).underline
    const on = !active || active === 'none'
    return setRunMark('underline', on ? { value: 'single' } : null)(state, dispatch)
  }
}

export function toggleVertAlign(styles: StyleContext, value: 'superscript' | 'subscript'): Command {
  return (state, dispatch) => {
    const active = currentRun(state, styles).vertAlign === value
    return setRunMark('vertAlign', active ? null : { value })(state, dispatch)
  }
}

/** Grow / shrink the font size of every segment along the standard ladder. */
export function stepFont(styles: StyleContext, direction: 1 | -1): Command {
  return (state, dispatch) => {
    const type = state.schema.marks.size
    if (!dispatch) return true
    const tr = state.tr
    if (state.selection.empty) {
      const { paragraph, marks } = cursorContext(state)
      const size = effectiveRun(styles, paragraph, marks).size ?? 20
      tr.setStoredMarks(type.create({ value: stepFontSize(size, direction) }).addToSet(type.removeFromSet(marks)))
      dispatch(tr)
      return true
    }
    for (const segment of selectionSegments(state)) {
      const size = effectiveRun(styles, segment.paragraph, segment.node.marks).size ?? 20
      setValueMark(tr, type, segment, { value: stepFontSize(size, direction) })
    }
    dispatch(tr.scrollIntoView())
    return true
  }
}

/** Effective run formatting at the selection start (for the ribbon state). */
export function currentRun(state: EditorState, styles: StyleContext): RunMarks {
  if (state.selection.empty) {
    const { paragraph, marks } = cursorContext(state)
    return effectiveRun(styles, paragraph, marks)
  }
  const first = selectionSegments(state).find((segment) => segment.node.isText)
  if (!first) return effectiveRun(styles, state.selection.$from.parent, state.selection.$from.marks())
  return effectiveRun(styles, first.paragraph, first.node.marks)
}

/** Clear direct run formatting; paragraphs go back to the default style (numbering kept). */
export function clearFormatting(): Command {
  return (state, dispatch) => {
    if (!dispatch) return true
    const tr = state.tr
    for (const range of state.selection.ranges) {
      for (const name of RUN_MARK_NAMES) {
        const type = state.schema.marks[name]
        if (type) tr.removeMark(range.$from.pos, range.$to.pos, type)
      }
    }
    forEachParagraph(state, (node, pos) => {
      const props = node.attrs.props as ParagraphProps
      const next: ParagraphProps = {}
      if (props.numbering !== undefined) next.numbering = props.numbering
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, props: next })
    })
    tr.setStoredMarks([])
    dispatch(tr.scrollIntoView())
    return true
  }
}

// ---------------------------------------------------------------------------- paragraphs

/** Visit every paragraph touched by the selection (cell selections included). */
export function forEachParagraph(state: EditorState, visit: (node: PMNode, pos: number) => void): void {
  const seen = new Set<number>()
  for (const range of state.selection.ranges) {
    const from = range.$from.pos
    const to = range.$to.pos
    if (from === to) {
      const $pos = range.$from
      for (let depth = $pos.depth; depth >= 0; depth--) {
        if ($pos.node(depth).type.name === 'paragraph') {
          const pos = $pos.before(depth)
          if (!seen.has(pos)) {
            seen.add(pos)
            visit($pos.node(depth), pos)
          }
          break
        }
      }
      continue
    }
    state.doc.nodesBetween(from, to, (node, pos) => {
      if (node.type.name === 'paragraph') {
        if (!seen.has(pos)) {
          seen.add(pos)
          visit(node, pos)
        }
        return false
      }
      return true
    })
  }
}

export function updateParagraphs(update: (props: ParagraphProps, node: PMNode) => ParagraphProps): Command {
  return (state, dispatch) => {
    const changes: Array<{ pos: number; node: PMNode; props: ParagraphProps }> = []
    forEachParagraph(state, (node, pos) => {
      const props = update({ ...(node.attrs.props as ParagraphProps) }, node)
      if (JSON.stringify(props) !== JSON.stringify(node.attrs.props)) changes.push({ pos, node, props })
    })
    if (!changes.length) return false
    if (dispatch) {
      const tr = state.tr
      for (const change of changes)
        tr.setNodeMarkup(change.pos, undefined, { ...change.node.attrs, props: change.props })
      dispatch(tr)
    }
    return true
  }
}

export function currentParagraph(state: EditorState): PMNode | null {
  const $from = state.selection.$from
  for (let depth = $from.depth; depth >= 0; depth--) {
    if ($from.node(depth).type.name === 'paragraph') return $from.node(depth)
  }
  if (state.selection instanceof NodeSelection && state.selection.node.type.name === 'paragraph') {
    return state.selection.node
  }
  return null
}

export function setAlign(align: ParagraphProps['align']): Command {
  return updateParagraphs((props) => ({ ...props, align }))
}

/** Increase/decrease the left indent by two characters (CJK) or 0.74 cm. */
export function stepIndent(styles: StyleContext, direction: 1 | -1): Command {
  return updateParagraphs((props, node) => {
    const resolved = styles.resolveParagraph(node.attrs.props ?? {}).props.indent ?? {}
    const indent = { ...props.indent }
    if (resolved.leftChars !== undefined || indent.leftChars !== undefined) {
      indent.leftChars = Math.max(0, (resolved.leftChars ?? 0) + direction * 200)
    } else {
      indent.left = Math.max(0, (resolved.left ?? 0) + direction * 420)
    }
    return { ...props, indent }
  })
}

export function setParagraphIndent(indent: ParagraphProps['indent']): Command {
  return updateParagraphs((props) => ({ ...props, indent: { ...indent } }))
}

export function setLineSpacing(line: number, lineRule: 'auto' | 'exact' | 'atLeast' = 'auto'): Command {
  return updateParagraphs((props) => ({ ...props, spacing: { ...props.spacing, line, lineRule } }))
}

export function setParagraphSpacing(before?: number, after?: number): Command {
  return updateParagraphs((props) => {
    const spacing = { ...props.spacing }
    if (before !== undefined) {
      spacing.before = before
      delete spacing.beforeLines
      delete spacing.beforeAutospacing
    }
    if (after !== undefined) {
      spacing.after = after
      delete spacing.afterLines
      delete spacing.afterAutospacing
    }
    return { ...props, spacing }
  })
}

export function applyParagraphStyle(styleId: string): Command {
  return updateParagraphs((props) => ({ ...props, styleId }))
}

export function setNumbering(numbering: { numId: string; ilvl: number } | null, styles: StyleContext): Command {
  return updateParagraphs((props) => {
    const next = { ...props }
    if (numbering) next.numbering = numbering
    else {
      const fromStyle = styles.styleChain(props.styleId).paragraph.numbering
      if (fromStyle) next.numbering = null
      else delete next.numbering
    }
    if (next.indent && numbering) {
      // list indents come from the numbering level
      delete next.indent
    }
    return next
  })
}

export function changeListLevel(styles: StyleContext, direction: 1 | -1): Command {
  return updateParagraphs((props) => {
    const numbering = props.numbering ?? styles.styleChain(props.styleId).paragraph.numbering
    if (!numbering) return props
    return {
      ...props,
      numbering: { numId: numbering.numId, ilvl: Math.max(0, Math.min(8, numbering.ilvl + direction)) }
    }
  })
}

// ---------------------------------------------------------------------------- inserts

export function insertAtom(kind: AtomKind, data: AtomData, handle: string | null = null): Command {
  return (state, dispatch) => {
    const type = state.schema.nodes[atomNodeTypeName(kind, data)]
    const node = type.create({ kind, handle, data })
    if (!dispatch) return true
    const marks = state.storedMarks ?? state.selection.$from.marks()
    const tr = state.tr.replaceSelectionWith(node.mark(marks.filter((mark) => mark.type.name !== 'link')), false)
    dispatch(tr.scrollIntoView())
    return true
  }
}

export function insertPageBreak(): Command {
  return insertAtom('break', { breakType: 'page' })
}

export function insertLineBreak(): Command {
  return (state, dispatch) => {
    const node = state.schema.nodes.docx_inline.create({
      kind: 'break',
      handle: null,
      data: { breakType: 'textWrapping' }
    })
    if (dispatch) dispatch(state.tr.replaceSelectionWith(node, true).scrollIntoView())
    return true
  }
}

export function insertTab(): Command {
  return (state, dispatch) => {
    if (!state.selection.$from.parent.inlineContent) return false
    const node = state.schema.nodes.docx_inline.create({ kind: 'tab', handle: null, data: {} })
    if (dispatch) dispatch(state.tr.replaceSelectionWith(node, true).scrollIntoView())
    return true
  }
}

export function insertText(text: string): Command {
  return (state, dispatch) => {
    if (dispatch) dispatch(state.tr.insertText(text).scrollIntoView())
    return true
  }
}

export function setLink(href: string | null, text?: string): Command {
  return (state, dispatch) => {
    const type = state.schema.marks.link
    if (!dispatch) return true
    const tr = state.tr
    const { from, to, empty } = state.selection
    if (empty) {
      if (!href) return false
      const label = text || href
      tr.insertText(label, from)
      tr.addMark(from, from + label.length, type.create({ href }))
      tr.addMark(from, from + label.length, state.schema.marks.underline.create({ value: 'single' }))
      tr.addMark(from, from + label.length, state.schema.marks.color.create({ value: '0563C1' }))
      tr.setSelection(TextSelection.create(tr.doc, from + label.length))
    } else {
      tr.removeMark(from, to, type)
      if (href) tr.addMark(from, to, type.create({ href }))
    }
    dispatch(tr.scrollIntoView())
    return true
  }
}

export function changeCase(mode: 'upper' | 'lower' | 'title'): Command {
  return (state, dispatch) => {
    if (state.selection.empty) return false
    if (!dispatch) return true
    const tr = state.tr
    for (const segment of selectionSegments(state)) {
      if (!segment.node.isText) continue
      const original = state.doc.textBetween(segment.from, segment.to)
      let next = original
      if (mode === 'upper') next = original.toUpperCase()
      else if (mode === 'lower') next = original.toLowerCase()
      else
        next = original
          .toLowerCase()
          .replace(/(^|[\s\-(])(\p{L})/gu, (_m, lead: string, ch: string) => lead + ch.toUpperCase())
      if (next !== original) {
        tr.replaceWith(
          tr.mapping.map(segment.from),
          tr.mapping.map(segment.to),
          state.schema.text(next, segment.node.marks)
        )
      }
    }
    dispatch(tr.scrollIntoView())
    return true
  }
}

// ---------------------------------------------------------------------------- format painter

export interface FormatSnapshot {
  marks: readonly Mark[]
  paragraphProps: ParagraphProps | null
}

export function captureFormat(state: EditorState): FormatSnapshot {
  const marks = (
    state.selection.empty ? (state.storedMarks ?? state.selection.$from.marks()) : state.selection.$from.marks()
  ).filter((mark) => RUN_MARK_NAMES.includes(mark.type.name))
  const paragraph = currentParagraph(state)
  return { marks, paragraphProps: paragraph ? { ...(paragraph.attrs.props as ParagraphProps) } : null }
}

export function applyFormat(snapshot: FormatSnapshot): Command {
  return (state, dispatch) => {
    if (!dispatch) return true
    const tr = state.tr
    const { from, to, empty } = state.selection
    if (!empty) {
      for (const name of RUN_MARK_NAMES) tr.removeMark(from, to, state.schema.marks[name])
      for (const mark of snapshot.marks) tr.addMark(from, to, mark)
    } else if (snapshot.paragraphProps) {
      forEachParagraph(state, (node, pos) => {
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, props: { ...snapshot.paragraphProps } })
      })
    }
    dispatch(tr.scrollIntoView())
    return true
  }
}

// ---------------------------------------------------------------------------- tables

const SINGLE: BorderSpec = { style: 'single', size: 4, color: 'auto' }
const NONE: BorderSpec = { style: 'nil' }

export function createTableNode(
  schema: Schema,
  rows: number,
  cols: number,
  textWidthTwips: number,
  newParaId: () => string
): PMNode {
  const width = Math.floor(textWidthTwips / cols)
  const gridCols = Array.from({ length: cols }, () => width)
  const borders: BorderSet = {
    top: SINGLE,
    bottom: SINGLE,
    left: SINGLE,
    right: SINGLE,
    insideH: SINGLE,
    insideV: SINGLE
  }
  const rowNodes = Array.from({ length: rows }, () =>
    schema.nodes.table_row.create(
      { props: {} },
      Array.from({ length: cols }, () =>
        schema.nodes.table_cell.create(
          { props: { widthTwips: width }, colwidth: [Math.round(width / 15)], tableBorders: borders },
          schema.nodes.paragraph.create({ paraId: newParaId(), props: {} })
        )
      )
    )
  )
  return schema.nodes.table.create(
    { tableId: null, props: { borders, widthTwips: width * cols, layout: 'fixed' }, gridCols },
    rowNodes
  )
}

export function insertTable(node: PMNode): Command {
  return (state, dispatch) => {
    if (!dispatch) return true
    const { $from } = state.selection
    // insert after the current top-level block, never inside a paragraph
    let depth = $from.depth
    while (depth > 0 && $from.node(depth).type.name !== 'paragraph') depth--
    const insertPos = depth > 0 ? $from.after(depth) : $from.pos
    const tr = state.tr.insert(insertPos, node)
    const paragraph = state.schema.nodes.paragraph.create({ paraId: null, props: {} })
    const after = insertPos + node.nodeSize
    if (!tr.doc.resolve(after).nodeAfter) tr.insert(after, paragraph)
    tr.setSelection(TextSelection.near(tr.doc.resolve(insertPos + 3)))
    dispatch(tr.scrollIntoView())
    return true
  }
}

export function findTable(state: EditorState): { node: PMNode; pos: number } | null {
  const $from = state.selection.$from
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth)
    if (node.type.name === 'table') return { node, pos: $from.before(depth) }
  }
  return null
}

export type BorderPreset = 'all' | 'none' | 'outer' | 'threeLine' | 'inner'

/** Apply a border preset to the table around the selection (three-line table for papers). */
export function applyTableBorders(preset: BorderPreset): Command {
  return (state, dispatch) => {
    const found = findTable(state)
    if (!found) return false
    if (!dispatch) return true
    const { node, pos } = found
    let borders: BorderSet
    switch (preset) {
      case 'all':
        borders = { top: SINGLE, bottom: SINGLE, left: SINGLE, right: SINGLE, insideH: SINGLE, insideV: SINGLE }
        break
      case 'none':
        borders = { top: NONE, bottom: NONE, left: NONE, right: NONE, insideH: NONE, insideV: NONE }
        break
      case 'outer':
        borders = { top: SINGLE, bottom: SINGLE, left: SINGLE, right: SINGLE, insideH: NONE, insideV: NONE }
        break
      case 'inner':
        borders = { top: NONE, bottom: NONE, left: NONE, right: NONE, insideH: SINGLE, insideV: SINGLE }
        break
      default: {
        const thick: BorderSpec = { style: 'single', size: 12, color: 'auto' }
        borders = { top: thick, bottom: thick, left: NONE, right: NONE, insideH: NONE, insideV: NONE }
      }
    }
    const tr = state.tr
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, props: { ...node.attrs.props, borders } })
    // cell borders: reset; for the three-line table the header row gets a thin bottom rule
    node.forEach((row, rowOffset, rowIndex) => {
      row.forEach((cell, cellOffset) => {
        const cellPos = pos + 1 + rowOffset + 1 + cellOffset
        const props: TableCellProps = { ...(cell.attrs.props as TableCellProps) }
        delete props.borders
        if (preset === 'threeLine' && rowIndex === 0)
          props.borders = { bottom: { style: 'single', size: 6, color: 'auto' } }
        tr.setNodeMarkup(cellPos, undefined, { ...cell.attrs, props, tableBorders: borders })
      })
    })
    dispatch(tr)
    return true
  }
}

/**
 * Cells created by row/column commands carry none of the table's display attributes: give them the
 * table's borders (so a new row of a three-line table looks like its neighbours).
 */
export function tableCellBordersPlugin(): Plugin {
  const checked = new WeakSet<PMNode>()
  return new Plugin({
    appendTransaction: (transactions, _oldState, state) => {
      if (!transactions.some((tr) => tr.docChanged)) return null
      let tr: Transaction | null = null
      state.doc.descendants((node, pos) => {
        if (node.type.name !== 'table') return node.type.name !== 'paragraph'
        if (checked.has(node)) return false
        checked.add(node)
        const borders = node.attrs.props?.borders ?? null
        if (!borders) return false
        node.descendants((cell, offset) => {
          if (cell.type.name !== 'table_cell') return cell.type.name === 'table_row'
          if (!cell.attrs.tableBorders) {
            tr ??= state.tr
            tr.setNodeMarkup(pos + 1 + offset, undefined, { ...cell.attrs, tableBorders: borders })
          }
          return false
        })
        return false
      })
      return tr ? (tr as Transaction).setMeta('addToHistory', false) : null
    }
  })
}
/** Set a property on every selected cell (shading, vertical alignment). */
export function setCellProps(patch: Partial<TableCellProps>): Command {
  return (state, dispatch) => {
    const cells: Array<{ pos: number; node: PMNode }> = []
    if (state.selection instanceof CellSelection) {
      state.selection.forEachCell((node, pos) => cells.push({ node, pos }))
    } else {
      const $from = state.selection.$from
      for (let depth = $from.depth; depth > 0; depth--) {
        if ($from.node(depth).type.name === 'table_cell') {
          cells.push({ node: $from.node(depth), pos: $from.before(depth) })
          break
        }
      }
    }
    if (!cells.length) return false
    if (dispatch) {
      const tr = state.tr
      for (const cell of cells) {
        tr.setNodeMarkup(cell.pos, undefined, { ...cell.node.attrs, props: { ...cell.node.attrs.props, ...patch } })
      }
      dispatch(tr)
    }
    return true
  }
}

/** Distribute column widths evenly across the table width. */
export function distributeColumns(): Command {
  return (state, dispatch) => {
    const found = findTable(state)
    if (!found) return false
    const map = TableMap.get(found.node)
    const cols = found.node.attrs.gridCols as number[]
    const total = cols.reduce((sum, width) => sum + width, 0) || 9000
    const width = Math.floor(total / Math.max(1, map.width))
    if (dispatch) {
      const tr = state.tr
      tr.setNodeMarkup(found.pos, undefined, {
        ...found.node.attrs,
        gridCols: Array.from({ length: map.width }, () => width)
      })
      found.node.descendants((node, offset) => {
        if (node.type.name !== 'table_cell') return true
        const colspan = node.attrs.colspan ?? 1
        tr.setNodeMarkup(found.pos + 1 + offset, undefined, {
          ...node.attrs,
          colwidth: Array.from({ length: colspan }, () => Math.round(width / 15)),
          props: { ...node.attrs.props, widthTwips: width * colspan }
        })
        return false
      })
      dispatch(tr)
    }
    return true
  }
}
