/**
 * PPTX export hook
 * Converts Slide[] data to PPTX using pptxgenjs
 */
import pptxgen from 'pptxgenjs'
import { useCallback, useState } from 'react'
import tinycolor from 'tinycolor2'

import { useSlideDataStore } from '../slideDataStore'
import type {
  Slide,
  SlideElement,
  SlideElementLink,
  SlideElementOutline,
  SlideElementShadow,
  SlideLineElement
} from '../types'
import { getElementRange, getLineElementPath, getTableSubThemeColor } from '../utils/elementUtils'
import { parseHtmlToTextSlices } from '../utils/htmlParser'
import { type SvgPoints, toPoints } from '../utils/svgPathParser'

const DEFAULT_FONT_SIZE = 16

function formatColor(c: string) {
  if (!c) return { alpha: 0, color: '000000' }
  const tc = tinycolor(c)
  const alpha = tc.getAlpha()
  const color = alpha === 0 ? 'FFFFFF' : tc.setAlpha(1).toHexString().replace(/^#/, '').toUpperCase()
  return { alpha, color }
}

type FormatColor = ReturnType<typeof formatColor>

const dashTypeMap: Record<string, string> = {
  solid: 'solid',
  dashed: 'dash',
  dotted: 'sysDot'
}

function getShadowOption(shadow: SlideElementShadow, ratioPx2Pt: number): pptxgen.ShadowProps {
  const c = formatColor(shadow.color)
  const { h, v } = shadow
  let offset = 4,
    angle = 45

  if (h === 0 && v === 0) {
    offset = 4
    angle = 45
  } else if (h === 0) {
    offset = Math.abs(v)
    angle = v > 0 ? 90 : 270
  } else if (v === 0) {
    offset = Math.abs(h)
    angle = h > 0 ? 1 : 180
  } else if (h > 0 && v > 0) {
    offset = Math.max(h, v)
    angle = 45
  } else if (h > 0 && v < 0) {
    offset = Math.max(h, -v)
    angle = 315
  } else if (h < 0 && v > 0) {
    offset = Math.max(-h, v)
    angle = 135
  } else {
    offset = Math.max(-h, -v)
    angle = 225
  }

  return {
    type: 'outer',
    color: c.color.replace('#', ''),
    opacity: c.alpha,
    blur: shadow.blur / ratioPx2Pt,
    offset,
    angle
  }
}
function getOutlineOption(outline: SlideElementOutline, ratioPx2Pt: number): pptxgen.ShapeLineProps {
  const c = formatColor(outline?.color || '#000000')
  return {
    color: c.color,
    transparency: (1 - c.alpha) * 100,
    width: (outline.width || 1) / ratioPx2Pt,
    dashType: outline.style ? (dashTypeMap[outline.style] as 'solid' | 'dash' | 'sysDot') : 'solid'
  }
}

function getLinkOption(link: SlideElementLink, slides: Slide[]): pptxgen.HyperlinkProps | null {
  if (link.type === 'web') return { url: link.target }
  if (link.type === 'slide') {
    const idx = slides.findIndex((s) => s.id === link.target)
    if (idx !== -1) return { slide: idx + 1 }
  }
  return null
}

function isBase64Image(url: string) {
  return /^data:image\/[^;]+;base64,/.test(url)
}

type PptxPoints = Array<
  | { x: number; y: number; moveTo?: boolean }
  | { x: number; y: number; curve: { type: 'cubic'; x1: number; y1: number; x2: number; y2: number } }
  | { x: number; y: number; curve: { type: 'quadratic'; x1: number; y1: number } }
  | { close: true }
>

function formatPoints(points: SvgPoints, ratioPx2Inch: number, scale = { x: 1, y: 1 }): PptxPoints {
  return points.map((point) => {
    if (point.close) return { close: true }
    if (point.type === 'M') {
      return {
        x: ((point.x || 0) / ratioPx2Inch) * scale.x,
        y: ((point.y || 0) / ratioPx2Inch) * scale.y,
        moveTo: true
      }
    }
    if (point.curve) {
      if (point.curve.type === 'cubic') {
        return {
          x: ((point.x || 0) / ratioPx2Inch) * scale.x,
          y: ((point.y || 0) / ratioPx2Inch) * scale.y,
          curve: {
            type: 'cubic' as const,
            x1: (point.curve.x1 / ratioPx2Inch) * scale.x,
            y1: (point.curve.y1 / ratioPx2Inch) * scale.y,
            x2: ((point.curve.x2 || 0) / ratioPx2Inch) * scale.x,
            y2: ((point.curve.y2 || 0) / ratioPx2Inch) * scale.y
          }
        }
      }
      return {
        x: ((point.x || 0) / ratioPx2Inch) * scale.x,
        y: ((point.y || 0) / ratioPx2Inch) * scale.y,
        curve: {
          type: 'quadratic' as const,
          x1: (point.curve.x1 / ratioPx2Inch) * scale.x,
          y1: (point.curve.y1 / ratioPx2Inch) * scale.y
        }
      }
    }
    return { x: ((point.x || 0) / ratioPx2Inch) * scale.x, y: ((point.y || 0) / ratioPx2Inch) * scale.y }
  }) as PptxPoints
}
function exportSlideBackground(
  pptxSlide: pptxgen.Slide,
  slide: Slide,
  _viewportSize: number,
  _viewportRatio: number,
  _ratioPx2Inch: number
) {
  if (!slide.background) return
  const bg = slide.background
  if (bg.type === 'image' && bg.image) {
    if (isBase64Image(bg.image.src)) pptxSlide.background = { data: bg.image.src }
    else pptxSlide.background = { path: bg.image.src }
  } else if (bg.type === 'solid' && bg.color) {
    const c = formatColor(bg.color)
    pptxSlide.background = { color: c.color, transparency: (1 - c.alpha) * 100 }
  } else if (bg.type === 'gradient' && bg.gradient) {
    const colors = bg.gradient.colors
    const mixed = tinycolor.mix(colors[0].color, colors[colors.length - 1].color).toHexString()
    const c = formatColor(mixed)
    pptxSlide.background = { color: c.color, transparency: (1 - c.alpha) * 100 }
  }
}

function exportTextElement(
  pptxSlide: pptxgen.Slide,
  el: SlideElement & { type: 'text' },
  ratioPx2Inch: number,
  ratioPx2Pt: number,
  _slides: Slide[]
) {
  const textProps = parseHtmlToTextSlices(el.content, ratioPx2Pt, DEFAULT_FONT_SIZE)
  const options: pptxgen.TextPropsOptions = {
    x: el.left / ratioPx2Inch,
    y: el.top / ratioPx2Inch,
    w: el.width / ratioPx2Inch,
    h: el.height / ratioPx2Inch,
    fontSize: DEFAULT_FONT_SIZE / ratioPx2Pt,
    fontFace: el.defaultFontName || '微软雅黑',
    color: formatColor(el.defaultColor || '#000000').color,
    valign: 'top',
    margin: 10 / ratioPx2Pt,
    paraSpaceBefore: 5 / ratioPx2Pt,
    lineSpacingMultiple: (el.lineHeight || 1.5) / 1.25,
    autoFit: true
  }
  if (el.rotate) options.rotate = el.rotate
  if (el.wordSpace) options.charSpacing = el.wordSpace / ratioPx2Pt
  if (el.fill) {
    const c = formatColor(el.fill)
    const opacity = el.opacity ?? 1
    options.fill = { color: c.color, transparency: (1 - c.alpha * opacity) * 100 }
  }
  if (el.shadow) options.shadow = getShadowOption(el.shadow, ratioPx2Pt)
  if (el.outline?.width) options.line = getOutlineOption(el.outline, ratioPx2Pt)
  if (el.opacity !== undefined) options.transparency = (1 - el.opacity) * 100
  if (el.paragraphSpace !== undefined) options.paraSpaceBefore = el.paragraphSpace / ratioPx2Pt
  if (el.vertical) options.vert = 'eaVert'
  pptxSlide.addText(textProps as pptxgen.TextProps[], options)
}
function exportImageElement(
  pptxSlide: pptxgen.Slide,
  el: SlideElement & { type: 'image' },
  ratioPx2Inch: number,
  _slides: Slide[]
) {
  const options: pptxgen.ImageProps = {
    x: el.left / ratioPx2Inch,
    y: el.top / ratioPx2Inch,
    w: el.width / ratioPx2Inch,
    h: el.height / ratioPx2Inch
  }
  if (isBase64Image(el.src)) options.data = el.src
  else options.path = el.src
  if (el.flipH) options.flipH = true
  if (el.flipV) options.flipV = true
  if (el.rotate) options.rotate = el.rotate
  if (el.link) {
    const lo = getLinkOption(el.link, _slides)
    if (lo) options.hyperlink = lo
  }
  if (el.filters?.opacity) options.transparency = 100 - parseInt(el.filters.opacity)
  if (el.clip) {
    if (el.clip.shape === 'ellipse') options.rounding = true
    const [[startX, startY], [endX, endY]] = el.clip.range
    const originW = el.width / ((endX - startX) / ratioPx2Inch)
    const originH = el.height / ((endY - startY) / ratioPx2Inch)
    options.w = originW / ratioPx2Inch
    options.h = originH / ratioPx2Inch
    options.sizing = {
      type: 'crop',
      x: ((startX / ratioPx2Inch) * originW) / ratioPx2Inch,
      y: ((startY / ratioPx2Inch) * originH) / ratioPx2Inch,
      w: (((endX - startX) / ratioPx2Inch) * originW) / ratioPx2Inch,
      h: (((endY - startY) / ratioPx2Inch) * originH) / ratioPx2Inch
    }
  }
  pptxSlide.addImage(options)
}

function exportShapeElement(
  pptxSlide: pptxgen.Slide,
  el: SlideElement & { type: 'shape' },
  ratioPx2Inch: number,
  ratioPx2Pt: number,
  slides: Slide[]
) {
  const scale = { x: el.width / el.viewBox[0], y: el.height / el.viewBox[1] }
  const points = formatPoints(toPoints(el.path), ratioPx2Inch, scale)

  let fillColor = formatColor(el.fill)
  if (el.gradient) {
    const colors = el.gradient.colors
    const mixed = tinycolor.mix(colors[0].color, colors[colors.length - 1].color).toHexString()
    fillColor = formatColor(mixed)
  }
  if (el.pattern) fillColor = formatColor('#00000000')
  const opacity = el.opacity ?? 1

  const options: pptxgen.ShapeProps = {
    x: el.left / ratioPx2Inch,
    y: el.top / ratioPx2Inch,
    w: el.width / ratioPx2Inch,
    h: el.height / ratioPx2Inch,
    fill: { color: fillColor.color, transparency: (1 - fillColor.alpha * opacity) * 100 },
    points
  }
  if (el.flipH) options.flipH = true
  if (el.flipV) options.flipV = true
  if (el.shadow) options.shadow = getShadowOption(el.shadow, ratioPx2Pt)
  if (el.outline?.width) options.line = getOutlineOption(el.outline, ratioPx2Pt)
  if (el.rotate) options.rotate = el.rotate
  if (el.link) {
    const lo = getLinkOption(el.link, slides)
    if (lo) options.hyperlink = lo
  }
  pptxSlide.addShape('custGeom' as pptxgen.ShapeType, options)

  // Shape text overlay
  if (el.text) {
    const textProps = parseHtmlToTextSlices(el.text.content, ratioPx2Pt, DEFAULT_FONT_SIZE)
    const textOpts: pptxgen.TextPropsOptions = {
      x: el.left / ratioPx2Inch,
      y: el.top / ratioPx2Inch,
      w: el.width / ratioPx2Inch,
      h: el.height / ratioPx2Inch,
      fontSize: DEFAULT_FONT_SIZE / ratioPx2Pt,
      fontFace: el.text.defaultFontName || '微软雅黑',
      color: formatColor(el.text.defaultColor || '#000000').color,
      valign: el.text.align,
      paraSpaceBefore: 5 / ratioPx2Pt
    }
    if (el.rotate) textOpts.rotate = el.rotate
    pptxSlide.addText(textProps as pptxgen.TextProps[], textOpts)
  }
}

function exportLineElement(pptxSlide: pptxgen.Slide, el: SlideLineElement, ratioPx2Inch: number, ratioPx2Pt: number) {
  const path = getLineElementPath(el)
  const points = formatPoints(toPoints(path), ratioPx2Inch)
  const { minX, maxX, minY, maxY } = getElementRange(el)
  const c = formatColor(el.color)

  const options: pptxgen.ShapeProps = {
    x: el.left / ratioPx2Inch,
    y: el.top / ratioPx2Inch,
    w: (maxX - minX) / ratioPx2Inch,
    h: (maxY - minY) / ratioPx2Inch,
    line: {
      color: c.color,
      transparency: (1 - c.alpha) * 100,
      width: el.width / ratioPx2Pt,
      dashType: (dashTypeMap[el.style] || 'solid') as 'solid' | 'dash' | 'sysDot',
      beginArrowType: el.points[0] === 'arrow' ? 'arrow' : 'none',
      endArrowType: el.points[1] === 'arrow' ? 'arrow' : 'none'
    },
    points
  }
  if (el.shadow) options.shadow = getShadowOption(el.shadow, ratioPx2Pt)
  pptxSlide.addShape('custGeom' as pptxgen.ShapeType, options)
}
function exportChartElement(
  pptx: pptxgen,
  pptxSlide: pptxgen.Slide,
  el: SlideElement & { type: 'chart' },
  ratioPx2Inch: number,
  ratioPx2Pt: number
) {
  const chartData = el.data.series.map((item, i) => ({
    name: el.data.legends[i] || `系列${i + 1}`,
    labels: el.data.labels,
    values: item
  }))

  let chartColors: string[] = []
  if (el.themeColors.length >= 10) {
    chartColors = el.themeColors.slice(0, 10).map((c) => formatColor(c).color)
  } else {
    const len = el.themeColors.length
    const supplement = tinycolor(el.themeColors[len - 1] || '#4472c4')
      .analogous(10 + 1 - len)
      .map((c) => c.toHexString())
    chartColors = [...el.themeColors.slice(0, len - 1), ...supplement].map((c) => formatColor(c).color)
  }

  const options: pptxgen.IChartOpts = {
    x: el.left / ratioPx2Inch,
    y: el.top / ratioPx2Inch,
    w: el.width / ratioPx2Inch,
    h: el.height / ratioPx2Inch,
    chartColors:
      el.chartType === 'pie' || el.chartType === 'ring' ? chartColors : chartColors.slice(0, el.data.series.length)
  }

  const textColor = formatColor(el.textColor || '#000000').color
  const fontSize = 14 / ratioPx2Pt
  options.catAxisLabelColor = textColor
  options.valAxisLabelColor = textColor
  options.catAxisLabelFontSize = fontSize
  options.valAxisLabelFontSize = fontSize

  if (el.fill || el.outline) {
    const plotArea: pptxgen.IChartPropsFillLine = {}
    if (el.fill) plotArea.fill = { color: formatColor(el.fill).color }
    if (el.outline)
      plotArea.border = {
        pt: (el.outline.width || 1) / ratioPx2Pt,
        color: formatColor(el.outline.color || '#000').color
      }
    options.plotArea = plotArea
  }

  if ((el.data.series.length > 1 && el.chartType !== 'scatter') || el.chartType === 'pie' || el.chartType === 'ring') {
    options.showLegend = true
    options.legendPos = 'b'
    options.legendColor = textColor
    options.legendFontSize = fontSize
  }

  let type = pptx.ChartType.bar
  if (el.chartType === 'bar') {
    type = pptx.ChartType.bar
    options.barDir = 'col'
    if (el.options?.stack) options.barGrouping = 'stacked'
  } else if (el.chartType === 'column') {
    type = pptx.ChartType.bar
    options.barDir = 'bar'
    if (el.options?.stack) options.barGrouping = 'stacked'
  } else if (el.chartType === 'line') {
    type = pptx.ChartType.line
    if (el.options?.lineSmooth) options.lineSmooth = true
  } else if (el.chartType === 'area') {
    type = pptx.ChartType.area
  } else if (el.chartType === 'radar') {
    type = pptx.ChartType.radar
  } else if (el.chartType === 'scatter') {
    type = pptx.ChartType.scatter
    options.lineSize = 0
  } else if (el.chartType === 'pie') {
    type = pptx.ChartType.pie
  } else if (el.chartType === 'ring') {
    type = pptx.ChartType.doughnut
    options.holeSize = 60
  }

  pptxSlide.addChart(type, chartData, options)
}
function exportTableElement(
  pptxSlide: pptxgen.Slide,
  el: SlideElement & { type: 'table' },
  ratioPx2Inch: number,
  ratioPx2Pt: number
) {
  const hiddenCells: string[] = []
  for (let i = 0; i < el.data.length; i++) {
    for (let j = 0; j < el.data[i].length; j++) {
      const cell = el.data[i][j]
      if (cell.colspan > 1 || cell.rowspan > 1) {
        for (let row = i; row < i + cell.rowspan; row++) {
          for (let col = row === i ? j + 1 : j; col < j + cell.colspan; col++) {
            hiddenCells.push(`${row}_${col}`)
          }
        }
      }
    }
  }

  const theme = el.theme
  let themeColor: FormatColor | null = null
  let subThemeColors: FormatColor[] = []
  if (theme) {
    themeColor = formatColor(theme.color)
    subThemeColors = getTableSubThemeColor(theme.color).map((c) => formatColor(c))
  }

  const tableData: pptxgen.TableRow[] = []
  for (let i = 0; i < el.data.length; i++) {
    const row = el.data[i]
    const _row: pptxgen.TableCell[] = []
    for (let j = 0; j < row.length; j++) {
      if (hiddenCells.includes(`${i}_${j}`)) continue
      const cell = row[j]
      const cellOpts: pptxgen.TableCellProps = {
        colspan: cell.colspan,
        rowspan: cell.rowspan,
        bold: cell.style?.bold || false,
        italic: cell.style?.em || false,
        underline: { style: cell.style?.underline ? 'sng' : 'none' },
        align: (cell.style?.align || 'left') as pptxgen.HAlign,
        valign: 'middle',
        fontFace: cell.style?.fontname || '微软雅黑',
        fontSize: (cell.style?.fontsize ? parseInt(cell.style.fontsize) : 14) / ratioPx2Pt
      }
      if (theme && themeColor) {
        let c: FormatColor = i % 2 === 0 ? subThemeColors[1] : subThemeColors[0]
        if (theme.rowHeader && i === 0) c = themeColor
        else if (theme.rowFooter && i === el.data.length - 1) c = themeColor
        else if (theme.colHeader && j === 0) c = themeColor
        else if (theme.colFooter && j === row.length - 1) c = themeColor
        cellOpts.fill = { color: c.color, transparency: (1 - c.alpha) * 100 }
      }
      if (cell.style?.backcolor) {
        const c = formatColor(cell.style.backcolor)
        cellOpts.fill = { color: c.color, transparency: (1 - c.alpha) * 100 }
      }
      if (cell.style?.color) cellOpts.color = formatColor(cell.style.color).color
      _row.push({ text: cell.text, options: cellOpts })
    }
    if (_row.length) tableData.push(_row)
  }

  const options: pptxgen.TableProps = {
    x: el.left / ratioPx2Inch,
    y: el.top / ratioPx2Inch,
    w: el.width / ratioPx2Inch,
    h: el.height / ratioPx2Inch,
    colW: el.colWidths.map((w) => (el.width * w) / ratioPx2Inch)
  }
  if (el.theme) options.fill = { color: 'FFFFFF' }
  if (el.outline.width && el.outline.color) {
    options.border = {
      type: el.outline.style === 'solid' ? 'solid' : 'dash',
      pt: el.outline.width / ratioPx2Pt,
      color: formatColor(el.outline.color).color
    }
  }
  pptxSlide.addTable(tableData, options)
}

function exportLatexElement(
  pptxSlide: pptxgen.Slide,
  el: SlideElement & { type: 'latex' },
  ratioPx2Inch: number,
  slides: Slide[]
) {
  if (!el.path || !el.viewBox) {
    const options: pptxgen.TextPropsOptions = {
      x: el.left / ratioPx2Inch,
      y: el.top / ratioPx2Inch,
      w: el.width / ratioPx2Inch,
      h: el.height / ratioPx2Inch,
      fontFace: 'Cambria Math',
      fontSize: Math.max(10, Math.min(24, (el.height / ratioPx2Inch) * 18)),
      color: formatColor(el.color || '#000').color,
      fit: 'shrink'
    }
    if (el.link) {
      const lo = getLinkOption(el.link, slides)
      if (lo) options.hyperlink = lo
    }
    pptxSlide.addText(el.latex || '', options)
    return
  }

  // Render latex as SVG → base64 image
  const [vw, vh] = el.viewBox ?? [el.width, el.height]
  const svgStr = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} ${vh}" width="${el.width}" height="${el.height}"><path d="${el.path}" fill="${el.color}" stroke="${el.color}" stroke-width="${el.strokeWidth}"/></svg>`
  const base64 = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svgStr)))}`

  const options: pptxgen.ImageProps = {
    data: base64,
    x: el.left / ratioPx2Inch,
    y: el.top / ratioPx2Inch,
    w: el.width / ratioPx2Inch,
    h: el.height / ratioPx2Inch
  }
  if (el.link) {
    const lo = getLinkOption(el.link, slides)
    if (lo) options.hyperlink = lo
  }
  pptxSlide.addImage(options)
}
// ============ Main Export Hook ============

export interface UseSlideExportReturn {
  exporting: boolean
  exportPPTX: (fileName?: string) => Promise<Blob>
  exportJSON: () => string
}

export function useSlideExport(): UseSlideExportReturn {
  const [exporting, setExporting] = useState(false)

  const exportPPTX = useCallback(async (_fileName?: string): Promise<Blob> => {
    setExporting(true)
    try {
      const { slides, theme, viewportSize, viewportRatio } = useSlideDataStore.getState()
      const ratioPx2Inch = 96 * (viewportSize / 960)
      const ratioPx2Pt = (96 / 72) * (viewportSize / 960)

      const pptx = new pptxgen()

      // Set layout
      if (viewportRatio === 0.625) pptx.layout = 'LAYOUT_16x10'
      else if (viewportRatio === 0.75) pptx.layout = 'LAYOUT_4x3'
      else pptx.layout = 'LAYOUT_16x9'

      // Master background
      const { color: bgColor, alpha: bgAlpha } = formatColor(theme.backgroundColor)
      pptx.defineSlideMaster({
        title: 'SLIDE_MASTER',
        background: { color: bgColor, transparency: (1 - bgAlpha) * 100 }
      })

      for (const slide of slides) {
        const pptxSlide = pptx.addSlide()

        exportSlideBackground(pptxSlide, slide, viewportSize, viewportRatio, ratioPx2Inch)

        if (slide.remark) {
          const doc = new DOMParser().parseFromString(slide.remark, 'text/html')
          const text = Array.from(doc.body.querySelectorAll('p'))
            .map((p) => p.textContent || '')
            .join('\n')
          pptxSlide.addNotes(text)
        }

        if (!slide.elements) continue

        for (const el of slide.elements) {
          if (el.type === 'text') exportTextElement(pptxSlide, el, ratioPx2Inch, ratioPx2Pt, slides)
          else if (el.type === 'image') exportImageElement(pptxSlide, el, ratioPx2Inch, slides)
          else if (el.type === 'shape') exportShapeElement(pptxSlide, el, ratioPx2Inch, ratioPx2Pt, slides)
          else if (el.type === 'line') exportLineElement(pptxSlide, el, ratioPx2Inch, ratioPx2Pt)
          else if (el.type === 'chart') exportChartElement(pptx, pptxSlide, el, ratioPx2Inch, ratioPx2Pt)
          else if (el.type === 'table') exportTableElement(pptxSlide, el, ratioPx2Inch, ratioPx2Pt)
          else if (el.type === 'latex') exportLatexElement(pptxSlide, el, ratioPx2Inch, slides)
          // video/audio: skip in PPTX export (media embedding requires local files)
        }
      }

      const blob = (await pptx.write({ outputType: 'blob' })) as Blob
      setExporting(false)
      return blob
    } catch (err) {
      setExporting(false)
      throw err
    }
  }, [])

  const exportJSON = useCallback((): string => {
    const { slides, theme, viewportSize, viewportRatio, title } = useSlideDataStore.getState()
    return JSON.stringify({
      title,
      width: viewportSize,
      height: viewportSize * viewportRatio,
      theme,
      slides
    })
  }, [])

  return { exporting, exportPPTX, exportJSON }
}
