/**
 * EasyIdea in-house DOCX engine (OOXML, ECMA-376). Runs in Node, the browser and vitest.
 *
 *   const doc = openDocx(bytes)
 *   const structure = getStructure(doc)
 *   replaceParagraphText(doc, structure.paragraphs[3].paraId!, 'new text', { tracked: { author: 'EasyIdea AI' } })
 *   const out = saveDocx(doc)
 *
 * See README.md for the model and the limitations.
 */
import { DocxDocument } from './document'

export type { AddCommentOptions, CommentAnchor, CommentAnchorSpec, CommentChangeSummary, CommentInfo } from './comments'
export {
  addComment,
  collectCommentAnchors,
  listComments,
  removeComment,
  replyToComment,
  resolveComment
} from './comments'
export type { Hunk } from './diff'
export { applyHunks, diffText } from './diff'
export type { ParagraphRef, StoryInfo } from './document'
export { DocxDocument, DocxError } from './document'
export type { EquationInfo, EquationLocator, EquationSource, InsertEquationOptions } from './equations'
export { insertEquation, listEquations, normalizeEquationNumber, replaceEquation } from './equations'
export type { ImageChangeSummary, ImageListItem, InsertImageOptions, ReplaceImageOptions } from './images'
export { imageInfo, insertImage, listImages, replaceImage } from './images'
export type { TrackedOptions } from './inline'
export { wordDate, wordDateToUtc } from './inline'
export type { FieldInfo, Marker, ParagraphLayout, ProtectedSpan, Seg } from './layout'
export { computeLayout, hashText, OBJECT_CHAR } from './layout'
export { ommlToLinear } from './math/linear'
export { mathmlToOmml } from './math/mathml'
export type { BlockNode, InlineNode, ParagraphEntry, RunContent, StoryIndex, TableEntry } from './model'
export { blockNodesOf, inlineNodesOf } from './model'
export type { AddHyperlinkOptions, AddNoteOptions } from './notes'
export { addFootnote, addHyperlink } from './notes'
export { CONTENT_TYPES, DocxPackage, REL_TYPES } from './package'
export type { InsertParagraphOptions, NormalizeHeadingsOptions, StyleChangeSummary } from './paragraphs'
export { applyParagraphStyle, insertParagraph, normalizeHeadings } from './paragraphs'
export type { RevisionChangeSummary, RevisionFilter, RevisionInfo, RevisionType } from './revisions'
export {
  acceptAllRevisions,
  acceptRevision,
  listRevisions,
  rejectAllRevisions,
  rejectRevision
} from './revisions'
export type {
  HeaderFooterChangeSummary,
  HeaderFooterKind,
  HeaderFooterVariant,
  PageNumberOptions,
  PageSetupOptions,
  SectionInfo,
  SetHeaderFooterOptions
} from './sections'
export {
  effectiveHeaderFooter,
  getHeaderFooter,
  insertPageNumber,
  listSections,
  normalizeVariant,
  setHeaderFooter,
  setPageSetup,
  toTwips
} from './sections'
export type {
  DocumentStructure,
  ParagraphRange,
  ParagraphSummary,
  PlainTextOptions,
  PlainTextResult,
  StructureOptions,
  TableSummary
} from './structure'
export { getPlainText, getStructure } from './structure'
export { getStyleSheet, Numbering, StyleSheet } from './styles'
export type { CellLocator, InsertTableOptions, ReplaceCellRangeOptions, TableChangeSummary } from './tables'
export { getCellEntry, insertTable, readTable, replaceCellRange, setCellText } from './tables'
export type {
  FindReplaceOptions,
  FindReplaceSummary,
  ReplaceManyItem,
  ReplaceManyOptions,
  ReplaceManyResult,
  TextEditOptions,
  TextEditSummary
} from './text'
export { findReplace, replaceMany, replaceParagraphText, replaceRange } from './text'
export type { TocChangeSummary, TocOptions } from './toc'
export { insertToc, updateToc } from './toc'
export type { ValidateOptions, ValidationIssue } from './validate'
export { newIssues, validateDocx } from './validate'
export { canonicalXml } from './xml'

/** Open a DOCX from bytes. Parts are kept raw; XML is parsed lazily. */
export function openDocx(bytes: Uint8Array): DocxDocument {
  return DocxDocument.open(bytes)
}

/** Serialize the document. Untouched parts are copied byte-for-byte (same compressed stream). */
export function saveDocx(doc: DocxDocument): Uint8Array {
  return doc.save()
}

export type { DocxActionContext, DocxActionResult, DocxActionStatus, ResolvedTextTarget } from './actions'
export { executeDocxAction, formatRange, MAX_BATCH_REPLACEMENTS, resolveTextTarget, SUPPORTED_ACTIONS } from './actions'
export { updateCommentText } from './comments'
export { refineHunks } from './diff'
export * as editor from './editor'
export type { OmmlToMathmlOptions } from './math/omml2mathml'
export { ommlToMathml } from './math/omml2mathml'
export type { CreateProposalOptions, ProposalResult } from './proposals'
export { clearTarget, createProposal, EASYIDEA_AI_AUTHOR, resolveProposal } from './proposals'
export type { ReviewTarget, ReviewTargetKind } from './reviewTargets'
export {
  hydrateReviewTargets,
  readLegacyReviewTargets,
  readReviewTargets,
  removeReviewTarget,
  REVIEW_TARGETS_NS,
  upsertReviewTarget,
  writeReviewTargets
} from './reviewTargets'
export type { ResolveRevisionsResult, RevisionSnapshot, RevisionSnapshotEntry } from './revisions'
export {
  acceptRevisionByKey,
  rejectRevisionByKey,
  resolveAllRevisions,
  resolveRevisionsByKey,
  restoreParagraphs,
  revisionKeyOf
} from './revisions'
