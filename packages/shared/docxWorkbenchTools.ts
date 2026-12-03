/**
 * Tool-level wrapper around the docx engine's `executeDocxAction`, shared by the main process
 * (closed files / main transactions) and the renderer (live editor transactions):
 *
 * - action aliases (`docx.offline.text.insert`, ...),
 * - `appendParagraphs` / `insertParagraphs` with the light markup the writing skills use
 *   (`#` headings, `@title`/`@caption`/... markers, `$$latex$$` display equations, Markdown tables),
 * - structure reads shaped for the AI (paragraph locators, paging, table/equation limits),
 * - LaTeX → MathML through KaTeX,
 * - `preservedAtoms` notes so the AI knows when fields/equations/images were kept in place.
 */
import katex from 'katex'

import {
  type DocxActionResult,
  type DocxDocument,
  executeDocxAction,
  insertEquation,
  insertParagraph,
  insertTable,
  type ParagraphRef
} from './docx-engine'

export type DocxToolArgs = Record<string, unknown>

export const DOCX_STRUCTURE_DEFAULT_PARAGRAPH_LIMIT = 80
export const DOCX_STRUCTURE_MAX_PARAGRAPH_LIMIT = 200
export const DOCX_STRUCTURE_DEFAULT_TABLE_LIMIT = 20
export const DOCX_STRUCTURE_DEFAULT_EQUATION_LIMIT = 30

const ACTION_ALIASES: Record<string, string> = {
  'docx.offline.text.insert': 'docx.offline.text.insertParagraphs',
  'docx.offline.structure.get': 'docx.offline.getStructure',
  'docx.structure.get': 'docx.offline.getStructure',
  'docx.offline.text.propose': 'docx.offline.text.proposeByLocator'
}

/** Actions that only read the document. */
const READ_ONLY = new Set([
  'docx.capabilities.inspect',
  'docx.text.getPlainText',
  'docx.offline.getStructure',
  'docx.offline.validate',
  'word.comment.listTargets',
  'word.comment.hydrate',
  'word.equation.list',
  'word.footer.get',
  'word.header.get',
  'word.table.cell.get'
])

export function normalizeDocxToolAction(action: string): string {
  const trimmed = String(action || '').trim()
  return ACTION_ALIASES[trimmed] ?? trimmed
}

export function isReadOnlyDocxToolAction(action: string): boolean {
  return READ_ONLY.has(normalizeDocxToolAction(action))
}

/** Actions whose results touch EasyIdea review targets or comments (the live editor reloads them). */
export function docxToolActionTouchesReview(action: string): boolean {
  const name = normalizeDocxToolAction(action)
  return (
    name.startsWith('word.comment.') ||
    name.startsWith('word.revision.') ||
    name === 'docx.text.rewritePreview' ||
    name === 'docx.offline.text.rewriteByLocator' ||
    name === 'docx.offline.text.proposeByLocator'
  )
}

/** LaTeX → presentation MathML (`<math>…</math>`) with KaTeX. Throws on invalid LaTeX. */
export function latexToMathmlString(latex: string, display = true): string {
  const html = katex.renderToString(latex, { output: 'mathml', displayMode: display, throwOnError: true })
  const start = html.indexOf('<math')
  const end = html.lastIndexOf('</math>')
  if (start < 0 || end < 0) throw new Error('KaTeX produced no MathML')
  return html.slice(start, end + '</math>'.length)
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : value === undefined || value === null ? undefined : String(value)
}

function num(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

function makeResult(
  requestId: string,
  status: DocxActionResult['status'],
  changed: boolean,
  summary: string,
  data?: Record<string, unknown>
): DocxActionResult {
  return { status, changed, summary, route: 'offline', requestId, data }
}

// ---------------------------------------------------------------------------- append / insert

type AppendOp =
  | { kind: 'paragraph'; text: string; style?: string }
  | { kind: 'equation'; latex: string; numberText?: string }
  | { kind: 'table'; rows: string[][]; caption?: string }

const MARKER_STYLES: Record<string, string> = {
  title: 'Title',
  subtitle: 'Subtitle',
  authors: 'Normal',
  author: 'Normal',
  abstract: 'Normal',
  keywords: 'Normal',
  caption: 'Caption',
  ref: 'Normal',
  reference: 'Normal'
}

function parseTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim())
}

/** Split append text into paragraph / equation / table operations. */
export function parseAppendMarkup(text: string): AppendOp[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const ops: AppendOp[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()
    // Markdown pipe table: header row + separator row
    if (trimmed.startsWith('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const rows = [parseTableRow(trimmed)]
      i += 2
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(parseTableRow(lines[i]))
        i++
      }
      i--
      const width = Math.max(...rows.map((row) => row.length))
      ops.push({ kind: 'table', rows: rows.map((row) => [...row, ...Array(width - row.length).fill('')]) })
      continue
    }
    // $$ … $$ (n) display equation on one line, or a $$ block
    const single = /^\$\$(.+?)\$\$\s*(\(\s*[\w.-]+\s*\))?$/.exec(trimmed)
    if (single) {
      ops.push({ kind: 'equation', latex: single[1].trim(), numberText: single[2]?.replace(/\s+/g, '') })
      continue
    }
    if (trimmed === '$$') {
      const body: string[] = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith('$$')) body.push(lines[i++])
      const tail = /^\$\$\s*(\(\s*[\w.-]+\s*\))?/.exec(lines[i]?.trim() ?? '')
      ops.push({ kind: 'equation', latex: body.join('\n').trim(), numberText: tail?.[1]?.replace(/\s+/g, '') })
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed)
    if (heading) {
      ops.push({ kind: 'paragraph', text: heading[2], style: `heading ${heading[1].length}` })
      continue
    }
    const marker = /^@(\w+)\s*[:：]?\s*(.*)$/.exec(trimmed)
    if (marker && MARKER_STYLES[marker[1].toLowerCase()]) {
      ops.push({ kind: 'paragraph', text: marker[2], style: MARKER_STYLES[marker[1].toLowerCase()] })
      continue
    }
    ops.push({ kind: 'paragraph', text: line })
  }
  return ops
}

function lastBodyParagraph(doc: DocxDocument): ParagraphRef | null {
  const entries = doc.index().paragraphs
  for (let i = entries.length - 1; i >= 0; i--) if (!entries[i].cell) return { index: entries[i].index }
  return null
}

function anchorRef(args: DocxToolArgs): ParagraphRef | null {
  const locator = (args.locator && typeof args.locator === 'object' ? args.locator : {}) as DocxToolArgs
  const paraId = str(locator.paraId) ?? str(args.paraId) ?? str(args.afterParaId)
  if (paraId) return paraId
  const index = num(locator.paragraphIndex) ?? num(args.paragraphIndex) ?? num(args.afterParagraphIndex)
  return index !== undefined ? { index } : null
}

function insertStyledParagraph(doc: DocxDocument, ref: ParagraphRef, text: string, style?: string): string {
  try {
    return insertParagraph(doc, ref, 'after', { text, style }).paraId
  } catch (error) {
    if (style && (error as { code?: string }).code === 'style-not-found')
      return insertParagraph(doc, ref, 'after', { text }).paraId
    throw error
  }
}

function runAppendParagraphs(doc: DocxDocument, args: DocxToolArgs, requestId: string): DocxActionResult {
  let ops: AppendOp[]
  if (Array.isArray(args.paragraphs)) {
    ops = (args.paragraphs as unknown[]).flatMap((item): AppendOp[] => {
      if (typeof item === 'string') return parseAppendMarkup(item)
      const record = (item ?? {}) as DocxToolArgs
      const text = str(record.text) ?? ''
      return record.style ? [{ kind: 'paragraph', text, style: str(record.style) }] : parseAppendMarkup(text)
    })
  } else {
    const text = str(args.text) ?? str(args.replacementText) ?? str(args.markdown) ?? str(args.content) ?? ''
    ops = parseAppendMarkup(text)
  }
  // drop leading/trailing blank paragraphs
  while (ops.length && ops[0].kind === 'paragraph' && !ops[0].text.trim()) ops.shift()
  while (
    ops.length &&
    ops[ops.length - 1].kind === 'paragraph' &&
    !(ops[ops.length - 1] as { text: string }).text.trim()
  )
    ops.pop()
  if (!ops.length)
    return makeResult(requestId, 'failed', false, 'No paragraphs to insert', { code: 'invalid-argument' })
  const start = anchorRef(args) ?? lastBodyParagraph(doc)
  if (!start) return makeResult(requestId, 'failed', false, 'Document has no paragraph to append after')
  let ref: ParagraphRef = start
  const paraIds: string[] = []
  const equations: Array<{ paraId: string; numberText?: string }> = []
  const tables: number[] = []
  const errors: string[] = []
  for (const op of ops) {
    try {
      if (op.kind === 'paragraph') {
        const paraId = insertStyledParagraph(doc, ref, op.text, op.style)
        paraIds.push(paraId)
        ref = paraId
      } else if (op.kind === 'equation') {
        const inserted = insertEquation(doc, {
          mathml: latexToMathmlString(op.latex, true),
          after: ref,
          numberText: op.numberText
        })
        equations.push({ paraId: inserted.paraId, numberText: op.numberText })
        ref = inserted.paraId
      } else {
        // an empty paragraph after the table keeps the following content (and Word) in order:
        // insert it first, then place the table between the anchor and it
        const followUp = insertParagraph(doc, ref, 'after', {}).paraId
        const summary = insertTable(doc, {
          after: ref,
          rows: op.rows.length,
          cols: op.rows[0]?.length ?? 1,
          data: op.rows,
          headerRow: true
        })
        tables.push(summary.tableIndex)
        ref = followUp
      }
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error))
    }
  }
  const changed = paraIds.length + equations.length + tables.length > 0
  return makeResult(
    requestId,
    errors.length ? 'failed' : 'success',
    changed,
    `inserted ${paraIds.length} paragraphs, ${equations.length} equations, ${tables.length} tables`,
    {
      paraIds,
      equations,
      tables,
      errors,
      locationVerified: errors.length === 0,
      candidateCreated: false,
      commentCreated: false
    }
  )
}

// ---------------------------------------------------------------------------- structure

export function shapeStructureResult(result: DocxActionResult, args: DocxToolArgs): DocxActionResult {
  if (result.status !== 'success' || !result.data) return result
  const data = result.data as Record<string, unknown>
  const tableLimit = Math.max(0, num(args.tableLimit) ?? DOCX_STRUCTURE_DEFAULT_TABLE_LIMIT)
  const equationLimit = Math.max(
    0,
    Math.min(200, num(args.equationLimit) ?? num(args.limit) ?? DOCX_STRUCTURE_DEFAULT_EQUATION_LIMIT)
  )
  const query = (str(args.query) ?? str(args.sourceText) ?? '').trim()
  const tables = Array.isArray(data.tables) ? (data.tables as unknown[]) : []
  let equations = Array.isArray(data.equations) ? (data.equations as Array<Record<string, unknown>>) : []
  if (query) {
    const matching = equations.filter(
      (eq) => String(eq.linearText ?? '').includes(query) || String(eq.equationNumberText ?? '') === query
    )
    if (matching.length) equations = [...matching, ...equations.filter((eq) => !matching.includes(eq))]
  }
  const paragraphs = Array.isArray(data.paragraphs) ? (data.paragraphs as Array<Record<string, unknown>>) : []
  const paragraphOffset = num(data.paragraphOffset) ?? 0
  const paragraphCount = num(data.paragraphCount) ?? paragraphs.length
  const comments = Array.isArray(data.comments) ? data.comments.length : 0
  const revisions = Array.isArray(data.revisions) ? data.revisions.length : 0
  const images = Array.isArray(data.images) ? data.images.length : 0
  const headings = Array.isArray(data.headings) ? (data.headings as unknown[]).slice(0, 120) : []
  const hasMoreParagraphs = paragraphOffset + paragraphs.length < paragraphCount
  return {
    ...result,
    data: {
      paragraphCount,
      paragraphOffset,
      paragraphLimit: paragraphs.length,
      hasMore: hasMoreParagraphs,
      nextParagraphOffset: hasMoreParagraphs ? paragraphOffset + paragraphs.length : null,
      paragraphs: paragraphs.map((para) => ({
        paraId: para.paraId,
        paragraphIndex: para.paragraphIndex,
        styleId: para.styleId ?? undefined,
        headingLevel: para.headingLevel ?? undefined,
        numbering: para.numbering ?? undefined,
        cell: para.cell,
        hasMath: para.hasMath || undefined,
        hasObjects: para.hasObjects || undefined,
        fields: Array.isArray(para.fields) && para.fields.length ? para.fields : undefined,
        text: para.text,
        locator: para.locator
      })),
      headings,
      sections: data.sections,
      tables: tables.slice(0, tableLimit),
      tableCount: tables.length,
      tablesTruncated: tables.length > tableLimit,
      equations: equations.slice(0, equationLimit).map((eq) => {
        const rest: Partial<typeof eq> = { ...eq }
        delete rest.omml
        return rest as Omit<typeof eq, 'omml'>
      }),
      equationCount: equations.length,
      equationsTruncated: equations.length > equationLimit,
      counts: { comments, revisions, images },
      truncated: {
        paragraphOffset,
        hasMoreParagraphs,
        tables: tables.length > tableLimit,
        equations: equations.length > equationLimit
      }
    }
  }
}

function structureArgs(args: DocxToolArgs): DocxToolArgs {
  const includeAll = args.includeAll === true
  const limit = Math.max(
    1,
    Math.min(
      DOCX_STRUCTURE_MAX_PARAGRAPH_LIMIT,
      num(args.paragraphLimit) ??
        (includeAll ? DOCX_STRUCTURE_MAX_PARAGRAPH_LIMIT : DOCX_STRUCTURE_DEFAULT_PARAGRAPH_LIMIT)
    )
  )
  return {
    ...args,
    includeAll: false,
    paragraphOffset: Math.max(0, num(args.paragraphOffset) ?? 0),
    paragraphLimit: limit
  }
}

// ---------------------------------------------------------------------------- entry point

export interface DocxToolActionContext {
  requestId?: string
  /** Author for tracked changes / comments created by the action (default "EasyIdea AI"). */
  defaultAuthor?: string
}

/** Run one workbench action on an engine document (no I/O). */
export function runDocxToolAction(
  doc: DocxDocument,
  rawAction: string,
  args: DocxToolArgs = {},
  ctx: DocxToolActionContext = {}
): DocxActionResult {
  const action = normalizeDocxToolAction(rawAction)
  const requestId = ctx.requestId ?? `docx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  try {
    if (action === 'docx.offline.text.appendParagraphs' || action === 'docx.offline.text.insertParagraphs')
      return runAppendParagraphs(doc, args, requestId)
    if (action === 'docx.offline.getStructure') {
      const shapedArgs = structureArgs(args)
      return shapeStructureResult(
        executeDocxAction(doc, action, shapedArgs, { requestId, defaultAuthor: ctx.defaultAuthor }),
        shapedArgs
      )
    }
    const result = executeDocxAction(doc, action, args, {
      requestId,
      defaultAuthor: ctx.defaultAuthor,
      latexToMathml: (latex) => latexToMathmlString(latex, true)
    })
    return annotatePreservedAtoms(result)
  } catch (error) {
    return makeResult(requestId, 'failed', false, error instanceof Error ? error.message : String(error), {
      code: (error as { code?: string }).code ?? 'error'
    })
  }
}

/** Tell the AI when protected content (fields, equations, images, note references) was kept in place. */
function annotatePreservedAtoms(result: DocxActionResult): DocxActionResult {
  const data = result.data as Record<string, unknown> | undefined
  const atoms = Array.isArray(data?.preservedAtoms) ? (data?.preservedAtoms as unknown[]) : []
  if (!data || !atoms.length) return result
  return {
    ...result,
    data: {
      ...data,
      preservedAtomsNote:
        '替换范围内的域/公式/图片/脚注引用等受保护内容已原位保留（见 preservedAtoms）。若 replacementText 里又重复写了这些内容（例如把引用域的文字 [12] 也写进了替换文本），正文会出现重复；请读取段落确认，必要时只改纯文本部分重新替换。'
    }
  }
}
