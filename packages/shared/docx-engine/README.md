# docx-engine

EasyIdea's in-house OOXML (ECMA-376 / ISO 29500) engine for `.docx`. Pure TypeScript on
`fflate` + `@xmldom/xmldom`. It runs in the Electron main process, in the renderer and in vitest.
Import it as `@shared/docx-engine`.

```ts
import { getStructure, openDocx, replaceParagraphText, saveDocx } from '@shared/docx-engine'

const doc = openDocx(bytes)
const { paragraphs } = getStructure(doc)
replaceParagraphText(doc, paragraphs[3].paraId!, 'New text', { tracked: { author: 'EasyIdea AI' } })
const out = saveDocx(doc)
```

## Model

- **Package** (`package.ts`, `zip.ts`). Every ZIP entry keeps its original compressed bytes. XML is
  parsed only when a part is read. On save, untouched parts are copied verbatim: same compressed
  stream, same CRC, same entry order. Only parts marked dirty are serialised and deflated again.
  The package also maintains `[Content_Types].xml` and the relationship parts.
- **DOM-backed views** (`model.ts`, `document.ts`). Edits change the xmldom DOM in place, so XML the
  engine does not understand survives unchanged. This covers `mc:AlternateContent`, extensions,
  w14/w15 attributes, rsids and proofErr. Parsing and serialising with no edits gives canonically
  equal XML. `blockNodesOf` / `inlineNodesOf` give a typed tree over the nodes.
- **Story index.** Each story (body, header, footer, footnotes, endnotes, comments) is indexed into
  paragraphs, tables (rows, cells, gridSpan, vMerge) and sections (main document).
  - `paragraphIndex` counts every `w:p` reachable through block containers in document order:
    the body, table cells (row-major, nested tables in place), block SDTs and block `customXml`.
  - Text-box paragraphs (`w:txbxContent`) are **not** counted. They belong to the drawing.
- **Paragraph text layout** (`layout.ts`). One definition of "visible text" is used everywhere:
  - **Included:** `w:t` in runs, hyperlinks, SDTs, simple-field results, complex-field results, `w:ins` and `w:moveTo`.
  - **Excluded:** `w:del`, `w:moveFrom`, `delText` and field instructions.
  - **Single characters:** tab → `\t`; br/cr → `\n`; noBreakHyphen → U+2011; softHyphen → U+00AD; `w:sym` → its code point.
  - **Objects:** drawings and objects → U+FFFC; math → its linear text.
  - **Zero width:** bookmarks, comment marks and note references.
  - **Protected spans:** field results, math and drawings. Text replacements never cut through them.
    - When an edited range contains them (or zero-width markers such as footnote references and
      bookmarks), they are kept in place. The new text is distributed around them at the nearest
      corresponding position, and the result lists them in `preservedAtoms`.
    - This applies to replaceParagraphText, replaceRange, replaceMany, replaceByLocator and proposals.
    - An explicit range that consists only of a protected construct is refused unless
      `allowDeleteProtected` is set, which deletes it.
    - The editor bridge (`applyParagraphEdit` with explicit items) is exact and does not do this.
- **Paragraph ids.**
  - `w14:paraId` is used when present.
  - An edit adds a fresh unique 8-hex id (< 0x80000000) where needed, and adds the `w14` namespace and
    `mc:Ignorable` entry if missing.
  - `ParagraphRef` = paraId string | `{paraId}` | `{index, part?}`.
  - A paraId is searched across all stories; an index refers to the main document unless `part` is given.
  - Each paragraph also has a content hash (`hashText` of its visible text) for optimistic concurrency (`expectedHash`).

## Public API (index.ts)

### Read

| Function | Returns |
|---|---|
| `getPlainText(doc, opts)` | Text plus a paragraph → range map. Options: tables, notes, headers/footers, list labels, object placeholder. |
| `getStructure(doc, opts)` | Paragraphs (id, index, style, heading level, numbering label, text, hash, fields, cell coordinates), tables, equations, sections, comments, revisions, images, headings. Paragraphs can be paged. |
| `listComments` | Comments with anchor text, author, date, replies and done state. |
| `listRevisions` | Tracked changes with type, author, date and text. |
| `listSections` | Page setup and effective header/footer per variant. |
| `listEquations` | Equations with locators: number text, `tableIndex/rowIndex/equationColumnIndex`, paragraph. |
| `listImages`, `readTable`, `getHeaderFooter` | Images, table cell text, one header or footer. |

### Text edits

These keep formatting. Unchanged runs are not touched. New text goes into the replaced run or
the best neighbour run, which avoids superscript citations and fields. `tracked` writes minimal
`w:del`/`w:ins`.

- `replaceParagraphText(doc, ref, newText, opts)` — word-level diff (CJK per character).
- `replaceRange(doc, ref, start, end, text, opts)`
- `replaceMany(doc, items, {atomic?})`
- `findReplace(doc, {find, replace, …})` — works across runs; skips protected spans.

### Other edits

| Area | Functions |
|---|---|
| Comments | `addComment` (range, quote or multi-paragraph), `replyToComment`, `resolveComment`, `removeComment`. Removing a comment also removes its replies and their anchors, and never touches other comments. |
| Revisions | `acceptRevision` / `rejectRevision` by id. `acceptAllRevisions` / `rejectAllRevisions` with an author/type/id filter. Covers run-level changes, paragraph marks (join), formatting (`rPrChange` / `pPrChange` / sect / table) and table rows and cells. |
| Sections | `setHeaderFooter` per section index and variant (default/first/even). Inheritance stays exact: untargeted sections keep what they showed. `first` sets `titlePg`; `even` sets `evenAndOddHeaders`. `{PAGE}` / `{NUMPAGES}` placeholders become fields. `insertPageNumber` and `setPageSetup` act on one, several or all sections. Lengths accept twips or `mm/cm/in/pt` strings. |
| Styles | `applyParagraphStyle` and `normalizeHeadings`. Missing "heading N" styles are created. |
| Tables | `insertTable`, `setCellText`, `replaceCellRange`. |
| Images | `insertImage` (PNG/JPEG/GIF/BMP; SVG with a PNG fallback) and `replaceImage`. |
| Notes and links | `addHyperlink`, `addFootnote` (footnote or endnote). |
| TOC | `insertToc` / `updateToc`. |
| Equations | `replaceEquation`, `insertEquation` (OMML or MathML), `mathmlToOmml`, `ommlToLinear`. |
| Validation | `validateDocx(doc)` checks well-formedness, relationship targets, content types, unique ids (comments, bookmarks, `docPr`, paraId) and story sanity. `newIssues(before, after)` diffs two results. |

### Editor bridge (`editor/`, exported as `editor`)

- **`getEditorModel(doc)`** returns a block tree:
  - Blocks are paragraphs, tables (rows → cells → blocks), section breaks and opaque blocks.
  - Paragraphs carry resolved properties: style, alignment, indents in twips and in chars, spacing,
    numbering with its label, outline level, keep/pageBreak flags and paragraph-mark revisions.
  - Inline items are text spans and atoms.
  - Text spans carry resolved marks: docDefaults → paragraph style → character style → direct.
    They also carry revision, comment ids and link.
  - Atoms have opaque handles: fields with their result text, drawings, math, notes, bookmarks,
    comment marks, tabs and breaks, sym, and unknown elements.
- **`applyParagraphEdit(doc, paraId, items, {tracked?})`** writes a paragraph back from items:
  - Old and new items are aligned with a diff.
  - Unchanged runs and wrappers are moved back as they were.
  - Atoms are re-inserted from their handles, and can also be moved.
  - New or restyled text gets only the direct formatting that differs from the inherited style.
  - In tracked mode it writes `w:ins`, `w:del` and `w:rPrChange`.
- **Structure operations:** `setParagraphProps`, `splitParagraph`, `mergeParagraphs`, `insertParagraphAfter/Before`,
  `deleteBlocks` (tracked supported), `moveBlocks`, `insert/deleteTableRow`, `insert/deleteTableColumn`,
  `mergeTableCells`, `splitTableCell`, `setTableCellProps`.
  - With `tracked`, split marks the first part's paragraph mark as inserted and merge marks it as
    deleted, so reject/accept joins or splits them back.
- **Moved atoms:** `applyParagraphEdit` also accepts atom handles that currently live in another
  paragraph of the same part (after undo, split or join); the node is moved in.
- **More operations** (`editor/extras.ts`):
  - `resizeDrawing(handle, {cx, cy, altText})`
  - `insertSectionBreak(paragraph, type)` — copies the current section's properties
  - `insertParagraphAt({afterTable | beforeTable | atStartOf | atEndOf | after | before})`
  - `replaceTableFromModel(table, editorTable)` — rows, cells and paragraphs are reused by handle or paraId
  - `ensureNumbering('bullet' | 'decimal' | 'multilevel' | 'chinese')`
  - `insertField({paragraph, offset}, {kind: 'PAGE' | 'NUMPAGES' | 'REF' | 'PAGEREF' | 'SEQ' | 'custom'})`
  - `updateCommentText(commentId, text)` for comments and replies
  - `ommlToMathml(oMath)` for native equation rendering
- **Note stories:** `getEditorModel(doc, footnotesPart)` returns the notes as stories in `notes`.
- **Cheap getters:** `getParagraphBlock`, `getTableBlock`, `getNoteStories`, `getStoryBlocks`,
  `getSectionSummaries` and `getComments` refresh one piece without rebuilding the model.
  `EditorModelWalker` builds blocks for any container.

### Review targets and proposals

- **Targets** are stored in `customXml/itemN.xml` under the namespace `urn:easyidea:docx-review-targets:v1`.
  Functions: `readReviewTargets` / `writeReviewTargets` / `upsertReviewTarget` / `removeReviewTarget`.
  `readLegacyReviewTargets` reads the old text fallback in comment bodies. `hydrateReviewTargets` merges both.
- **Proposals:** `createProposal` writes real tracked changes by author "EasyIdea AI" plus an anchored
  `候选预览` comment. `resolveProposal(accept)` resolves exactly that proposal's revisions. `clearTarget` removes a target.
  User runs are never highlighted or recoloured.

### Native action layer

`executeDocxAction(doc, action, args, ctx)` handles the package-level workbench actions (see
`SUPPORTED_ACTIONS`). It returns results shaped like `DocxWorkbenchNativeActionResult` (`route: 'offline'`).

- A result is `success` only when every verification flag holds and something changed. The flags are
  `replacementVerified`, `originalTextRemoved`, `exactRangeVerified`, `locationVerified`,
  `formatVerified`, `selectionTextPreserved`, `allTargetRunsFormatted`, `mathObjectVerified`,
  `numberPreserved`, `cellVerified` and `exactSectionTargetVerified`.
- Live-only actions (selection, viewport, UI, review display, page resolve, save) return `unsupported`.
- LaTeX needs `ctx.latexToMathml` (for example KaTeX). The engine itself has no LaTeX parser.
- Locators are paragraph-based: `{paraId | paragraphIndex, range?}` with paragraph-relative offsets,
  plus `sourceText`. `sourceText` is matched exactly, then loosely (whitespace, dashes, full-width brackets).

### Revision keys, undo and minimal tracked diffs

- **Revision keys.** Real documents reuse `w:id` on revisions; LibreOffice writes many `w:id="0"`.
  - Every revision element gets a unique engine key: `revisionKey` in `listRevisions`, in editor items'
    `revision` and in `props.markRevision`.
  - Keys belong to one `DocxDocument` object and are not saved; nothing is renumbered, so a no-op
    save stays byte-identical.
  - Resolve with `resolveRevisionsByKey` / `acceptRevisionByKey` / `rejectRevisionByKey`.
  - `acceptRevision(id)` / `rejectRevision(id)` refuse with `revision-id-ambiguous` when the id is shared.
  - New revisions get ids above every existing id.
- **Undo.** `resolveRevisionsByKey` and `resolveAllRevisions` return a `snapshot`: clones of the
  top-level blocks they touched, plus the following block when a paragraph mark joins two paragraphs.
  - `restoreParagraphs(doc, snapshot)` puts the exact previous XML back.
  - It returns an `inverse` snapshot for redo and the paraIds to refresh.
  - Atom handles and revision keys inside restored blocks are new.
- **Minimal diffs.** Word-level hunks are refined to characters: the common prefix and suffix inside a
  hunk are kept. Typing before, inside or after a word inserts only the typed characters, and an
  unchanged token is never deleted and reinserted. Boundaries never fall inside protected spans.

## Tests

```
npx vitest run --project shared packages/shared/docx-engine
DOCX_CORPUS_DIR=/path/to/private/docx npx vitest run --project shared packages/shared/docx-engine/__tests__/corpus.test.ts
```

The corpus test is skipped without `DOCX_CORPUS_DIR` and never prints document text. For each file it checks:

- a no-op save that is byte-identical (compressed bytes too) with a canonically equal `document.xml`;
- comment and revision counts against raw XML;
- the paragraph count against an independent Python (`python -I`) extraction;
- an edit set saved, reopened and checked for no new validation errors;
- accept-all and reject-all;
- every paragraph round-tripping through the editor bridge.

## Known limitations

- **No layout engine:**
  - TOC page numbers are placeholders. The TOC field is marked dirty, so Word or WPS refresh it.
  - `word.page.resolve` and anything else page-based is unsupported.
- **Style resolution:** toggle properties use override rather than XOR semantics. Table-style
  conditional formatting and theme fonts are not resolved; theme fonts are reported as `theme:<name>`.
- **Numbering labels:** counters are kept per abstract numbering with `startOverride`. `lvlRestart` and
  legal numbering are not modelled.
- **Paragraph text edits:**
  - `replaceParagraphText` cannot create or remove paragraphs (`\n` becomes `w:br`). Use the editor bridge
    `splitParagraph` / `mergeParagraphs` or `insertParagraph`.
  - Tracked deletion of equations and simple fields is refused.
- **Text boxes and shapes** (`w:txbxContent`) are opaque. Their paragraphs are not indexed or editable.
- **Comments in headers and footnotes** are listed (anchors are scanned in every story), but `addComment` anchors only where `ParagraphRef` resolves.
- **Strict OOXML** (`purl.oclc.org` namespaces) can be read. New elements and relationships use
  transitional namespaces. Not tested on real strict files.
- **ZIP64 archives** are read through fflate's fallback, so their compressed bytes are not preserved.
  Encrypted or IRM-protected documents are not supported.
- **`replaceImage`** with a different extension creates a new media part. The old part is removed only
  when no relationship still points to it.
- **Header/footer writes** replace the text of the targeted part. Drawings (logos), equations and
  fields other than PAGE/NUMPAGES/SECTIONPAGES are kept and reported in `preserved`. Each is placed
  before the new text if it came before the old text, otherwise after it. Tables in the part are
  replaced, except for drawings inside them. `replaceAll: true` replaces everything.
