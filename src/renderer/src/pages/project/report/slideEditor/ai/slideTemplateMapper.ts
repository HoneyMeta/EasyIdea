/**
 * Slide template mapper
 * Loads pre-designed template slides, picks best match for each AI slide,
 * fills content into template elements by matching textType
 */
import { loggerService } from '@logger'
import { getProjectAssetRenderableSrc } from '@renderer/services/AssetReferenceService'
import { nanoid } from 'nanoid'

import type {
  ChartType,
  Slide,
  SlideBackground,
  SlideChartElement,
  SlideElement,
  SlideTableElement,
  SlideTextElement,
  SlideTheme,
  TableCell
} from '../types'
import type {
  AISlide,
  AISlideChart,
  AISlideDiagram,
  AISlideFigure,
  AISlideGenerationResult,
  AISlideSvg,
  AISlideTable
} from './aiSlideTypes'
import { renderDiagramToSvg } from './diagramRenderer'

const logger = loggerService.withContext('SlideTemplateMapper')

// ============ Types ============
type TextType = 'title' | 'content' | 'item' | 'itemTitle' | 'itemNumber' | 'partNumber'

interface TemplateData {
  slides: Slide[]
  theme?: SlideTheme
}

// ============ Template registry ============
// Use import.meta.glob for more reliable JSON loading in Vite
// import: true tells Vite to treat these as ES module imports
const templateModules = import.meta.glob<{ default: unknown }>('../templates/*.json', {
  eager: true,
  import: 'default'
})

// Build the template map from glob results
const TEMPLATE_MAP: Record<string, unknown> = {}
for (const path in templateModules) {
  const mod = templateModules[path]
  // Extract template id from path, e.g. '../templates/template_1.json' -> 'template_1'
  const match = path.match(/\/([^/]+)\.json$/)
  if (match) {
    const id = match[1] === 'template_default' ? 'default' : match[1]
    TEMPLATE_MAP[id] = mod
  }
}

export interface SlideTemplateInfo {
  id: string
  name: string
  themeColor: string
}

export const SLIDE_TEMPLATES: SlideTemplateInfo[] = [
  { id: 'default', name: '科技蓝（默认）', themeColor: '#4361ee' },
  { id: 'template_1', name: '经典红', themeColor: '#9b0000' },
  { id: 'template_2', name: '清新青', themeColor: '#47acc5' },
  { id: 'template_3', name: '优雅紫', themeColor: '#60546f' },
  { id: 'template_4', name: '自然绿', themeColor: '#80937d' },
  { id: 'template_5', name: '活力绿', themeColor: '#00af57' },
  { id: 'template_6', name: '暖棕金', themeColor: '#492d22' },
  { id: 'template_7', name: '典雅金蓝', themeColor: '#003153' },
  { id: 'template_8', name: '天空蓝', themeColor: '#94c7f1' }
]

export function getTemplateData(templateId?: string): TemplateData {
  const raw = TEMPLATE_MAP[templateId || 'default'] || TEMPLATE_MAP.default
  return raw as unknown as TemplateData
}

/**
 * Get a blank slide background from a template.
 * Picks the background from the first "content" type slide in the template.
 */
export function getTemplateContentBackground(templateId?: string): SlideBackground | undefined {
  const tpl = getTemplateData(templateId)
  const contentSlide = (tpl.slides || []).find((s) => s.type === 'content')
  return contentSlide?.background
}

// ============ Helpers ============

function checkTextType(el: SlideElement, type: TextType): boolean {
  if (el.type === 'text' && el.textType === type) return true
  if (el.type === 'shape' && el.text && el.text.type === type) return true
  return false
}

function toRenderableImageSrc(imagePath: unknown): string {
  return getProjectAssetRenderableSrc(imagePath)
}

function getUseableTemplates(templates: Slide[], n: number, type: TextType): Slide[] {
  if (n === 1) {
    const list = templates.filter((slide) => {
      const items = slide.elements.filter((el) => checkTextType(el, type))
      const titles = slide.elements.filter((el) => checkTextType(el, 'title'))
      const texts = slide.elements.filter((el) => checkTextType(el, 'content'))
      return !items.length && titles.length === 1 && texts.length === 1
    })
    if (list.length) return list
  }

  let target: Slide | null = null
  const list = templates.filter((slide) => {
    const len = slide.elements.filter((el) => checkTextType(el, type)).length
    return len >= n
  })
  if (list.length === 0) {
    const sorted = templates.sort((a, b) => {
      const aLen = a.elements.filter((el) => checkTextType(el, type)).length
      const bLen = b.elements.filter((el) => checkTextType(el, type)).length
      return aLen - bLen
    })
    target = sorted[sorted.length - 1]
  } else {
    target = list.reduce((closest, current) => {
      const currentLen = current.elements.filter((el) => checkTextType(el, type)).length
      const closestLen = closest.elements.filter((el) => checkTextType(el, type)).length
      return currentLen - n <= closestLen - n ? current : closest
    })
  }
  return templates.filter((slide) => {
    const len = slide.elements.filter((el) => checkTextType(el, type)).length
    const targetLen = target!.elements.filter((el) => checkTextType(el, type)).length
    return len === targetLen
  })
}

function getAdaptedFontsize(
  text: string,
  fontSize: number,
  fontFamily: string,
  width: number,
  height: number,
  lineHeight: number,
  maxLine: number
): number {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')!
  let newFontSize = fontSize
  const minFontSize = 10

  while (newFontSize >= minFontSize) {
    context.font = `${newFontSize}px ${fontFamily}`
    const textWidth = context.measureText(text).width
    const line = Math.ceil(textWidth / width)
    if (maxLine > 1 && height) {
      // 使用 1.35 倍余量，避免实际渲染时文字顶部/底部被裁切
      const heightOfLine = Math.max(newFontSize, 16) * (newFontSize < 15 ? 1.2 : lineHeight) * 1.35
      const totalHeight = line * heightOfLine
      if (totalHeight <= height) return newFontSize
    }
    if (line <= maxLine) return newFontSize
    const step = newFontSize <= 22 ? 1 : 2
    newFontSize = newFontSize - step
  }
  return minFontSize
}

function getFontInfo(htmlString: string) {
  const fontSizeMatch = htmlString.match(/font-size:\s*(\d+(?:\.\d+)?)\s*px/i)
  const fontFamilyMatch = htmlString.match(/font-family:\s*['"]?([^'";]+)['"]?\s*(?=;|>|$)/i)
  return {
    fontSize: fontSizeMatch ? +fontSizeMatch[1].trim() : 16,
    fontFamily: fontFamilyMatch ? fontFamilyMatch[1].trim() : 'Microsoft Yahei'
  }
}

function getNewTextElement(
  el: SlideElement,
  text: string,
  maxLine: number,
  longestText?: string,
  digitPadding?: boolean
): SlideElement {
  const padding = 12
  const elAny = el as any
  const width = elAny.width - padding * 2 - 4
  const height = elAny.height - padding * 2 - 4
  const lineHeight = el.type === 'text' ? el.lineHeight || 1.5 : 1.2
  let content = el.type === 'text' ? el.content : elAny.text?.content || ''

  const fontInfo = getFontInfo(content)
  const size = getAdaptedFontsize(
    longestText || text,
    fontInfo.fontSize,
    fontInfo.fontFamily,
    width,
    height,
    lineHeight,
    maxLine
  )

  const parser = new DOMParser()
  const doc = parser.parseFromString(content, 'text/html')
  const treeWalker = document.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
  const firstTextNode = treeWalker.nextNode()
  if (firstTextNode) {
    if (digitPadding && firstTextNode.textContent && firstTextNode.textContent.length === 2 && text.length === 1) {
      firstTextNode.textContent = '0' + text
    } else {
      firstTextNode.textContent = text
    }
    let node
    while ((node = treeWalker.nextNode())) {
      node.parentNode?.removeChild(node)
    }
  }
  if (doc.body.innerHTML.indexOf('font-size') === -1) {
    const p = doc.querySelector('p')
    if (p) p.style.fontSize = '16px'
  }
  content = doc.body.innerHTML.replace(/font-size:(.+?)px/g, `font-size: ${size}px`)

  if (el.type === 'text') {
    return { ...el, content, lineHeight: size < 15 ? 1.2 : el.lineHeight } as SlideElement
  }
  return { ...el, text: { ...elAny.text, content } } as SlideElement
}

// ============ Content splitting ============

function splitAISlides(aiSlides: AISlide[]): AISlide[] {
  const result: AISlide[] = []
  for (const slide of aiSlides) {
    if (slide.type === 'content') {
      const items = slide.data.items
      if (items.length >= 5 && items.length <= 6) {
        result.push({ ...slide, data: { ...slide.data, items: items.slice(0, 3) } })
        result.push({ ...slide, data: { ...slide.data, items: items.slice(3) }, offset: 3 })
      } else if (items.length >= 7 && items.length <= 8) {
        result.push({ ...slide, data: { ...slide.data, items: items.slice(0, 4) } })
        result.push({ ...slide, data: { ...slide.data, items: items.slice(4) }, offset: 4 })
      } else if (items.length > 8) {
        result.push({ ...slide, data: { ...slide.data, items: items.slice(0, 4) } })
        result.push({ ...slide, data: { ...slide.data, items: items.slice(4, 8) }, offset: 4 })
        if (items.length > 8) result.push({ ...slide, data: { ...slide.data, items: items.slice(8) }, offset: 8 })
      } else {
        result.push(slide)
      }
    } else if (slide.type === 'contents') {
      const items = slide.data.items
      if (items.length > 10) {
        result.push({ ...slide, data: { items: items.slice(0, 10) } })
        result.push({ ...slide, data: { items: items.slice(10) }, offset: 10 })
      } else {
        result.push(slide)
      }
    } else {
      result.push(slide)
    }
  }
  return result
}

// ============ Main mapper ============

function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]
}

function sortByPosition(elements: SlideElement[]): string[] {
  return [...elements]
    .sort((a, b) => {
      const aIdx = a.left + a.top * 2
      const bIdx = b.left + b.top * 2
      return aIdx - bIdx
    })
    .map((el) => el.id)
}

export function mapAISlidesToSlides(
  result: AISlideGenerationResult,
  templateId?: string
): { slides: Slide[]; theme: SlideTheme } {
  const tpl = getTemplateData(templateId)
  const templateSlides = tpl.slides || []
  const theme: SlideTheme = (tpl.theme as SlideTheme) || {
    backgroundColor: '#ffffff',
    themeColors: ['#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47'],
    fontColor: '#333333',
    fontName: 'Microsoft YaHei',
    outline: { width: 2, color: '#525252', style: 'solid' },
    shadow: { h: 3, v: 3, blur: 2, color: '#808080' }
  }

  // Categorize templates
  const coverTemplates = templateSlides.filter((s) => s.type === 'cover')
  const contentsTemplates = templateSlides.filter((s) => s.type === 'contents')
  const transitionTemplates = templateSlides.filter((s) => s.type === 'transition')
  const contentTemplates = templateSlides.filter((s) => s.type === 'content')
  const endTemplates = templateSlides.filter((s) => s.type === 'end')

  // Pick a fixed transition template
  const transitionTemplate = transitionTemplates.length ? pickRandom(transitionTemplates) : null
  let transitionIndex = 0

  // Get content template background for chart/table slides
  const contentBg = contentTemplates.length ? contentTemplates[0].background : undefined

  // Split content that's too long
  const aiSlides = splitAISlides(result.slides)
  const slides: Slide[] = []

  for (const item of aiSlides) {
    if (item.type === 'cover' && coverTemplates.length) {
      slides.push(buildCoverSlide(pickRandom(coverTemplates), item))
    } else if (item.type === 'contents' && contentsTemplates.length) {
      slides.push(buildContentsSlide(contentsTemplates, item))
    } else if (item.type === 'transition' && transitionTemplate) {
      transitionIndex++
      slides.push(buildTransitionSlide(transitionTemplate, item, transitionIndex))
    } else if (item.type === 'content' && contentTemplates.length) {
      slides.push(buildContentSlide(contentTemplates, item))
    } else if (item.type === 'end' && endTemplates.length) {
      slides.push(buildEndSlide(pickRandom(endTemplates)))
    } else if (item.type === 'chart') {
      slides.push(buildChartSlide(item, theme, contentBg))
    } else if (item.type === 'table') {
      slides.push(buildTableSlide(item, theme, contentBg))
    } else if (item.type === 'figure') {
      slides.push(buildFigureSlide(item, theme, contentBg))
    } else if (item.type === 'svg') {
      slides.push(buildSvgSlide(item, theme, contentBg))
    } else if (item.type === 'diagram') {
      slides.push(buildDiagramSlide(item, theme, contentBg))
    }
  }

  return { slides, theme }
}

// ============ Slide builders ============

function buildCoverSlide(template: Slide, item: AISlide & { type: 'cover' }): Slide {
  const elements = template.elements.map((el) => {
    if (el.type !== 'text' && el.type !== 'shape') return el
    if (checkTextType(el, 'title') && item.data.title) {
      return getNewTextElement(el, item.data.title, 1)
    }
    if (checkTextType(el, 'content') && item.data.text) {
      return getNewTextElement(el, item.data.text, 3)
    }
    return el
  })
  return { ...template, id: nanoid(10), elements }
}

function buildContentsSlide(templates: Slide[], item: AISlide & { type: 'contents' }): Slide {
  const useable = getUseableTemplates(templates, item.data.items.length, 'item')
  const template = pickRandom(useable)

  const sortedNumberItemIds = sortByPosition(template.elements.filter((el) => checkTextType(el, 'itemNumber')))
  const sortedItemIds = sortByPosition(template.elements.filter((el) => checkTextType(el, 'item')))
  const longestText = item.data.items.reduce((a, b) => (b.length > a.length ? b : a), '')

  const unusedElIds: string[] = []
  const unusedGroupIds: string[] = []
  const elements = template.elements
    .map((el) => {
      if (el.type !== 'text' && el.type !== 'shape') return el
      if (checkTextType(el, 'item')) {
        const index = sortedItemIds.findIndex((id) => id === el.id)
        const itemTitle = item.data.items[index]
        if (itemTitle) return getNewTextElement(el, itemTitle, 1, longestText)
        unusedElIds.push(el.id)
        if ('groupId' in el && el.groupId) unusedGroupIds.push(el.groupId as string)
      }
      if (checkTextType(el, 'itemNumber')) {
        const index = sortedNumberItemIds.findIndex((id) => id === el.id)
        const offset = (item as any).offset || 0
        return getNewTextElement(el, String(index + offset + 1), 1, undefined, true)
      }
      return el
    })
    .filter(
      (el) =>
        !unusedElIds.includes(el.id) &&
        !('groupId' in el && el.groupId && unusedGroupIds.includes(el.groupId as string))
    )

  return { ...template, id: nanoid(10), elements }
}

function buildTransitionSlide(template: Slide, item: AISlide & { type: 'transition' }, index: number): Slide {
  const elements = template.elements.map((el) => {
    if (el.type !== 'text' && el.type !== 'shape') return el
    if (checkTextType(el, 'title') && item.data.title) {
      return getNewTextElement(el, item.data.title, 1)
    }
    if (checkTextType(el, 'content') && item.data.text) {
      return getNewTextElement(el, item.data.text, 3)
    }
    if (checkTextType(el, 'partNumber')) {
      return getNewTextElement(el, String(index), 1, undefined, true)
    }
    return el
  })
  return { ...template, id: nanoid(10), elements }
}

function buildContentSlide(templates: Slide[], item: AISlide & { type: 'content' }): Slide {
  const useable = getUseableTemplates(templates, item.data.items.length, 'item')
  const template = pickRandom(useable)

  const sortedTitleItemIds = sortByPosition(template.elements.filter((el) => checkTextType(el, 'itemTitle')))
  const sortedTextItemIds = sortByPosition(template.elements.filter((el) => checkTextType(el, 'item')))
  const sortedNumberItemIds = sortByPosition(template.elements.filter((el) => checkTextType(el, 'itemNumber')))

  const itemTitles = item.data.items.map((i) => i.title).filter(Boolean)
  const itemTexts = item.data.items.map((i) => i.text).filter(Boolean)
  const longestTitle = itemTitles.reduce((a, b) => (b.length > a.length ? b : a), '')
  const longestText = itemTexts.reduce((a, b) => (b.length > a.length ? b : a), '')

  const elements = template.elements.map((el) => {
    if (el.type !== 'text' && el.type !== 'shape') return el

    if (item.data.items.length === 1) {
      const contentItem = item.data.items[0]
      if (checkTextType(el, 'content') && contentItem.text) {
        return getNewTextElement(el, contentItem.text, 6)
      }
    } else {
      if (checkTextType(el, 'itemTitle')) {
        const index = sortedTitleItemIds.findIndex((id) => id === el.id)
        const contentItem = item.data.items[index]
        if (contentItem?.title) return getNewTextElement(el, contentItem.title, 1, longestTitle)
      }
      if (checkTextType(el, 'item')) {
        const index = sortedTextItemIds.findIndex((id) => id === el.id)
        const contentItem = item.data.items[index]
        if (contentItem?.text) return getNewTextElement(el, contentItem.text, 4, longestText)
      }
      if (checkTextType(el, 'itemNumber')) {
        const index = sortedNumberItemIds.findIndex((id) => id === el.id)
        const offset = (item as any).offset || 0
        return getNewTextElement(el, String(index + offset + 1), 1, undefined, true)
      }
    }
    if (checkTextType(el, 'title') && item.data.title) {
      return getNewTextElement(el, item.data.title, 1)
    }
    return el
  })
  return { ...template, id: nanoid(10), elements }
}

function buildEndSlide(template: Slide): Slide {
  return { ...template, id: nanoid(10), elements: [...template.elements] }
}

function buildChartSlide(item: AISlideChart, theme: SlideTheme, templateBg?: SlideBackground): Slide {
  const titleEl: SlideTextElement = {
    id: nanoid(10),
    type: 'text',
    left: 60,
    top: 25,
    width: 880,
    height: 50,
    rotate: 0,
    content: `<p style="font-size: 24px; font-weight: bold; color: ${theme.fontColor};">${item.data.title}</p>`,
    defaultFontName: theme.fontName || 'Microsoft YaHei',
    defaultColor: theme.fontColor || '#333',
    textType: 'title'
  }

  const chartTypeMap: Record<string, ChartType> = {
    bar: 'bar',
    column: 'bar',
    line: 'line',
    pie: 'pie',
    ring: 'ring',
    area: 'area',
    radar: 'radar'
  }

  const chartEl: SlideChartElement = {
    id: nanoid(10),
    type: 'chart',
    left: 60,
    top: 90,
    width: 580,
    height: 420,
    rotate: 0,
    chartType: chartTypeMap[item.data.chartType] || 'bar',
    data: {
      labels: item.data.labels,
      legends: item.data.legends,
      series: item.data.series
    },
    options: {},
    themeColors: theme.themeColors
  }

  const elements: SlideElement[] = [titleEl, chartEl]

  if (item.data.description) {
    const descEl: SlideTextElement = {
      id: nanoid(10),
      type: 'text',
      left: 660,
      top: 200,
      width: 280,
      height: 200,
      rotate: 0,
      content: `<p style="font-size: 14px; color: ${theme.fontColor};">${item.data.description}</p>`,
      defaultFontName: theme.fontName || 'Microsoft YaHei',
      defaultColor: theme.fontColor || '#333'
    }
    elements.push(descEl)
  }

  return {
    id: nanoid(10),
    type: 'content',
    elements,
    background: templateBg || { type: 'solid', color: theme.backgroundColor }
  }
}

function buildTableSlide(item: AISlideTable, theme: SlideTheme, templateBg?: SlideBackground): Slide {
  const titleEl: SlideTextElement = {
    id: nanoid(10),
    type: 'text',
    left: 60,
    top: 25,
    width: 880,
    height: 50,
    rotate: 0,
    content: `<p style="font-size: 24px; font-weight: bold; color: ${theme.fontColor};">${item.data.title}</p>`,
    defaultFontName: theme.fontName || 'Microsoft YaHei',
    defaultColor: theme.fontColor || '#333',
    textType: 'title'
  }

  const colCount = item.data.headers.length
  const rowCount = item.data.rows.length + 1
  const colWidth = 880 / colCount

  const headerCells: TableCell[] = item.data.headers.map((h) => ({
    id: nanoid(10),
    colspan: 1,
    rowspan: 1,
    text: h,
    style: { bold: true, color: '#ffffff', backcolor: theme.themeColors[0] || '#4472c4', align: 'center' }
  }))

  const dataCells: TableCell[][] = item.data.rows.map((row, ri) =>
    row.map((cell) => ({
      id: nanoid(10),
      colspan: 1,
      rowspan: 1,
      text: cell,
      style: {
        color: theme.fontColor || '#333',
        backcolor: ri % 2 === 0 ? '#f8f9fa' : '#ffffff',
        align: 'center'
      }
    }))
  )

  const tableEl: SlideTableElement = {
    id: nanoid(10),
    type: 'table',
    left: 60,
    top: 90,
    width: 880,
    height: Math.min(420, rowCount * 45),
    rotate: 0,
    data: [headerCells, ...dataCells],
    colWidths: Array(colCount).fill(colWidth / 880),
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

  const elements: SlideElement[] = [titleEl, tableEl]

  if (item.data.description) {
    const descEl: SlideTextElement = {
      id: nanoid(10),
      type: 'text',
      left: 60,
      top: Math.min(420, rowCount * 45) + 100,
      width: 880,
      height: 40,
      rotate: 0,
      content: `<p style="font-size: 13px; color: #6b7280;">${item.data.description}</p>`,
      defaultFontName: theme.fontName || 'Microsoft YaHei',
      defaultColor: '#6b7280'
    }
    elements.push(descEl)
  }

  return {
    id: nanoid(10),
    type: 'content',
    elements,
    background: templateBg || { type: 'solid', color: theme.backgroundColor }
  }
}

function buildFigureSlide(item: AISlideFigure, theme: SlideTheme, templateBg?: SlideBackground): Slide {
  const titleEl: SlideTextElement = {
    id: nanoid(10),
    type: 'text',
    left: 60,
    top: 25,
    width: 880,
    height: 50,
    rotate: 0,
    content: `<p style="font-size: 24px; font-weight: bold; color: ${theme.fontColor};">${item.data.title}</p>`,
    defaultFontName: theme.fontName || 'Microsoft YaHei',
    defaultColor: theme.fontColor || '#333',
    textType: 'title'
  }

  const imageSrc = toRenderableImageSrc(item.data.asset || item.data.imagePath)
  const imageEl: SlideElement = {
    id: nanoid(10),
    type: 'image',
    left: 60,
    top: 90,
    width: 580,
    height: 360,
    rotate: 0,
    fixedRatio: false,
    src: imageSrc
  }

  const elements: SlideElement[] = [titleEl, imageEl]

  if (item.data.caption) {
    elements.push({
      id: nanoid(10),
      type: 'text',
      left: 60,
      top: 465,
      width: 580,
      height: 44,
      rotate: 0,
      content: `<p style="font-size: 13px; color: #6b7280;">${item.data.caption}</p>`,
      defaultFontName: theme.fontName || 'Microsoft YaHei',
      defaultColor: '#6b7280'
    })
  }

  if (item.data.description) {
    elements.push({
      id: nanoid(10),
      type: 'text',
      left: 660,
      top: 180,
      width: 280,
      height: 220,
      rotate: 0,
      content: `<p style="font-size: 14px; color: ${theme.fontColor};">${item.data.description}</p>`,
      defaultFontName: theme.fontName || 'Microsoft YaHei',
      defaultColor: theme.fontColor || '#333'
    })
  }

  return {
    id: nanoid(10),
    type: 'content',
    elements,
    background: templateBg || { type: 'solid', color: theme.backgroundColor }
  }
}

function buildSvgSlide(item: AISlideSvg, theme: SlideTheme, templateBg?: SlideBackground): Slide {
  const titleEl: SlideTextElement = {
    id: nanoid(10),
    type: 'text',
    left: 60,
    top: 25,
    width: 880,
    height: 50,
    rotate: 0,
    content: `<p style="font-size: 24px; font-weight: bold; color: ${theme.fontColor};">${item.data.title}</p>`,
    defaultFontName: theme.fontName || 'Microsoft YaHei',
    defaultColor: theme.fontColor || '#333',
    textType: 'title'
  }

  // Convert SVG to data URI for image element with error handling
  let svgBase64: string
  try {
    const svgData = (item.data.svg || '').trim()
    if (!svgData || !svgData.includes('<svg')) {
      throw new Error('Invalid SVG data: missing or malformed SVG content')
    }
    svgBase64 =
      typeof btoa === 'function'
        ? `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svgData)))}`
        : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgData)}`
  } catch (error) {
    logger.warn('Build SVG slide failed', error as Error)
    const fallbackSvg = `<svg viewBox="0 0 580 400" xmlns="http://www.w3.org/2000/svg" style="background: #f9fafb">
      <rect x="0" y="0" width="580" height="400" fill="#f9fafb" stroke="#e5e7eb" stroke-width="2" stroke-dasharray="8,4" rx="8"/>
      <text x="290" y="180" text-anchor="middle" fill="#9ca3af" font-size="16" font-family="Microsoft YaHei, sans-serif">📊 SVG 加载失败</text>
      <text x="290" y="210" text-anchor="middle" fill="#d1d5db" font-size="12" font-family="Microsoft YaHei, sans-serif">${item.data.title || '图表'}</text>
      <text x="290" y="240" text-anchor="middle" fill="#e5e7eb" font-size="10" font-family="Microsoft YaHei, sans-serif">请尝试重新生成或手动编辑</text>
    </svg>`
    svgBase64 =
      typeof btoa === 'function'
        ? `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(fallbackSvg)))}`
        : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(fallbackSvg)}`
  }

  const imgEl: SlideElement = {
    id: nanoid(10),
    type: 'image',
    left: 60,
    top: 90,
    width: 580,
    height: 400,
    rotate: 0,
    fixedRatio: false,
    src: svgBase64
  }

  const elements: SlideElement[] = [titleEl, imgEl]

  if (item.data.description) {
    const descEl: SlideTextElement = {
      id: nanoid(10),
      type: 'text',
      left: 660,
      top: 200,
      width: 280,
      height: 200,
      rotate: 0,
      content: `<p style="font-size: 14px; color: ${theme.fontColor};">${item.data.description}</p>`,
      defaultFontName: theme.fontName || 'Microsoft YaHei',
      defaultColor: theme.fontColor || '#333'
    }
    elements.push(descEl)
  }

  return {
    id: nanoid(10),
    type: 'content',
    elements,
    background: templateBg || { type: 'solid', color: theme.backgroundColor }
  }
}

function buildDiagramSlide(item: AISlideDiagram, theme: SlideTheme, templateBg?: SlideBackground): Slide {
  const titleEl: SlideTextElement = {
    id: nanoid(10),
    type: 'text',
    left: 60,
    top: 25,
    width: 880,
    height: 50,
    rotate: 0,
    content: `<p style="font-size: 24px; font-weight: bold; color: ${theme.fontColor};">${item.data.title}</p>`,
    defaultFontName: theme.fontName || 'Microsoft YaHei',
    defaultColor: theme.fontColor || '#333',
    textType: 'title'
  }

  let svgBase64: string
  try {
    // Validate diagram data before rendering
    const diagram = item.data.diagram
    if (!diagram || !Array.isArray(diagram.nodes) || diagram.nodes.length === 0) {
      throw new Error('Invalid diagram data: nodes array is empty or missing')
    }
    const svgData = renderDiagramToSvg(diagram)
    svgBase64 =
      typeof btoa === 'function'
        ? `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svgData)))}`
        : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgData)}`
  } catch (error) {
    // Generate a fallback error placeholder SVG
    const errorMsg = error instanceof Error ? error.message : 'Diagram render failed'
    logger.warn('Build diagram slide failed', error instanceof Error ? error : new Error(errorMsg))
    const fallbackSvg = `<svg viewBox="0 0 580 400" xmlns="http://www.w3.org/2000/svg" style="background: #f9fafb">
      <rect x="0" y="0" width="580" height="400" fill="#f9fafb" stroke="#e5e7eb" stroke-width="2" stroke-dasharray="8,4" rx="8"/>
      <text x="290" y="180" text-anchor="middle" fill="#9ca3af" font-size="16" font-family="Microsoft YaHei, sans-serif">📊 图表生成失败</text>
      <text x="290" y="210" text-anchor="middle" fill="#d1d5db" font-size="12" font-family="Microsoft YaHei, sans-serif">${item.data.title || '架构图'}</text>
      <text x="290" y="240" text-anchor="middle" fill="#e5e7eb" font-size="10" font-family="Microsoft YaHei, sans-serif">请尝试重新生成或手动编辑</text>
    </svg>`
    svgBase64 =
      typeof btoa === 'function'
        ? `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(fallbackSvg)))}`
        : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(fallbackSvg)}`
  }

  const imgEl: SlideElement = {
    id: nanoid(10),
    type: 'image',
    left: 60,
    top: 90,
    width: 580,
    height: 400,
    rotate: 0,
    fixedRatio: false,
    src: svgBase64
  }

  const elements: SlideElement[] = [titleEl, imgEl]

  if (item.data.description) {
    const descEl: SlideTextElement = {
      id: nanoid(10),
      type: 'text',
      left: 660,
      top: 200,
      width: 280,
      height: 200,
      rotate: 0,
      content: `<p style="font-size: 14px; color: ${theme.fontColor};">${item.data.description}</p>`,
      defaultFontName: theme.fontName || 'Microsoft YaHei',
      defaultColor: theme.fontColor || '#333'
    }
    elements.push(descEl)
  }

  return {
    id: nanoid(10),
    type: 'content',
    elements,
    background: templateBg || { type: 'solid', color: theme.backgroundColor }
  }
}
