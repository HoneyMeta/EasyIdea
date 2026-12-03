import { type PlotlyChartManifestEntry, syncManagedPlotlyCells } from '../plotly/plotlyUtils'
import { EMPTY_DRAWIO_XML, ensureMxFile, isRealDiagram, validateAndFixXml } from './drawioUtils'

export interface DiagramHistoryEntry {
  svg: string
  xml: string
}

export interface PreparedDiagramResult {
  valid: boolean
  xml: string
  fixes: string[]
  error: string | null
}

export const MAX_DIAGRAM_HISTORY = 20

export function pushDiagramHistory(
  history: DiagramHistoryEntry[],
  entry: DiagramHistoryEntry,
  maxSize: number = MAX_DIAGRAM_HISTORY
): DiagramHistoryEntry[] {
  const normalizedXml = ensureMxFile(entry.xml)
  const normalizedSvg = entry.svg.trim()

  if (!normalizedSvg || !isRealDiagram(normalizedXml)) {
    return history
  }

  const previousEntry = history[history.length - 1]
  if (previousEntry?.xml === normalizedXml) {
    return history
  }

  return [...history, { svg: normalizedSvg, xml: normalizedXml }].slice(-maxSize)
}

export function prepareDiagramForCanvas(
  xml: string,
  options?: {
    currentXml?: string
    plotlyCharts?: PlotlyChartManifestEntry[]
    preserveManagedPlotly?: boolean
  }
): PreparedDiagramResult {
  const normalizedXml = ensureMxFile(xml)
  const candidateXml =
    options?.preserveManagedPlotly && options.plotlyCharts
      ? syncManagedPlotlyCells(options.currentXml || EMPTY_DRAWIO_XML, normalizedXml, options.plotlyCharts)
      : normalizedXml

  const validation = validateAndFixXml(candidateXml)

  return {
    valid: validation.valid,
    xml: ensureMxFile(validation.fixed || candidateXml),
    fixes: validation.fixes,
    error: validation.error
  }
}

export function formatDiagramFixes(fixes: string[]): string {
  if (fixes.length === 0) {
    return ''
  }

  return fixes.join('; ')
}
