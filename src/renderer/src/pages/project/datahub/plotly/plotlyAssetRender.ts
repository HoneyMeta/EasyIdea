import type { Config, Data, Layout } from 'plotly.js'
import Plotly from 'plotly.js-dist-min'

import { renderSvgToPngBytes } from '../datahubImageExport'
import {
  applyAcademicPlotlySpecDefaults,
  DEFAULT_PLOTLY_HEIGHT,
  DEFAULT_PLOTLY_WIDTH,
  type PlotlyChartSpec
} from './plotlyUtils'

export interface PlotlyRenderResult {
  svgContent: string
  pngBytes: Uint8Array
  width: number
  height: number
}

function decodeSvgDataUrl(dataUrl: string): string {
  const payload = dataUrl.slice(dataUrl.indexOf(',') + 1)
  if (dataUrl.includes(';base64,')) {
    const binary = atob(payload.replace(/\s/g, ''))
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index++) {
      bytes[index] = binary.charCodeAt(index)
    }
    return new TextDecoder('utf-8').decode(bytes)
  }
  return decodeURIComponent(payload)
}

function normalizePositiveNumber(value: unknown, fallback: number): number {
  const numeric = typeof value === 'number' ? value : Number.parseFloat(String(value || ''))
  return Number.isFinite(numeric) && numeric > 0 ? numeric : fallback
}

export async function renderPlotlySpecAssets(
  spec: PlotlyChartSpec,
  options?: { width?: number; height?: number }
): Promise<PlotlyRenderResult> {
  const themedSpec = applyAcademicPlotlySpecDefaults(spec)
  const width = normalizePositiveNumber(options?.width ?? themedSpec.layout?.width, DEFAULT_PLOTLY_WIDTH)
  const height = normalizePositiveNumber(options?.height ?? themedSpec.layout?.height, DEFAULT_PLOTLY_HEIGHT)

  const host = document.createElement('div')
  Object.assign(host.style, {
    position: 'fixed',
    left: '-10000px',
    top: '0',
    width: `${width}px`,
    height: `${height}px`,
    opacity: '0',
    pointerEvents: 'none',
    overflow: 'hidden',
    zIndex: '-1'
  })
  document.body.appendChild(host)

  try {
    const layout: Partial<Layout> = {
      ...themedSpec.layout,
      autosize: false,
      width,
      height
    }
    const config: Partial<Config> = {
      ...themedSpec.config,
      displayModeBar: false,
      responsive: false,
      staticPlot: true
    }

    const graphDiv = (await Plotly.newPlot(host, themedSpec.data as Data[], layout, config)) as unknown as HTMLElement
    if (Array.isArray(themedSpec.frames) && themedSpec.frames.length > 0) {
      await Plotly.addFrames(graphDiv as any, themedSpec.frames as any)
    }

    const svgDataUrl = await Plotly.toImage(graphDiv as any, {
      format: 'svg',
      width,
      height
    })
    const svgContent = decodeSvgDataUrl(String(svgDataUrl))
    const pngBytes = await renderSvgToPngBytes(svgContent)

    return { svgContent, pngBytes, width, height }
  } finally {
    try {
      Plotly.purge(host as any)
    } catch {
      // ignore Plotly cleanup failures
    }
    host.remove()
  }
}
