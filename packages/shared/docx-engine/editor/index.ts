/** Editor bridge: block/inline model for a rich-text editor and the operations to write it back. */
export type { ApplyParagraphEditOptions, ApplyParagraphEditResult } from './apply'
export { applyParagraphEdit } from './apply'
export type { BlockRef, CellPropsPatch, ParagraphPropsPatch } from './blocks'
export {
  deleteBlocks,
  deleteTableColumn,
  deleteTableRow,
  insertParagraphAfter,
  insertParagraphBefore,
  insertTableColumn,
  insertTableRow,
  mergeParagraphs,
  mergeTableCells,
  moveBlocks,
  setParagraphProps,
  setTableCellProps,
  splitParagraph,
  splitTableCell
} from './blocks'
export type {
  BlockPosition,
  FieldSpec,
  NumberingKind,
  ResizeDrawingOptions,
  SectionBreakType,
  TableRef
} from './extras'
export {
  ensureNumbering,
  getComments,
  getNoteStories,
  getParagraphBlock,
  getSectionSummaries,
  getStoryBlocks,
  getTableBlock,
  insertField,
  insertParagraphAt,
  insertSectionBreak,
  replaceTableFromModel,
  resizeDrawing,
  resolveTable
} from './extras'
export type {
  AtomKind,
  EditorAtomItem,
  EditorBlock,
  EditorInlineItem,
  EditorModel,
  EditorOpaqueBlock,
  EditorParagraph,
  EditorSectionBreak,
  EditorTable,
  EditorTextItem,
  LinkMark,
  RevisionMark
} from './model'
export type { EditorNote } from './model'
export { collectParagraph, getEditorModel, resolveHandle } from './model'
export { EditorModelWalker } from './model'
export type { EditorMarks, ResolvedParagraphProps } from './props'
export { applyMarkDelta, marksEqual, PropsResolver, readRunProps, resolveParagraphProps } from './props'
