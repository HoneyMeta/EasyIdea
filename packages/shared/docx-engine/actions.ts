/**
 * Native action layer: `executeDocxAction(doc, action, args)` implements the package-level subset
 * of the workbench's native action names (packages/shared/docxWorkbench.ts) and the offline
 * `docx.offline.*` sub-actions, returning DocxWorkbenchNativeActionResult-shaped results with
 * the verification flags required by the workbench contract (success only when every flag holds).
 *
 * Locators are paragraph-based: `{ paraId?, paragraphIndex?, partName?, range?: {start, end} }`
 * with offsets relative to the paragraph's visible text (see layout.ts), plus an optional
 * `sourceText` matched exactly, then loosely (whitespace / dashes / full-width brackets).
 */
import { addComment, listComments } from './comments'
import { applyHunks } from './diff'
import type { DocxDocument, ParagraphRef } from './document'
import { insertEquation, listEquations, replaceEquation } from './equations'
import { DocxError } from './errors'
import { insertImage, replaceImage } from './images'
import { cloneRunProps, isolateNodesInRun, isolateOffsets } from './inline'
import { computeLayout, hashText } from './layout'
import type { ParagraphEntry } from './model'
import { addFootnote, addHyperlink } from './notes'
import { applyParagraphStyle, insertParagraph, normalizeHeadings } from './paragraphs'
import { clearTarget, createProposal, EASYIDEA_AI_AUTHOR, resolveProposal } from './proposals'
import {
  hydrateReviewTargets,
  type ReviewTarget,
  type ReviewTargetKind,
  upsertReviewTarget,
  writeReviewTargets
} from './reviewTargets'
import { acceptAllRevisions, acceptRevision, listRevisions, rejectAllRevisions, rejectRevision } from './revisions'
import {
  effectiveHeaderFooter,
  getHeaderFooter,
  insertPageNumber,
  normalizeVariant,
  setHeaderFooter,
  setPageSetup
} from './sections'
import { getPlainText, getStructure } from './structure'
import { getStyleSheet, RPR_ORDER } from './styles'
import { cellText, getCellEntry, insertTable, replaceCellRange, setCellText } from './tables'
import { applyHunksToParagraph, findReplace } from './text'
import { insertToc, updateToc } from './toc'
import { validateDocx } from './validate'
import { childW, createW, type Element, elementChildren, setOrderedChild } from './xml'

export type DocxActionStatus = 'success' | 'failed' | 'unsupported' | 'cancelled'

export interface DocxActionResult {
  status: DocxActionStatus
  changed: boolean
  summary: string
  route: 'offline'
  requestId: string
  data?: Record<string, unknown>
  diagnostics?: Array<Record<string, unknown> | string>
  unsupportedReason?: string
}

export interface DocxActionContext {
  requestId?: string
  /** LaTeX → MathML converter (e.g. KaTeX) for equation actions given `latex`. */
  latexToMathml?: (latex: string) => string
  /** Author for tracked changes / comments when args do not specify one. */
  defaultAuthor?: string
}

const LIVE_ONLY = new Set([
  'docx.text.getSelectionContext',
  'word.equation.getSelection',
  'word.equation.replaceSelection',
  'word.table.selection.get',
  'word.viewport.get',
  'word.viewport.restore',
  'word.ui.compactChrome',
  'word.ui.dismissContextMenu',
  'word.mode.set',
  'word.review.display.set',
  'word.review.showComments',
  'word.review.showRevisions',
  'word.comment.selectTarget',
  'word.page.resolve',
  'docx.save.commitNative',
  'docx.save.storeNativeChanges',
  'docx.save.export'
])

export const MAX_BATCH_REPLACEMENTS = 20

type Args = Record<string, unknown>

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : value === undefined || value === null ? undefined : String(value)
}

function num(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

function record(value: unknown): Args {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Args) : {}
}

// ---------------------------------------------------------------------------
// Locator resolution
// ---------------------------------------------------------------------------

const LOOSE_MAP: Record<string, string> = {
  '–': '-',
  '—': '-',
  '−': '-',
  '（': '(',
  '）': ')',
  '［': '[',
  '］': ']',
  '【': '[',
  '】': ']',
  '，': ',',
  '“': '"',
  '”': '"',
  '‘': "'",
  '’': "'"
}

function looseIndex(text: string): { value: string; map: number[] } {
  let value = ''
  const map: number[] = []
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (/\s| |　|​/.test(ch)) continue
    value += LOOSE_MAP[ch] ?? ch
    map.push(i)
  }
  return { value, map }
}

function findAll(haystack: string, needle: string): number[] {
  const out: number[] = []
  if (!needle) return out
  for (let i = haystack.indexOf(needle); i >= 0; i = haystack.indexOf(needle, i + 1)) out.push(i)
  return out
}

export interface ResolvedTextTarget {
  entry: ParagraphEntry
  start: number
  end: number
  text: string
  exactRangeVerified: boolean
  matchKind: 'range' | 'exact' | 'loose' | 'paragraph'
}

function locatorOf(args: Args): Args {
  return { ...record(args.locator), ...pick(args, ['paraId', 'paragraphIndex', 'partName']) }
}

function pick(args: Args, keys: string[]): Args {
  const out: Args = {}
  for (const key of keys) if (args[key] !== undefined) out[key] = args[key]
  return out
}

function paragraphFromLocator(doc: DocxDocument, locator: Args): ParagraphEntry | null {
  const paraId = str(locator.paraId)
  if (paraId) return doc.resolveParagraph(paraId)
  const index = num(locator.paragraphIndex)
  if (index !== undefined) return doc.resolveParagraph({ index, part: str(locator.partName) })
  return null
}

/** Resolve the text range an action targets. */
export function resolveTextTarget(
  doc: DocxDocument,
  args: Args,
  sourceKeys = ['sourceText', 'originalText', 'rewriteText', 'text']
): ResolvedTextTarget {
  const locator = locatorOf(args)
  const range = record(locator.range)
  const rangeStart = num(range.start)
  const rangeEnd = num(range.end)
  let sourceText: string | undefined
  for (const key of sourceKeys) {
    sourceText = str(args[key])
    if (sourceText) break
  }
  sourceText = sourceText ?? str(locator.selectedText)
  const entry = paragraphFromLocator(doc, locator)
  const candidates = entry ? [entry] : doc.index().paragraphs
  if (!entry && !sourceText)
    throw new DocxError('A locator (paraId / paragraphIndex) or sourceText is required', 'invalid-locator')
  const matches: ResolvedTextTarget[] = []
  for (const candidate of candidates) {
    const text = computeLayout(candidate.el, candidate.fieldsIn).text
    if (!sourceText) {
      if (rangeStart !== undefined && rangeEnd !== undefined) {
        if (rangeEnd > text.length || rangeStart > rangeEnd)
          throw new DocxError('Locator range is outside the paragraph', 'range-out-of-bounds')
        return {
          entry: candidate,
          start: rangeStart,
          end: rangeEnd,
          text: text.slice(rangeStart, rangeEnd),
          exactRangeVerified: true,
          matchKind: 'range'
        }
      }
      return { entry: candidate, start: 0, end: text.length, text, exactRangeVerified: true, matchKind: 'paragraph' }
    }
    if (rangeStart !== undefined && rangeEnd !== undefined && text.slice(rangeStart, rangeEnd) === sourceText) {
      return {
        entry: candidate,
        start: rangeStart,
        end: rangeEnd,
        text: sourceText,
        exactRangeVerified: true,
        matchKind: 'range'
      }
    }
    for (const start of findAll(text, sourceText)) {
      matches.push({
        entry: candidate,
        start,
        end: start + sourceText.length,
        text: sourceText,
        exactRangeVerified: true,
        matchKind: 'exact'
      })
    }
    if (!matches.some((match) => match.entry === candidate)) {
      const hay = looseIndex(text)
      const needle = looseIndex(sourceText).value
      for (const at of findAll(hay.value, needle)) {
        const start = hay.map[at]
        const end = hay.map[at + needle.length - 1] + 1
        matches.push({
          entry: candidate,
          start,
          end,
          text: text.slice(start, end),
          exactRangeVerified: true,
          matchKind: 'loose'
        })
      }
    }
  }
  if (matches.length === 0) {
    throw new DocxError(`Source text not found${entry ? ' in the located paragraph' : ''}`, 'text-not-found', {
      sourceText
    })
  }
  if (matches.length > 1) {
    if (rangeStart !== undefined) {
      matches.sort((a, b) => Math.abs(a.start - rangeStart) - Math.abs(b.start - rangeStart))
      return matches[0]
    }
    const occurrence = num(args.occurrence)
    if (occurrence && matches[occurrence - 1]) return matches[occurrence - 1]
    throw new DocxError(
      `Source text is ambiguous (${matches.length} matches); add a locator range or occurrence`,
      'locator-ambiguous',
      {
        candidates: matches.slice(0, 10).map((match) => ({
          paraId: doc.paraIdOf(match.entry.el),
          paragraphIndex: match.entry.index,
          start: match.start
        }))
      }
    )
  }
  return matches[0]
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

const FORMAT_KEYS = [
  'bold',
  'italic',
  'underline',
  'strike',
  'color',
  'highlight',
  'fontSize',
  'fontSizeHalfPoints',
  'fontFamily',
  'fontEastAsia',
  'superscript',
  'subscript'
]

function hasFormatArgs(args: Args): string[] {
  const format = { ...args, ...record(args.format) }
  return FORMAT_KEYS.filter((key) => format[key] !== undefined)
}

/** Chinese font size names (字号) in points. */
const CHINESE_FONT_SIZES: Record<string, number> = {
  初号: 42,
  小初: 36,
  一号: 26,
  小一: 24,
  二号: 22,
  小二: 18,
  三号: 16,
  小三: 15,
  四号: 14,
  小四: 12,
  五号: 10.5,
  小五: 9,
  六号: 7.5,
  小六: 6.5,
  七号: 5.5,
  八号: 5
}

/** Font size in half-points from `fontSizeHalfPoints`, or `fontSize` in points / "12pt" / a 字号 name. */
function halfPointsOf(format: Args): number | undefined {
  const literal = num(format.fontSizeHalfPoints)
  if (literal !== undefined) return literal
  const raw = format.fontSize
  if (raw === undefined || raw === null || raw === '') return undefined
  const named = CHINESE_FONT_SIZES[String(raw).trim()]
  const points =
    named ??
    num(
      String(raw)
        .trim()
        .replace(/\s*(pt|磅)$/i, '')
    )
  return points !== undefined ? Math.round(points * 2) : undefined
}

const isCjkFontName = (value: string): boolean => /[\u0080-\uffff]/.test(value)

function applyFormatToRPr(rPr: Element, format: Args): void {
  const doc = rPr.ownerDocument
  const toggle = (local: string, value: unknown) => {
    if (value === undefined) return
    setOrderedChild(rPr, createW(doc, local, value ? undefined : { val: 0 }), RPR_ORDER)
  }
  toggle('b', format.bold)
  toggle('i', format.italic)
  toggle('strike', format.strike)
  if (format.underline !== undefined) {
    const value = format.underline === true ? 'single' : format.underline === false ? 'none' : String(format.underline)
    setOrderedChild(rPr, createW(doc, 'u', { val: value }), RPR_ORDER)
  }
  if (format.color !== undefined)
    setOrderedChild(rPr, createW(doc, 'color', { val: String(format.color).replace(/^#/, '') || 'auto' }), RPR_ORDER)
  if (format.highlight !== undefined)
    setOrderedChild(rPr, createW(doc, 'highlight', { val: String(format.highlight || 'none') }), RPR_ORDER)
  // fontSize is in points (half-points = pt × 2) or a 字号 name; fontSizeHalfPoints is taken literally
  const halfPoints = halfPointsOf(format)
  if (halfPoints !== undefined) {
    setOrderedChild(rPr, createW(doc, 'sz', { val: halfPoints }), RPR_ORDER)
    setOrderedChild(rPr, createW(doc, 'szCs', { val: halfPoints }), RPR_ORDER)
  }
  if (format.fontFamily !== undefined || format.fontEastAsia !== undefined) {
    const fonts = childW(rPr, 'rFonts') ?? setOrderedChild(rPr, createW(doc, 'rFonts'), RPR_ORDER)
    if (format.fontFamily !== undefined) {
      for (const attr of ['ascii', 'hAnsi', 'cs'])
        fonts.setAttributeNS(fonts.namespaceURI, `w:${attr}`, String(format.fontFamily))
      for (const attr of ['asciiTheme', 'hAnsiTheme', 'cstheme']) fonts.removeAttributeNS(fonts.namespaceURI, attr)
    }
    // a CJK font name (宋体, 黑体...) must also reach the East Asian slot or Chinese text ignores it
    const eastAsia =
      format.fontEastAsia ??
      (format.fontFamily !== undefined && isCjkFontName(String(format.fontFamily)) ? format.fontFamily : undefined)
    if (eastAsia !== undefined) {
      fonts.setAttributeNS(fonts.namespaceURI, 'w:eastAsia', String(eastAsia))
      fonts.removeAttributeNS(fonts.namespaceURI, 'eastAsiaTheme')
    }
  }
  if (format.superscript || format.subscript) {
    setOrderedChild(
      rPr,
      createW(doc, 'vertAlign', { val: format.superscript ? 'superscript' : 'subscript' }),
      RPR_ORDER
    )
  } else if (format.superscript === false || format.subscript === false) {
    const vertAlign = childW(rPr, 'vertAlign')
    if (vertAlign) rPr.removeChild(vertAlign)
  }
}

function rPrMatches(rPr: Element | null, format: Args): boolean {
  if (!rPr) return false
  const check = (local: string, expected: unknown) => {
    if (expected === undefined) return true
    const el = childW(rPr, local)
    const on = !!el && !['0', 'false', 'off'].includes(el.getAttributeNS(el.namespaceURI, 'val') || '')
    return on === !!expected
  }
  if (!check('b', format.bold) || !check('i', format.italic) || !check('strike', format.strike)) return false
  const halfPoints = halfPointsOf(format)
  if (halfPoints !== undefined) {
    const sz = childW(rPr, 'sz')
    if (!sz || Number(sz.getAttributeNS(sz.namespaceURI, 'val')) !== halfPoints) return false
  }
  if (format.fontSize !== undefined && halfPoints === undefined) return false // unparseable size was not applied
  const fonts = childW(rPr, 'rFonts')
  const fontAttr = (local: string) => (fonts ? fonts.getAttributeNS(fonts.namespaceURI, local) || '' : '')
  if (format.fontFamily !== undefined && fontAttr('ascii') !== String(format.fontFamily)) return false
  if (format.fontEastAsia !== undefined && fontAttr('eastAsia') !== String(format.fontEastAsia)) return false
  if (format.color !== undefined) {
    const color = childW(rPr, 'color')
    const expected = String(format.color).replace(/^#/, '').toLowerCase() || 'auto'
    if (!color || (color.getAttributeNS(color.namespaceURI, 'val') || '').toLowerCase() !== expected) return false
  }
  return true
}

/** Apply direct formatting to [start, end) of a paragraph. */
export function formatRange(
  doc: DocxDocument,
  entry: ParagraphEntry,
  start: number,
  end: number,
  format: Args
): { runs: Element[] } {
  const layout = isolateOffsets(entry.el, entry.fieldsIn, [start, end])
  const runs: Element[] = []
  for (const seg of layout.segs) {
    if (seg.start < start || seg.end > end || !seg.run) continue
    const run = isolateNodesInRun(seg.run, [seg.node])
    let rPr = childW(run, 'rPr')
    if (!rPr) {
      rPr = createW(run.ownerDocument, 'rPr')
      run.insertBefore(rPr, run.firstChild)
    }
    applyFormatToRPr(rPr, format)
    runs.push(run)
  }
  doc.ensureParaId(entry)
  doc.pkg.markDirty(entry.part)
  void cloneRunProps
  return { runs }
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

function result(
  ctx: DocxActionContext,
  status: DocxActionStatus,
  changed: boolean,
  summary: string,
  data?: Args,
  extra?: Partial<DocxActionResult>
): DocxActionResult {
  return {
    status,
    changed,
    summary,
    route: 'offline',
    requestId: ctx.requestId ?? `docx-${Date.now().toString(36)}`,
    data,
    ...extra
  }
}

/** Success only when no verification flag in data is false. */
function verified(ctx: DocxActionContext, changed: boolean, summary: string, data: Args): DocxActionResult {
  const flags = [
    'replacementVerified',
    'originalTextRemoved',
    'exactRangeVerified',
    'locationVerified',
    'formatVerified',
    'selectionTextPreserved',
    'allTargetRunsFormatted',
    'mathObjectVerified',
    'numberPreserved',
    'cellVerified',
    'exactSectionTargetVerified',
    'textVerified'
  ]
  const failedFlags = flags.filter((flag) => data[flag] === false)
  if (data.candidateCreated === true && data.directEdit === true) failedFlags.push('candidateCreated')
  if (failedFlags.length)
    return result(ctx, 'failed', changed, `${summary} — verification failed: ${failedFlags.join(', ')}`, {
      ...data,
      failedVerification: failedFlags
    })
  if (!changed && data.allowUnchanged !== true)
    return result(ctx, 'failed', false, `${summary} — nothing changed`, data)
  return result(ctx, 'success', changed, summary, data)
}

const ALIGNMENTS: Record<string, 'left' | 'center' | 'right' | 'both'> = {
  left: 'left',
  start: 'left',
  center: 'center',
  centre: 'center',
  middle: 'center',
  居中: 'center',
  right: 'right',
  end: 'right',
  both: 'both',
  justify: 'both',
  justified: 'both',
  distribute: 'both'
}

function normalizeAlignment(value: unknown): 'left' | 'center' | 'right' | 'both' | undefined {
  if (value === undefined || value === null || value === '') return undefined
  return ALIGNMENTS[String(value).trim().toLowerCase()]
}

/** `variant` / `variants` (array, "a,b", "all" / "allExisting" = default plus first/even where they exist). */
function headerFooterVariants(
  doc: DocxDocument,
  kind: 'header' | 'footer',
  args: Args,
  scope: number | number[] | 'all'
): Array<'default' | 'first' | 'even'> {
  const raw = Array.isArray(args.variants)
    ? (args.variants as unknown[]).map(String)
    : typeof args.variants === 'string'
      ? args.variants.split(/[,\s]+/).filter(Boolean)
      : [str(args.variant) ?? 'default']
  const sections =
    scope === 'all'
      ? doc.index().sections.map((section) => section.sectionIndex)
      : Array.isArray(scope)
        ? scope
        : [scope]
  const out = new Set<'default' | 'first' | 'even'>()
  for (const value of raw) {
    const lower = value.toLowerCase()
    if (lower === 'all' || lower === 'allexisting') {
      out.add('default')
      for (const variant of ['first', 'even'] as const)
        if (sections.some((index) => effectiveHeaderFooter(doc, index, kind, variant))) out.add(variant)
    } else out.add(normalizeVariant(value))
  }
  return out.size ? [...out] : ['default']
}

function paragraphRefArg(args: Args): ParagraphRef | undefined {
  const locator = locatorOf(args)
  const paraId = str(locator.paraId) ?? str(args.afterParaId)
  if (paraId) return paraId
  const index = num(locator.paragraphIndex) ?? num(args.afterParagraphIndex)
  return index !== undefined ? { index, part: str(locator.partName) } : undefined
}

function sectionScope(args: Args): number | number[] | 'all' {
  if (Array.isArray(args.sectionIndexes)) return (args.sectionIndexes as unknown[]).map(Number)
  if (typeof args.sectionIndexes === 'string')
    return args.sectionIndexes
      .split(/[,\s]+/)
      .filter(Boolean)
      .map(Number)
  if (args.sectionIndex !== undefined) return Number(args.sectionIndex)
  const scope = str(args.sectionScope) ?? 'all'
  if (scope === 'all') return 'all'
  throw new DocxError(
    `sectionScope "${scope}" needs a live selection; use sectionIndex / sectionIndexes`,
    'unsupported-scope'
  )
}

function bytesArg(args: Args): Uint8Array {
  if (args.data instanceof Uint8Array) return args.data
  const raw = str(args.base64) ?? str(args.dataUrl) ?? str(args.imageBase64)
  if (!raw) throw new DocxError('Image bytes required (data, base64 or dataUrl)', 'invalid-argument')
  const base64 = raw.includes(',') && raw.startsWith('data:') ? raw.slice(raw.indexOf(',') + 1) : raw
  const binary = atob(base64)
  return Uint8Array.from(binary, (c) => c.charCodeAt(0))
}

function mathSource(args: Args, ctx: DocxActionContext): { omml?: string; mathml?: string } {
  if (str(args.omml)) return { omml: str(args.omml) }
  if (str(args.mathml)) return { mathml: str(args.mathml) }
  const latex = str(args.latex)
  if (latex) {
    if (!ctx.latexToMathml)
      throw new DocxError('LaTeX input needs a latexToMathml converter in the action context', 'unsupported-latex')
    return { mathml: ctx.latexToMathml(latex) }
  }
  throw new DocxError('omml, mathml or latex is required', 'invalid-argument')
}

function targetComment(kind: ReviewTargetKind, args: Args): string {
  const score = num(args.score)
  if (kind === 'ai_rate') return score !== undefined ? `AI率：${score}%` : 'AI率'
  if (kind === 'plagiarism')
    return `重复率标注 ${score !== undefined ? `${score}%` : ''} ${str(args.riskLevel) ?? ''}`.trim()
  return str(args.comment) ?? '润色'
}

function pageTargets(targets: ReviewTarget[], args: Args): Args {
  const status = str(args.status)
  const kind = str(args.kind)
  const filtered = targets.filter((target) => (!status || target.status === status) && (!kind || target.kind === kind))
  const limit = Math.min(num(args.limit) ?? 50, 200)
  const offset = num(args.offset) ?? 0
  return { total: filtered.length, offset, limit, targets: filtered.slice(offset, offset + limit) }
}

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

export function executeDocxAction(
  doc: DocxDocument,
  action: string,
  args: Args = {},
  ctx: DocxActionContext = {}
): DocxActionResult {
  const name = action.replace(/^docx\.offline\.(?=text\.|table\.|equation\.|header\.|footer\.)/, (prefix) => prefix)
  if (LIVE_ONLY.has(name)) {
    return result(ctx, 'unsupported', false, `${name} needs the live editor`, undefined, {
      unsupportedReason: 'live-only'
    })
  }
  try {
    return dispatch(doc, name, args, ctx)
  } catch (error) {
    const docxError = error as DocxError
    return result(ctx, 'failed', false, docxError.message, {
      code: docxError.code ?? 'error',
      details: docxError.details
    })
  }
}

function dispatch(doc: DocxDocument, action: string, args: Args, ctx: DocxActionContext): DocxActionResult {
  const author = str(args.author) ?? ctx.defaultAuthor ?? EASYIDEA_AI_AUTHOR
  const tracked =
    args.tracked === true || args.trackChanges === true
      ? { author }
      : record(args.tracked).author
        ? { author: String(record(args.tracked).author) }
        : undefined
  switch (action) {
    case 'docx.capabilities.inspect':
      return result(ctx, 'success', false, 'capabilities', { actions: [...SUPPORTED_ACTIONS] })
    case 'docx.text.getPlainText': {
      const plain = getPlainText(doc, {
        includeNotes: !!args.includeNotes,
        includeHeadersFooters: !!args.includeHeadersFooters
      })
      return result(ctx, 'success', false, `${plain.paragraphs.length} paragraphs`, {
        text: plain.text,
        paragraphs: plain.paragraphs
      })
    }
    case 'docx.offline.getStructure':
    case 'docx.structure.get': {
      const includeAll = args.includeAll === true
      const structure = getStructure(doc, {
        paragraphOffset: includeAll ? 0 : (num(args.paragraphOffset) ?? 0),
        paragraphLimit: includeAll ? undefined : (num(args.paragraphLimit) ?? 200)
      })
      const paragraphs = structure.paragraphs.map((para) => ({
        ...para,
        locator: {
          paraId: para.paraId,
          paragraphIndex: para.paragraphIndex,
          range: { start: 0, end: para.text.length },
          text: para.text,
          hash: para.hash
        }
      }))
      return result(ctx, 'success', false, `${structure.paragraphCount} paragraphs`, {
        ...structure,
        paragraphs,
        paragraphOffset: num(args.paragraphOffset) ?? 0,
        hasMore: !includeAll && (num(args.paragraphOffset) ?? 0) + paragraphs.length < structure.paragraphCount
      })
    }
    case 'docx.offline.validate': {
      const issues = validateDocx(doc)
      const errors = issues.filter((issue) => issue.level === 'error')
      return result(
        ctx,
        errors.length ? 'failed' : 'success',
        false,
        errors.length ? `${errors.length} validation errors` : 'valid',
        { issues }
      )
    }

    // ----- text
    case 'docx.offline.text.replaceByLocator':
    case 'docx.text.replaceByLocator': {
      const formatKeys = hasFormatArgs(args)
      if (formatKeys.length)
        throw new DocxError(
          `Formatting arguments (${formatKeys.join(', ')}) are not allowed on replace; use formatByLocator`,
          'format-on-replace'
        )
      return replaceBatch(doc, [args], tracked, ctx, 'replaceByLocator')
    }
    case 'docx.offline.text.replaceManyByLocator': {
      const items = (
        Array.isArray(args.replacements) ? args.replacements : Array.isArray(args.items) ? args.items : []
      ) as Args[]
      if (!items.length)
        throw new DocxError('replaceManyByLocator requires at least one replacement', 'invalid-argument')
      if (items.length > MAX_BATCH_REPLACEMENTS)
        throw new DocxError(`At most ${MAX_BATCH_REPLACEMENTS} replacements per call`, 'batch-too-large')
      for (const item of items)
        if (hasFormatArgs(item).length)
          throw new DocxError(
            'Formatting arguments are not allowed on replace; use formatByLocator',
            'format-on-replace'
          )
      return replaceBatch(doc, items, tracked, ctx, 'replaceManyByLocator')
    }
    case 'docx.offline.text.formatByLocator': {
      const format = { ...pick(args, FORMAT_KEYS), ...record(args.format) }
      if (!Object.keys(format).length) throw new DocxError('No formatting requested', 'invalid-argument')
      const target = resolveTextTarget(doc, args)
      const before = computeLayout(target.entry.el, target.entry.fieldsIn).text
      const { runs } = formatRange(doc, target.entry, target.start, target.end, format)
      const after = computeLayout(target.entry.el, target.entry.fieldsIn).text
      const allFormatted = runs.length > 0 && runs.every((run) => rPrMatches(childW(run, 'rPr'), format))
      return verified(ctx, runs.length > 0, `formatted ${runs.length} runs`, {
        formattedRunCount: runs.length,
        formatApplied: runs.length > 0,
        formatVerified: allFormatted,
        allTargetRunsFormatted: allFormatted,
        selectionTextPreserved: before === after,
        exactRangeVerified: target.exactRangeVerified,
        locationVerified: true,
        candidateCreated: false,
        commentCreated: false,
        paraId: doc.paraIdOf(target.entry.el),
        range: { start: target.start, end: target.end }
      })
    }
    case 'docx.offline.text.proposeByLocator':
    case 'docx.offline.text.rewriteByLocator':
    case 'docx.text.rewritePreview': {
      const target = resolveTextTarget(doc, args)
      const proposalText = str(args.replacementText) ?? str(args.proposalText)
      if (proposalText === undefined) throw new DocxError('replacementText is required', 'invalid-argument')
      const proposal = createProposal(doc, {
        paragraph: { part: target.entry.part, index: target.entry.index },
        start: target.start,
        end: target.end,
        proposalText,
        proposalSummary: str(args.proposalSummary) ?? str(args.summary),
        sourceKind: str(args.sourceKind) ?? str(args.kind),
        targetId: str(args.targetId),
        author
      })
      return verified(ctx, true, 'proposal created as tracked change', {
        ...proposal,
        candidateCreated: true,
        commentCreated: true,
        trackedChangesWritten: true
      })
    }
    case 'docx.offline.text.appendParagraphs':
    case 'docx.offline.text.insertParagraphs': {
      const lines = Array.isArray(args.paragraphs)
        ? (args.paragraphs as unknown[]).map((item) => (typeof item === 'string' ? { text: item } : record(item)))
        : String(args.text ?? '')
            .split(/\r?\n/)
            .map((text): Args => ({ text }))
      let ref = paragraphRefArg(args)
      if (!ref) {
        const body = doc.index()
        const last = [...body.paragraphs].reverse().find((entry) => !entry.cell)
        if (!last) throw new DocxError('Document has no paragraph to append after', 'invalid-document')
        ref = { index: last.index }
      }
      const paraIds: string[] = []
      for (const line of lines) {
        const inserted = insertParagraph(doc, ref, 'after', {
          text: str(line.text) ?? '',
          style: str(line.style),
          tracked
        })
        paraIds.push(inserted.paraId)
        ref = inserted.paraId
      }
      return verified(ctx, true, `inserted ${paraIds.length} paragraphs`, { paraIds, locationVerified: true })
    }
    case 'word.findReplace': {
      const findArg =
        args.regex === true
          ? new RegExp(String(args.find), args.matchCase === false ? 'giu' : 'gu')
          : String(args.find ?? '')
      const summary = findReplace(doc, {
        find: findArg,
        replace: String(args.replace ?? args.replacement ?? ''),
        matchCase: args.matchCase !== false,
        wholeWord: args.wholeWord === true,
        tracked,
        stories: args.allStories === true ? 'all' : 'document'
      })
      return result(
        ctx,
        summary.errors.length && !summary.replacements ? 'failed' : 'success',
        summary.replacements > 0,
        `${summary.replacements} replacements`,
        { ...summary }
      )
    }

    // ----- comments & targets
    case 'word.comment.add': {
      const target = resolveTextTarget(doc, args)
      const comment = addComment(doc, {
        anchor: {
          paragraph: { part: target.entry.part, index: target.entry.index },
          start: target.start,
          end: target.end
        },
        text: str(args.comment) ?? str(args.commentText) ?? str(args.content) ?? '',
        author
      })
      return verified(ctx, true, 'comment added', {
        ...comment,
        commentCreated: true,
        exactRangeVerified: target.exactRangeVerified
      })
    }
    case 'word.comment.createTarget':
    case 'word.comment.markTarget': {
      const target = resolveTextTarget(doc, args)
      const kind = (str(args.kind) ?? 'polish') as ReviewTargetKind
      const comment = addComment(doc, {
        anchor: {
          paragraph: { part: target.entry.part, index: target.entry.index },
          start: target.start,
          end: target.end
        },
        text: targetComment(kind, args),
        author: str(args.author) ?? 'EasyIdea',
        initials: 'EI'
      })
      const stored = upsertReviewTarget(doc, {
        targetId: str(args.targetId) ?? `t-${Date.now().toString(36)}-${comment.commentId}`,
        commentId: comment.commentId,
        paraIds: [doc.paraIdOf(target.entry.el) as string],
        kind,
        sourceKind: str(args.sourceKind) ?? null,
        score: num(args.score) ?? null,
        riskLevel: str(args.riskLevel) ?? null,
        status: str(args.status) ?? 'marked',
        originalText: target.text
      })
      return verified(ctx, true, 'target marked', {
        target: stored,
        commentCreated: true,
        exactRangeVerified: target.exactRangeVerified
      })
    }
    case 'word.comment.listTargets':
    case 'word.comment.hydrate':
      return result(ctx, 'success', false, 'targets', pageTargets(hydrateReviewTargets(doc), args))
    case 'word.comment.sync': {
      const targets = (Array.isArray(args.targets) ? args.targets : []) as ReviewTarget[]
      writeReviewTargets(doc, targets)
      return result(ctx, 'success', true, `${targets.length} targets stored`, { count: targets.length })
    }
    case 'word.comment.clearTargetAnnotation': {
      const cleared = clearTarget(doc, String(args.targetId))
      return result(
        ctx,
        cleared.removed ? 'success' : 'failed',
        cleared.removed,
        cleared.removed ? 'target cleared' : 'target not found',
        cleared
      )
    }

    // ----- revisions
    case 'word.revision.accept':
    case 'word.revision.reject': {
      const accept = action.endsWith('accept')
      if (args.targetId) {
        const resolved = resolveProposal(doc, String(args.targetId), accept)
        return result(ctx, 'success', resolved.revisionsProcessed > 0, `${resolved.op}`, resolved)
      }
      const id = str(args.revisionId) ?? str(args.id)
      if (!id) throw new DocxError('revisionId or targetId is required', 'invalid-argument')
      const summary = accept ? acceptRevision(doc, id) : rejectRevision(doc, id)
      return result(ctx, 'success', summary.processed > 0, summary.op, { ...summary })
    }
    case 'word.revision.acceptAll':
    case 'word.revision.rejectAll': {
      const filter = { author: str(args.author) }
      const summary = action.endsWith('acceptAll') ? acceptAllRevisions(doc, filter) : rejectAllRevisions(doc, filter)
      return result(ctx, 'success', summary.processed > 0, `${summary.processed} revisions processed`, {
        ...summary,
        remaining: listRevisions(doc).length
      })
    }

    // ----- headers / footers / page
    case 'word.header.get':
    case 'word.footer.get': {
      const kind = action.startsWith('word.header') ? 'header' : 'footer'
      const indexes = sectionScope(args)
      const list =
        indexes === 'all'
          ? doc.index().sections.map((section) => section.sectionIndex)
          : Array.isArray(indexes)
            ? indexes
            : [indexes]
      const variant = normalizeVariant(str(args.variant))
      return result(ctx, 'success', false, `${kind} read`, {
        sections: list.map((sectionIndex) => ({
          sectionIndex,
          variant,
          ...getHeaderFooter(doc, sectionIndex, kind, variant)
        }))
      })
    }
    case 'word.header.set':
    case 'word.footer.set':
    case 'docx.offline.header.set':
    case 'docx.offline.footer.set': {
      const kind = action.includes('header') ? 'header' : 'footer'
      const lines = Array.isArray(args.lines)
        ? (args.lines as unknown[]).map(String).join('\n')
        : (str(args.text) ?? '')
      const paragraphArgs = record(args.paragraph)
      const rawAlign = args.align ?? args.alignment ?? paragraphArgs.alignment ?? paragraphArgs.align
      const align = normalizeAlignment(rawAlign)
      if (rawAlign !== undefined && rawAlign !== null && rawAlign !== '' && !align)
        throw new DocxError(`Unsupported alignment "${String(rawAlign)}"`, 'invalid-argument')
      const format = { ...pick(args, FORMAT_KEYS), ...record(args.format) }
      const scope = sectionScope(args)
      const variants = headerFooterVariants(doc, kind, args, scope)
      const summaries = variants.map((variant) =>
        setHeaderFooter(doc, {
          kind,
          variant,
          sectionIndexes: scope,
          text: lines,
          replaceAll: args.replaceAll === true,
          align
        })
      )
      const requested = summaries[0].requestedSectionIndexes
      const applied = requested.filter((index) =>
        summaries.every((summary) => summary.appliedSectionIndexes.includes(index))
      )
      // read the written parts back: requested text, alignment and run formatting must really be there
      const parts = [...new Set(summaries.flatMap((summary) => summary.partsWritten))]
      let alignVerified = true
      let runsVerified = true
      for (const part of parts) {
        for (const entry of doc.index(part).paragraphs) {
          const text = computeLayout(entry.el, entry.fieldsIn).text
          if (!text.trim()) continue
          if (align) {
            const pPr = childW(entry.el, 'pPr')
            const jc = pPr ? childW(pPr, 'jc') : null
            if (!jc || jc.getAttributeNS(jc.namespaceURI, 'val') !== align) alignVerified = false
          }
          if (Object.keys(format).length) {
            const { runs } = formatRange(doc, entry, 0, text.length, format)
            if (!runs.length || !runs.every((run) => rPrMatches(childW(run, 'rPr'), format))) runsVerified = false
          }
        }
      }
      const expectedPieces = lines
        .split(/\{(?:PAGE|NUMPAGES|SECTIONPAGES)\}|\n/)
        .map((piece) => piece.trim())
        .filter(Boolean)
      const readback = applied.flatMap((sectionIndex) =>
        variants.map((variant) => ({ sectionIndex, variant, ...getHeaderFooter(doc, sectionIndex, kind, variant) }))
      )
      const textVerified = readback.every((item) => expectedPieces.every((piece) => item.text.includes(piece)))
      const formatRequested = Boolean(align) || Object.keys(format).length > 0
      return verified(ctx, true, `${kind} set`, {
        summaries,
        variants,
        requestedSectionIndexes: requested,
        appliedSectionIndexes: applied,
        exactSectionTargetVerified: applied.length === requested.length,
        textVerified,
        requestedFormat: formatRequested ? { ...format, ...(align ? { alignment: align } : {}) } : undefined,
        formatVerified: formatRequested ? alignVerified && runsVerified : undefined,
        readback: readback.map((item) => ({
          sectionIndex: item.sectionIndex,
          variant: item.variant,
          partName: item.partName,
          text: item.text
        })),
        preserved: summaries.flatMap((summary) => summary.preserved)
      })
    }
    case 'word.pageNumber.insert': {
      const summary = insertPageNumber(doc, {
        kind: (str(args.kind) as 'header' | 'footer') ?? (args.position === 'header' ? 'header' : 'footer'),
        variant: str(args.variant),
        sectionIndexes: sectionScope(args),
        align: (str(args.align) as 'center') ?? 'center',
        template: str(args.template) ?? str(args.format),
        numberFormat: str(args.numberFormat),
        start: num(args.start),
        mode: args.mode === 'replace' ? 'replace' : 'append'
      })
      return verified(
        ctx,
        summary.partsWritten.length > 0 || summary.skippedSections.length > 0,
        'page numbers inserted',
        { ...summary, allowUnchanged: true }
      )
    }
    case 'word.pageSetup.set': {
      const margins = record(args.margins)
      const summary = setPageSetup(doc, {
        sectionIndexes: sectionScope(args),
        size: (args.size ?? args.paperSize) as never,
        orientation: str(args.orientation) as 'portrait' | 'landscape' | undefined,
        margins: Object.keys(margins).length ? (margins as never) : undefined
      })
      return result(ctx, 'success', true, `page setup applied to ${summary.appliedSectionIndexes.length} sections`, {
        ...summary
      })
    }
    case 'word.toc.insertOrUpdate': {
      const levels = Array.isArray(args.levels) ? (args.levels as [number, number]) : undefined
      const options = {
        levels,
        title: str(args.title),
        after: paragraphRefArg(args),
        updateFieldsOnOpen: args.updateFieldsOnOpen === true
      }
      const summary = args.mode === 'insert' ? insertToc(doc, options) : updateToc(doc, options)
      return result(ctx, 'success', true, `${summary.op}: ${summary.entries} entries`, { ...summary })
    }
    case 'word.style.apply': {
      const refs: ParagraphRef[] = Array.isArray(args.paraIds)
        ? (args.paraIds as string[])
        : [resolveTextTarget(doc, args).entry.index].map((index) => ({ index }))
      const style = str(args.styleId) ?? str(args.styleName) ?? str(args.style)
      if (!style) throw new DocxError('styleId or styleName is required', 'invalid-argument')
      const summary = applyParagraphStyle(doc, refs, style)
      return result(
        ctx,
        'success',
        summary.changed.length > 0,
        `style applied to ${summary.changed.length} paragraphs`,
        { ...summary }
      )
    }
    case 'word.heading.normalize': {
      const summary = normalizeHeadings(doc, { shift: num(args.shift), dryRun: args.dryRun === true })
      return result(ctx, 'success', summary.changed.length > 0, `${summary.headings.length} headings`, { ...summary })
    }
    case 'word.hyperlink.add': {
      const target = resolveTextTarget(doc, args)
      const summary = addHyperlink(doc, {
        paragraph: { part: target.entry.part, index: target.entry.index },
        start: target.start,
        end: target.end,
        url: str(args.url),
        anchor: str(args.anchor),
        tooltip: str(args.tooltip)
      })
      return verified(ctx, true, 'hyperlink added', { ...summary, exactRangeVerified: target.exactRangeVerified })
    }
    case 'word.footnote.add': {
      const target = resolveTextTarget(doc, args)
      const summary = addFootnote(doc, {
        paragraph: { part: target.entry.part, index: target.entry.index },
        offset: target.matchKind === 'paragraph' ? target.end : target.end,
        text: str(args.footnoteText) ?? str(args.noteText) ?? str(args.content) ?? '',
        kind: args.kind === 'endnote' ? 'endnote' : 'footnote'
      })
      return verified(ctx, true, 'footnote added', { ...summary })
    }

    // ----- equations
    case 'word.equation.list':
      return result(ctx, 'success', false, 'equations', {
        equations: listEquations(doc, { includeOmml: args.includeOmml === true })
      })
    case 'word.equation.replaceByLocator':
    case 'docx.offline.equation.replaceByLocator': {
      const locator = {
        ...record(args.locator),
        ...pick(args, [
          'equationIndex',
          'equationNumberText',
          'tableIndex',
          'rowIndex',
          'columnIndex',
          'equationColumnIndex',
          'paraId',
          'paragraphIndex'
        ])
      }
      const summary = replaceEquation(doc, locator as never, mathSource(args, ctx))
      return verified(ctx, true, 'equation replaced', { ...summary })
    }
    case 'word.equation.insert':
    case 'docx.offline.equation.insertAfterLocator': {
      const ref = paragraphRefArg(args)
      const summary = insertEquation(doc, {
        ...mathSource(args, ctx),
        after: ref,
        numberText: str(args.numberText) ?? str(args.equationNumberText)
      })
      return verified(ctx, true, 'equation inserted', {
        ...summary,
        mathObjectVerified: !!summary.equation,
        numberPreserved: !args.numberText || summary.equation?.equationNumberText !== undefined
      })
    }

    // ----- tables
    case 'word.table.cell.get': {
      const cell = getCellEntry(doc, {
        tableIndex: Number(args.tableIndex),
        rowIndex: Number(args.rowIndex),
        columnIndex: Number(args.columnIndex ?? args.cellIndex)
      })
      return result(ctx, 'success', false, 'cell read', {
        text: cellText(cell),
        gridColumn: cell.gridColumn,
        gridSpan: cell.gridSpan
      })
    }
    case 'word.table.cell.set':
    case 'docx.offline.table.cell.set': {
      const summary = setCellText(
        doc,
        {
          tableIndex: Number(args.tableIndex),
          rowIndex: Number(args.rowIndex),
          columnIndex: Number(args.columnIndex ?? args.cellIndex)
        },
        String(args.text ?? ''),
        { tracked }
      )
      return verified(ctx, true, 'cell set', { ...summary })
    }
    case 'word.table.range.replace':
    case 'docx.offline.table.range.replace': {
      const data = (args.values ?? args.data ?? args.rows) as string[][]
      const summary = replaceCellRange(doc, {
        tableIndex: Number(args.tableIndex),
        startRow: num(args.startRow ?? args.rowIndex),
        startColumn: num(args.startColumn ?? args.columnIndex),
        data,
        growRows: args.growRows === true,
        tracked
      })
      return verified(ctx, true, `${summary.cellsWritten} cells written`, { ...summary })
    }
    case 'word.table.insert': {
      const data = Array.isArray(args.data) ? (args.data as string[][]) : undefined
      const summary = insertTable(doc, {
        after: paragraphRefArg(args),
        rows: num(args.rows) ?? data?.length ?? 2,
        cols: num(args.cols ?? args.columns) ?? data?.[0]?.length ?? 2,
        data,
        headerRow: args.headerRow === true,
        style: str(args.style) ?? str(args.styleId)
      })
      return verified(ctx, true, 'table inserted', { ...summary, locationVerified: summary.tableIndex >= 0 })
    }
    case 'word.table.styleApply': {
      const table = doc.index().tables[Number(args.tableIndex)]
      if (!table) throw new DocxError(`Table ${String(args.tableIndex)} not found`, 'table-not-found')
      const style = getStyleSheet(doc).resolve(String(args.style ?? args.styleId), 'table')
      if (!style) throw new DocxError(`Table style ${String(args.style ?? args.styleId)} not found`, 'style-not-found')
      const tblPr =
        childW(table.el, 'tblPr') ??
        (table.el.insertBefore(createW(table.el.ownerDocument, 'tblPr'), table.el.firstChild) as Element)
      const existing = elementChildren(tblPr).filter((el) => el.localName === 'tblStyle')
      for (const el of existing) tblPr.removeChild(el)
      tblPr.insertBefore(createW(table.el.ownerDocument, 'tblStyle', { val: style.id }), tblPr.firstChild)
      doc.touch(table.part)
      return result(ctx, 'success', true, 'table style applied', { tableIndex: table.tableIndex, styleId: style.id })
    }

    // ----- images
    case 'word.image.insert': {
      const summary = insertImage(doc, {
        data: bytesArg(args),
        contentType: str(args.contentType) ?? str(args.mimeType),
        width: (args.width as number | string | undefined) ?? undefined,
        height: (args.height as number | string | undefined) ?? undefined,
        altText: str(args.altText) ?? str(args.alt),
        after: paragraphRefArg(args),
        align: str(args.align) as 'center' | undefined
      })
      return verified(ctx, true, 'image inserted', { ...summary, locationVerified: true })
    }
    case 'word.image.replace': {
      const summary = replaceImage(doc, {
        relId: String(args.relId ?? args.imageRelId),
        part: str(args.partName),
        data: bytesArg(args),
        contentType: str(args.contentType),
        fit: args.keepAspect ? 'keepWidth' : undefined
      })
      return verified(ctx, true, 'image replaced', { ...summary })
    }
    default:
      return result(ctx, 'unsupported', false, `Unknown or unsupported action ${action}`, undefined, {
        unsupportedReason: 'not-implemented'
      })
  }
}

function replaceBatch(
  doc: DocxDocument,
  items: Args[],
  tracked: { author: string } | undefined,
  ctx: DocxActionContext,
  op: string
): DocxActionResult {
  // resolve every target against the current text first, then apply per paragraph (atomic per paragraph)
  const resolved = items.map((item) => {
    const replacementText = str(item.replacementText) ?? str(item.replaceText) ?? str(item.replacement)
    if (replacementText === undefined) throw new DocxError('replacementText is required', 'invalid-argument')
    const target = resolveTextTarget(doc, item)
    const before = computeLayout(target.entry.el, target.entry.fieldsIn).text
    const expectedHash = str(record(item.locator).hash)
    if (expectedHash && hashText(before) !== expectedHash)
      throw new DocxError('Paragraph changed since the locator was read', 'stale-paragraph')
    return { target, replacementText, before }
  })
  const byParagraph = new Map<Element, typeof resolved>()
  for (const item of resolved) {
    const list = byParagraph.get(item.target.entry.el) ?? []
    list.push(item)
    byParagraph.set(item.target.entry.el, list)
  }
  const results: Args[] = []
  let allVerified = true
  for (const list of byParagraph.values()) {
    const entry = list[0].target.entry
    const before = list[0].before
    const hunks = list.map((item) => ({ start: item.target.start, end: item.target.end, text: item.replacementText }))
    const summary = applyHunksToParagraph(doc, entry, hunks, { tracked }, op)
    const sorted = [...list].sort((a, b) => a.target.start - b.target.start)
    // expected text from the hunks actually applied (protected atoms inside ranges are preserved)
    const expected = applyHunks(before, summary.hunks)
    const after = summary.newText
    const locationVerified = after === expected
    const letters = (value: string) => value.replace(/[\s￼]+/g, '')
    for (const item of sorted) {
      const inRange = summary.preservedAtoms.filter(
        (atom) => atom.start >= item.target.start && atom.end <= item.target.end
      )
      let stripped = after
      for (const atom of inRange) if (atom.text) stripped = stripped.replace(atom.text, '')
      const replacementVerified = locationVerified && letters(stripped).includes(letters(item.replacementText))
      allVerified = allVerified && replacementVerified && locationVerified
      results.push({
        paraId: summary.paraId,
        paragraphIndex: entry.index,
        range: { start: item.target.start, end: item.target.end },
        sourceText: item.target.text,
        replacementText: item.replacementText,
        replacementVerified,
        originalTextRemoved: locationVerified,
        exactRangeVerified: item.target.exactRangeVerified,
        locationVerified,
        matchKind: item.target.matchKind,
        preservedAtoms: inRange
      })
    }
  }
  const data: Args = {
    results,
    replacementVerified: results.every((item) => item.replacementVerified === true),
    originalTextRemoved: results.every((item) => item.originalTextRemoved === true),
    exactRangeVerified: results.every((item) => item.exactRangeVerified === true),
    locationVerified: allVerified,
    candidateCreated: false,
    commentCreated: false,
    trackedChangesWritten: !!tracked,
    preservedAtoms: results.flatMap((item) => item.preservedAtoms as unknown[])
  }
  return verified(ctx, results.length > 0, `${results.length} replacements`, data)
}

export const SUPPORTED_ACTIONS = [
  'docx.capabilities.inspect',
  'docx.text.getPlainText',
  'docx.offline.getStructure',
  'docx.offline.validate',
  'docx.offline.text.replaceByLocator',
  'docx.offline.text.replaceManyByLocator',
  'docx.offline.text.formatByLocator',
  'docx.offline.text.proposeByLocator',
  'docx.offline.text.rewriteByLocator',
  'docx.offline.text.appendParagraphs',
  'docx.offline.text.insertParagraphs',
  'docx.offline.header.set',
  'docx.offline.footer.set',
  'docx.offline.equation.replaceByLocator',
  'docx.offline.equation.insertAfterLocator',
  'docx.offline.table.cell.set',
  'docx.offline.table.range.replace',
  'docx.text.rewritePreview',
  'word.comment.add',
  'word.comment.createTarget',
  'word.comment.markTarget',
  'word.comment.listTargets',
  'word.comment.hydrate',
  'word.comment.sync',
  'word.comment.clearTargetAnnotation',
  'word.findReplace',
  'word.footer.get',
  'word.footer.set',
  'word.header.get',
  'word.header.set',
  'word.footnote.add',
  'word.heading.normalize',
  'word.hyperlink.add',
  'word.equation.insert',
  'word.equation.list',
  'word.equation.replaceByLocator',
  'word.image.insert',
  'word.image.replace',
  'word.pageNumber.insert',
  'word.pageSetup.set',
  'word.revision.accept',
  'word.revision.acceptAll',
  'word.revision.reject',
  'word.revision.rejectAll',
  'word.style.apply',
  'word.table.cell.get',
  'word.table.cell.set',
  'word.table.insert',
  'word.table.range.replace',
  'word.table.styleApply',
  'word.toc.insertOrUpdate'
] as const

export { listComments }
