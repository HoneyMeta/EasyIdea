/**
 * DataHub 画布图元操作模型：在 mxfile XML 上执行 add_shape / add_edge / update_cell /
 * clear / inspect / audit，供 datahub_canvas_* domain 工具驱动应用内嵌 draw.io 画布。
 * 形状/连线样式映射移植自 drawio-scientific-illustrator（MIT, third_party/ 下有完整副本）；
 * 未知形状拒绝、同画布串行化与 canvasAudit 的检查项参考其后继项目
 * icebird1998/scientific-illustrator v1.5.4（MIT）的 live-server 设计，按 EasyIdea 的纯 XML 画布重写。
 */
import { decompressDrawioDiagramText, EMPTY_DRAWIO_XML, ensureMxFile } from './drawio/drawioUtils'

// ===== 同一画布的串行化 =====
// OpenCode 可能并行发起多个工具调用；datahub_canvas_draw 是"读一次 XML → 逐步写回"，
// 两个并发调用会互相覆盖对方的图元。按画布 key 串成队列，后到的调用读到的是前一个写完的结果。
const canvasLockTails = new Map<string, Promise<void>>()

export function withCanvasLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = canvasLockTails.get(key) ?? Promise.resolve()
  const run = previous.then(task)
  const tail = run.then(
    () => undefined,
    () => undefined
  )
  canvasLockTails.set(key, tail)
  void tail.then(() => {
    if (canvasLockTails.get(key) === tail) canvasLockTails.delete(key)
  })
  return run
}

export interface CanvasShapeArgs {
  id: string
  label?: string
  shape?: string
  x: number
  y: number
  width: number
  height: number
  style?: string
  fill_color?: string
  stroke_color?: string
  font_color?: string
  font_size?: number
  stroke_width?: number
}

export interface CanvasEdgeArgs {
  id: string
  source: string
  target: string
  label?: string
  style?: string
  color?: string
  width?: number
  dashed?: boolean
  curved?: boolean
  start_arrow?: string
  end_arrow?: string
  exit_x?: number
  exit_y?: number
  entry_x?: number
  entry_y?: number
  waypoints?: Array<{ x: number; y: number }>
}

export interface CanvasUpdateArgs {
  id: string
  label?: string
  style?: string
  x?: number
  y?: number
  width?: number
  height?: number
}

export interface CanvasImageArgs {
  id: string
  label?: string
  x: number
  y: number
  width: number
  height: number
  /** 已解析的图片源（SVG 包装的 data URI 或可渲染文件 URL），见 resolveDrawioImageSource */
  imageSource: string
}

export interface CanvasCellSummary {
  id: string
  type: 'vertex' | 'edge' | 'cell'
  label: string
  source?: string
  target?: string
  geometry: { x: number; y: number; width: number; height: number } | null
  style: string
}

function ensureStyle(style = ''): string {
  return style && !style.endsWith(';') ? `${style};` : style
}

function setStyle(style: string, key: string, value: unknown): string {
  if (value === undefined || value === null || value === '') return style
  const entries = ensureStyle(style).split(';').filter(Boolean)
  const filtered = entries.filter((entry) => entry.split('=', 1)[0] !== key)
  filtered.push(`${key}=${value}`)
  return `${filtered.join(';')};`
}

const CANVAS_SHAPE_COMMON_STYLE = 'whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;fontColor=#1f2937;'

const CANVAS_SHAPE_STYLES: Record<string, string> = {
  rectangle: `rounded=0;${CANVAS_SHAPE_COMMON_STYLE}`,
  rounded: `rounded=1;${CANVAS_SHAPE_COMMON_STYLE}`,
  ellipse: `ellipse;${CANVAS_SHAPE_COMMON_STYLE}`,
  diamond: `rhombus;${CANVAS_SHAPE_COMMON_STYLE}`,
  cylinder: `shape=cylinder3;boundedLbl=1;backgroundOutline=1;${CANVAS_SHAPE_COMMON_STYLE}`,
  hexagon: `shape=hexagon;perimeter=hexagonPerimeter2;fixedSize=1;${CANVAS_SHAPE_COMMON_STYLE}`,
  triangle: `triangle;${CANVAS_SHAPE_COMMON_STYLE}`,
  parallelogram: `shape=parallelogram;perimeter=parallelogramPerimeter;${CANVAS_SHAPE_COMMON_STYLE}`,
  trapezoid: `shape=trapezoid;perimeter=trapezoidPerimeter;${CANVAS_SHAPE_COMMON_STYLE}`,
  document: `shape=document;boundedLbl=1;${CANVAS_SHAPE_COMMON_STYLE}`,
  note: `shape=note;size=15;${CANVAS_SHAPE_COMMON_STYLE}`,
  cloud: `ellipse;shape=cloud;${CANVAS_SHAPE_COMMON_STYLE}`,
  text: 'text;strokeColor=none;fillColor=none;align=center;verticalAlign=middle;whiteSpace=wrap;html=1;fontColor=#1f2937;',
  swimlane: 'swimlane;startSize=30;rounded=0;html=1;whiteSpace=wrap;fillColor=#f5f5f5;strokeColor=#666666;'
}

/** datahub_canvas_draw 的 shape 操作接受的形状名（未知名称会被拒绝，而不是静默画成圆角矩形）。 */
export const CANVAS_SHAPE_NAMES: readonly string[] = Object.keys(CANVAS_SHAPE_STYLES)

export function buildCanvasShapeStyle(args: CanvasShapeArgs): string {
  const shapeName = String(args.shape ?? '').trim() || 'rounded'
  if (!args.style && !Object.prototype.hasOwnProperty.call(CANVAS_SHAPE_STYLES, shapeName)) {
    throw new Error(
      `Unknown shape "${shapeName}" for cell ${args.id || '(no id)'}; supported shapes: ${CANVAS_SHAPE_NAMES.join(', ')}. ` +
        'Use one of these names, or pass a full draw.io style string in "style".'
    )
  }

  let style = args.style || CANVAS_SHAPE_STYLES[shapeName]
  style = setStyle(style, 'fillColor', args.fill_color)
  style = setStyle(style, 'strokeColor', args.stroke_color)
  style = setStyle(style, 'fontColor', args.font_color)
  style = setStyle(style, 'fontSize', args.font_size)
  style = setStyle(style, 'strokeWidth', args.stroke_width)
  return ensureStyle(style)
}

export function buildCanvasEdgeStyle(args: CanvasEdgeArgs): string {
  let style =
    args.style ||
    'edgeStyle=orthogonalEdgeStyle;rounded=1;orthogonalLoop=1;jettySize=auto;html=1;endArrow=block;endFill=1;'
  style = setStyle(style, 'strokeColor', args.color)
  style = setStyle(style, 'strokeWidth', args.width)
  if (args.dashed !== undefined) style = setStyle(style, 'dashed', args.dashed ? 1 : 0)
  if (args.curved !== undefined) style = setStyle(style, 'curved', args.curved ? 1 : 0)
  style = setStyle(style, 'startArrow', args.start_arrow)
  style = setStyle(style, 'endArrow', args.end_arrow)
  style = setStyle(style, 'exitX', args.exit_x)
  style = setStyle(style, 'exitY', args.exit_y)
  style = setStyle(style, 'entryX', args.entry_x)
  style = setStyle(style, 'entryY', args.entry_y)
  return ensureStyle(style)
}

interface ParsedCanvas {
  doc: Document
  root: Element
}

function parseCanvasXml(xml: string): ParsedCanvas {
  const normalized = ensureMxFile((xml || '').trim() || EMPTY_DRAWIO_XML)
  const doc = new DOMParser().parseFromString(normalized, 'text/xml')
  if (doc.querySelector('parsererror')) {
    throw new Error('画布 XML 解析失败，请先检查 diagram.drawio 内容是否有效')
  }

  const diagram = doc.querySelector('mxfile > diagram')
  if (!diagram) {
    throw new Error('画布 XML 缺少 diagram 节点')
  }

  let model = diagram.querySelector('mxGraphModel')
  if (!model) {
    // 旧图表的 diagram 内容可能是压缩存储（base64 + deflate）：这里透明解压后继续，
    // 工具写回时始终序列化为未压缩 XML，旧图表被 AI 操作一次后即永久规范化。
    const decompressed = decompressDrawioDiagramText(diagram.textContent || '')
    const innerDoc = decompressed ? new DOMParser().parseFromString(decompressed, 'text/xml') : null
    const innerModel =
      innerDoc && !innerDoc.querySelector('parsererror') ? innerDoc.querySelector('mxGraphModel') : null
    if (!innerModel) {
      throw new Error('diagram 内容不是有效的 mxGraphModel（压缩内容解压失败），无法进行图元级编辑')
    }
    diagram.textContent = ''
    model = doc.importNode(innerModel, true) as Element
    diagram.appendChild(model)
  }

  let root = model.querySelector('root')
  if (!root) {
    root = doc.createElement('root')
    model.appendChild(root)
  }

  // 保证 0/1 两个基础 cell 存在（1 是默认父层）。
  for (const baseId of ['0', '1']) {
    if (!findCellById(root, baseId)) {
      const base = doc.createElement('mxCell')
      base.setAttribute('id', baseId)
      if (baseId === '1') base.setAttribute('parent', '0')
      root.insertBefore(base, root.firstChild ? (baseId === '0' ? root.firstChild : root.firstChild.nextSibling) : null)
    }
  }

  return { doc, root }
}

function serializeCanvas(parsed: ParsedCanvas): string {
  return new XMLSerializer().serializeToString(parsed.doc.documentElement)
}

function findCellById(root: Element, id: string): Element | null {
  for (const cell of Array.from(root.children)) {
    if (cell.tagName === 'mxCell' && cell.getAttribute('id') === id) return cell
  }
  return null
}

function listContentCells(root: Element): Element[] {
  return Array.from(root.children).filter(
    (cell) => cell.tagName === 'mxCell' && cell.getAttribute('id') !== '0' && cell.getAttribute('id') !== '1'
  )
}

/** 摘要里把内嵌图片数据截断：一个 data URI 可达几十万字符，会撑爆模型上下文 */
function summarizeStyle(style: string): string {
  return style.replace(/image=data:[^;]+/g, 'image=<embedded-image-data>')
}

function summarizeCell(cell: Element): CanvasCellSummary {
  const geometry = cell.querySelector(':scope > mxGeometry')
  return {
    id: cell.getAttribute('id') || '',
    type: cell.getAttribute('vertex') === '1' ? 'vertex' : cell.getAttribute('edge') === '1' ? 'edge' : 'cell',
    label: cell.getAttribute('value') || '',
    source: cell.getAttribute('source') || undefined,
    target: cell.getAttribute('target') || undefined,
    geometry: geometry
      ? {
          x: Number(geometry.getAttribute('x') || 0),
          y: Number(geometry.getAttribute('y') || 0),
          width: Number(geometry.getAttribute('width') || 0),
          height: Number(geometry.getAttribute('height') || 0)
        }
      : null,
    style: summarizeStyle(cell.getAttribute('style') || '')
  }
}

export function canvasAddShape(xml: string, args: CanvasShapeArgs): { xml: string; cell: CanvasCellSummary } {
  if (!args.id?.trim()) throw new Error('add_shape 需要稳定的 id')
  if (!(args.width > 0) || !(args.height > 0)) throw new Error(`形状 ${args.id} 的 width/height 必须为正数`)
  const parsed = parseCanvasXml(xml)
  if (findCellById(parsed.root, args.id)) {
    throw new Error(`Cell id already exists: ${args.id}`)
  }

  const cell = parsed.doc.createElement('mxCell')
  cell.setAttribute('id', args.id)
  cell.setAttribute('value', args.label || '')
  cell.setAttribute('style', buildCanvasShapeStyle(args))
  cell.setAttribute('vertex', '1')
  cell.setAttribute('parent', '1')

  const geometry = parsed.doc.createElement('mxGeometry')
  geometry.setAttribute('x', String(Number(args.x)))
  geometry.setAttribute('y', String(Number(args.y)))
  geometry.setAttribute('width', String(Number(args.width)))
  geometry.setAttribute('height', String(Number(args.height)))
  geometry.setAttribute('as', 'geometry')
  cell.appendChild(geometry)
  parsed.root.appendChild(cell)

  return { xml: serializeCanvas(parsed), cell: summarizeCell(cell) }
}

export function canvasAddEdge(xml: string, args: CanvasEdgeArgs): { xml: string; cell: CanvasCellSummary } {
  if (!args.id?.trim()) throw new Error('add_edge 需要稳定的 id')
  const parsed = parseCanvasXml(xml)
  if (findCellById(parsed.root, args.id)) {
    throw new Error(`Cell id already exists: ${args.id}`)
  }
  const missingEndpoint = [args.source, args.target].find((endpoint) => !findCellById(parsed.root, endpoint))
  if (missingEndpoint) {
    throw new Error(`Missing edge endpoint: ${missingEndpoint}`)
  }

  const cell = parsed.doc.createElement('mxCell')
  cell.setAttribute('id', args.id)
  cell.setAttribute('value', args.label || '')
  cell.setAttribute('style', buildCanvasEdgeStyle(args))
  cell.setAttribute('edge', '1')
  cell.setAttribute('parent', '1')
  cell.setAttribute('source', args.source)
  cell.setAttribute('target', args.target)

  const geometry = parsed.doc.createElement('mxGeometry')
  geometry.setAttribute('relative', '1')
  geometry.setAttribute('as', 'geometry')
  if (args.waypoints?.length) {
    const pointsArray = parsed.doc.createElement('Array')
    pointsArray.setAttribute('as', 'points')
    for (const point of args.waypoints) {
      const mxPoint = parsed.doc.createElement('mxPoint')
      mxPoint.setAttribute('x', String(Number(point.x)))
      mxPoint.setAttribute('y', String(Number(point.y)))
      pointsArray.appendChild(mxPoint)
    }
    geometry.appendChild(pointsArray)
  }
  cell.appendChild(geometry)
  parsed.root.appendChild(cell)

  return { xml: serializeCanvas(parsed), cell: summarizeCell(cell) }
}

/** 插入从参考图裁剪的位图图元（不可矢量化的插画/照片等），可整体移动缩放删除。 */
export function canvasAddImage(xml: string, args: CanvasImageArgs): { xml: string; cell: CanvasCellSummary } {
  if (!args.id?.trim()) throw new Error('add_image 需要稳定的 id')
  if (!(args.width > 0) || !(args.height > 0)) throw new Error(`图片图元 ${args.id} 的 width/height 必须为正数`)
  if (!args.imageSource?.trim()) throw new Error(`图片图元 ${args.id} 缺少 imageSource`)
  const parsed = parseCanvasXml(xml)
  if (findCellById(parsed.root, args.id)) {
    throw new Error(`Cell id already exists: ${args.id}`)
  }

  const cell = parsed.doc.createElement('mxCell')
  cell.setAttribute('id', args.id)
  cell.setAttribute('value', args.label || '')
  // imageAspect=1：保持图片自身宽高比（=0 会强制拉伸填满格子导致变形）
  cell.setAttribute(
    'style',
    `shape=image;imageAspect=1;verticalLabelPosition=bottom;verticalAlign=top;image=${args.imageSource};`
  )
  cell.setAttribute('vertex', '1')
  cell.setAttribute('parent', '1')

  const geometry = parsed.doc.createElement('mxGeometry')
  geometry.setAttribute('x', String(Number(args.x)))
  geometry.setAttribute('y', String(Number(args.y)))
  geometry.setAttribute('width', String(Number(args.width)))
  geometry.setAttribute('height', String(Number(args.height)))
  geometry.setAttribute('as', 'geometry')
  cell.appendChild(geometry)
  parsed.root.appendChild(cell)

  return { xml: serializeCanvas(parsed), cell: summarizeCell(cell) }
}

export function canvasUpdateCell(xml: string, args: CanvasUpdateArgs): { xml: string; cell: CanvasCellSummary } {
  const parsed = parseCanvasXml(xml)
  const cell = findCellById(parsed.root, args.id)
  if (!cell) {
    throw new Error(`Cell not found: ${args.id}`)
  }

  if (args.label !== undefined) cell.setAttribute('value', args.label)
  if (args.style !== undefined) cell.setAttribute('style', ensureStyle(args.style))
  if (args.x !== undefined || args.y !== undefined || args.width !== undefined || args.height !== undefined) {
    let geometry = cell.querySelector(':scope > mxGeometry')
    if (!geometry) {
      geometry = parsed.doc.createElement('mxGeometry')
      geometry.setAttribute('as', 'geometry')
      cell.appendChild(geometry)
    }
    if (args.x !== undefined) geometry.setAttribute('x', String(Number(args.x)))
    if (args.y !== undefined) geometry.setAttribute('y', String(Number(args.y)))
    if (args.width !== undefined) geometry.setAttribute('width', String(Number(args.width)))
    if (args.height !== undefined) geometry.setAttribute('height', String(Number(args.height)))
  }

  return { xml: serializeCanvas(parsed), cell: summarizeCell(cell) }
}

/** 顶层图元元素（mxCell，或带自定义属性时的 object/UserObject 包装）。 */
function findTopLevelCellElement(root: Element, id: string): Element | null {
  for (const child of Array.from(root.children)) {
    if (child.getAttribute('id') === id && ['mxCell', 'object', 'UserObject'].includes(child.tagName)) return child
  }
  return null
}

function innerCell(element: Element): Element {
  return element.tagName === 'mxCell' ? element : element.querySelector(':scope > mxCell') || element
}

export type CanvasZOrderAction = 'front' | 'back' | 'forward' | 'backward'

/** 调整图元叠放次序（draw.io 按 root 子元素顺序绘制，越靠后越在上层）。 */
export function canvasZOrder(xml: string, args: { id: string; action: CanvasZOrderAction }): { xml: string } {
  const parsed = parseCanvasXml(xml)
  const element = findTopLevelCellElement(parsed.root, args.id)
  if (!element) throw new Error(`Cell not found: ${args.id}`)
  const content = Array.from(parsed.root.children).filter((child) => {
    const id = child.getAttribute('id')
    return id !== '0' && id !== '1'
  })
  const index = content.indexOf(element)
  if (args.action === 'front') {
    parsed.root.appendChild(element)
  } else if (args.action === 'back') {
    const first = content[0]
    if (first && first !== element) parsed.root.insertBefore(element, first)
  } else if (args.action === 'forward') {
    const next = content[index + 1]
    if (next) parsed.root.insertBefore(element, next.nextSibling)
  } else if (args.action === 'backward') {
    const previous = content[index - 1]
    if (previous) parsed.root.insertBefore(element, previous)
  } else {
    throw new Error(`Unsupported z_order action: ${String(args.action)}; use front/back/forward/backward`)
  }
  return { xml: serializeCanvas(parsed) }
}

interface LayoutTarget {
  id: string
  geometry: Element
  x: number
  y: number
  width: number
  height: number
}

function collectLayoutTargets(parsed: ParsedCanvas, ids: unknown, minCount: number, operation: string): LayoutTarget[] {
  const list = Array.isArray(ids) ? ids.map((id) => String(id)) : []
  if (list.length < minCount) throw new Error(`${operation} 需要至少 ${minCount} 个图元 id（ids 数组）`)
  const targets: LayoutTarget[] = []
  let parentId: string | null = null
  for (const id of list) {
    const element = findTopLevelCellElement(parsed.root, id)
    if (!element) throw new Error(`Cell not found: ${id}`)
    const cell = innerCell(element)
    if (cell.getAttribute('vertex') !== '1') throw new Error(`${operation} 只能作用于形状/文本/图片图元，${id} 不是`)
    const parent = cell.getAttribute('parent') || '1'
    if (parentId !== null && parent !== parentId)
      throw new Error(`${operation} 的图元必须在同一个父容器内（${id} 不同）`)
    parentId = parent
    const geometry = cell.querySelector(':scope > mxGeometry')
    if (!geometry) throw new Error(`${id} 没有几何信息`)
    targets.push({
      id,
      geometry,
      x: Number(geometry.getAttribute('x') || 0),
      y: Number(geometry.getAttribute('y') || 0),
      width: Number(geometry.getAttribute('width') || 0),
      height: Number(geometry.getAttribute('height') || 0)
    })
  }
  return targets
}

function roundCoord(value: number): string {
  return String(Math.round(value * 100) / 100)
}

export type CanvasAlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'

/** 精确对齐（以所选图元的外接框为基准），代替目测微调。 */
export function canvasAlign(xml: string, args: { ids: string[]; align: CanvasAlignMode }): { xml: string } {
  const parsed = parseCanvasXml(xml)
  const targets = collectLayoutTargets(parsed, args.ids, 2, 'align')
  const left = Math.min(...targets.map((t) => t.x))
  const right = Math.max(...targets.map((t) => t.x + t.width))
  const top = Math.min(...targets.map((t) => t.y))
  const bottom = Math.max(...targets.map((t) => t.y + t.height))
  for (const target of targets) {
    if (args.align === 'left') target.geometry.setAttribute('x', roundCoord(left))
    else if (args.align === 'right') target.geometry.setAttribute('x', roundCoord(right - target.width))
    else if (args.align === 'center')
      target.geometry.setAttribute('x', roundCoord((left + right) / 2 - target.width / 2))
    else if (args.align === 'top') target.geometry.setAttribute('y', roundCoord(top))
    else if (args.align === 'bottom') target.geometry.setAttribute('y', roundCoord(bottom - target.height))
    else if (args.align === 'middle')
      target.geometry.setAttribute('y', roundCoord((top + bottom) / 2 - target.height / 2))
    else throw new Error(`Unsupported align: ${String(args.align)}; use left/center/right/top/middle/bottom`)
  }
  return { xml: serializeCanvas(parsed) }
}

/** 等间距分布（保持首尾两个图元不动，中间图元的间隙相等）。 */
export function canvasDistribute(
  xml: string,
  args: { ids: string[]; axis: 'horizontal' | 'vertical' }
): { xml: string } {
  const parsed = parseCanvasXml(xml)
  const targets = collectLayoutTargets(parsed, args.ids, 3, 'distribute')
  const horizontal = args.axis !== 'vertical'
  if (args.axis !== 'horizontal' && args.axis !== 'vertical') {
    throw new Error(`Unsupported distribute axis: ${String(args.axis)}; use horizontal/vertical`)
  }
  const sorted = [...targets].sort((a, b) => (horizontal ? a.x - b.x : a.y - b.y))
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  const span = horizontal ? last.x + last.width - first.x : last.y + last.height - first.y
  const totalSize = sorted.reduce((sum, t) => sum + (horizontal ? t.width : t.height), 0)
  const gap = (span - totalSize) / (sorted.length - 1)
  let cursor = horizontal ? first.x : first.y
  for (const target of sorted) {
    target.geometry.setAttribute(horizontal ? 'x' : 'y', roundCoord(cursor))
    cursor += (horizontal ? target.width : target.height) + gap
  }
  return { xml: serializeCanvas(parsed) }
}

export function canvasClear(xml: string): { xml: string; removed: number } {
  const parsed = parseCanvasXml(xml)
  const cells = listContentCells(parsed.root)
  for (const cell of cells) {
    cell.remove()
  }
  return { xml: serializeCanvas(parsed), removed: cells.length }
}

export function canvasInspect(
  xml: string,
  maxCells = 500
): { cells: CanvasCellSummary[]; total: number; truncated: boolean } {
  const parsed = parseCanvasXml(xml)
  const cells = listContentCells(parsed.root)
  return {
    cells: cells.slice(0, maxCells).map(summarizeCell),
    total: cells.length,
    truncated: cells.length > maxCells
  }
}

// ===== 画布审计（datahub_canvas_audit）=====
// 只读检查：越界、文字溢出（估算）、箭头头部扎进无关图形、连接线穿过无关图形。
// 纯 XML 画布拿不到 draw.io 实际路由结果：直线/显式正交折线视为精确（hard），
// 正交连线无拐点时按 Z 形近似路由，只报 warning，需用 snapshot 视觉复核。

export type CanvasAuditCategory = 'off_page' | 'text_overflow' | 'arrowhead_intrusion' | 'connector_crossing'

export interface CanvasAuditFinding {
  category: CanvasAuditCategory
  severity: 'hard' | 'warning'
  objects: string[]
  evidence: string
  correction: string
}

export interface CanvasAuditOptions {
  /** 计划的画布边界（画布单位）；不传时退回 mxGraphModel 的 pageWidth/pageHeight（仅 warning） */
  pageBounds?: { x?: number; y?: number; width: number; height: number }
  maxFindings?: number
}

export interface CanvasAuditResult {
  passed: boolean
  hardCount: number
  warningCount: number
  findings: CanvasAuditFinding[]
  truncated: boolean
  checked: {
    vertices: number
    edges: number
    textLabelsEstimated: number
    pageBounds: { x: number; y: number; width: number; height: number; source: 'args' | 'model' } | null
  }
  notes: string[]
}

interface AuditRect {
  x: number
  y: number
  width: number
  height: number
}

interface AuditPoint {
  x: number
  y: number
}

interface AuditCell {
  id: string
  label: string
  styleMap: Map<string, string>
  isVertex: boolean
  isEdge: boolean
  parent: string
  source?: string
  target?: string
  geometry: Element | null
}

const CJK_CHAR_PATTERN = /[⺀-鿿가-힯豈-﫿＀-￯　-〿]/

function parseStyleMap(style: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const entry of style.split(';')) {
    const trimmed = entry.trim()
    if (!trimmed) continue
    const eq = trimmed.indexOf('=')
    if (eq === -1) {
      map.set(trimmed, '')
    } else {
      map.set(trimmed.slice(0, eq), trimmed.slice(eq + 1))
    }
  }
  return map
}

function collectAuditCells(root: Element): AuditCell[] {
  const cells: AuditCell[] = []
  for (const child of Array.from(root.children)) {
    let cellEl: Element | null = null
    let id = ''
    let label = ''
    if (child.tagName === 'mxCell') {
      cellEl = child
      id = child.getAttribute('id') || ''
      label = child.getAttribute('value') || ''
    } else if (child.tagName === 'object' || child.tagName === 'UserObject') {
      // draw.io 带自定义属性的图元：id/label 在包装元素上，样式与几何在内层 mxCell
      cellEl = child.querySelector(':scope > mxCell')
      id = child.getAttribute('id') || ''
      label = child.getAttribute('label') || ''
    }
    if (!cellEl || !id || id === '0' || id === '1') continue
    cells.push({
      id,
      label,
      styleMap: parseStyleMap(cellEl.getAttribute('style') || ''),
      isVertex: cellEl.getAttribute('vertex') === '1',
      isEdge: cellEl.getAttribute('edge') === '1',
      parent: cellEl.getAttribute('parent') || '1',
      source: cellEl.getAttribute('source') || undefined,
      target: cellEl.getAttribute('target') || undefined,
      geometry: cellEl.querySelector(':scope > mxGeometry')
    })
  }
  return cells
}

function numAttr(element: Element | null | undefined, name: string, fallback = 0): number {
  const raw = element?.getAttribute(name)
  const value = raw === null || raw === undefined || raw === '' ? Number.NaN : Number(raw)
  return Number.isFinite(value) ? value : fallback
}

function styleNum(cell: AuditCell, key: string, fallback: number): number {
  const raw = cell.styleMap.get(key)
  const value = raw === undefined || raw === '' ? Number.NaN : Number(raw)
  return Number.isFinite(value) ? value : fallback
}

function rectContainsPoint(rect: AuditRect, point: AuditPoint, inset = 0): boolean {
  return (
    point.x > rect.x + inset &&
    point.x < rect.x + rect.width - inset &&
    point.y > rect.y + inset &&
    point.y < rect.y + rect.height - inset
  )
}

function rectContainsRect(outer: AuditRect, inner: AuditRect): boolean {
  return (
    inner.x >= outer.x - 0.5 &&
    inner.y >= outer.y - 0.5 &&
    inner.x + inner.width <= outer.x + outer.width + 0.5 &&
    inner.y + inner.height <= outer.y + outer.height + 0.5
  )
}

function shrinkRect(rect: AuditRect, inset: number): AuditRect | null {
  const width = rect.width - inset * 2
  const height = rect.height - inset * 2
  if (width <= 0 || height <= 0) return null
  return { x: rect.x + inset, y: rect.y + inset, width, height }
}

function rectCenter(rect: AuditRect): AuditPoint {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
}

/** 从矩形中心朝 toward 方向的射线与矩形边界的交点（近似 draw.io 的 perimeter 投影）。 */
function rectBoundaryToward(rect: AuditRect, toward: AuditPoint): AuditPoint {
  const center = rectCenter(rect)
  const dx = toward.x - center.x
  const dy = toward.y - center.y
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return center
  const tx = Math.abs(dx) > 1e-6 ? rect.width / 2 / Math.abs(dx) : Number.POSITIVE_INFINITY
  const ty = Math.abs(dy) > 1e-6 ? rect.height / 2 / Math.abs(dy) : Number.POSITIVE_INFINITY
  const t = Math.min(tx, ty)
  return { x: center.x + dx * t, y: center.y + dy * t }
}

/** Liang–Barsky：线段是否进入矩形内部。 */
function segmentIntersectsRect(a: AuditPoint, b: AuditPoint, rect: AuditRect): boolean {
  let t0 = 0
  let t1 = 1
  const dx = b.x - a.x
  const dy = b.y - a.y
  const checks: Array<[number, number]> = [
    [-dx, a.x - rect.x],
    [dx, rect.x + rect.width - a.x],
    [-dy, a.y - rect.y],
    [dy, rect.y + rect.height - a.y]
  ]
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false
      continue
    }
    const r = q / p
    if (p < 0) {
      if (r > t1) return false
      if (r > t0) t0 = r
    } else {
      if (r < t0) return false
      if (r < t1) t1 = r
    }
  }
  return t1 - t0 > 1e-6
}

function decodeLabelEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCharCode(Number(code)))
    .replace(/&amp;/gi, '&')
}

/** 把 draw.io label（可能是 HTML）还原成按行的纯文本。 */
export function canvasLabelToPlainLines(label: string, isHtml: boolean): string[] {
  let text = label || ''
  if (isHtml) {
    // draw.io 的 HTML label 里 <div>/<p> 等块级元素各占一行
    text = text
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/?(div|p|li|h[1-6]|tr)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, '')
    text = decodeLabelEntities(text)
  }
  return text
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 0)
}

function charWidthEm(char: string): number {
  if (CJK_CHAR_PATTERN.test(char)) return 1
  if (char === ' ') return 0.3
  if (/[A-Z0-9]/.test(char)) return 0.64
  if (/[a-z]/.test(char)) return 0.53
  if ((char.codePointAt(0) || 0) < 0x80) return 0.36
  return 0.62
}

/** 估算单行文字宽度（画布单位）。只用于审计提示，不追求像素级精确。 */
export function estimateCanvasTextWidth(text: string, fontSize: number, bold = false): number {
  let em = 0
  for (const char of text) em += charWidthEm(char)
  return em * fontSize * (bold ? 1.06 : 1)
}

/** 换行也拆不开的最长片段宽度：CJK 字之间可任意断行，只有连续的非 CJK 单词不可拆。 */
function longestUnbreakableWidth(line: string, fontSize: number, bold: boolean): number {
  let longest = 0
  for (const token of line.split(/\s+/)) {
    for (const segment of token.split(CJK_CHAR_PATTERN)) {
      longest = Math.max(longest, estimateCanvasTextWidth(segment, fontSize, bold))
    }
    if (CJK_CHAR_PATTERN.test(token)) longest = Math.max(longest, fontSize * (bold ? 1.06 : 1))
  }
  return longest
}

function estimateTextOverflow(
  cell: AuditCell,
  rect: AuditRect
): { requiredWidth: number; requiredHeight: number; availableWidth: number; availableHeight: number } | null {
  const lines = canvasLabelToPlainLines(cell.label, cell.styleMap.get('html') === '1')
  if (lines.length === 0) return null
  const fontSize = styleNum(cell, 'fontSize', 12)
  const bold = (styleNum(cell, 'fontStyle', 0) & 1) === 1
  const spacing = styleNum(cell, 'spacing', 2)
  const availableWidth = Math.max(
    1,
    rect.width - spacing * 2 - styleNum(cell, 'spacingLeft', 0) - styleNum(cell, 'spacingRight', 0)
  )
  let availableHeight = Math.max(
    1,
    rect.height - spacing * 2 - styleNum(cell, 'spacingTop', 0) - styleNum(cell, 'spacingBottom', 0)
  )
  if (cell.styleMap.has('swimlane')) {
    // 泳道只有标题栏是文字区
    availableHeight = Math.max(1, styleNum(cell, 'startSize', 30) - spacing * 2)
  }
  const wrap = cell.styleMap.get('whiteSpace') === 'wrap'
  let lineCount = 0
  let requiredWidth = 0
  for (const line of lines) {
    const width = estimateCanvasTextWidth(line, fontSize, bold)
    if (wrap) {
      lineCount += Math.max(1, Math.ceil(width / (availableWidth * 0.95)))
      requiredWidth = Math.max(requiredWidth, longestUnbreakableWidth(line, fontSize, bold))
    } else {
      lineCount += 1
      requiredWidth = Math.max(requiredWidth, width)
    }
  }
  return { requiredWidth, requiredHeight: lineCount * fontSize * 1.2, availableWidth, availableHeight }
}

function isTextOverflowExempt(cell: AuditCell): boolean {
  const map = cell.styleMap
  if (map.get('shape') === 'image' || map.has('image')) return true
  if (map.has('group') || map.get('shape') === 'line') return true
  const verticalLabelPosition = map.get('verticalLabelPosition')
  const labelPosition = map.get('labelPosition')
  if (verticalLabelPosition && verticalLabelPosition !== 'middle') return true
  if (labelPosition && labelPosition !== 'center') return true
  return false
}

function readEdgePoints(
  cell: AuditCell,
  offset: AuditPoint
): { waypoints: AuditPoint[]; sourcePoint?: AuditPoint; targetPoint?: AuditPoint } {
  const waypoints: AuditPoint[] = []
  let sourcePoint: AuditPoint | undefined
  let targetPoint: AuditPoint | undefined
  if (!cell.geometry) return { waypoints }
  for (const child of Array.from(cell.geometry.children)) {
    if (child.tagName === 'mxPoint') {
      const point = { x: numAttr(child, 'x') + offset.x, y: numAttr(child, 'y') + offset.y }
      if (child.getAttribute('as') === 'sourcePoint') sourcePoint = point
      if (child.getAttribute('as') === 'targetPoint') targetPoint = point
    } else if (child.tagName === 'Array' && child.getAttribute('as') === 'points') {
      for (const point of Array.from(child.children)) {
        if (point.tagName === 'mxPoint') {
          waypoints.push({ x: numAttr(point, 'x') + offset.x, y: numAttr(point, 'y') + offset.y })
        }
      }
    }
  }
  return { waypoints, sourcePoint, targetPoint }
}

function terminalPoint(rect: AuditRect, cell: AuditCell, prefix: 'exit' | 'entry', toward: AuditPoint): AuditPoint {
  const fx = styleNum(cell, `${prefix}X`, Number.NaN)
  const fy = styleNum(cell, `${prefix}Y`, Number.NaN)
  if (Number.isFinite(fx) && Number.isFinite(fy)) {
    return { x: rect.x + fx * rect.width, y: rect.y + fy * rect.height }
  }
  return rectBoundaryToward(rect, toward)
}

function isOrthogonalStyle(cell: AuditCell): boolean {
  return /orthogonal|elbow|entityRelation|isometric/i.test(cell.styleMap.get('edgeStyle') || '')
}

/**
 * 只读审计画布：越界 / 文字溢出（估算）/ 箭头扎进无关图形 / 连接线穿过无关图形。
 * hard 发现必须修正后再交付；warning 需结合 snapshot 视觉复核后决定。
 */
export function canvasAudit(xml: string, options: CanvasAuditOptions = {}): CanvasAuditResult {
  const parsed = parseCanvasXml(xml)
  const cells = collectAuditCells(parsed.root)
  const byId = new Map(cells.map((cell) => [cell.id, cell]))
  const absCache = new Map<string, AuditRect | null>()

  const absRect = (cell: AuditCell, depth = 0): AuditRect | null => {
    if (absCache.has(cell.id)) return absCache.get(cell.id) ?? null
    let rect: AuditRect | null = null
    if (cell.isVertex && cell.geometry && cell.geometry.getAttribute('relative') !== '1') {
      const width = numAttr(cell.geometry, 'width')
      const height = numAttr(cell.geometry, 'height')
      if (width > 0 && height > 0) {
        const offset = absOffset(cell.parent, depth)
        rect = { x: numAttr(cell.geometry, 'x') + offset.x, y: numAttr(cell.geometry, 'y') + offset.y, width, height }
      }
    }
    absCache.set(cell.id, rect)
    return rect
  }

  // 子图元的几何相对父容器
  const absOffset = (parentId: string, depth = 0): AuditPoint => {
    if (!parentId || parentId === '0' || parentId === '1' || depth > 50) return { x: 0, y: 0 }
    const parent = byId.get(parentId)
    if (!parent || !parent.isVertex) return { x: 0, y: 0 }
    const rect = absRect(parent, depth + 1)
    return rect ? { x: rect.x, y: rect.y } : { x: 0, y: 0 }
  }

  const vertices = cells
    .filter((cell) => cell.isVertex && !(byId.get(cell.parent)?.isEdge ?? false))
    .map((cell) => ({ cell, rect: absRect(cell) }))
    .filter((entry): entry is { cell: AuditCell; rect: AuditRect } => entry.rect !== null)
  const edges = cells.filter((cell) => cell.isEdge)
  const findings: CanvasAuditFinding[] = []
  const notes: string[] = []

  // 1) 越界
  let pageBounds: CanvasAuditResult['checked']['pageBounds'] = null
  if (options.pageBounds && Number(options.pageBounds.width) > 0 && Number(options.pageBounds.height) > 0) {
    pageBounds = {
      x: Number(options.pageBounds.x) || 0,
      y: Number(options.pageBounds.y) || 0,
      width: Number(options.pageBounds.width),
      height: Number(options.pageBounds.height),
      source: 'args'
    }
  } else {
    const model = parsed.doc.querySelector('mxGraphModel')
    const pageWidth = numAttr(model, 'pageWidth')
    const pageHeight = numAttr(model, 'pageHeight')
    if (pageWidth > 0 && pageHeight > 0 && model?.getAttribute('page') !== '0') {
      pageBounds = { x: 0, y: 0, width: pageWidth, height: pageHeight, source: 'model' }
    }
  }
  if (pageBounds) {
    const bounds = pageBounds
    for (const { cell, rect } of vertices) {
      if (byId.get(cell.parent)?.isVertex) continue // 子图元随容器一起检查
      const outside =
        rect.x < bounds.x - 1 ||
        rect.y < bounds.y - 1 ||
        rect.x + rect.width > bounds.x + bounds.width + 1 ||
        rect.y + rect.height > bounds.y + bounds.height + 1
      if (!outside) continue
      findings.push({
        category: 'off_page',
        severity: bounds.source === 'args' ? 'hard' : 'warning',
        objects: [cell.id],
        evidence: `bbox (${Math.round(rect.x)}, ${Math.round(rect.y)}, ${Math.round(rect.width)}×${Math.round(rect.height)}) 超出画布边界 (${bounds.x}, ${bounds.y}, ${bounds.width}×${bounds.height})`,
        correction: '用 update 把图元移回边界内或缩小尺寸；若边界本身规划过小，先调整整体布局再统一平移。'
      })
    }
  } else {
    notes.push('未提供 pageWidth/pageHeight，跳过越界检查；传入计划画布尺寸（如参考图映射后的宽高）即可启用。')
  }

  // 2) 文字溢出（估算）
  let textLabelsEstimated = 0
  for (const { cell, rect } of vertices) {
    if (!cell.label.trim() || isTextOverflowExempt(cell)) continue
    const estimate = estimateTextOverflow(cell, rect)
    if (!estimate) continue
    textLabelsEstimated += 1
    const widthRatio = estimate.requiredWidth / estimate.availableWidth
    const heightRatio = estimate.requiredHeight / estimate.availableHeight
    const ratio = Math.max(widthRatio, heightRatio)
    if (ratio <= 1.08) continue
    findings.push({
      category: 'text_overflow',
      severity: ratio > 1.3 ? 'hard' : 'warning',
      objects: [cell.id],
      evidence: `估算文字需要约 ${Math.round(estimate.requiredWidth)}×${Math.round(estimate.requiredHeight)}，可用约 ${Math.round(estimate.availableWidth)}×${Math.round(estimate.availableHeight)}（${widthRatio > heightRatio ? '横向' : '纵向'}超出约 ${Math.round((ratio - 1) * 100)}%）`,
      correction: '加大图元尺寸、精简文字或适度减小字号（保持可读），保持 whiteSpace=wrap；改完用 snapshot 复核。'
    })
  }

  // 3/4) 连接线：箭头头部侵入与穿越
  let approximatedRoutes = 0
  for (const edge of edges) {
    const offset = absOffset(edge.parent)
    const { waypoints, sourcePoint, targetPoint } = readEdgePoints(edge, offset)
    const sourceCell = edge.source ? byId.get(edge.source) : undefined
    const targetCell = edge.target ? byId.get(edge.target) : undefined
    const sourceRect = sourceCell ? absRect(sourceCell) : null
    const targetRect = targetCell ? absRect(targetCell) : null
    const fallbackStart = sourceRect ? rectCenter(sourceRect) : sourcePoint
    const fallbackEnd = targetRect ? rectCenter(targetRect) : targetPoint
    if (!fallbackStart || !fallbackEnd) continue

    const firstToward = waypoints[0] ?? fallbackEnd
    const lastToward = waypoints[waypoints.length - 1] ?? fallbackStart
    let start = sourceRect ? terminalPoint(sourceRect, edge, 'exit', firstToward) : fallbackStart
    let end = targetRect ? terminalPoint(targetRect, edge, 'entry', lastToward) : fallbackEnd

    let route: AuditPoint[] = [start, ...waypoints, end]
    let approximate = false
    if (isOrthogonalStyle(edge)) {
      if (waypoints.length === 0 && Math.abs(start.x - end.x) > 1 && Math.abs(start.y - end.y) > 1) {
        // 无拐点的正交连线：真实路由由 draw.io 计算，这里按 Z 形近似
        const sourceCenter = sourceRect ? rectCenter(sourceRect) : start
        const targetCenter = targetRect ? rectCenter(targetRect) : end
        const horizontalFirst = Math.abs(targetCenter.x - sourceCenter.x) >= Math.abs(targetCenter.y - sourceCenter.y)
        const forwardX = targetCenter.x >= sourceCenter.x
        const forwardY = targetCenter.y >= sourceCenter.y
        if (sourceRect && !edge.styleMap.has('exitX')) {
          start = horizontalFirst
            ? { x: forwardX ? sourceRect.x + sourceRect.width : sourceRect.x, y: sourceCenter.y }
            : { x: sourceCenter.x, y: forwardY ? sourceRect.y + sourceRect.height : sourceRect.y }
        }
        if (targetRect && !edge.styleMap.has('entryX')) {
          end = horizontalFirst
            ? { x: forwardX ? targetRect.x : targetRect.x + targetRect.width, y: targetCenter.y }
            : { x: targetCenter.x, y: forwardY ? targetRect.y : targetRect.y + targetRect.height }
        }
        const mid = horizontalFirst ? (start.x + end.x) / 2 : (start.y + end.y) / 2
        route = horizontalFirst
          ? [start, { x: mid, y: start.y }, { x: mid, y: end.y }, end]
          : [start, { x: start.x, y: mid }, { x: end.x, y: mid }, end]
        approximate = true
      } else if (
        route.some(
          (point, index) =>
            index > 0 && Math.abs(point.x - route[index - 1].x) > 1 && Math.abs(point.y - route[index - 1].y) > 1
        )
      ) {
        approximate = true
      }
    }
    if (approximate) approximatedRoutes += 1

    const isExcluded = (cell: AuditCell, rect: AuditRect): boolean => {
      if (cell.id === edge.source || cell.id === edge.target) return true
      // 包住起点/终点图元的容器（面板、泳道、背景框）不算"无关图形"
      if (sourceRect && rectContainsRect(rect, sourceRect)) return true
      if (targetRect && rectContainsRect(rect, targetRect)) return true
      return false
    }

    // 箭头头部：带箭头的端点落进无关图形内部
    const arrowEnds: Array<{ point: AuditPoint; other: AuditPoint; side: 'end' | 'start' }> = []
    if ((edge.styleMap.get('endArrow') ?? 'classic') !== 'none')
      arrowEnds.push({ point: end, other: start, side: 'end' })
    if ((edge.styleMap.get('startArrow') ?? 'none') !== 'none') {
      arrowEnds.push({ point: start, other: end, side: 'start' })
    }
    for (const { point, other, side } of arrowEnds) {
      for (const { cell, rect } of vertices) {
        if (isExcluded(cell, rect) || !rectContainsPoint(rect, point, 2)) continue
        if (rectContainsPoint(rect, other, 0)) continue // 整条线都在该图形内：它是容器，不算侵入
        findings.push({
          category: 'arrowhead_intrusion',
          severity: 'hard',
          objects: [edge.id, cell.id],
          evidence: `连线 ${edge.id} 的${side === 'end' ? '终点' : '起点'}箭头 (${Math.round(point.x)}, ${Math.round(point.y)}) 落在无关图形 ${cell.id} 内部`,
          correction: '调整 entry/exit 锚点、加 waypoints 绕行，或挪开被侵入的图形，让箭头停在目标图形边界上。'
        })
      }
    }

    // 连接线穿过无关图形（每条连线对每个图形只报一次）
    const crossed = new Set<string>()
    for (let index = 1; index < route.length; index += 1) {
      const a = route[index - 1]
      const b = route[index]
      for (const { cell, rect } of vertices) {
        if (crossed.has(cell.id) || isExcluded(cell, rect)) continue
        const inner = shrinkRect(rect, Math.min(4, rect.width / 4, rect.height / 4))
        if (!inner || !segmentIntersectsRect(a, b, inner)) continue
        crossed.add(cell.id)
        findings.push({
          category: 'connector_crossing',
          severity: approximate ? 'warning' : 'hard',
          objects: [edge.id, cell.id],
          evidence: `连线 ${edge.id}${approximate ? '（近似路由）' : ''} 穿过无关图形 ${cell.id}`,
          correction:
            '用 waypoints 让连线走预留通道、改用朝向目标一侧的 exit/entry 锚点，或调整节点位置；避不开就重新规划布局。'
        })
      }
    }
  }
  if (approximatedRoutes > 0) {
    notes.push(
      `${approximatedRoutes} 条正交连线没有显式拐点或含斜段，按近似路由检查（相关穿越发现仅为 warning），请用 snapshot 视觉复核。`
    )
  }
  if (textLabelsEstimated > 0) {
    notes.push('文字溢出基于字号与字符宽度估算（误差约 ±10%）；临界的 warning 以 snapshot 实际渲染为准。')
  }

  const ordered = [...findings].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'hard' ? -1 : 1))
  const hardCount = ordered.filter((finding) => finding.severity === 'hard').length
  const maxFindings = Math.max(1, Math.min(Number(options.maxFindings) || 60, 300))
  return {
    passed: hardCount === 0,
    hardCount,
    warningCount: ordered.length - hardCount,
    findings: ordered.slice(0, maxFindings),
    truncated: ordered.length > maxFindings,
    checked: { vertices: vertices.length, edges: edges.length, textLabelsEstimated, pageBounds },
    notes
  }
}
