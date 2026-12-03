import { describe, expect, it } from 'vitest'

import { wrapWithMxFile } from '../../drawio/drawioUtils'
import {
  buildPlotlyImageCellXml,
  findPlotlyChartEntry,
  normalizePlotlySpecInput,
  type PlotlyChartManifestEntry,
  pngBytesToDataUri,
  sanitizeDiagramXmlForContext,
  svgMarkupToDataUri,
  syncManagedPlotlyCells
} from '../plotlyUtils'

const SAMPLE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><rect width="100" height="50" fill="#fff"/></svg>'

function buildManifestEntry(overrides?: Partial<PlotlyChartManifestEntry>): PlotlyChartManifestEntry {
  return {
    chartId: 'confusion-matrix',
    cellId: 'plotly-confusion-matrix',
    title: 'Confusion Matrix',
    chartType: 'heatmap',
    summary: 'Validation confusion matrix',
    specPath: '/tmp/confusion-matrix.spec.json',
    svgPath: '/tmp/confusion-matrix.svg',
    pngPath: '/tmp/confusion-matrix.png',
    createdAt: '2026-03-23T00:00:00.000Z',
    updatedAt: '2026-03-23T00:00:00.000Z',
    ...overrides
  }
}

describe('plotlyUtils', () => {
  it('parses Plotly spec from JSON string', () => {
    const spec = normalizePlotlySpecInput(
      JSON.stringify({
        data: [{ type: 'heatmap', z: [[0, 1]] }],
        layout: { title: { text: 'Confusion Matrix' } }
      })
    )

    expect(spec.data).toHaveLength(1)
    expect((spec.data[0] as any).type).toBe('heatmap')
    expect((spec.layout?.title as any)?.text).toBe('Confusion Matrix')
  })

  it('sanitizes Plotly image payloads in canvas XML context', () => {
    const entry = buildManifestEntry()
    const xml = wrapWithMxFile(
      buildPlotlyImageCellXml({
        cellId: entry.cellId,
        chartId: entry.chartId,
        title: entry.title,
        dataUri: svgMarkupToDataUri(SAMPLE_SVG),
        geometry: { x: 80, y: 120, width: 640, height: 360 }
      })
    )

    const sanitized = sanitizeDiagramXmlForContext(xml, [entry])

    expect(sanitized).toContain('plotly://confusion-matrix')
    expect(sanitized).toContain('Confusion Matrix [heatmap]')
    expect(sanitized).not.toContain('data:image/svg+xml,')
  })

  it('encodes PNG bytes as a data URI', () => {
    const dataUri = pngBytesToDataUri(new Uint8Array([137, 80, 78, 71]))

    expect(dataUri.startsWith('data:image/png,')).toBe(true)
    expect(dataUri.includes(';base64')).toBe(false)
  })

  it('restores managed Plotly cells into rebuilt XML', () => {
    const entry = buildManifestEntry()
    const sourceXml = wrapWithMxFile(
      buildPlotlyImageCellXml({
        cellId: entry.cellId,
        chartId: entry.chartId,
        title: entry.title,
        dataUri: svgMarkupToDataUri(SAMPLE_SVG),
        geometry: { x: 80, y: 120, width: 640, height: 360 }
      })
    )
    const rebuiltXml = wrapWithMxFile(
      '<mxCell id="9" value="Note" vertex="1" parent="1"><mxGeometry x="20" y="20" width="120" height="40" as="geometry"/></mxCell>'
    )

    const merged = syncManagedPlotlyCells(sourceXml, rebuiltXml, [entry])

    expect(merged).toContain('id="plotly-confusion-matrix"')
    expect(merged).toContain('id="9"')
  })

  it('finds a managed Plotly chart by chartId, cellId, or single-entry fallback', () => {
    const entry = buildManifestEntry()

    expect(findPlotlyChartEntry([entry], { chartId: 'confusion-matrix' })?.cellId).toBe(entry.cellId)
    expect(findPlotlyChartEntry([entry], { cellId: 'plotly-confusion-matrix' })?.chartId).toBe(entry.chartId)
    expect(findPlotlyChartEntry([entry], {})?.chartId).toBe(entry.chartId)
  })
})
