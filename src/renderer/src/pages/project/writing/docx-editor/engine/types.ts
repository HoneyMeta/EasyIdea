/**
 * Editor-side view of the DOCX engine contract.
 *
 * The in-house OOXML engine (packages/shared/docx-engine) exposes an "editor model" of a package:
 * a block tree whose paragraphs carry stable `paraId`s, direct + resolved paragraph properties,
 * inline text spans with run marks, and opaque atom items (fields, drawings, math, note references,
 * bookmarks, comment markers, breaks) addressed by engine handles. The editor never touches XML:
 * it converts this model into ProseMirror, and writes changes back one paragraph (or one table) at a
 * time through the adapter below. Everything the editor does not understand stays inside the engine,
 * keyed by handle, and is preserved untouched.
 *
 * `DocxEngineAdapter` is the narrow seam between the editor and the engine. `realEngineAdapter.ts`
 * binds it to packages/shared/docx-engine; `memoryEngine.ts` is a pure in-memory implementation used
 * by unit tests and the dev harness.
 */

/** Opaque engine handle of an atom, table, hyperlink, row or cell. Stable for the session. */
export type EngineHandle = string

/** Measurements: twips (1/20 pt) unless named otherwise. */
export type Twips = number

export type UnderlineStyle =
  | 'single'
  | 'double'
  | 'thick'
  | 'dotted'
  | 'dash'
  | 'wave'
  | 'words'
  | 'dotDash'
  | 'none'
  | string

/**
 * Run formatting. `undefined` = inherit, explicit `false` = switched off (e.g. not bold inside a bold
 * heading style). Colours are RRGGBB hex without `#` or `auto`.
 */
export interface RunMarks {
  bold?: boolean
  italic?: boolean
  underline?: UnderlineStyle
  underlineColor?: string
  strike?: boolean
  doubleStrike?: boolean
  vertAlign?: 'superscript' | 'subscript' | 'baseline'
  color?: string
  /** Word highlight colour name (yellow, green, cyan, ...) or `none`. */
  highlight?: string
  /** Run shading fill (hex). */
  shading?: string
  fontAscii?: string
  fontHAnsi?: string
  fontEastAsia?: string
  fontCs?: string
  /** Half-points (w:sz). */
  size?: number
  caps?: boolean
  smallCaps?: boolean
  /** Character spacing in twips (w:spacing). */
  characterSpacing?: number
  /** Character style id (w:rStyle). */
  styleId?: string
  hidden?: boolean
}

export interface RevisionInfo {
  /** w:id of an existing revision; omitted for revisions the editor creates. */
  id?: string
  author?: string
  date?: string
}

export interface LinkInfo {
  /** External target (http/mailto/file). */
  href?: string
  /** Internal bookmark anchor. */
  anchor?: string
  tooltip?: string
  /** Existing w:hyperlink handle (keeps relationship and unknown attributes). */
  handle?: EngineHandle
}

export interface TextItem {
  type: 'text'
  text: string
  marks?: RunMarks
  link?: LinkInfo
  insertion?: RevisionInfo
  deletion?: RevisionInfo
  /** Tracked formatting change (w:rPrChange) on this span. */
  formatChange?: RevisionInfo & { previous?: RunMarks }
}

export type AtomKind =
  | 'field'
  | 'fieldBoundary'
  | 'drawing'
  | 'math'
  | 'footnoteRef'
  | 'endnoteRef'
  | 'bookmarkStart'
  | 'bookmarkEnd'
  | 'commentStart'
  | 'commentEnd'
  | 'commentRef'
  | 'break'
  | 'tab'
  | 'sym'
  | 'opaque'

/** Where a floating drawing sits; offsets in EMU, `relativeFrom` as in wp:positionH/V. */
export interface DrawingAnchor {
  hRelative: string
  hAlign?: string
  hOffsetEmu?: number
  vRelative: string
  vAlign?: string
  vOffsetEmu?: number
  /** wrapNone / wrapSquare / wrapTight / wrapThrough / wrapTopAndBottom without the prefix. */
  wrap?: 'none' | 'square' | 'tight' | 'through' | 'topAndBottom'
  behindText?: boolean
  /** In a table cell the cell is the reference (Word's "layout in table cell", on by default). */
  layoutInCell?: boolean
}

export interface TextBoxParagraph {
  text: string
  align?: 'left' | 'center' | 'right' | 'both'
  bold?: boolean
  /** Half-points. */
  size?: number
  /** `#rrggbb`. */
  color?: string
  font?: string
}

export interface AtomData {
  /** Display text: field result, symbol char, linear math, note number, opaque summary. */
  text?: string
  /** Field instruction (fields only), e.g. `PAGE`, ` REF _Ref123 \\h `, `ADDIN ZOTERO_ITEM ...`. */
  instr?: string
  /** First word of the instruction, upper-cased (PAGE, NUMPAGES, REF, SEQ, TOC, HYPERLINK, ADDIN...). */
  fieldType?: string
  /** `begin` / `end` for fieldBoundary atoms of fields that span paragraphs (TOC). */
  boundary?: 'begin' | 'end'
  breakType?: 'textWrapping' | 'page' | 'column'
  noteId?: string
  /** Footnote/endnote reference with a custom mark (w:customMarkFollows): no automatic number. */
  customMark?: boolean
  commentId?: string
  bookmarkName?: string
  bookmarkId?: string
  /** Drawing: package part of the image (e.g. word/media/image1.png). */
  mediaPart?: string
  contentType?: string
  /** Drawing extent in EMU. */
  widthEmu?: number
  heightEmu?: number
  /** Drawing anchored (floating) rather than inline. */
  floating?: boolean
  /** Drawing is not a picture (chart, shape, text box, SmartArt...). */
  nonImage?: boolean
  /** Floating drawing position (wp:anchor or a VML absolute shape); display only. */
  anchor?: DrawingAnchor
  /** Text box content of a shape, read-only (w:txbxContent paragraphs, simplified). */
  textBox?: TextBoxParagraph[]
  /** Vertical alignment of the text box content. */
  textAnchor?: 'top' | 'middle' | 'bottom'
  /** Simple solid shape fill, `#rrggbb`. */
  fill?: string
  /** A shape with neither fill nor outline (nothing visible). */
  invisible?: boolean
  description?: string
  /** Math: OMML-derived MathML (display rendering), linear text and display flag (oMathPara). */
  mathml?: string
  linear?: string
  latex?: string
  display?: boolean
  /** New math from the editor: OMML produced by the engine's MathML → OMML converter. */
  omml?: string
  font?: string
  /** Opaque: element name for diagnostics. */
  name?: string
}

export interface AtomItem {
  type: 'atom'
  kind: AtomKind
  /** `null` for atoms created by the editor (the engine creates the XML on write-back). */
  handle: EngineHandle | null
  data: AtomData
  marks?: RunMarks
  link?: LinkInfo
  insertion?: RevisionInfo
  deletion?: RevisionInfo
}

export type InlineItem = TextItem | AtomItem

export type ParagraphAlign = 'left' | 'center' | 'right' | 'both' | 'distribute'

export interface ParagraphIndent {
  left?: Twips
  right?: Twips
  firstLine?: Twips
  hanging?: Twips
  /** Hundredths of a character (w:leftChars etc.): 200 = 2 characters. */
  leftChars?: number
  rightChars?: number
  firstLineChars?: number
  hangingChars?: number
}

export interface ParagraphSpacing {
  before?: Twips
  after?: Twips
  /** `auto`: 240ths of a line (240 = single); `exact` / `atLeast`: twips. */
  line?: number
  lineRule?: 'auto' | 'exact' | 'atLeast'
  /** Hundredths of a line (w:beforeLines). */
  beforeLines?: number
  afterLines?: number
  beforeAutospacing?: boolean
  afterAutospacing?: boolean
}

export interface ParagraphProps {
  styleId?: string
  /** w:framePr w:dropCap (display only): the paragraph is a drop cap over `lines` lines. */
  dropCap?: { kind: 'drop' | 'margin'; lines: number }
  /** w:textAlignment (display only): vertical alignment of characters in a line. */
  textAlignment?: 'top' | 'center' | 'bottom' | 'baseline'
  /** w:contextualSpacing (display only): no space before/after next to a paragraph of the same style. */
  contextualSpacing?: boolean
  /** w:autoSpaceDE / w:autoSpaceDN (display only): gap between CJK and Latin text / digits. */
  autoSpaceDE?: boolean
  autoSpaceDN?: boolean
  align?: ParagraphAlign
  indent?: ParagraphIndent
  spacing?: ParagraphSpacing
  keepNext?: boolean
  keepLines?: boolean
  pageBreakBefore?: boolean
  widowControl?: boolean
  outlineLevel?: number
  /** `null` removes numbering explicitly (w:numId=0). */
  numbering?: { numId: string; ilvl: number } | null
  shading?: string
  /** Paragraph-mark run properties (formatting of the pilcrow / empty paragraph). */
  markRun?: RunMarks
}

export interface NumberingLabel {
  text: string
  /** Format of this level (decimal, bullet, chineseCounting, lowerRoman...). */
  format?: string
  suffix?: 'tab' | 'space' | 'nothing'
  marks?: RunMarks
}

export interface EditorParagraph {
  type: 'paragraph'
  paraId: string
  /** Direct paragraph properties (what the editor changes and writes back). */
  props: ParagraphProps
  /** Effective properties (style chain + direct), for display. Optional: the editor resolves locally. */
  resolved?: ParagraphProps
  /** Effective default run formatting of the paragraph (style chain), for display. */
  runDefaults?: RunMarks
  items: InlineItem[]
  numberingLabel?: NumberingLabel
  /** Set when this paragraph's pPr carries a w:sectPr, i.e. it ends section `sectionIndex`. */
  sectionIndex?: number
  headingLevel?: number
  /** Tracked insertion/deletion of the paragraph mark, tracked paragraph-property change. */
  markInsertion?: RevisionInfo
  markDeletion?: RevisionInfo
  propsChange?: RevisionInfo
}

export interface BorderSpec {
  /** single, double, thick, dashed, dotted, none, nil ... */
  style: string
  /** Eighths of a point. */
  size?: number
  color?: string
  space?: number
}

export interface BorderSet {
  top?: BorderSpec
  bottom?: BorderSpec
  left?: BorderSpec
  right?: BorderSpec
  insideH?: BorderSpec
  insideV?: BorderSpec
}

export interface TableProps {
  styleId?: string
  widthTwips?: Twips
  widthType?: 'dxa' | 'pct' | 'auto'
  /** w:tblW type="pct" as a percentage of the text width (display only). */
  widthPct?: number
  align?: 'left' | 'center' | 'right'
  borders?: BorderSet
  layout?: 'fixed' | 'autofit'
  indentTwips?: Twips
}

export interface TableRowProps {
  heightTwips?: Twips
  heightRule?: 'atLeast' | 'exact' | 'auto'
  header?: boolean
  cantSplit?: boolean
  /** Grid columns skipped before the first / after the last cell (ragged tables). */
  gridBefore?: number
  gridAfter?: number
}

export interface TableCellProps {
  gridSpan?: number
  vMerge?: 'restart' | 'continue'
  widthTwips?: Twips
  shading?: string
  borders?: BorderSet
  vAlign?: 'top' | 'center' | 'bottom'
}

export interface EditorTableCell {
  cellHandle?: EngineHandle
  props: TableCellProps
  blocks: EditorBlock[]
}

export interface EditorTableRow {
  rowHandle?: EngineHandle
  props: TableRowProps
  cells: EditorTableCell[]
  insertion?: RevisionInfo
  deletion?: RevisionInfo
}

export interface EditorTable {
  type: 'table'
  tableId: EngineHandle
  props: TableProps
  /** Grid column widths in twips (w:tblGrid). */
  gridCols: Twips[]
  rows: EditorTableRow[]
}

/** Block the editor cannot represent (e.g. w:altChunk, block-level custom elements). Preserved as is. */
export interface EditorOpaqueBlock {
  type: 'opaque'
  handle: EngineHandle
  label: string
  text?: string
}

export type EditorBlock = EditorParagraph | EditorTable | EditorOpaqueBlock

export type HeaderFooterVariant = 'default' | 'first' | 'even'

export interface PageMargins {
  top: Twips
  right: Twips
  bottom: Twips
  left: Twips
  header: Twips
  footer: Twips
  gutter: Twips
}

export interface SectionModel {
  index: number
  pageWidth: Twips
  pageHeight: Twips
  orientation: 'portrait' | 'landscape'
  margins: PageMargins
  /** w:cols: count, spacing, separator line; per-column widths/spacing when not equal. */
  columns?: { count: number; space?: Twips; separator?: boolean; widths?: Array<{ width: Twips; space?: Twips }> }
  /** w:docGrid of type lines / linesAndChars: lines snap to multiples of the pitch. */
  docGrid?: { type: string; linePitch?: Twips }
  titlePage?: boolean
  /** Story ids of the header/footer referenced *or inherited* for each variant. */
  headers: Partial<Record<HeaderFooterVariant, string>>
  footers: Partial<Record<HeaderFooterVariant, string>>
  pageNumberStart?: number
  /** decimal, lowerRoman, upperRoman, lowerLetter, upperLetter, chineseCounting ... */
  pageNumberFormat?: string
  breakType?: 'nextPage' | 'continuous' | 'evenPage' | 'oddPage' | 'nextColumn'
}

export interface StoryModel {
  id: string
  kind: 'header' | 'footer'
  part: string
  blocks: EditorBlock[]
}

export interface NoteModel {
  id: string
  kind: 'footnote' | 'endnote'
  blocks: EditorBlock[]
}

export interface CommentModel {
  id: string
  author: string
  initials?: string
  date?: string
  /** Reply-to comment id (commentsExtended paraIdParent). */
  parentId?: string
  done?: boolean
  text: string
}

export type ReviewTargetKind = 'polish' | 'ai_rate' | 'plagiarism' | 'proposal'

/** EasyIdea review target metadata kept by the engine in its customXml target store. */
export interface ReviewTargetMeta {
  id: string
  kind: ReviewTargetKind
  sourceKind?: Exclude<ReviewTargetKind, 'proposal'>
  status: string
  revisionState?: 'none' | 'pending' | 'accepted' | 'rejected'
  previewState?: 'none' | 'pending' | 'applied' | 'cleared'
  score?: number | null
  riskLevel?: string
  commentId?: string
  revisionIds?: string[]
  text?: string
  sourceExcerpt?: string
  proposalText?: string
  proposalSummary?: string
  runtimeSelectionId?: string
  batchId?: string
  createdAt?: string
  updatedAt?: string
  metadata?: Record<string, unknown>
}

export interface StyleSummary {
  styleId: string
  name: string
  type: 'paragraph' | 'character' | 'table' | 'numbering'
  basedOn?: string
  next?: string
  isDefault?: boolean
  hidden?: boolean
  uiPriority?: number
  /** Properties defined by this style itself (not the chain); the editor resolves basedOn chains. */
  paragraph?: ParagraphProps
  run?: RunMarks
}

export interface NumberingLevelDef {
  ilvl: number
  /** decimal, bullet, lowerLetter, upperRoman, chineseCounting, decimalEnclosedCircle, none ... */
  format: string
  /** Level text with %1..%9 placeholders, e.g. `%1.%2`. */
  text: string
  start: number
  suffix?: 'tab' | 'space' | 'nothing'
  indent?: ParagraphIndent
  isLegal?: boolean
  marks?: RunMarks
}

export interface NumberingInstance {
  numId: string
  abstractId: string
  levels: NumberingLevelDef[]
  /** Per-level start overrides of this w:num (lvlOverride/startOverride). */
  startOverrides?: Record<number, number>
}

export interface DocumentSettings {
  evenAndOddHeaders?: boolean
  /**
   * w:compat/w:doNotUseHTMLParagraphAutoSpacing: the space after a paragraph and the space before the
   * next one add up. Without it Word uses the larger of the two.
   */
  doNotUseHTMLParagraphAutoSpacing?: boolean
  defaultTabStop?: Twips
  trackRevisions?: boolean
}

export interface EditorModel {
  blocks: EditorBlock[]
  sections: SectionModel[]
  stories: Record<string, StoryModel>
  /** Keyed by `${kind}:${id}`. */
  notes: Record<string, NoteModel>
  comments: CommentModel[]
  targets: ReviewTargetMeta[]
  styles: StyleSummary[]
  numbering: Record<string, NumberingInstance>
  docDefaults?: { run?: RunMarks; paragraph?: ParagraphProps }
  settings?: DocumentSettings
  /** Theme fonts by reference name (minorEastAsia, majorHAnsi...); runs refer to them as "theme:<name>". */
  themeFonts?: Record<string, string>
}

export interface EditOptions {
  /** The engine converts the difference into tracked changes itself (only used for engine-side ops). */
  tracked?: boolean
  author?: string
  date?: string
}

/** Where a new block goes. Ids are paraIds or table ids; `null` = start of the story / body. */
export type BlockPosition = { after: string } | { before: string } | { atStartOf: 'body' | { story: string } }

export interface ParagraphEdit {
  items?: InlineItem[]
  props?: ParagraphProps
  markInsertion?: RevisionInfo | null
  markDeletion?: RevisionInfo | null
  /**
   * Section break carried by this paragraph: `null` removes its w:sectPr, a number moves/copies the
   * w:sectPr of that section here (used when a paragraph carrying a section break is split).
   */
  sectionIndex?: number | null
}

export interface InsertParagraphRequest extends ParagraphEdit {
  /** Proposed paraId (8 hex digits < 0x80000000). The engine may assign another and returns it. */
  paraId?: string
  /** Section break: the new paragraph ends a section with these properties (copied from `sectionIndex`). */
  sectionBreakFrom?: number
}

/** What an engine operation touched, so the editor can refresh just that. */
export interface EngineChangeSet {
  paraIds?: string[]
  tableIds?: string[]
  /** Blocks were inserted/removed/reordered: the editor reloads the block tree. */
  structure?: boolean
  comments?: boolean
  targets?: boolean
  sections?: boolean
  stories?: string[]
  notes?: boolean
  styles?: boolean
  numbering?: boolean
  /** Opaque engine token that undoes this change (restoreSnapshot); set by accept/reject. */
  undo?: unknown
}

export interface CommentBody {
  id?: string
  author: string
  initials?: string
  date?: string
  text: string
  parentId?: string
  done?: boolean
}

export interface InsertPoint {
  paraId: string
  /** Offset in the paragraph's visible text (deleted text excluded, atoms by their display text). */
  offset: number
}

export interface CommentAnchorAt {
  startParaId: string
  startOffset: number
  endParaId: string
  endOffset: number
}

export interface MediaData {
  bytes: Uint8Array
  contentType: string
}

/** Engine action executed through `runAction` (e.g. `word.toc.insertOrUpdate`). */
export interface EngineActionResult {
  ok: boolean
  changes: EngineChangeSet
  data?: unknown
  error?: string
  /** Protected atoms (fields, citations, equations) a text replacement kept beside the new text. */
  preservedAtoms?: unknown[]
}

export interface DocxEngineAdapter<Doc = unknown> {
  readonly name: string
  open(bytes: Uint8Array): Doc
  save(doc: Doc): Uint8Array
  getEditorModel(doc: Doc): EditorModel
  /** Fresh model of one paragraph (by paraId) or table (by tableId); null if gone. */
  getBlock(doc: Doc, id: string): EditorBlock | null
  getStory(doc: Doc, storyId: string): StoryModel | null
  getMedia(doc: Doc, part: string): MediaData | null

  /**
   * efresh: true means the engine changed more than the items described (it inserted new atoms through
   * dedicated APIs, or re-segmented tracked changes): the editor reloads the paragraph from getBlock.
   */
  applyParagraphEdit(
    doc: Doc,
    paraId: string,
    edit: ParagraphEdit,
    options?: EditOptions
  ): { changed: boolean; refresh?: boolean }
  insertParagraph(
    doc: Doc,
    position: BlockPosition,
    request: InsertParagraphRequest,
    options?: EditOptions
  ): { paraId: string; refresh?: boolean }
  /** Insert a table built from the model (paraIds of its paragraphs are proposals, like insertParagraph). */
  insertTable(
    doc: Doc,
    position: BlockPosition,
    table: EditorTable,
    options?: EditOptions
  ): { tableId: string; paraIds: Record<string, string> }
  /**
   * Rewrite a table's structure (rows, cells, spans, cell/row/table props). Existing paragraphs are
   * reused by paraId (their content is not rewritten); existing rows/cells by handle.
   */
  replaceTable(
    doc: Doc,
    tableId: string,
    table: EditorTable,
    options?: EditOptions
  ): { tableId: string; paraIds: Record<string, string> }
  deleteBlock(doc: Doc, id: string, options?: EditOptions): void

  setSection(doc: Doc, sectionIndex: number, patch: Partial<Omit<SectionModel, 'index'>>): EngineChangeSet
  /** Ensure a header/footer story exists for a section+variant (creating parts as needed). */
  ensureHeaderFooter(
    doc: Doc,
    sectionIndex: number,
    kind: 'header' | 'footer',
    variant: HeaderFooterVariant
  ): { storyId: string; changes: EngineChangeSet }

  addMedia(doc: Doc, bytes: Uint8Array, contentType: string): { mediaPart: string }
  mathmlToOmml?(mathml: string): string

  /** Replies (`parentId`), resolve (`done`) and text edits of existing comments. */
  upsertComment(doc: Doc, body: CommentBody): { commentId: string }
  deleteComment(doc: Doc, commentId: string): EngineChangeSet
  /** New comment anchored on a range given in visible-text offsets of its paragraphs. */
  addCommentAt(doc: Doc, anchor: CommentAnchorAt, body: CommentBody): { commentId: string; changes: EngineChangeSet }

  // Objects are created by the engine at a paragraph offset (visible-text offsets, see textIndex).
  insertImageAt(
    doc: Doc,
    at: InsertPoint,
    image: { mediaPart: string; widthEmu?: number; heightEmu?: number }
  ): EngineChangeSet
  insertEquationAt(
    doc: Doc,
    at: InsertPoint,
    math: { mathml?: string; omml?: string; display?: boolean }
  ): EngineChangeSet
  insertNoteAt(
    doc: Doc,
    at: InsertPoint,
    kind: 'footnote' | 'endnote',
    text: string
  ): { noteId: string; changes: EngineChangeSet }
  insertFieldAt(doc: Doc, at: InsertPoint, instr: string, text: string): EngineChangeSet
  /** Resize a drawing (EMU; a missing dimension keeps the aspect ratio) and/or set its alt text. */
  resizeDrawing(
    doc: Doc,
    handle: string,
    size: { widthEmu?: number; heightEmu?: number; altText?: string }
  ): EngineChangeSet

  // Cheap partial getters (optional): refresh one piece without rebuilding the whole model.
  getSections?(doc: Doc): SectionModel[]
  getStories?(doc: Doc, sections: SectionModel[]): Record<string, StoryModel>
  getNotes?(doc: Doc): Record<string, NoteModel>
  getComments?(doc: Doc): CommentModel[]
  getTargets?(doc: Doc): ReviewTargetMeta[]

  acceptRevision(doc: Doc, id: string): EngineChangeSet
  /** Undo/redo of an engine change: restore its token; returns the inverse token and paragraphs to reload. */
  restoreSnapshot?(doc: Doc, token: unknown): { paraIds: string[]; inverse: unknown }
  /** Accept/reject several revisions by id; reports paragraphs to reload or a structure change. */
  resolveRevisions(doc: Doc, ids: string[], accept: boolean): EngineChangeSet
  /** Revisions (all kinds incl. formatting and paragraph marks) of the document or some paragraphs. */
  listRevisions(
    doc: Doc,
    paraIds?: string[]
  ): Array<{ id: string; type: string; author: string | null; paraId: string | null }>
  rejectRevision(doc: Doc, id: string): EngineChangeSet
  acceptAllRevisions(doc: Doc): EngineChangeSet
  rejectAllRevisions(doc: Doc): EngineChangeSet

  setTargets(doc: Doc, targets: ReviewTargetMeta[]): void
  ensureStyle(doc: Doc, styleId: string): StyleSummary | null
  ensureNumbering(doc: Doc, kind: 'bullet' | 'decimal' | 'multilevel' | 'chinese'): NumberingInstance
  setTrackRevisions?(doc: Doc, on: boolean): void

  /**
   * Called once after a write-back pass: lets the engine finish deferred work that needs several
   * paragraphs (e.g. comment anchors spanning paragraphs). Returns what the editor must reload.
   */
  endFlush?(doc: Doc): EngineChangeSet

  /** Generic engine actions (TOC update, find/replace in the package, page number insert...). */
  runAction(doc: Doc, action: string, args: Record<string, unknown>, options?: EditOptions): EngineActionResult
}
