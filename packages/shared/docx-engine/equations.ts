/**
 * Equations (OMML): list with locators (equation number text, table coordinates), replace by
 * locator, insert (display or inline). MathML input is converted with math/mathml.ts.
 */
import type { DocxDocument, ParagraphRef } from './document'
import { DocxError } from './errors'
import { boundaryPosition, buildRunContent, createRun, isolateOffsets } from './inline'
import { computeLayout, type ParagraphLayout } from './layout'
import { ommlToLinear } from './math/linear'
import { mathmlToOmml } from './math/mathml'
import type { ParagraphEntry } from './model'
import { textWidthTwips } from './tables'
import {
  childM,
  createW,
  docOf,
  type Element,
  elementChildren,
  ensureRootNamespace,
  insertAfter,
  isM,
  NS,
  parseFragment,
  serializeXml
} from './xml'

const NUMBER_RE = /^\s*[#]?\s*[(（]\s*(?:[A-Za-z]+[-.])?\d+(?:[-.．]\d+){0,4}[a-zA-Z]?\s*[)）]\s*$/
const LOOSE_NUMBER_RE = /^\(?\s*(?:[A-Za-z]+[-.])?\d+(?:[-.]\d+){0,4}[a-zA-Z]?\s*\)?$/

export function normalizeEquationNumber(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/[（]/g, '(')
    .replace(/[）]/g, ')')
    .replace(/．/g, '.')
    .replace(/\s+/g, '')
    .replace(/^#/, '')
}

export interface EquationLocator {
  equationIndex?: number
  equationNumberText?: string
  tableIndex?: number
  rowIndex?: number
  columnIndex?: number
  equationColumnIndex?: number
  paraId?: string
  paragraphIndex?: number
  /** Index of the equation within its paragraph (default 0). */
  indexInParagraph?: number
}

export interface EquationInfo {
  equationIndex: number
  kind: 'display' | 'inline'
  element: 'oMathPara' | 'oMath'
  part: string
  paraId: string | null
  paragraphIndex: number
  indexInParagraph: number
  linearText: string
  equationNumberText?: string
  tableIndex?: number
  rowIndex?: number
  columnIndex?: number
  equationColumnIndex?: number
  numberColumnIndex?: number
  locator: EquationLocator
  omml?: string
}

interface EquationNode {
  info: EquationInfo
  el: Element
  entry: ParagraphEntry
}

function topLevelMath(layout: ParagraphLayout): Element[] {
  return layout.segs.filter((seg) => seg.kind === 'math').map((seg) => seg.node)
}

function collect(doc: DocxDocument, part = doc.mainPart): EquationNode[] {
  const out: EquationNode[] = []
  const index = doc.index(part)
  const cellText = new Map<Element, string>()
  const textOfCell = (cell: { el: Element; paragraphs: ParagraphEntry[] }) => {
    let text = cellText.get(cell.el)
    if (text === undefined) {
      text = cell.paragraphs.map((entry) => computeLayout(entry.el, entry.fieldsIn).text).join('\n')
      cellText.set(cell.el, text)
    }
    return text
  }
  for (const entry of index.paragraphs) {
    if (!hasMath(entry.el)) continue
    const layout = computeLayout(entry.el, entry.fieldsIn)
    const maths = topLevelMath(layout)
    maths.forEach((el, indexInParagraph) => {
      const linearText = ommlToLinear(el)
      const outside = layout.segs
        .filter((seg) => seg.kind !== 'math')
        .map((seg) => layout.text.slice(seg.start, seg.end))
        .join('')
      const info: EquationInfo = {
        equationIndex: out.length,
        kind:
          el.localName === 'oMathPara' || (maths.length === 1 && (!outside.trim() || NUMBER_RE.test(outside)))
            ? 'display'
            : 'inline',
        element: el.localName === 'oMathPara' ? 'oMathPara' : 'oMath',
        part,
        paraId: doc.paraIdOf(entry.el),
        paragraphIndex: entry.index,
        indexInParagraph,
        linearText,
        locator: {}
      }
      // number: Word's native "#(n)" inside the math
      const hash = /#\s*([(（][^()（）]*[)）])\s*$/.exec(linearText)
      if (hash) info.equationNumberText = normalizeEquationNumber(hash[1])
      else if (maths.length === 1 && NUMBER_RE.test(outside)) info.equationNumberText = normalizeEquationNumber(outside)
      if (entry.cell) {
        const table = index.tables[entry.cell.tableIndex]
        const row = table.rows[entry.cell.rowIndex]
        info.tableIndex = entry.cell.tableIndex
        info.rowIndex = entry.cell.rowIndex
        info.columnIndex = entry.cell.columnIndex
        info.equationColumnIndex = entry.cell.columnIndex
        if (!info.equationNumberText) {
          const numberCell = row.cells.find(
            (cell) =>
              cell.columnIndex !== entry.cell?.columnIndex &&
              LOOSE_NUMBER_RE.test(textOfCell(cell).trim()) &&
              textOfCell(cell).trim()
          )
          if (numberCell) {
            info.numberColumnIndex = numberCell.columnIndex
            info.equationNumberText = normalizeEquationNumber(textOfCell(numberCell))
          }
        }
      }
      info.locator = buildLocator(info)
      out.push({ info, el, entry })
    })
  }
  return out
}

function hasMath(p: Element): boolean {
  const stack: Element[] = [p]
  while (stack.length) {
    const node = stack.pop() as Element
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType !== 1) continue
      if (isM(child, 'oMath') || isM(child, 'oMathPara')) return true
      if ((child as Element).localName !== 'r') stack.push(child as Element)
    }
  }
  return false
}

function buildLocator(info: EquationInfo): EquationLocator {
  const locator: EquationLocator = { equationIndex: info.equationIndex }
  if (info.equationNumberText) locator.equationNumberText = info.equationNumberText
  if (info.tableIndex !== undefined) {
    locator.tableIndex = info.tableIndex
    locator.rowIndex = info.rowIndex
    locator.equationColumnIndex = info.equationColumnIndex
  }
  if (info.paraId) locator.paraId = info.paraId
  locator.paragraphIndex = info.paragraphIndex
  if (info.indexInParagraph) locator.indexInParagraph = info.indexInParagraph
  return locator
}

export function listEquations(doc: DocxDocument, options: { includeOmml?: boolean } = {}): EquationInfo[] {
  return collect(doc).map((node) => (options.includeOmml ? { ...node.info, omml: serializeXml(node.el) } : node.info))
}

function resolve(doc: DocxDocument, locator: EquationLocator): EquationNode {
  const all = collect(doc)
  const pick = (candidates: EquationNode[], reason: string): EquationNode => {
    if (candidates.length === 1) return candidates[0]
    if (candidates.length === 0)
      throw new DocxError(`No equation matches the locator (${reason})`, 'equation-not-found', { locator })
    throw new DocxError(`Locator matches ${candidates.length} equations (${reason})`, 'equation-ambiguous', {
      candidates: candidates.map((node) => node.info.locator)
    })
  }
  if (locator.tableIndex !== undefined && locator.rowIndex !== undefined) {
    const column = locator.equationColumnIndex ?? locator.columnIndex
    const matches = all.filter(
      (node) =>
        node.info.tableIndex === locator.tableIndex &&
        node.info.rowIndex === locator.rowIndex &&
        (column === undefined || node.info.equationColumnIndex === column)
    )
    return pick(matches, 'table coordinates')
  }
  if (locator.equationNumberText) {
    const wanted = normalizeEquationNumber(locator.equationNumberText)
    return pick(
      all.filter((node) => node.info.equationNumberText === wanted),
      'equation number'
    )
  }
  if (locator.paraId || locator.paragraphIndex !== undefined) {
    const matches = all.filter(
      (node) =>
        (locator.paraId
          ? node.info.paraId?.toUpperCase() === locator.paraId.toUpperCase()
          : node.info.paragraphIndex === locator.paragraphIndex) &&
        node.info.indexInParagraph === (locator.indexInParagraph ?? 0)
    )
    return pick(matches, 'paragraph')
  }
  if (locator.equationIndex !== undefined)
    return pick(
      all.filter((node) => node.info.equationIndex === locator.equationIndex),
      'equationIndex'
    )
  throw new DocxError(
    'Equation locator needs equationNumberText, table coordinates, paraId/paragraphIndex or equationIndex',
    'invalid-locator'
  )
}

export interface EquationSource {
  omml?: string
  mathml?: string
}

function sourceToMath(doc: DocxDocument, dom: Element['ownerDocument'], source: EquationSource): Element {
  let omml = source.omml
  if (!omml && source.mathml) omml = mathmlToOmml(source.mathml)
  if (!omml) throw new DocxError('omml or mathml is required', 'invalid-argument')
  const nodes = parseFragment(dom, omml.replace(/^\s*<\?xml[^>]*>\s*/, ''))
  const math = nodes.find((node) => isM(node, 'oMath') || isM(node, 'oMathPara'))
  if (!math) throw new DocxError('Input does not contain m:oMath or m:oMathPara', 'invalid-math')
  void doc
  return math
}

export function replaceEquation(
  doc: DocxDocument,
  locator: EquationLocator,
  source: EquationSource
): {
  op: 'replaceEquation'
  equation: EquationInfo
  linearText: string
  mathObjectVerified: boolean
  numberPreserved: boolean
} {
  const node = resolve(doc, locator)
  const dom = node.el.ownerDocument
  ensureRootNamespace(dom, 'm', NS.m)
  let math = sourceToMath(doc, dom, source)
  // keep the original kind: display stays oMathPara, inline stays oMath
  if (node.el.localName === 'oMathPara' && math.localName === 'oMath') {
    const para = node.el.cloneNode(false) as Element
    const props = childM(node.el, 'oMathParaPr')
    if (props) para.appendChild(props.cloneNode(true))
    para.appendChild(math)
    math = para
  } else if (node.el.localName === 'oMath' && math.localName === 'oMathPara') {
    const inner = elementChildren(math).filter((child) => isM(child, 'oMath'))
    if (inner.length !== 1) throw new DocxError('Cannot place a multi-line display equation inline', 'invalid-math')
    math = inner[0]
  }
  // Word's in-equation number "#(n)": keep it when the new math lacks it
  const oldNumber = node.info.equationNumberText
  node.el.parentNode?.replaceChild(math, node.el)
  doc.pkg.markDirty(node.entry.part)
  const after = collect(doc).find((item) => item.el === math)
  const linearText = ommlToLinear(math)
  return {
    op: 'replaceEquation',
    equation: after?.info ?? node.info,
    linearText,
    mathObjectVerified: !!after,
    numberPreserved: !oldNumber || after?.info.equationNumberText === oldNumber
  }
}

export interface InsertEquationOptions extends EquationSource {
  /** Insert as a new display paragraph after this paragraph... */
  after?: ParagraphRef
  /** ...or inline into this paragraph at `offset` (default end). */
  paragraph?: ParagraphRef
  offset?: number
  /** Equation number shown right-aligned, e.g. "(3)" (display only). */
  numberText?: string
}

export function insertEquation(
  doc: DocxDocument,
  options: InsertEquationOptions
): { op: 'insertEquation'; paraId: string; equation: EquationInfo | null } {
  if (options.paragraph !== undefined) {
    const entry = doc.resolveParagraph(options.paragraph)
    const dom = entry.el.ownerDocument
    ensureRootNamespace(dom, 'm', NS.m)
    let math = sourceToMath(doc, dom, options)
    if (math.localName === 'oMathPara') {
      const inner = elementChildren(math).filter((child) => isM(child, 'oMath'))
      if (inner.length !== 1) throw new DocxError('Cannot insert a multi-line display equation inline', 'invalid-math')
      math = inner[0]
    }
    const base = computeLayout(entry.el, entry.fieldsIn)
    const offset = options.offset ?? base.text.length
    const layout = isolateOffsets(entry.el, entry.fieldsIn, [offset])
    const position = boundaryPosition(layout, offset, 'left')
    position.parent.insertBefore(math, position.before)
    const paraId = doc.ensureParaId(entry)
    doc.pkg.markDirty(entry.part)
    return { op: 'insertEquation', paraId, equation: collect(doc).find((node) => node.el === math)?.info ?? null }
  }
  const anchor = options.after !== undefined ? doc.resolveParagraph(options.after) : undefined
  const dom = anchor ? anchor.el.ownerDocument : doc.mainDom
  ensureRootNamespace(dom, 'm', NS.m)
  let math = sourceToMath(doc, dom, options)
  const p = createW(dom, 'p')
  const paraId = doc.newParaId()
  p.setAttributeNS(NS.w14, 'w14:paraId', paraId)
  if (options.numberText) {
    if (math.localName === 'oMathPara') {
      const inner = elementChildren(math).filter((child) => isM(child, 'oMath'))
      if (inner.length !== 1) throw new DocxError('Numbered equations must be a single line', 'invalid-math')
      math = inner[0]
    }
    const width = textWidthTwips(doc, anchor)
    p.appendChild(
      createW(dom, 'pPr', undefined, [
        createW(dom, 'tabs', undefined, [
          createW(dom, 'tab', { val: 'center', pos: Math.round(width / 2) }),
          createW(dom, 'tab', { val: 'right', pos: width })
        ])
      ])
    )
    p.appendChild(createRun(dom, null, [createW(dom, 'tab')]))
    p.appendChild(math)
    p.appendChild(createRun(dom, null, [createW(dom, 'tab'), ...buildRunContent(dom, options.numberText)]))
  } else {
    if (math.localName === 'oMath') {
      const para = docOf(p).createElementNS(NS.m, 'm:oMathPara')
      para.appendChild(math)
      math = para
    }
    p.appendChild(math)
  }
  if (anchor) insertAfter(p, anchor.el)
  else {
    const body = doc.body
    const sectPr = elementChildren(body).find((el) => el.localName === 'sectPr')
    body.insertBefore(p, sectPr ?? null)
  }
  doc.touch(anchor ? anchor.part : doc.mainPart)
  return { op: 'insertEquation', paraId, equation: collect(doc).find((node) => node.el === math)?.info ?? null }
}
