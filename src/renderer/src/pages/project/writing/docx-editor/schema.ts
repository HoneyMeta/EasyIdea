/**
 * ProseMirror schema mirroring the engine editor model.
 *
 * Blocks: paragraph (paraId + direct props + section break), table/table_row/table_cell
 * (prosemirror-tables roles; Word vMerge is mapped to rowspan), opaque_block.
 * Inlines: text with run marks; three atom node types that all carry `{kind, handle, data}`:
 *  - docx_atom   (selectable): field results, drawings, math, note references, symbols, opaque runs
 *  - docx_inline (not selectable, visible): line/page/column breaks, tabs
 *  - docx_marker (not selectable, zero width): bookmarks, comment range markers/references,
 *    boundaries of fields that span paragraphs
 *
 * toDOM reads display data (styles, media URLs, page numbers) from a per-editor `SchemaContext`.
 */
import {
  type DOMOutputSpec,
  type Mark,
  type MarkSpec,
  type Node as PMNode,
  type NodeSpec,
  Schema
} from '@tiptap/pm/model'

import type { AtomData, AtomKind, ParagraphProps, RunMarks, TextBoxParagraph } from './engine/types'
import { cssText, paragraphCss, type ResolvedParagraph, runCss, type StyleContext } from './styleContext'
import { cssFontList, emuToPx, halfPointsToPx, symbolFontChar, twipsToPx } from './units'

export interface SchemaContext {
  styles: StyleContext
  /** Object URL for a media part (images), or null when unavailable. */
  mediaUrl(part: string): string | null
  /** Render math (MathML string / linear text) into an element. */
  renderMath?(data: AtomData, el: HTMLElement): void
  /** Number shown for a footnote/endnote reference. */
  noteLabel?(kind: 'footnoteRef' | 'endnoteRef', noteId: string | undefined, fallback?: string): string
  /** Author colour for revisions. */
  authorColor?(author: string | undefined): string
}

export const MARKER_KINDS: ReadonlySet<AtomKind> = new Set([
  'bookmarkStart',
  'bookmarkEnd',
  'commentStart',
  'commentEnd',
  'commentRef',
  'fieldBoundary'
])
export const INLINE_KINDS: ReadonlySet<AtomKind> = new Set(['break', 'tab'])

export function atomNodeTypeName(kind: AtomKind, data?: AtomData | null): 'docx_atom' | 'docx_inline' | 'docx_marker' {
  if (MARKER_KINDS.has(kind)) return 'docx_marker'
  // unknown zero-width elements (proofErr, lastRenderedPageBreak, permStart...) stay invisible
  if (kind === 'opaque' && !data?.text) return 'docx_marker'
  if (INLINE_KINDS.has(kind)) return 'docx_inline'
  return 'docx_atom'
}

/** Run-mark name ↔ RunMarks property. Order = nesting order in the DOM (outermost first). */
export const RUN_MARK_PROPS = [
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
] as const
export type RunMarkName = (typeof RUN_MARK_PROPS)[number]

const valueAttr = { value: { default: true } }

function runMarkSpec(toCss: (attrs: Record<string, any>) => RunMarks, extra: Partial<MarkSpec> = {}): MarkSpec {
  return {
    attrs: valueAttr,
    ...extra,
    toDOM: (mark: Mark): DOMOutputSpec => ['span', { style: cssText(runCss(toCss(mark.attrs))) }, 0]
  }
}

/** Largest explicit run size in a paragraph (px; 0 when none) and whether every text run sets one. */
function runFontSizes(node: PMNode): { max: number; allSized: boolean } {
  let max = 0
  let allSized = node.childCount > 0
  node.forEach((child) => {
    const size = child.marks.find((mark) => mark.type.name === 'size')?.attrs.value
    if (typeof size === 'number') max = Math.max(max, size)
    else if (child.isText) allSized = false
  })
  return { max: max ? halfPointsToPx(max) : 0, allSized: allSized && max > 0 }
}

function paragraphCssOptions(node: PMNode, ctx: SchemaContext, resolved: ResolvedParagraph) {
  const sizes = runFontSizes(node)
  // when every run is smaller than the paragraph font, the line is as tall as the runs (Word), not
  // as the paragraph mark: size the paragraph (the CSS strut) like its runs
  const paragraphPx = halfPointsToPx(resolved.run.size ?? 20)
  return {
    grid: ctx.styles.docGrid,
    maxFontPx: sizes.max,
    fontPx: sizes.allSized && sizes.max < paragraphPx ? sizes.max : undefined,
    themeFonts: ctx.styles.themeFonts,
    hasCjk: CJK_TEXT.test(node.textContent),
    addSpacing: ctx.styles.addParagraphSpacing
  }
}

/**
 * Grid widths that cannot be the real column widths: under an inch in all, or every column at most
 * 200 twips (docx.js writes 100 per column when the author gave none).
 */
export function isPlaceholderGrid(cols: number[]): boolean {
  if (!cols.length) return false
  const total = cols.reduce((sum, width) => sum + width, 0)
  return total < 1440 || cols.every((width) => width <= 200)
}

/** CJK ideographs, kana, hangul and full-width punctuation. */
const CJK_TEXT = /[　-ヿ㐀-鿿가-힯豈-﫿＀-￯]/

function paragraphDomAttrs(node: PMNode, ctx: SchemaContext): Record<string, string> {
  const props = node.attrs.props as ParagraphProps
  const resolved = ctx.styles.resolveParagraph(props)
  const attrs: Record<string, string> = {
    class: 'docx-p',
    style: cssText(paragraphCss(resolved, paragraphCssOptions(node, ctx, resolved)))
  }
  if (node.attrs.paraId) attrs['data-para-id'] = node.attrs.paraId
  if (resolved.headingLevel) attrs['data-heading'] = String(resolved.headingLevel)
  if (node.attrs.sectionIndex !== null && node.attrs.sectionIndex !== undefined) {
    attrs['data-section-end'] = String(node.attrs.sectionIndex)
  }
  if (node.attrs.markInsertion) attrs['data-mark-ins'] = '1'
  if (node.attrs.markDeletion) attrs['data-mark-del'] = '1'
  if (!node.childCount) attrs.class += ' docx-p-empty'
  if (resolved.props.dropCap) {
    // the letter floats into the next paragraph, as Word draws a drop cap
    attrs['data-drop-cap'] = resolved.props.dropCap.kind
    attrs.style += resolved.props.dropCap.kind === 'margin' ? ';float:left;margin-left:-1.2em' : ';float:left'
  }
  if (resolved.props.textAlignment === 'center') attrs['data-text-align-v'] = 'center'
  return attrs
}

const INVISIBLE_MARKERS = new Set([
  'bookmarkStart',
  'bookmarkEnd',
  'proofErr',
  'permStart',
  'permEnd',
  'commentRangeStart',
  'commentRangeEnd',
  'moveFromRangeStart',
  'moveFromRangeEnd',
  'moveToRangeStart',
  'moveToRangeEnd',
  'customXmlInsRangeStart',
  'customXmlInsRangeEnd',
  'customXmlDelRangeStart',
  'customXmlDelRangeEnd',
  'lastRenderedPageBreak'
])

/** Markers that Word never shows (name with or without the w: prefix). */
export function isInvisibleMarker(name: unknown): boolean {
  return typeof name === 'string' && INVISIBLE_MARKERS.has(name.replace(/^w:/, ''))
}

/** How much taller than in Word a thin border draws: CSS gives it at least one pixel. */
function hairlineExcess(spec: { style: string; size?: number } | undefined): number {
  if (!spec || spec.style === 'none' || spec.style === 'nil') return 0
  const width = ((spec.size ?? 4) / 8) * (96 / 72)
  return width < 1 ? 1 - width : 0
}

function borderCss(spec: { style: string; size?: number; color?: string } | undefined): string {
  if (!spec || spec.style === 'none' || spec.style === 'nil') return 'none'
  const width = Math.max(1, ((spec.size ?? 4) / 8) * (96 / 72))
  const style =
    spec.style === 'double'
      ? 'double'
      : spec.style.includes('dash')
        ? 'dashed'
        : spec.style.includes('dot')
          ? 'dotted'
          : 'solid'
  const color = spec.color && spec.color !== 'auto' ? `#${spec.color}` : '#000'
  return `${style === 'double' ? Math.max(3, width) : width}px ${style} ${color}`
}

function textBoxParagraphCss(para: TextBoxParagraph): string {
  const styles: string[] = []
  if (para.align === 'both') styles.push('text-align:justify')
  else if (para.align) styles.push(`text-align:${para.align}`)
  if (para.bold) styles.push('font-weight:700')
  if (para.size) styles.push(`font-size:${((para.size / 2) * (96 / 72)).toFixed(1)}px`)
  if (para.color) styles.push(`color:${para.color}`)
  if (para.font) styles.push(`font-family:${cssFontList(para.font)}, serif`)
  return styles.join(';')
}

/**
 * How a floating drawing is laid out. Shapes in front of / behind text or placed against the page
 * or margin are taken out of the flow (`docx-drawing-anchored`, positioned by the controller after
 * pagination); top-and-bottom wrapping is a centred/aligned block; square-like wrapping floats.
 */
function drawingPlacement(data: AtomData): { className: string; style: string; attrs: Record<string, string> } {
  const anchor = data.anchor
  if (!anchor) return { className: '', style: '', attrs: {} }
  const pageRelative = ['page', 'margin', 'topMargin', 'bottomMargin', 'insideMargin', 'outsideMargin'].includes(
    anchor.vRelative
  )
  const align = anchor.hAlign === 'outside' ? 'right' : anchor.hAlign === 'inside' ? 'left' : anchor.hAlign
  if (anchor.wrap === 'none' || anchor.wrap === undefined || pageRelative) {
    const attrs: Record<string, string> = { 'data-h-rel': anchor.hRelative, 'data-v-rel': anchor.vRelative }
    if (align) attrs['data-h-align'] = align
    if (anchor.vAlign) attrs['data-v-align'] = anchor.vAlign
    if (anchor.layoutInCell === false) attrs['data-in-cell'] = '0'
    attrs['data-h-off'] = emuToPx(anchor.hOffsetEmu ?? 0).toFixed(1)
    attrs['data-v-off'] = emuToPx(anchor.vOffsetEmu ?? 0).toFixed(1)
    // until the controller places it: horizontal offset from the column, vertical where it is anchored
    const left = anchor.hRelative === 'page' || align ? 0 : emuToPx(anchor.hOffsetEmu ?? 0)
    return {
      className: ` docx-drawing-anchored${anchor.behindText ? ' docx-drawing-behind' : ''}`,
      style: `;left:${left.toFixed(1)}px`,
      attrs
    }
  }
  if (anchor.wrap === 'topAndBottom') {
    const margin =
      align === 'center'
        ? 'margin-left:auto;margin-right:auto'
        : align === 'right'
          ? 'margin-left:auto'
          : `margin-left:${emuToPx(anchor.hOffsetEmu ?? 0).toFixed(1)}px`
    return { className: ' docx-drawing-block', style: `;${margin}`, attrs: {} }
  }
  return {
    className: ` docx-drawing-float-${align === 'right' ? 'right' : 'left'}`,
    style: '',
    attrs: {}
  }
}

function atomDom(node: PMNode, ctx: SchemaContext): DOMOutputSpec {
  const kind = node.attrs.kind as AtomKind
  const data = (node.attrs.data ?? {}) as AtomData
  const base: Record<string, string> = { 'data-atom': kind, contenteditable: 'false' }
  if (node.attrs.handle) base['data-handle'] = node.attrs.handle
  switch (kind) {
    case 'field': {
      base.class = 'docx-field'
      if (data.fieldType) base['data-field'] = data.fieldType
      base.title = data.instr?.trim() ?? ''
      return ['span', base, data.text || (data.fieldType ? `{${data.fieldType}}` : '{ }')]
    }
    case 'drawing': {
      const width = data.widthEmu ? emuToPx(data.widthEmu) : 120
      const height = data.heightEmu ? emuToPx(data.heightEmu) : 80
      const placement = drawingPlacement(data)
      base.class = `docx-drawing${data.floating ? ' docx-drawing-floating' : ''}${placement.className}`
      base.style = `width:${width.toFixed(1)}px;height:${height.toFixed(1)}px${placement.style}`
      Object.assign(base, placement.attrs)
      const url = data.mediaPart && !data.nonImage ? ctx.mediaUrl(data.mediaPart) : null
      if (url) {
        return ['span', base, ['img', { src: url, alt: data.description ?? '', draggable: 'false', loading: 'lazy' }]]
      }
      if (data.textBox?.length || data.fill) {
        // a shape with its own text (title banners, labels): read-only text on the shape fill
        const paragraphs = (data.textBox ?? []).map(
          (para): DOMOutputSpec => [
            'span',
            { class: 'docx-textbox-p', style: textBoxParagraphCss(para) },
            para.text || '\u00a0'
          ]
        )
        return [
          'span',
          {
            ...base,
            class: `${base.class} docx-shape`,
            style: `${base.style}${data.fill ? `;background:${data.fill}` : ''};justify-content:${
              data.textAnchor === 'middle' ? 'center' : data.textAnchor === 'bottom' ? 'flex-end' : 'flex-start'
            }`,
            title: data.description || ''
          },
          ...paragraphs
        ]
      }
      // pictures in formats a browser cannot show, charts, SmartArt: a quiet box of the right size
      return [
        'span',
        {
          ...base,
          class: `${base.class} ${data.invisible ? 'docx-drawing-invisible' : 'docx-drawing-placeholder'}`,
          title: data.description || '',
          'aria-hidden': 'true'
        }
      ]
    }
    case 'math': {
      base.class = data.display ? 'docx-math docx-math-display' : 'docx-math'
      if (ctx.renderMath && typeof document !== 'undefined') {
        const el = document.createElement('span')
        for (const [key, value] of Object.entries(base)) el.setAttribute(key, value)
        ctx.renderMath(data, el)
        return el
      }
      return ['span', base, data.linear || data.text || '∑']
    }
    case 'footnoteRef':
    case 'endnoteRef': {
      base.class = 'docx-note-ref'
      if (data.customMark) base['data-custom-mark'] = '1'
      const label = ctx.noteLabel?.(kind, data.noteId, data.text) ?? data.text ?? '*'
      return ['sup', base, label]
    }
    case 'sym':
      base.class = 'docx-sym'
      {
        // Wingdings / Symbol characters shown as their Unicode equivalents
        const mapped = data.text ? symbolFontChar(data.text, data.font) : null
        if (mapped !== null) return ['span', base, mapped]
      }
      if (data.font) base.style = `font-family:"${data.font}"`
      return ['span', base, data.text || '□']
    default:
      if (isInvisibleMarker(data.name)) return ['span', { ...base, class: 'docx-opaque-marker' }]
      base.class = 'docx-opaque-inline'
      base.title = data.name ?? ''
      return ['span', base, data.text || '◆']
  }
}

export function createDocxSchema(ctx: SchemaContext): Schema {
  const nodes: Record<string, NodeSpec> = {
    doc: { content: 'block+' },
    paragraph: {
      group: 'block',
      content: 'inline*',
      attrs: {
        paraId: { default: null },
        props: { default: {} },
        sectionIndex: { default: null },
        markInsertion: { default: null },
        markDeletion: { default: null },
        propsChange: { default: null }
      },
      parseDOM: [
        {
          tag: 'p',
          getAttrs: (dom) => ({ props: parseParagraphStyle(dom as HTMLElement) })
        },
        ...[1, 2, 3, 4, 5, 6].map((level) => ({
          tag: `h${level}`,
          getAttrs: () => ({
            props: { styleId: ctx.styles.findStyleIdByName(`heading ${level}`) ?? `Heading${level}` }
          })
        })),
        { tag: 'li', getAttrs: () => ({ props: {} }), priority: 40 },
        { tag: 'div', getAttrs: (dom) => ({ props: parseParagraphStyle(dom as HTMLElement) }), priority: 10 }
      ],
      toDOM: (node) => ['p', paragraphDomAttrs(node, ctx), 0]
    },
    table: {
      group: 'block',
      content: 'table_row+',
      tableRole: 'table',
      isolating: true,
      attrs: {
        tableId: { default: null },
        props: { default: {} },
        gridCols: { default: [] }
      },
      parseDOM: [{ tag: 'table', getAttrs: () => ({}) }],
      toDOM: (node) => {
        const props = node.attrs.props ?? {}
        const cols = (node.attrs.gridCols as number[]) ?? []
        const styles: string[] = []
        if (props.align === 'center') styles.push('margin-left:auto', 'margin-right:auto')
        else if (props.align === 'right') styles.push('margin-left:auto')
        else if (props.indentTwips) styles.push(`margin-left:${twipsToPx(props.indentTwips).toFixed(1)}px`)
        const tableAttrs: Record<string, string> = { class: 'docx-table' }
        if (node.attrs.tableId) tableAttrs['data-table-id'] = node.attrs.tableId
        // hairline rules (w:sz 1/8 pt) take a whole pixel on screen: give the extra height back so
        // the text after the table stays where Word puts it
        const tableBorders = props.borders ?? {}
        const extra =
          hairlineExcess(tableBorders.top) +
          hairlineExcess(tableBorders.bottom) +
          hairlineExcess(tableBorders.insideH) * Math.max(0, node.childCount - 1)
        if (extra > 0.05) styles.push(`margin-bottom:${(-extra).toFixed(2)}px`)
        if (props.layout !== 'fixed' && isPlaceholderGrid(cols)) {
          // generated tables (docx.js...) carry placeholder grid widths: Word sizes such an autofit
          // table from its content, as the browser's automatic table layout does
          tableAttrs['data-autofit'] = '1'
          styles.push('table-layout:auto')
          if (props.widthPct) styles.push(`width:${props.widthPct}%`)
          else if (props.widthTwips) styles.push(`width:${twipsToPx(props.widthTwips).toFixed(1)}px`)
          tableAttrs.style = styles.join(';')
          return ['table', tableAttrs, ['colgroup', ...cols.map(() => ['col'] as DOMOutputSpec)], ['tbody', 0]]
        }
        const total = cols.reduce((sum, width) => sum + width, 0)
        if (total) styles.push(`width:${twipsToPx(total).toFixed(1)}px`)
        tableAttrs.style = styles.join(';')
        const colgroup: DOMOutputSpec = [
          'colgroup',
          ...cols.map((width) => ['col', { style: `width:${twipsToPx(width).toFixed(1)}px` }] as DOMOutputSpec)
        ]
        return ['table', tableAttrs, colgroup, ['tbody', 0]]
      }
    },
    table_row: {
      content: 'table_cell*',
      tableRole: 'row',
      attrs: {
        rowHandle: { default: null },
        props: { default: {} },
        insertion: { default: null },
        deletion: { default: null }
      },
      parseDOM: [{ tag: 'tr' }],
      toDOM: (node) => {
        const props = node.attrs.props ?? {}
        const attrs: Record<string, string> = {}
        if (props.heightTwips) attrs.style = `height:${twipsToPx(props.heightTwips).toFixed(1)}px`
        if (node.attrs.insertion) attrs.class = 'docx-row-ins'
        if (node.attrs.deletion) attrs.class = 'docx-row-del'
        return ['tr', attrs, 0]
      }
    },
    table_cell: {
      content: 'block+',
      tableRole: 'cell',
      isolating: true,
      attrs: {
        colspan: { default: 1 },
        rowspan: { default: 1 },
        colwidth: { default: null },
        cellHandle: { default: null },
        props: { default: {} },
        /** vMerge continuation cells hidden by this rowspan, kept for lossless write-back. */
        merged: { default: null },
        /** Borders inherited from the table (resolved for display). */
        tableBorders: { default: null }
      },
      parseDOM: [
        {
          tag: 'td',
          getAttrs: (dom) => ({
            colspan: Number((dom as HTMLElement).getAttribute('colspan') || 1),
            rowspan: Number((dom as HTMLElement).getAttribute('rowspan') || 1)
          })
        },
        {
          tag: 'th',
          getAttrs: (dom) => ({
            colspan: Number((dom as HTMLElement).getAttribute('colspan') || 1),
            rowspan: Number((dom as HTMLElement).getAttribute('rowspan') || 1)
          })
        }
      ],
      toDOM: (node) => {
        const props = node.attrs.props ?? {}
        const table = node.attrs.tableBorders ?? {}
        // Word ignores a cell border of "none" (the table's edge / inside border still draws, as
        // measured in Word); only "nil" removes it
        const cellBorders: Record<string, { style: string } | undefined> = props.borders ?? {}
        const borders = Object.fromEntries(
          Object.entries(cellBorders).filter(([, spec]) => spec && spec.style !== 'none')
        ) as typeof cellBorders
        // inside and outer-edge borders as variables: the stylesheet picks the edge value for cells
        // on the table's edge (a three-line table has outer rules but no inside ones)
        const styles: string[] = [
          `--bt:${borderCss(borders.top ?? table.insideH)}`,
          `--bb:${borderCss(borders.bottom ?? table.insideH)}`,
          `--bl:${borderCss(borders.left ?? table.insideV)}`,
          `--br:${borderCss(borders.right ?? table.insideV)}`,
          `--bt-edge:${borderCss(borders.top ?? table.top)}`,
          `--bb-edge:${borderCss(borders.bottom ?? table.bottom)}`,
          `--bl-edge:${borderCss(borders.left ?? table.left)}`,
          `--br-edge:${borderCss(borders.right ?? table.right)}`
        ]
        if (props.shading && props.shading !== 'auto') styles.push(`background:#${props.shading}`)
        if (props.vAlign) styles.push(`vertical-align:${props.vAlign === 'center' ? 'middle' : props.vAlign}`)
        const attrs: Record<string, string> = { style: styles.join(';') }
        if (node.attrs.colspan !== 1) attrs.colspan = String(node.attrs.colspan)
        if (node.attrs.rowspan !== 1) attrs.rowspan = String(node.attrs.rowspan)
        return ['td', attrs, 0]
      }
    },
    opaque_block: {
      group: 'block',
      atom: true,
      selectable: true,
      attrs: { handle: { default: null }, label: { default: '' }, text: { default: '' } },
      toDOM: (node) => {
        const attrs = { class: 'docx-opaque-block', contenteditable: 'false', 'data-handle': node.attrs.handle ?? '' }
        // body-level markers (bookmark ends, proofing marks...) have no visible content in Word
        if (isInvisibleMarker(node.attrs.label)) return ['div', { ...attrs, class: 'docx-opaque-marker' }]
        return ['div', attrs, node.attrs.text || node.attrs.label || '…']
      }
    },
    text: { group: 'inline' },
    docx_atom: {
      group: 'inline',
      inline: true,
      atom: true,
      selectable: true,
      draggable: false,
      attrs: { kind: { default: 'opaque' }, handle: { default: null }, data: { default: {} } },
      leafText: (node) => atomPlainText(node.attrs.kind, node.attrs.data),
      toDOM: (node) => atomDom(node, ctx)
    },
    docx_inline: {
      group: 'inline',
      inline: true,
      atom: true,
      selectable: false,
      attrs: { kind: { default: 'break' }, handle: { default: null }, data: { default: {} } },
      leafText: (node) => atomPlainText(node.attrs.kind, node.attrs.data),
      parseDOM: [{ tag: 'br', getAttrs: () => ({ kind: 'break', data: { breakType: 'textWrapping' } }) }],
      toDOM: (node) => {
        const data = (node.attrs.data ?? {}) as AtomData
        if (node.attrs.kind === 'tab') return ['span', { class: 'docx-tab', 'data-atom': 'tab' }, '\t']
        if (data.breakType === 'page' || data.breakType === 'column') {
          return ['span', { class: `docx-break-${data.breakType}`, 'data-atom': 'break', contenteditable: 'false' }]
        }
        return ['br', { 'data-atom': 'break' }]
      }
    },
    docx_marker: {
      group: 'inline',
      inline: true,
      atom: true,
      selectable: false,
      attrs: { kind: { default: 'bookmarkStart' }, handle: { default: null }, data: { default: {} } },
      leafText: () => '',
      toDOM: (node) => {
        const data = (node.attrs.data ?? {}) as AtomData
        const attrs: Record<string, string> = { class: 'docx-marker', 'data-atom': node.attrs.kind }
        if (data.commentId) attrs['data-comment-id'] = data.commentId
        if (data.bookmarkName) attrs['data-bookmark'] = data.bookmarkName
        return ['span', attrs]
      }
    }
  }

  const marks: Record<string, MarkSpec> = {
    // spanning marks first (outermost)
    link: {
      attrs: {
        href: { default: null },
        anchor: { default: null },
        tooltip: { default: null },
        handle: { default: null }
      },
      inclusive: false,
      parseDOM: [{ tag: 'a[href]', getAttrs: (dom) => ({ href: (dom as HTMLElement).getAttribute('href') }) }],
      toDOM: (mark) => [
        'a',
        {
          class: 'docx-link',
          href: mark.attrs.href ?? (mark.attrs.anchor ? `#${mark.attrs.anchor}` : '#'),
          title: mark.attrs.tooltip ?? mark.attrs.href ?? '',
          rel: 'noreferrer'
        },
        0
      ]
    },
    insertion: {
      attrs: { id: { default: null }, author: { default: null }, date: { default: null } },
      inclusive: false,
      excludes: 'deletion',
      toDOM: (mark) => [
        'ins',
        {
          class: 'docx-ins',
          'data-rev-id': mark.attrs.id ?? '',
          'data-author': mark.attrs.author ?? '',
          style: `--rev-color:${ctx.authorColor?.(mark.attrs.author) ?? '#2563eb'}`
        },
        0
      ]
    },
    deletion: {
      attrs: { id: { default: null }, author: { default: null }, date: { default: null } },
      inclusive: false,
      excludes: 'insertion',
      toDOM: (mark) => [
        'del',
        {
          class: 'docx-del',
          'data-rev-id': mark.attrs.id ?? '',
          'data-author': mark.attrs.author ?? '',
          style: `--rev-color:${ctx.authorColor?.(mark.attrs.author) ?? '#dc2626'}`
        },
        0
      ]
    },
    formatChange: {
      attrs: { id: { default: null }, author: { default: null }, date: { default: null }, previous: { default: null } },
      inclusive: false,
      toDOM: (mark) => [
        'span',
        { class: 'docx-fmt-change', 'data-rev-id': mark.attrs.id ?? '', 'data-author': mark.attrs.author ?? '' },
        0
      ]
    },
    charStyle: {
      attrs: { value: { default: null } },
      toDOM: (mark) => [
        'span',
        {
          'data-char-style': mark.attrs.value ?? '',
          style: cssText(runCss(ctx.styles.characterStyleRun(mark.attrs.value)))
        },
        0
      ]
    },
    font: {
      attrs: { ascii: { default: null }, hAnsi: { default: null }, eastAsia: { default: null }, cs: { default: null } },
      parseDOM: [],
      toDOM: (mark) =>
        [
          'span',
          {
            style: cssText(
              runCss({
                fontAscii: mark.attrs.ascii ?? undefined,
                fontHAnsi: mark.attrs.hAnsi ?? undefined,
                fontEastAsia: mark.attrs.eastAsia ?? undefined
              })
            )
          },
          0
        ] as DOMOutputSpec
    },
    size: runMarkSpec((attrs) => ({ size: attrs.value })),
    bold: runMarkSpec((attrs) => ({ bold: attrs.value }), {
      parseDOM: [
        { tag: 'strong' },
        { tag: 'b', getAttrs: (dom) => ((dom as HTMLElement).style.fontWeight !== 'normal' ? null : false) },
        {
          style: 'font-weight',
          getAttrs: (value) => (/^(bold(er)?|[6-9]\d{2,})$/.test(value as string) ? null : false)
        }
      ]
    }),
    italic: runMarkSpec((attrs) => ({ italic: attrs.value }), {
      parseDOM: [{ tag: 'i' }, { tag: 'em' }, { style: 'font-style=italic' }]
    }),
    underline: {
      attrs: { value: { default: 'single' } },
      parseDOM: [{ tag: 'u' }, { style: 'text-decoration-line=underline' }, { style: 'text-decoration=underline' }],
      toDOM: (mark) => ['span', { style: cssText(runCss({ underline: mark.attrs.value })) }, 0]
    },
    strike: runMarkSpec((attrs) => ({ strike: attrs.value }), {
      parseDOM: [{ tag: 's' }, { tag: 'strike' }, { style: 'text-decoration-line=line-through' }]
    }),
    dstrike: runMarkSpec((attrs) => ({ doubleStrike: attrs.value })),
    vertAlign: {
      attrs: { value: { default: 'superscript' } },
      parseDOM: [
        { tag: 'sup', getAttrs: () => ({ value: 'superscript' }) },
        { tag: 'sub', getAttrs: () => ({ value: 'subscript' }) }
      ],
      toDOM: (mark) => [
        mark.attrs.value === 'subscript' ? 'sub' : mark.attrs.value === 'superscript' ? 'sup' : 'span',
        { class: 'docx-va' },
        0
      ]
    },
    color: {
      attrs: { value: { default: 'auto' } },
      toDOM: (mark) => ['span', { style: cssText(runCss({ color: mark.attrs.value })) }, 0]
    },
    highlight: {
      attrs: { value: { default: 'yellow' } },
      toDOM: (mark) => ['span', { style: cssText(runCss({ highlight: mark.attrs.value })) }, 0]
    },
    shading: {
      attrs: { value: { default: 'auto' } },
      toDOM: (mark) => ['span', { style: cssText(runCss({ shading: mark.attrs.value })) }, 0]
    },
    caps: runMarkSpec((attrs) => ({ caps: attrs.value })),
    smallCaps: runMarkSpec((attrs) => ({ smallCaps: attrs.value })),
    spacing: {
      attrs: { value: { default: 0 } },
      toDOM: (mark) => ['span', { style: cssText(runCss({ characterSpacing: mark.attrs.value })) }, 0]
    },
    hidden: runMarkSpec((attrs) => ({ hidden: attrs.value }))
  }

  return new Schema({ nodes, marks })
}

export function atomPlainText(kind: AtomKind, data: AtomData | null | undefined): string {
  switch (kind) {
    case 'tab':
      return '\t'
    case 'break':
      return '\n'
    case 'field':
    case 'sym':
    case 'footnoteRef':
    case 'endnoteRef':
      return data?.text ?? ''
    case 'math':
      return data?.linear ?? data?.text ?? ''
    case 'drawing':
      return '￼'
    default:
      return ''
  }
}

function parseParagraphStyle(dom: HTMLElement): ParagraphProps {
  const props: ParagraphProps = {}
  const align = dom.style?.textAlign
  if (align === 'center') props.align = 'center'
  else if (align === 'right') props.align = 'right'
  else if (align === 'justify') props.align = 'both'
  return props
}
