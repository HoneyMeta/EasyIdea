/**
 * HTML slide → Slide[] converter
 * Bridge between cross-generate HTML output and the element-based editor.
 * Parses HTML slide divs and creates corresponding slide elements.
 */
import { nanoid } from 'nanoid'

import type {
  Slide,
  SlideElement,
  SlideImageElement,
  SlideTableElement,
  SlideTextElement,
  SlideTheme,
  SlideType,
  TableCell
} from '../types'

// Viewport: 1000 x 562.5
const VP_W = 1000
const MARGIN = 60
const CONTENT_W = VP_W - MARGIN * 2 // 880

const defaultTheme: SlideTheme = {
  backgroundColor: '#ffffff',
  themeColors: ['#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47'],
  fontColor: '#333333',
  fontName: 'Microsoft YaHei',
  outline: { width: 2, color: '#525252', style: 'solid' },
  shadow: { h: 3, v: 3, blur: 2, color: '#808080' }
}

interface HtmlSlideData {
  html: string
  title?: string
}

// ============ Main export ============

export function htmlSlidesToSlides(
  htmlSlides: HtmlSlideData[],
  theme?: Partial<SlideTheme>
): { slides: Slide[]; theme: SlideTheme } {
  const t: SlideTheme = { ...defaultTheme, ...theme }
  const slides = htmlSlides.map((s, i) => parseOneSlide(s.html, i, t))
  return { slides, theme: t }
}

// ============ Helpers ============

function makeText(opts: {
  text: string
  left: number
  top: number
  width: number
  height: number
  fontSize: number
  fontColor: string
  fontName: string
  bold?: boolean
  align?: string
  textType?: string
  lineHeight?: number
}): SlideTextElement {
  const parts = [
    `font-size: ${opts.fontSize}px`,
    opts.bold ? 'font-weight: bold' : '',
    opts.align ? `text-align: ${opts.align}` : '',
    `color: ${opts.fontColor}`
  ]
    .filter(Boolean)
    .join('; ')

  // Support multi-line: split by \n and wrap each in <p>
  const lines = opts.text.split('\n')
  const html = lines.map((l) => `<p style="${parts}">${esc(l)}</p>`).join('')

  return {
    id: nanoid(10),
    type: 'text',
    left: opts.left,
    top: opts.top,
    width: opts.width,
    height: opts.height,
    rotate: 0,
    content: html,
    defaultFontName: opts.fontName,
    defaultColor: opts.fontColor,
    ...(opts.lineHeight ? { lineHeight: opts.lineHeight } : {}),
    ...(opts.textType ? { textType: opts.textType as SlideTextElement['textType'] } : {})
  }
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function mapType(htmlType: string): SlideType {
  switch (htmlType) {
    case 'title':
      return 'cover'
    case 'toc':
      return 'contents'
    case 'thanks':
      return 'end'
    default:
      return 'content'
  }
}

// ============ SVG → image element ============

function svgToImageElement(svg: Element, left: number, top: number, w: number, h: number): SlideImageElement {
  const svgStr = new XMLSerializer().serializeToString(svg)
  const base64 = btoa(unescape(encodeURIComponent(svgStr)))
  return {
    id: nanoid(10),
    type: 'image',
    left,
    top,
    width: w,
    height: h,
    rotate: 0,
    fixedRatio: false,
    src: `data:image/svg+xml;base64,${base64}`
  }
}

// ============ HTML table → SlideTableElement ============

function htmlTableToElement(table: Element, top: number, theme: SlideTheme): SlideTableElement | null {
  const rows = table.querySelectorAll('tr')
  if (rows.length === 0) return null

  const data: TableCell[][] = []
  let maxCols = 0

  rows.forEach((tr, ri) => {
    const cells: TableCell[] = []
    tr.querySelectorAll('th, td').forEach((td) => {
      const isHeader = td.tagName === 'TH' || ri === 0
      cells.push({
        id: nanoid(10),
        colspan: 1,
        rowspan: 1,
        text: td.textContent?.trim() || '',
        style: {
          bold: isHeader,
          color: isHeader ? '#ffffff' : theme.fontColor,
          backcolor: isHeader ? theme.themeColors[0] || '#4472c4' : ri % 2 === 0 ? '#f8f9fa' : '#ffffff',
          align: 'center'
        }
      })
    })
    if (cells.length > maxCols) maxCols = cells.length
    data.push(cells)
  })

  if (maxCols === 0) return null
  const colWidth = CONTENT_W / maxCols

  return {
    id: nanoid(10),
    type: 'table',
    left: MARGIN,
    top,
    width: CONTENT_W,
    height: Math.min(400, data.length * 42),
    rotate: 0,
    data,
    colWidths: Array(maxCols).fill(colWidth / CONTENT_W),
    cellMinHeight: 36,
    outline: { width: 1, style: 'solid', color: '#d1d5db' },
    theme: {
      color: theme.themeColors[0] || '#4472c4',
      rowHeader: true,
      rowFooter: false,
      colHeader: false,
      colFooter: false
    }
  }
}

// ============ Parse one HTML slide ============

function parseOneSlide(html: string, _index: number, theme: SlideTheme): Slide {
  const parser = new DOMParser()
  const doc = parser.parseFromString(html, 'text/html')
  const slideEl = doc.querySelector('.slide') || doc.body
  const slideType = slideEl?.getAttribute('data-slide-type') || 'content'
  const elements: SlideElement[] = []

  // --- Title element ---
  const headingEl = slideEl.querySelector('.slide-heading, .slide-title, h1, h2, h3')
  const headingText = headingEl?.textContent?.trim() || ''
  const isCover = slideType === 'title'

  if (headingText) {
    elements.push(
      makeText({
        text: headingText,
        left: MARGIN,
        top: isCover ? 160 : 25,
        width: CONTENT_W,
        height: isCover ? 70 : 50,
        fontSize: isCover ? 36 : 24,
        bold: true,
        fontColor: isCover ? theme.themeColors[0] || '#4472c4' : theme.fontColor,
        fontName: theme.fontName,
        textType: 'title',
        align: isCover ? 'center' : undefined
      })
    )
  }

  // --- Cover-specific: subtitle, author, date ---
  if (isCover) {
    const sub = slideEl.querySelector('.slide-subtitle')
    if (sub?.textContent?.trim()) {
      elements.push(
        makeText({
          text: sub.textContent.trim(),
          left: MARGIN,
          top: 250,
          width: CONTENT_W,
          height: 40,
          fontSize: 18,
          fontColor: '#666',
          fontName: theme.fontName,
          textType: 'content',
          align: 'center'
        })
      )
    }
    const author = slideEl.querySelector('.slide-author')
    if (author?.textContent?.trim()) {
      elements.push(
        makeText({
          text: author.textContent.trim(),
          left: MARGIN,
          top: 340,
          width: CONTENT_W,
          height: 30,
          fontSize: 16,
          fontColor: '#888',
          fontName: theme.fontName,
          align: 'center'
        })
      )
    }
    const dateEl = slideEl.querySelector('.slide-date')
    if (dateEl?.textContent?.trim()) {
      elements.push(
        makeText({
          text: dateEl.textContent.trim(),
          left: MARGIN,
          top: 380,
          width: CONTENT_W,
          height: 30,
          fontSize: 14,
          fontColor: '#aaa',
          fontName: theme.fontName,
          align: 'center'
        })
      )
    }
  }

  // --- Thanks/end slide ---
  if (slideType === 'thanks') {
    const contact = slideEl.querySelector('.slide-contact')
    if (contact?.textContent?.trim()) {
      elements.push(
        makeText({
          text: contact.textContent.trim(),
          left: MARGIN,
          top: 300,
          width: CONTENT_W,
          height: 40,
          fontSize: 16,
          fontColor: '#888',
          fontName: theme.fontName,
          align: 'center'
        })
      )
    }
  }

  // --- Content top offset (below heading) ---
  const contentTop = headingText ? 90 : 25

  // --- SVG images ---
  const svgs = slideEl.querySelectorAll('svg')
  if (svgs.length > 0) {
    const svgW = svgs.length === 1 ? 500 : 380
    const svgH = 300
    const svgLeft = svgs.length === 1 ? (VP_W - svgW) / 2 : MARGIN
    svgs.forEach((svg, si) => {
      elements.push(svgToImageElement(svg, svgLeft + si * (svgW + 20), contentTop, svgW, svgH))
    })
  }

  // --- HTML tables ---
  const tableEl = slideEl.querySelector('table')
  if (tableEl) {
    const tbl = htmlTableToElement(tableEl, contentTop, theme)
    if (tbl) elements.push(tbl)
  }

  // --- List items (bullet points) ---
  const listItems = slideEl.querySelectorAll(
    '.slide-list li, .slide-toc li, .conclusion-section li, .contribution-section li'
  )
  if (listItems.length > 0) {
    const bullets = Array.from(listItems)
      .map((li) => `• ${li.textContent?.trim() || ''}`)
      .join('\n')
    const listTop = svgs.length > 0 ? contentTop + 310 : contentTop
    const listH = svgs.length > 0 ? 120 : Math.min(420, listItems.length * 36 + 20)
    elements.push(
      makeText({
        text: bullets,
        left: MARGIN,
        top: listTop,
        width: CONTENT_W,
        height: listH,
        fontSize: 16,
        fontColor: theme.fontColor,
        fontName: theme.fontName,
        textType: 'content',
        lineHeight: 1.8
      })
    )
  }

  // --- Comparison items ---
  const compItems = slideEl.querySelectorAll('.comparison-item')
  if (compItems.length > 0) {
    const compW = CONTENT_W / compItems.length - 10
    compItems.forEach((item, ci) => {
      const title = item.querySelector('h4')?.textContent?.trim() || ''
      const points = Array.from(item.querySelectorAll('.pros, .cons, .point, li'))
        .map((el) => el.textContent?.trim() || '')
        .filter(Boolean)
        .join('\n')
      const text = title ? `${title}\n${points}` : points
      elements.push(
        makeText({
          text,
          left: MARGIN + ci * (compW + 10),
          top: contentTop,
          width: compW,
          height: 400,
          fontSize: 14,
          fontColor: theme.fontColor,
          fontName: theme.fontName,
          textType: 'item'
        })
      )
    })
  }

  // --- Paragraphs fallback (if no list/table/svg/comparison found) ---
  const hasContent = listItems.length > 0 || tableEl || svgs.length > 0 || compItems.length > 0
  if (!hasContent && !isCover && slideType !== 'thanks') {
    const paras = slideEl.querySelectorAll('p:not(.slide-number):not(.figure-caption):not(.table-caption)')
    const paraText = Array.from(paras)
      .map((p) => p.textContent?.trim())
      .filter(Boolean)
      .join('\n\n')
    if (paraText) {
      elements.push(
        makeText({
          text: paraText,
          left: MARGIN,
          top: contentTop,
          width: CONTENT_W,
          height: 400,
          fontSize: 16,
          fontColor: theme.fontColor,
          fontName: theme.fontName,
          textType: 'content'
        })
      )
    }
  }

  // --- Captions ---
  const caption = slideEl.querySelector('.figure-caption, .table-caption')
  if (caption?.textContent?.trim()) {
    elements.push(
      makeText({
        text: caption.textContent.trim(),
        left: MARGIN,
        top: 490,
        width: CONTENT_W,
        height: 30,
        fontSize: 12,
        fontColor: '#999',
        fontName: theme.fontName,
        align: 'center'
      })
    )
  }

  // --- Findings (for figure slides) ---
  const findings = slideEl.querySelectorAll('.slide-findings li')
  if (findings.length > 0 && listItems.length === 0) {
    const findText = Array.from(findings)
      .map((li) => `• ${li.textContent?.trim()}`)
      .join('\n')
    elements.push(
      makeText({
        text: findText,
        left: MARGIN,
        top: 420,
        width: CONTENT_W,
        height: 80,
        fontSize: 13,
        fontColor: '#666',
        fontName: theme.fontName,
        lineHeight: 1.6
      })
    )
  }

  // --- Fallback: if still no elements, extract all text ---
  if (elements.length === 0) {
    const allText = slideEl.textContent?.trim() || ''
    if (allText) {
      elements.push(
        makeText({
          text: allText.substring(0, 500),
          left: MARGIN,
          top: 100,
          width: CONTENT_W,
          height: 400,
          fontSize: 16,
          fontColor: theme.fontColor,
          fontName: theme.fontName
        })
      )
    }
  }

  return {
    id: nanoid(10),
    type: mapType(slideType),
    elements,
    background: { type: 'solid', color: theme.backgroundColor }
  }
}
