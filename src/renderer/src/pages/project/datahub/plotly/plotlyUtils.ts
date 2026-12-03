import type { Config, Data, Layout } from 'plotly.js'

import { ensureMxFile } from '../drawio/drawioUtils'

export interface PlotlyChartSpec {
  data: Data[]
  layout?: Partial<Layout>
  config?: Partial<Config>
  frames?: any[]
}

export interface PlotlyChartPlacement {
  x?: number
  y?: number
  width?: number
  height?: number
}

export interface PlotlyChartManifestEntry {
  chartId: string
  cellId: string
  title: string
  chartType?: string
  summary?: string
  specPath: string
  svgPath: string
  pngPath: string
  createdAt: string
  updatedAt: string
}

export interface PlotlyManifest {
  version: 1
  charts: PlotlyChartManifestEntry[]
}

export interface DiagramCellGeometry {
  x: number
  y: number
  width: number
  height: number
}

export interface PlotlyChartReference {
  chartId?: string
  cellId?: string
  title?: string
}

export const DEFAULT_PLOTLY_WIDTH = 720
export const DEFAULT_PLOTLY_HEIGHT = 420
export const ACADEMIC_PLOTLY_COLORWAY = [
  '#4C78A8',
  '#72B7B2',
  '#F58518',
  '#54A24B',
  '#E45756',
  '#B279A2',
  '#9D755D',
  '#BAB0AC'
]

const ACADEMIC_HEATMAP_SCALE: Array<[number, string]> = [
  [0, '#F4F6FB'],
  [0.18, '#DCE4F2'],
  [0.38, '#B9CBE3'],
  [0.58, '#7EA1CC'],
  [0.78, '#4C78A8'],
  [1, '#274C77']
]

function escapeXmlAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function normalizeWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, ' ')
}

function parseStyle(style: string): Map<string, string> {
  const map = new Map<string, string>()
  style
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .forEach((part) => {
      const separator = part.indexOf('=')
      if (separator === -1) {
        map.set(part, '')
        return
      }
      const key = part.slice(0, separator)
      const value = part.slice(separator + 1)
      map.set(key, value)
    })
  return map
}

function stringifyStyle(styleMap: Map<string, string>): string {
  return Array.from(styleMap.entries())
    .map(([key, value]) => (value ? `${key}=${value}` : key))
    .join(';')
}

function tryParseJsonObject(value: string): Record<string, any> | null {
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function defaultPlotlyManifest(): PlotlyManifest {
  return { version: 1, charts: [] }
}

export function normalizePlotlyManifest(value: unknown): PlotlyManifest {
  if (!value || typeof value !== 'object') return defaultPlotlyManifest()
  const charts = Array.isArray((value as PlotlyManifest).charts) ? (value as PlotlyManifest).charts : []
  return {
    version: 1,
    charts: charts
      .filter((entry): entry is PlotlyChartManifestEntry => !!entry && typeof entry === 'object')
      .map((entry) => ({
        chartId: String(entry.chartId || '').trim(),
        cellId: String(entry.cellId || '').trim(),
        title: String(entry.title || '').trim(),
        chartType: entry.chartType ? String(entry.chartType).trim() : undefined,
        summary: entry.summary ? String(entry.summary).trim() : undefined,
        specPath: String(entry.specPath || '').trim(),
        svgPath: String(entry.svgPath || '').trim(),
        pngPath: String(entry.pngPath || '').trim(),
        createdAt: String(entry.createdAt || '').trim(),
        updatedAt: String(entry.updatedAt || '').trim()
      }))
      .filter((entry) => entry.chartId && entry.cellId && entry.specPath && entry.svgPath && entry.pngPath)
  }
}

export function normalizePlotlySpecInput(value: unknown): PlotlyChartSpec {
  const parsed = typeof value === 'string' ? tryParseJsonObject(value) : value
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Plotly spec must be a JSON object')
  }

  const data = Array.isArray((parsed as PlotlyChartSpec).data) ? (parsed as PlotlyChartSpec).data : null
  if (!data || data.length === 0) {
    throw new Error('Plotly spec.data must be a non-empty array')
  }

  const layout =
    (parsed as PlotlyChartSpec).layout && typeof (parsed as PlotlyChartSpec).layout === 'object'
      ? ({ ...(parsed as PlotlyChartSpec).layout } as Partial<Layout>)
      : undefined
  const config =
    (parsed as PlotlyChartSpec).config && typeof (parsed as PlotlyChartSpec).config === 'object'
      ? ({ ...(parsed as PlotlyChartSpec).config } as Partial<Config>)
      : undefined
  const framesInput = (parsed as PlotlyChartSpec).frames
  const frames = Array.isArray(framesInput) ? [...framesInput] : undefined

  return {
    data: data.map((trace) => ({ ...(trace as Record<string, unknown>) })) as Data[],
    layout,
    config,
    frames
  }
}

export function inferPlotlyChartType(spec: PlotlyChartSpec): string {
  const firstTrace = spec.data[0] as Record<string, unknown> | undefined
  const traceType = typeof firstTrace?.type === 'string' ? firstTrace.type.trim() : ''
  if (traceType) return traceType
  if (Array.isArray((firstTrace as any)?.z)) return 'heatmap'
  if (Array.isArray((firstTrace as any)?.labels) && Array.isArray((firstTrace as any)?.values)) return 'pie'
  return 'scatter'
}

export function sanitizeChartId(value: string): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
  return normalized || `plotly-${Date.now().toString(36)}`
}

export function svgMarkupToDataUri(svgMarkup: string): string {
  return `data:image/svg+xml,${encodeURIComponent(svgMarkup.trim())}`
}

export function pngBytesToDataUri(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000

  for (let index = 0; index < bytes.length; index += chunkSize) {
    const chunk = bytes.subarray(index, index + chunkSize)
    binary += String.fromCharCode(...chunk)
  }

  return `data:image/png,${btoa(binary)}`
}

function withAlpha(hexColor: string, alpha: number): string {
  const matched = hexColor.trim().match(/^#([0-9a-f]{6})$/i)
  if (!matched) return hexColor
  const value = matched[1]
  const red = Number.parseInt(value.slice(0, 2), 16)
  const green = Number.parseInt(value.slice(2, 4), 16)
  const blue = Number.parseInt(value.slice(4, 6), 16)
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`
}

function applyAxisDefaults(axis: Record<string, any> | undefined): Record<string, any> {
  return {
    showline: true,
    linecolor: '#94a3b8',
    linewidth: 1,
    showgrid: true,
    gridcolor: '#e2e8f0',
    gridwidth: 1,
    zeroline: false,
    ticks: 'outside',
    tickcolor: '#94a3b8',
    ticklen: 4,
    tickwidth: 1,
    automargin: true,
    ...axis
  }
}

function applyLayoutTitleDefaults(title: unknown): string | Record<string, any> | undefined {
  if (typeof title === 'string') {
    return {
      text: title,
      font: { size: 18, color: '#0f172a' }
    }
  }

  if (title && typeof title === 'object') {
    const nextTitle = { ...(title as Record<string, any>) }
    nextTitle.font = {
      size: 18,
      color: '#0f172a',
      ...nextTitle.font
    }
    return nextTitle
  }

  return title as undefined
}

function inferTraceType(trace: Record<string, any>): string {
  if (typeof trace.type === 'string' && trace.type.trim()) return trace.type.trim().toLowerCase()
  if (Array.isArray(trace.z)) return 'heatmap'
  if (Array.isArray(trace.values)) return 'pie'
  if (Array.isArray(trace.y) && Array.isArray(trace.x)) return 'scatter'
  if (Array.isArray(trace.y)) return 'bar'
  return 'scatter'
}

function applyTraceDefaults(trace: Record<string, any>, traceIndex: number): Record<string, any> {
  const nextTrace = { ...trace }
  const traceType = inferTraceType(nextTrace)
  const color = ACADEMIC_PLOTLY_COLORWAY[traceIndex % ACADEMIC_PLOTLY_COLORWAY.length]

  if (traceType === 'scatter') {
    nextTrace.mode = nextTrace.mode || 'lines+markers'
    nextTrace.line = {
      color,
      width: 2.2,
      ...nextTrace.line
    }
    nextTrace.marker = {
      color,
      size: 7,
      line: {
        color: '#ffffff',
        width: 0.9,
        ...(nextTrace.marker as Record<string, any> | undefined)?.line
      },
      ...nextTrace.marker
    }
    return nextTrace
  }

  if (traceType === 'bar' || traceType === 'histogram') {
    nextTrace.marker = {
      color,
      line: {
        color: '#ffffff',
        width: 0.8,
        ...(nextTrace.marker as Record<string, any> | undefined)?.line
      },
      ...nextTrace.marker
    }
    return nextTrace
  }

  if (traceType === 'box' || traceType === 'violin') {
    nextTrace.line = {
      color,
      width: 1.5,
      ...nextTrace.line
    }
    if (nextTrace.fillcolor == null) nextTrace.fillcolor = withAlpha(color, 0.18)
    nextTrace.marker = {
      color,
      size: 4,
      opacity: 0.78,
      ...nextTrace.marker
    }
    return nextTrace
  }

  if (traceType === 'heatmap' || traceType === 'contour') {
    if (!nextTrace.colorscale) nextTrace.colorscale = ACADEMIC_HEATMAP_SCALE
    if (nextTrace.showscale == null) nextTrace.showscale = true
    return nextTrace
  }

  if (traceType === 'pie') {
    nextTrace.marker = {
      ...nextTrace.marker,
      colors: (nextTrace.marker as Record<string, any> | undefined)?.colors || ACADEMIC_PLOTLY_COLORWAY
    }
    if (nextTrace.textinfo == null) nextTrace.textinfo = 'label+percent'
    if (nextTrace.sort == null) nextTrace.sort = false
    return nextTrace
  }

  return nextTrace
}

export function applyAcademicPlotlySpecDefaults(spec: PlotlyChartSpec): PlotlyChartSpec {
  const normalized = normalizePlotlySpecInput(spec)
  const nextLayout = { ...(normalized.layout as Record<string, any> | undefined) }

  nextLayout.paper_bgcolor = nextLayout.paper_bgcolor ?? '#ffffff'
  nextLayout.plot_bgcolor = nextLayout.plot_bgcolor ?? '#ffffff'
  nextLayout.colorway =
    Array.isArray(nextLayout.colorway) && nextLayout.colorway.length > 0
      ? nextLayout.colorway
      : ACADEMIC_PLOTLY_COLORWAY
  nextLayout.font = {
    family: 'Inter, Segoe UI, Microsoft YaHei, sans-serif',
    size: 13,
    color: '#334155',
    ...nextLayout.font
  }
  nextLayout.margin = {
    l: 72,
    r: 28,
    t: 60,
    b: 60,
    ...nextLayout.margin
  }
  nextLayout.legend = {
    bgcolor: 'rgba(255,255,255,0.88)',
    bordercolor: '#d7dde8',
    borderwidth: 1,
    ...nextLayout.legend
  }
  if (nextLayout.legend && typeof nextLayout.legend === 'object') {
    nextLayout.legend.font = {
      color: '#334155',
      ...(nextLayout.legend as Record<string, any>).font
    }
  }
  nextLayout.title = applyLayoutTitleDefaults(nextLayout.title)
  nextLayout.xaxis = applyAxisDefaults(nextLayout.xaxis)
  nextLayout.yaxis = applyAxisDefaults(nextLayout.yaxis)

  if (nextLayout.scene && typeof nextLayout.scene === 'object') {
    nextLayout.scene = {
      bgcolor: '#ffffff',
      ...(nextLayout.scene as Record<string, any>),
      xaxis: applyAxisDefaults((nextLayout.scene as Record<string, any>).xaxis),
      yaxis: applyAxisDefaults((nextLayout.scene as Record<string, any>).yaxis),
      zaxis: applyAxisDefaults((nextLayout.scene as Record<string, any>).zaxis)
    }
  }

  return {
    ...normalized,
    data: normalized.data.map((trace, index) => applyTraceDefaults(trace as Record<string, any>, index) as Data),
    layout: nextLayout as Partial<Layout>
  }
}

export function buildPlotlyImageCellXml(options: {
  cellId: string
  chartId: string
  title: string
  dataUri: string
  geometry: DiagramCellGeometry
}): string {
  const styleMap = new Map<string, string>([
    ['shape', 'image'],
    ['imageAspect', '0'],
    ['aspect', 'fixed'],
    ['verticalLabelPosition', 'bottom'],
    ['verticalAlign', 'top'],
    ['align', 'center'],
    ['imageAlign', 'center'],
    ['imageVerticalAlign', 'middle'],
    ['spacingTop', '6'],
    ['labelBackgroundColor', '#ffffff'],
    ['plotlyManaged', '1'],
    ['plotlyChartId', options.chartId],
    ['image', options.dataUri]
  ])
  const style = stringifyStyle(styleMap)

  return `<mxCell id="${escapeXmlAttribute(options.cellId)}" value="${escapeXmlAttribute(options.title)}" style="${escapeXmlAttribute(style)}" vertex="1" parent="1"><mxGeometry x="${options.geometry.x}" y="${options.geometry.y}" width="${options.geometry.width}" height="${options.geometry.height}" as="geometry"/></mxCell>`
}

export function getCellGeometry(xml: string, cellId: string): DiagramCellGeometry | null {
  const doc = new DOMParser().parseFromString(ensureMxFile(xml), 'text/xml')
  const cell = doc.querySelector(`mxCell[id="${CSS.escape(cellId)}"]`)
  const geometry = cell?.querySelector('mxGeometry')
  if (!cell || !geometry) return null

  const width = Number.parseFloat(geometry.getAttribute('width') || '')
  const height = Number.parseFloat(geometry.getAttribute('height') || '')
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null

  const x = Number.parseFloat(geometry.getAttribute('x') || '0')
  const y = Number.parseFloat(geometry.getAttribute('y') || '0')

  return {
    x: Number.isFinite(x) ? x : 0,
    y: Number.isFinite(y) ? y : 0,
    width,
    height
  }
}

export function syncManagedPlotlyCells(
  sourceXml: string,
  targetXml: string,
  charts: PlotlyChartManifestEntry[]
): string {
  if (charts.length === 0) return ensureMxFile(targetXml)

  const parser = new DOMParser()
  const serializer = new XMLSerializer()
  const sourceDoc = parser.parseFromString(ensureMxFile(sourceXml), 'text/xml')
  const targetDoc = parser.parseFromString(ensureMxFile(targetXml), 'text/xml')
  const sourceRoot = sourceDoc.querySelector('mxGraphModel > root')
  const targetRoot = targetDoc.querySelector('mxGraphModel > root')
  if (!sourceRoot || !targetRoot) return ensureMxFile(targetXml)

  const targetCellMap = new Map<string, Element>()
  targetRoot.querySelectorAll('mxCell').forEach((cell) => {
    const cellId = cell.getAttribute('id')
    if (cellId) targetCellMap.set(cellId, cell)
  })

  charts.forEach((entry) => {
    const sourceCell = sourceRoot.querySelector(`mxCell[id="${CSS.escape(entry.cellId)}"]`)
    if (!sourceCell) return
    const imported = targetDoc.importNode(sourceCell, true)
    const existing = targetCellMap.get(entry.cellId)
    if (existing?.parentNode) {
      existing.parentNode.replaceChild(imported, existing)
    } else {
      targetRoot.appendChild(imported)
    }
  })

  return serializer.serializeToString(targetDoc)
}

export function sanitizeDiagramXmlForContext(xml: string, charts: PlotlyChartManifestEntry[]): string {
  const normalizedXml = ensureMxFile(xml)
  if (charts.length === 0) return normalizedXml

  const chartByCellId = new Map(charts.map((chart) => [chart.cellId, chart]))
  const parser = new DOMParser()
  const serializer = new XMLSerializer()
  const doc = parser.parseFromString(normalizedXml, 'text/xml')

  doc.querySelectorAll('mxCell').forEach((cell) => {
    const cellId = cell.getAttribute('id') || ''
    const chart = chartByCellId.get(cellId)
    if (!chart) return

    const styleMap = parseStyle(cell.getAttribute('style') || '')
    styleMap.set('image', `plotly://${chart.chartId}`)
    styleMap.set('plotlyManaged', '1')
    styleMap.set('plotlyChartId', chart.chartId)
    cell.setAttribute('style', stringifyStyle(styleMap))

    const summaryParts = [chart.title || chart.chartId, chart.chartType ? `[${chart.chartType}]` : '[plotly]']
    if (chart.summary) summaryParts.push(`- ${normalizeWhitespace(chart.summary)}`)
    cell.setAttribute('value', summaryParts.join(' '))
  })

  return serializer.serializeToString(doc)
}

export function findPlotlyChartEntry(
  charts: PlotlyChartManifestEntry[],
  reference: PlotlyChartReference
): PlotlyChartManifestEntry | null {
  const chartId = String(reference.chartId || '').trim()
  const cellId = String(reference.cellId || '').trim()
  const title = String(reference.title || '')
    .trim()
    .toLowerCase()

  if (chartId) {
    const exact = charts.find((entry) => entry.chartId === chartId)
    if (exact) return exact
  }

  if (cellId) {
    const exact = charts.find((entry) => entry.cellId === cellId)
    if (exact) return exact
  }

  if (title) {
    const exact = charts.find((entry) => entry.title.trim().toLowerCase() === title)
    if (exact) return exact
    const fuzzy = charts.find((entry) => entry.title.trim().toLowerCase().includes(title))
    if (fuzzy) return fuzzy
  }

  if (!chartId && !cellId && !title && charts.length === 1) {
    return charts[0]
  }

  return null
}
