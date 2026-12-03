/**
 * Resolves Word styles for display: paragraph style chains, run defaults, and CSS for paragraphs
 * and runs. One instance per open document; the schema's toDOM functions read it.
 */
import type {
  EditorModel,
  NumberingInstance,
  ParagraphIndent,
  ParagraphProps,
  ParagraphSpacing,
  RunMarks,
  StyleSummary
} from './engine/types'
import {
  cssColor,
  cssFontList,
  FONT_FAMILY_FROM_VARS,
  halfPointsToPx,
  HIGHLIGHT_COLORS,
  twipsToPx,
  wordCjkLineFactor,
  wordSingleLineFactor
} from './units'

export interface ResolvedParagraph {
  props: ParagraphProps
  run: RunMarks
  headingLevel: number | null
}

/** Word's formatting when neither docDefaults nor styles set it: Times New Roman 10 pt. */
const DEFAULT_RUN: RunMarks = { size: 20, fontAscii: 'Times New Roman', fontEastAsia: '宋体' }

function mergeIndent(base?: ParagraphIndent, over?: ParagraphIndent): ParagraphIndent | undefined {
  if (!base) return over ? { ...over } : undefined
  if (!over) return { ...base }
  const out: ParagraphIndent = { ...base, ...over }
  // Word: an explicit hanging cancels an inherited firstLine and vice versa.
  if (over.hanging !== undefined || over.hangingChars !== undefined) {
    if (over.firstLine === undefined) delete out.firstLine
    if (over.firstLineChars === undefined) delete out.firstLineChars
  }
  if (over.firstLine !== undefined || over.firstLineChars !== undefined) {
    if (over.hanging === undefined) delete out.hanging
    if (over.hangingChars === undefined) delete out.hangingChars
  }
  // char-based values win over twips at the same level; a twips override at a later level clears chars
  if (over.left !== undefined && over.leftChars === undefined) delete out.leftChars
  if (over.right !== undefined && over.rightChars === undefined) delete out.rightChars
  if (over.firstLine !== undefined && over.firstLineChars === undefined) delete out.firstLineChars
  if (over.hanging !== undefined && over.hangingChars === undefined) delete out.hangingChars
  return out
}

function mergeSpacing(base?: ParagraphSpacing, over?: ParagraphSpacing): ParagraphSpacing | undefined {
  if (!base) return over ? { ...over } : undefined
  if (!over) return { ...base }
  const out: ParagraphSpacing = { ...base, ...over }
  if (over.before !== undefined && over.beforeLines === undefined) delete out.beforeLines
  if (over.after !== undefined && over.afterLines === undefined) delete out.afterLines
  return out
}

export function mergeParagraphProps(base: ParagraphProps, over?: ParagraphProps): ParagraphProps {
  if (!over) return base
  const out: ParagraphProps = { ...base, ...stripUndefined(over) }
  out.indent = mergeIndent(base.indent, over.indent)
  out.spacing = mergeSpacing(base.spacing, over.spacing)
  if (over.numbering === null) out.numbering = null
  out.markRun = over.markRun || base.markRun ? { ...base.markRun, ...over.markRun } : undefined
  return out
}

export function mergeRunMarks(base: RunMarks, over?: RunMarks): RunMarks {
  if (!over) return base
  return { ...base, ...stripUndefined(over) }
}

function stripUndefined<T extends object>(value: T): Partial<T> {
  const out: Partial<T> = {}
  for (const key of Object.keys(value) as Array<keyof T>) {
    if (value[key] !== undefined) out[key] = value[key]
  }
  return out
}

const HEADING_STYLE_RE = /^(?:heading|标题)\s*([1-9])$/i

type StyleModel = Pick<EditorModel, 'styles' | 'docDefaults' | 'numbering' | 'themeFonts'> &
  Partial<Pick<EditorModel, 'sections' | 'settings'>>

/** Word's document grid (w:docGrid type lines): line heights snap to multiples of the pitch. */
export interface DocGrid {
  linePitchPx: number
}

export class StyleContext {
  private styles = new Map<string, StyleSummary>()
  private resolvedCache = new Map<string, { paragraph: ParagraphProps; run: RunMarks }>()
  numbering: Record<string, NumberingInstance> = {}
  docDefaults: { run: RunMarks; paragraph: ParagraphProps } = { run: DEFAULT_RUN, paragraph: {} }
  defaultParagraphStyleId: string | null = null
  /** Bumped whenever style data changes so caches keyed on it can invalidate. */
  version = 0

  /** Theme fonts of the document (see EditorModel.themeFonts). */
  themeFonts: Record<string, string> | undefined = undefined
  /** Document grid line pitch (px) when the body section snaps lines to a grid. */
  docGrid: DocGrid | null = null
  /**
   * Space after a paragraph and space before the next add up (w:doNotUseHTMLParagraphAutoSpacing).
   * Otherwise Word uses the larger of the two, which collapsing CSS margins reproduce.
   */
  addParagraphSpacing = false

  constructor(model?: StyleModel) {
    if (model) this.load(model)
  }

  load(model: StyleModel): void {
    this.styles.clear()
    this.themeFonts = model.themeFonts
    this.addParagraphSpacing = Boolean(model.settings?.doNotUseHTMLParagraphAutoSpacing)
    if (model.sections) {
      // the grid is per section; paragraphs do not know their section when rendered, so the grid
      // applies when most sections use it (one-section documents, or uniform templates)
      const gridded = model.sections.filter(
        (section) =>
          (section.docGrid?.type === 'lines' || section.docGrid?.type === 'linesAndChars') && section.docGrid.linePitch
      )
      const pitch = gridded[gridded.length - 1]?.docGrid?.linePitch
      this.docGrid = pitch && gridded.length * 2 > model.sections.length ? { linePitchPx: twipsToPx(pitch) } : null
    }
    this.resolvedCache.clear()
    for (const style of model.styles) this.styles.set(style.styleId, style)
    this.defaultParagraphStyleId =
      model.styles.find((style) => style.type === 'paragraph' && style.isDefault)?.styleId ?? null
    this.docDefaults = {
      run: { ...DEFAULT_RUN, ...stripUndefined(model.docDefaults?.run ?? {}) },
      paragraph: { ...model.docDefaults?.paragraph }
    }
    this.numbering = { ...model.numbering }
    this.version++
  }

  addStyle(style: StyleSummary): void {
    this.styles.set(style.styleId, style)
    this.resolvedCache.clear()
    this.version++
  }

  addNumbering(instance: NumberingInstance): void {
    this.numbering[instance.numId] = instance
    this.version++
  }

  getStyle(styleId: string | undefined | null): StyleSummary | undefined {
    return styleId ? this.styles.get(styleId) : undefined
  }

  listStyles(type?: StyleSummary['type']): StyleSummary[] {
    const all = [...this.styles.values()]
    return type ? all.filter((style) => style.type === type) : all
  }

  findStyleIdByName(name: string): string | null {
    const lower = name.toLowerCase()
    for (const style of this.styles.values()) {
      if (style.name.toLowerCase() === lower || style.styleId.toLowerCase() === lower) return style.styleId
    }
    return null
  }

  /** Style chain props (paragraph + run), basedOn resolved, without doc defaults. */
  styleChain(styleId: string | undefined | null): { paragraph: ParagraphProps; run: RunMarks } {
    const key = styleId ?? ''
    const cached = this.resolvedCache.get(key)
    if (cached) return cached
    const chain: StyleSummary[] = []
    const seen = new Set<string>()
    let current = this.getStyle(styleId ?? this.defaultParagraphStyleId)
    while (current && !seen.has(current.styleId) && chain.length < 20) {
      chain.unshift(current)
      seen.add(current.styleId)
      current = this.getStyle(current.basedOn)
    }
    let paragraph: ParagraphProps = {}
    let run: RunMarks = {}
    for (const style of chain) {
      paragraph = mergeParagraphProps(paragraph, style.paragraph)
      run = mergeRunMarks(run, style.run)
    }
    const value = { paragraph, run }
    this.resolvedCache.set(key, value)
    return value
  }

  headingLevelOf(props: ParagraphProps): number | null {
    const styleId = props.styleId ?? this.defaultParagraphStyleId
    const style = this.getStyle(styleId)
    const name = style?.name ?? styleId ?? ''
    const match = HEADING_STYLE_RE.exec(name) ?? HEADING_STYLE_RE.exec(styleId ?? '')
    if (match) return Number(match[1])
    const outline = props.outlineLevel ?? this.styleChain(styleId).paragraph.outlineLevel
    if (outline !== undefined && outline >= 0 && outline < 9) return outline + 1
    return null
  }

  resolveParagraph(props: ParagraphProps): ResolvedParagraph {
    const chain = this.styleChain(props.styleId)
    const paragraph = mergeParagraphProps(mergeParagraphProps(this.docDefaults.paragraph, chain.paragraph), props)
    const run = mergeRunMarks(this.docDefaults.run, chain.run)
    // numbering indents sit between style and direct formatting
    const numbering = paragraph.numbering
    if (numbering) {
      const level = this.numbering[numbering.numId]?.levels.find((lvl) => lvl.ilvl === numbering.ilvl)
      if (level?.indent) {
        const styleIndent = mergeIndent(
          mergeIndent(this.docDefaults.paragraph.indent, chain.paragraph.indent),
          level.indent
        )
        paragraph.indent = mergeIndent(styleIndent, props.indent)
      }
    }
    return { props: paragraph, run, headingLevel: this.headingLevelOf(props) }
  }

  /** Effective run formatting of a character style chain. */
  characterStyleRun(styleId: string | undefined): RunMarks {
    if (!styleId) return {}
    return this.styleChain(styleId).run
  }
}

// ---------------------------------------------------------------------------- CSS

export interface CssDecl {
  [property: string]: string
}

export function cssText(decl: CssDecl): string {
  return Object.entries(decl)
    .filter(([, value]) => value !== '')
    .map(([key, value]) => `${key}:${value}`)
    .join(';')
}

/** Line-height factor Word uses for "single" spacing (font ascent+descent+gap ≈ 1.15–1.3). */
const SINGLE_LINE_FACTOR = 1.25

/** Font CSS through variables so a run that sets only one script keeps the inherited other one. */
export function fontVarsCss(marks: RunMarks): CssDecl {
  const latin = marks.fontAscii ?? marks.fontHAnsi
  const eastAsia = marks.fontEastAsia
  if (!latin && !eastAsia) return {}
  const decl: CssDecl = {}
  if (latin) decl['--docx-font-latin'] = cssFontList(latin)
  if (eastAsia) decl['--docx-font-ea'] = cssFontList(eastAsia)
  decl['font-family'] = FONT_FAMILY_FROM_VARS
  return decl
}

export function runCss(marks: RunMarks, inherited: RunMarks = {}): CssDecl {
  const decl: CssDecl = {}
  const effective = { ...inherited, ...stripUndefined(marks) }
  Object.assign(decl, fontVarsCss(marks))
  if (marks.size !== undefined) decl['font-size'] = `${halfPointsToPx(marks.size).toFixed(2)}px`
  if (marks.bold !== undefined) decl['font-weight'] = marks.bold ? '700' : '400'
  if (marks.italic !== undefined) decl['font-style'] = marks.italic ? 'italic' : 'normal'
  const decorations: string[] = []
  if (effective.underline && effective.underline !== 'none') decorations.push('underline')
  if (effective.strike || effective.doubleStrike) decorations.push('line-through')
  if (marks.underline !== undefined || marks.strike !== undefined || marks.doubleStrike !== undefined) {
    decl['text-decoration-line'] = decorations.length ? decorations.join(' ') : 'none'
    if (effective.underline === 'double' || effective.doubleStrike) decl['text-decoration-style'] = 'double'
    else if (effective.underline === 'wave') decl['text-decoration-style'] = 'wavy'
    else if (effective.underline === 'dotted') decl['text-decoration-style'] = 'dotted'
    else if (effective.underline === 'dash') decl['text-decoration-style'] = 'dashed'
  }
  if (marks.color !== undefined) decl.color = cssColor(marks.color) ?? 'inherit'
  if (marks.highlight !== undefined && marks.highlight !== 'none') {
    decl['background-color'] = HIGHLIGHT_COLORS[marks.highlight] ?? cssColor(marks.highlight) ?? 'transparent'
  } else if (marks.shading !== undefined && marks.shading !== 'auto') {
    decl['background-color'] = cssColor(marks.shading) ?? 'transparent'
  }
  if (marks.vertAlign === 'superscript' || marks.vertAlign === 'subscript') {
    decl['vertical-align'] = marks.vertAlign === 'superscript' ? 'super' : 'sub'
    decl['font-size'] = decl['font-size'] ? `calc(${decl['font-size']} * 0.65)` : '0.65em'
  }
  if (marks.caps !== undefined) decl['text-transform'] = marks.caps ? 'uppercase' : 'none'
  if (marks.smallCaps !== undefined) decl['font-variant'] = marks.smallCaps ? 'small-caps' : 'normal'
  if (marks.characterSpacing !== undefined) decl['letter-spacing'] = `${twipsToPx(marks.characterSpacing).toFixed(2)}px`
  if (marks.hidden) decl.display = 'none'
  return decl
}

/** Font size in px of resolved paragraph run defaults (for char-based indents and line heights). */
export function paragraphFontPx(run: RunMarks): number {
  return halfPointsToPx(run.size ?? 20)
}

export interface ParagraphCssOptions {
  /** Document grid the paragraph snaps to. */
  grid?: DocGrid | null
  /** Largest run font size in the paragraph (px), for lines that need several grid units. */
  maxFontPx?: number
  /** Font size of the paragraph box when its runs are all smaller than its own font (px). */
  fontPx?: number
  /** Theme fonts of the document, to resolve "theme:" font references. */
  themeFonts?: Record<string, string>
  /** The paragraph's text contains CJK characters (their fonts keep the general factor). */
  hasCjk?: boolean
  /** Spacing before/after add up (padding) instead of collapsing to the larger one (margins). */
  addSpacing?: boolean
}

/**
 * "Single" line height factor for a paragraph: the Latin font's own metrics, or the East-Asian
 * font's when the text has CJK characters and that font is taller (Word sizes each line by the
 * fonts on it). Grid snapping keeps the general factor it is tuned to.
 */
function singleLineFactor(run: RunMarks, options: ParagraphCssOptions): number {
  if (options.grid) return SINGLE_LINE_FACTOR
  const latin = wordSingleLineFactor(run.fontAscii ?? run.fontHAnsi, options.themeFonts)
  if (!options.hasCjk) return latin ?? SINGLE_LINE_FACTOR
  return Math.max(latin ?? 0, wordCjkLineFactor(run.fontEastAsia, options.themeFonts))
}

export function paragraphCss(resolved: ResolvedParagraph, options: ParagraphCssOptions = {}): CssDecl {
  const { props, run } = resolved
  const fontPx = options.fontPx ?? paragraphFontPx(run)
  const decl: CssDecl = {}
  Object.assign(decl, fontVarsCss(run))
  decl['font-size'] = `${fontPx.toFixed(2)}px`
  if (run.bold) decl['font-weight'] = '700'
  if (run.italic) decl['font-style'] = 'italic'
  if (run.color && run.color !== 'auto') decl.color = cssColor(run.color) ?? ''
  if (run.underline && run.underline !== 'none') decl['text-decoration-line'] = 'underline'
  if (run.caps) decl['text-transform'] = 'uppercase'
  if (run.characterSpacing) decl['letter-spacing'] = `${twipsToPx(run.characterSpacing).toFixed(2)}px`

  switch (props.align) {
    case 'center':
      decl['text-align'] = 'center'
      break
    case 'right':
      decl['text-align'] = 'right'
      break
    case 'both':
      decl['text-align'] = 'justify'
      break
    case 'distribute':
      decl['text-align'] = 'justify'
      decl['text-align-last'] = 'justify'
      break
    default:
      decl['text-align'] = 'left'
  }

  const indent = props.indent ?? {}
  const charPx = fontPx
  const left = indent.leftChars ? (indent.leftChars / 100) * charPx : twipsToPx(indent.left ?? 0)
  const right = indent.rightChars ? (indent.rightChars / 100) * charPx : twipsToPx(indent.right ?? 0)
  let first = 0
  if (indent.hangingChars) first = -(indent.hangingChars / 100) * charPx
  else if (indent.hanging) first = -twipsToPx(indent.hanging)
  else if (indent.firstLineChars) first = (indent.firstLineChars / 100) * charPx
  else if (indent.firstLine) first = twipsToPx(indent.firstLine)
  if (left) decl['margin-left'] = `${left.toFixed(2)}px`
  if (right) decl['margin-right'] = `${right.toFixed(2)}px`
  if (first) decl['text-indent'] = `${first.toFixed(2)}px`

  const spacing = props.spacing ?? {}
  const lineFactor = spacing.lineRule === undefined || spacing.lineRule === 'auto' ? (spacing.line ?? 240) / 240 : 1
  const lineFactorSingle = singleLineFactor(run, options)
  const singleLinePx = fontPx * lineFactorSingle
  const before = spacing.beforeLines ? (spacing.beforeLines / 100) * singleLinePx : twipsToPx(spacing.before ?? 0)
  const after = spacing.afterLines ? (spacing.afterLines / 100) * singleLinePx : twipsToPx(spacing.after ?? 0)
  // Word puts the larger of "space after" and the next paragraph's "space before" between two
  // paragraphs (collapsing margins); with w:doNotUseHTMLParagraphAutoSpacing both apply (padding).
  const [top, bottom] = options.addSpacing ? ['padding-top', 'padding-bottom'] : ['margin-top', 'margin-bottom']
  decl[top] = `${before.toFixed(2)}px`
  decl[bottom] = `${after.toFixed(2)}px`
  // document grid (w:docGrid type lines): a line takes a whole number of grid pitches and "multiple"
  // spacing multiplies the pitch, as Word lays out Chinese documents
  const grid = options.grid
  const gridUnits = grid
    ? Math.max(1, Math.ceil((Math.max(fontPx, options.maxFontPx ?? 0) * SINGLE_LINE_FACTOR) / grid.linePitchPx - 0.05))
    : 0
  if (spacing.lineRule === 'exact' && spacing.line) decl['line-height'] = `${twipsToPx(spacing.line).toFixed(2)}px`
  else if (spacing.lineRule === 'atLeast' && spacing.line) {
    const floor = grid ? gridUnits * grid.linePitchPx : singleLinePx
    decl['line-height'] = `${Math.max(twipsToPx(spacing.line), floor).toFixed(2)}px`
  } else if (grid) decl['line-height'] = `${(gridUnits * grid.linePitchPx * lineFactor).toFixed(2)}px`
  else decl['line-height'] = (lineFactorSingle * lineFactor).toFixed(3)
  if (props.shading && props.shading !== 'auto') decl['background-color'] = cssColor(props.shading) ?? ''
  if (props.keepNext) decl['break-after'] = 'avoid'
  if (props.pageBreakBefore) decl['break-before'] = 'page'
  return decl
}
