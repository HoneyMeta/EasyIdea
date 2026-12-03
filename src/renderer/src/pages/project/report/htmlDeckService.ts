import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import type {
  Project,
  ReportDeckManifest,
  ReportDeckManifestAsset,
  ReportDeckManifestSlide,
  ReportItem,
  ReportStylePreset
} from '@renderer/types/easyidea'
import { toPng } from 'html-to-image'
import katex from 'katex'
import { nanoid } from 'nanoid'
import { PDFDocument } from 'pdf-lib'
import pptxgen from 'pptxgenjs'

import {
  CUSTOM_REPORT_STYLE_ID,
  getCustomReportStylePreset,
  getReportStylePreset,
  normalizeReportStyleId,
  REPORT_STYLE_PRESETS
} from './reportStyles'
import type {
  Slide,
  SlideElement,
  SlideImageElement,
  SlideLatexElement,
  SlideShapeElement,
  SlideTableElement,
  SlideTextElement,
  SlideTheme,
  TableCell
} from './slideEditor/types'

const logger = loggerService.withContext('ReportHtmlDeckService')

export const REPORT_DECK_CANVAS = {
  widthPt: 960 as const,
  heightPt: 540 as const,
  editorWidthPx: 1000,
  editorHeightPx: 562.5,
  renderWidthPx: 1280,
  renderHeightPx: 720
}
export const REPORT_DECK_SAVED_EVENT = 'easyidea:report-deck-saved'

const PT_TO_EDITOR_PX = REPORT_DECK_CANVAS.editorWidthPx / REPORT_DECK_CANVAS.widthPt
const PX_TO_EDITOR_PX = REPORT_DECK_CANVAS.editorWidthPx / REPORT_DECK_CANVAS.renderWidthPx
const EDITOR_PX_PER_INCH = REPORT_DECK_CANVAS.editorWidthPx / 13.333333
export const REPORT_DECK_SYNC_VERSION = 6
const REPORT_SLIDE_CANVAS_STYLE_ID = 'easyidea-slide-canvas-style'
const SVG_LAYOUT_STYLE_PROPS = new Set([
  'position',
  'left',
  'top',
  'right',
  'bottom',
  'inset',
  'margin',
  'margin-left',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'width',
  'height'
])

export interface HtmlDeckSlideInput {
  id?: string
  title?: string
  html: string
  speakerNotes?: string
}

export interface HtmlDeckAssetInput extends ReportDeckManifestAsset {}

export interface ReportDeckValidationIssue {
  level: 'error' | 'warning'
  slideIndex: number
  code: string
  message: string
}

export interface ReportDeckValidationResult {
  success: boolean
  valid: boolean
  issueCount: number
  errorCount: number
  warningCount: number
  issues: ReportDeckValidationIssue[]
}

export interface HtmlDeckToSlidesResult {
  slides: Slide[]
  theme: SlideTheme
  warnings: string[]
}

export interface ReportSaveHtmlDeckRequest {
  itemId: string
  styleId?: string
  customStylePrompt?: string
  suppressUiRefresh?: boolean
  updatedAt?: string
  mode?: 'replace' | 'append'
  slides: HtmlDeckSlideInput[]
  assets?: HtmlDeckAssetInput[]
}

export interface ReportSaveHtmlDeckResult {
  success: boolean
  itemId?: string
  styleId?: string
  deckDir?: string
  indexPath?: string
  manifestPath?: string
  slideCount?: number
  updatedAt?: string
  warnings?: string[]
  validation?: ReportDeckValidationResult
  error?: string
}

export interface ReportUpdateHtmlDeckSpeakerNotesResult {
  success: boolean
  itemId: string
  updatedAt?: string
  error?: string
}

export function normalizeReportSpeakerNotesInput(
  rawNotes: unknown,
  slideCount?: number,
  options?: { keepEmptyContent?: boolean; indexBase?: 'auto' | 'zero' | 'one' }
): Array<{ slideIndex: number; content: string }> {
  if (!Array.isArray(rawNotes)) return []
  const mapped = rawNotes
    .map((note) => {
      const raw = note as Record<string, unknown>
      const rawIndex = raw.slideIndex ?? raw.pageIndex ?? raw.pageNumber ?? raw.page
      const rawContent = raw.content ?? raw.speakerNotes ?? raw.notes ?? raw.note ?? raw.text ?? raw.remark
      return {
        slideIndex: Number(rawIndex),
        content: String(rawContent || '').trim()
      }
    })
    .filter(
      (note) => Number.isInteger(note.slideIndex) && note.slideIndex >= 0 && (options?.keepEmptyContent || note.content)
    )

  const boundedSlideCount = Number.isInteger(slideCount) && Number(slideCount) > 0 ? Number(slideCount) : undefined
  const indexBase = options?.indexBase || 'auto'
  const looksOneBased =
    indexBase === 'one' ||
    (indexBase === 'auto' &&
      Boolean(boundedSlideCount) &&
      mapped.length > 0 &&
      !mapped.some((note) => note.slideIndex === 0) &&
      mapped.every((note) => note.slideIndex <= Number(boundedSlideCount)))

  return mapped
    .map((note) => ({
      slideIndex: looksOneBased ? note.slideIndex - 1 : note.slideIndex,
      content: note.content
    }))
    .filter(
      (note) =>
        note.slideIndex >= 0 &&
        (!boundedSlideCount || note.slideIndex < boundedSlideCount) &&
        (options?.keepEmptyContent || note.content)
    )
    .sort((left, right) => left.slideIndex - right.slideIndex)
}

export interface ReportDeckReadResult {
  success: boolean
  itemId: string
  styleId?: string
  customStylePrompt?: string
  deckDir?: string
  indexPath?: string
  manifest?: ReportDeckManifest
  slides?: Array<ReportDeckManifestSlide & { html?: string }>
  assets?: ReportDeckManifestAsset[]
  error?: string
}

export interface ReportDeckExportResult {
  success: boolean
  itemId: string
  format: 'pptx' | 'pdf' | 'html'
  outputPath?: string
  strategy?: 'html-to-editable-pptx' | 'html' | 'pdf-raster'
  warnings?: string[]
  error?: string
}

type PptxColor = {
  color: string
  alpha: number
  transparency?: number
}

type PptxRect = {
  x: number
  y: number
  w: number
  h: number
}

type PptxImageSource = {
  data?: string
  path?: string
}

type PptxTextRun = {
  text: string
  options: Record<string, unknown>
}

const MANUAL_BULLET_TEXT_RE = /^[•\-*▪▸○●◆◇■□]\s/

export interface ReportDeckSnapshotResult {
  success: boolean
  itemId: string
  releaseId: string
  deckDir?: string
  htmlFilePath?: string
  warnings?: string[]
  error?: string
}

function normalizePath(path: string): string {
  return String(path || '')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
}

function joinPath(...parts: string[]): string {
  const [first, ...rest] = parts.map((part) => String(part || '').trim()).filter(Boolean)
  if (!first) return ''
  return normalizePath(
    [first.replace(/[\\/]+$/g, ''), ...rest.map((part) => part.replace(/^[\\/]+|[\\/]+$/g, ''))].join('/')
  )
}

function getDirName(filePath: string): string {
  const normalized = normalizePath(filePath)
  const idx = normalized.lastIndexOf('/')
  return idx >= 0 ? normalized.slice(0, idx) : ''
}

function isExternalResource(value: string): boolean {
  return /^(data:|https?:|blob:|file:)/i.test(String(value || '').trim())
}

function isAbsolutePath(value: string): boolean {
  return /^[a-zA-Z]:\//.test(normalizePath(value)) || normalizePath(value).startsWith('/')
}

function resolveDeckResourcePath(deckDir: string, resourcePath: string, relativeDir = ''): string | null {
  const normalized = normalizePath(String(resourcePath || '').trim()).replace(/^\.\/+/, '')
  if (!normalized || normalized.startsWith('#') || isExternalResource(normalized)) return null
  if (normalized.split('/').includes('..')) return null
  if (isAbsolutePath(normalized)) return normalized
  return joinPath(deckDir, relativeDir, normalized)
}

function slugify(value: string, fallback: string): string {
  const slug = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
  return slug || fallback
}

function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function isDarkSlideBackground(hex?: string): boolean {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || '').trim())
  if (!match) return false
  const int = Number.parseInt(match[1], 16)
  const r = (int >> 16) & 255
  const g = (int >> 8) & 255
  const b = int & 255
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.5
}

function buildSlidePaletteTokens(style?: ReportStylePreset): {
  accent: string
  bg: string
  ink: string
  muted: string
  surface: string
  border: string
} {
  const accent = style?.accentColor || '#2563eb'
  const bg = style?.backgroundColor || '#ffffff'
  const dark = isDarkSlideBackground(bg)
  return {
    accent,
    bg,
    ink: dark ? '#f4f4f5' : '#0f172a',
    muted: dark ? 'rgba(244, 244, 245, 0.72)' : '#5b6b7f',
    surface: dark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.04)',
    border: dark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(15, 23, 42, 0.12)'
  }
}

function buildReportSlideCanvasCss(style?: ReportStylePreset): string {
  const palette = buildSlidePaletteTokens(style)
  // 注意：基础排版默认值统一使用 :where()（特异性为 0），任何 AI 生成的内联样式或元素选择器都能覆盖它，
  // 因此既能给"裸 HTML"一个体面的默认外观，又不会破坏已精心排版的页面与 PPTX 导出逻辑。
  return `
  *, *::before, *::after { box-sizing: border-box; }
  :root {
    --ei-accent: ${palette.accent};
    --ei-bg: ${palette.bg};
    --ei-ink: ${palette.ink};
    --ei-muted: ${palette.muted};
    --ei-surface: ${palette.surface};
    --ei-border: ${palette.border};
  }
  html {
    background: ${palette.bg};
    color-scheme: light;
  }
  html, body {
    display: block !important;
    margin: 0 !important;
    padding: 0 !important;
    width: ${REPORT_DECK_CANVAS.renderWidthPx}px !important;
    height: ${REPORT_DECK_CANVAS.renderHeightPx}px !important;
    min-width: ${REPORT_DECK_CANVAS.renderWidthPx}px !important;
    min-height: ${REPORT_DECK_CANVAS.renderHeightPx}px !important;
    max-width: ${REPORT_DECK_CANVAS.renderWidthPx}px !important;
    max-height: ${REPORT_DECK_CANVAS.renderHeightPx}px !important;
    overflow: hidden !important;
  }
  body {
    position: relative !important;
    color-scheme: light;
  }
  p, h1, h2, h3, h4, h5, h6, li { margin: 0; letter-spacing: 0; }
  img { max-width: 100%; display: block; }
  :where(body) {
    background: var(--ei-bg);
    color: var(--ei-ink);
    font-family: "Microsoft YaHei", "PingFang SC", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif;
    font-size: 20px;
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
  }
  :where(h1) { font-size: 44px; font-weight: 800; line-height: 1.12; color: var(--ei-ink); }
  :where(h2) { font-size: 30px; font-weight: 700; line-height: 1.18; color: var(--ei-ink); }
  :where(h3) { font-size: 23px; font-weight: 700; line-height: 1.25; color: var(--ei-ink); }
  :where(h4, h5, h6) { font-size: 19px; font-weight: 600; line-height: 1.3; color: var(--ei-ink); }
  :where(p, li) { font-size: 20px; line-height: 1.6; color: var(--ei-ink); }
  :where(small) { font-size: 15px; color: var(--ei-muted); }
  :where(strong, b) { font-weight: 700; }
  :where(a) { color: var(--ei-accent); text-decoration: none; }
  :where(ul, ol) { padding-left: 1.35em; }
  :where(blockquote) { margin: 0; border-left: 3px solid var(--ei-accent); padding-left: 16px; color: var(--ei-muted); }
  :where(code) { font-family: "JetBrains Mono", "Cascadia Code", Consolas, monospace; font-size: 0.9em; background: var(--ei-surface); padding: 2px 6px; border-radius: 4px; }
  :where(hr) { border: 0; border-top: 1px solid var(--ei-border); margin: 12px 0; }
`
}

export function normalizeReportSlideHtmlDocument(params: {
  html: string
  title?: string
  slideId?: string
  style?: ReportStylePreset
}): string {
  const raw = String(params.html || '').trim()
  const title = String(params.title || 'EasyIdea Slide').trim() || 'EasyIdea Slide'
  const slideId = String(params.slideId || '').trim()
  const canvasStyle = `<style id="${REPORT_SLIDE_CANVAS_STYLE_ID}">${buildReportSlideCanvasCss(params.style)}</style>`

  if (typeof DOMParser === 'undefined') {
    const withDocument = /<html[\s>]/i.test(raw)
      ? raw
      : `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>${escapeHtml(
          title
        )}</title></head><body data-slide-root="true">${raw}</body></html>`
    const withHtmlId = slideId
      ? withDocument.replace(/<html([^>]*)>/i, (_match, attrs: string) => {
          const cleanedAttrs = String(attrs || '').replace(/\sdata-easyidea-slide-id=(["']).*?\1/gi, '')
          return `<html${cleanedAttrs} data-easyidea-slide-id="${escapeHtml(slideId)}">`
        })
      : withDocument
    if (/<\/head>/i.test(withHtmlId)) return withHtmlId.replace(/<\/head>/i, `${canvasStyle}</head>`)
    if (/<html[^>]*>/i.test(withHtmlId))
      return withHtmlId.replace(/<html([^>]*)>/i, `<html$1><head>${canvasStyle}</head>`)
    return `<!DOCTYPE html><html lang="zh-CN"><head>${canvasStyle}</head><body data-slide-root="true">${withHtmlId}</body></html>`
  }

  const parser = new DOMParser()
  const doc = parser.parseFromString(raw || '<!DOCTYPE html><html><head></head><body></body></html>', 'text/html')
  const html = doc.documentElement
  if (!html.getAttribute('lang')) html.setAttribute('lang', 'zh-CN')
  if (slideId) html.setAttribute('data-easyidea-slide-id', slideId)

  let head = doc.head
  if (!head) {
    head = doc.createElement('head')
    html.insertBefore(head, doc.body || null)
  }
  let body = doc.body
  if (!body) {
    body = doc.createElement('body')
    html.appendChild(body)
  }
  if (!body.hasAttribute('data-slide-root')) body.setAttribute('data-slide-root', 'true')

  if (!head.querySelector('meta[charset]')) {
    const charset = doc.createElement('meta')
    charset.setAttribute('charset', 'UTF-8')
    head.insertBefore(charset, head.firstChild)
  }
  if (!head.querySelector('meta[name="viewport"]')) {
    const viewport = doc.createElement('meta')
    viewport.setAttribute('name', 'viewport')
    viewport.setAttribute('content', 'width=1280,height=720,initial-scale=1')
    head.appendChild(viewport)
  }
  if (!head.querySelector('title')) {
    const titleElement = doc.createElement('title')
    titleElement.textContent = title
    head.appendChild(titleElement)
  }

  for (const existing of Array.from(head.querySelectorAll(`#${REPORT_SLIDE_CANVAS_STYLE_ID}`))) {
    existing.remove()
  }
  const styleElement = doc.createElement('style')
  styleElement.id = REPORT_SLIDE_CANVAS_STYLE_ID
  styleElement.textContent = buildReportSlideCanvasCss(params.style)
  head.appendChild(styleElement)

  return `<!DOCTYPE html>\n${html.outerHTML}`
}

function jsonForScript(value: unknown): string {
  return JSON.stringify(value ?? null)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
}

function textFromHtml(value: string): string {
  return String(value || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function stripHtml(value: string): string {
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(String(value || ''), 'text/html')
    for (const formula of Array.from(doc.body.querySelectorAll('[data-easyidea-latex]'))) {
      formula.textContent = formula.getAttribute('data-easyidea-latex') || formula.textContent || ''
    }
    return (doc.body?.textContent || '').replace(/\s+/g, ' ').trim()
  }
  return textFromHtml(value)
}

function parseStyleDeclaration(rawValue: string | null | undefined): Record<string, string> {
  const raw = String(rawValue || '')
  const style: Record<string, string> = {}
  for (const chunk of raw.split(';')) {
    const idx = chunk.indexOf(':')
    if (idx <= 0) continue
    const key = chunk.slice(0, idx).trim().toLowerCase()
    const value = chunk.slice(idx + 1).trim()
    if (key && value) style[key] = value
  }
  return style
}

function parseStyleAttribute(element: Element | null | undefined): Record<string, string> {
  return parseStyleDeclaration(element?.getAttribute?.('style'))
}

function serializeStyleDeclaration(style: Record<string, string>): string {
  return Object.entries(style)
    .filter(([, value]) => String(value || '').trim())
    .map(([key, value]) => `${key}: ${value}`)
    .join('; ')
}

function getDocumentStyleRules(doc: Document): Array<{ selectors: string[]; declarations: Record<string, string> }> {
  const css = extractHeadStyles(doc)
  const rules: Array<{ selectors: string[]; declarations: Record<string, string> }> = []
  for (const match of css.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
    const selectorText = match[1] || ''
    if (selectorText.includes('@')) continue
    const selectors = selectorText
      .split(',')
      .map((selector) => selector.trim())
      .filter(Boolean)
    const declarations = parseStyleDeclaration(match[2])
    if (selectors.length && Object.keys(declarations).length) rules.push({ selectors, declarations })
  }
  return rules
}

function matchesSimpleSelector(element: Element, selector: string): boolean {
  const normalized = selector.trim().replace(/:(first|last)-child/g, '')
  if (!normalized || normalized.includes('@')) return false
  try {
    if (element.matches(normalized)) return true
  } catch {
    // Fall through to the small manual matcher for simple selectors.
  }
  if (/[\s>+~]/.test(normalized) || normalized.includes(':')) return false
  const tagName = element.tagName.toLowerCase()
  const id = element.getAttribute('id')
  const classes = Array.from(element.classList || [])
  if (normalized === '*' || normalized === tagName) return true
  if (normalized.startsWith('#')) return id === normalized.slice(1)
  if (normalized.startsWith('.')) return classes.includes(normalized.slice(1))
  if (/^[a-z][\w-]*\.[\w-]+$/i.test(normalized)) {
    const [tag, className] = normalized.split('.')
    return tagName === tag.toLowerCase() && classes.includes(className)
  }
  if (/^[a-z][\w-]*#[\w-]+$/i.test(normalized)) {
    const [tag, selectorId] = normalized.split('#')
    return tagName === tag.toLowerCase() && id === selectorId
  }
  if (/^\[[\w-]+(?:=["'][^"']+["'])?\]$/.test(normalized)) {
    const attr = normalized.replace(/^\[|\]$/g, '').split('=')[0]
    return element.hasAttribute(attr)
  }
  return false
}

function getElementStyle(element: Element | null | undefined): Record<string, string> {
  if (!element) return {}
  const ruleStyle = getDocumentStyleRules(element.ownerDocument).reduce<Record<string, string>>((acc, rule) => {
    if (rule.selectors.some((selector) => matchesSimpleSelector(element, selector))) {
      return { ...acc, ...rule.declarations }
    }
    return acc
  }, {})
  return { ...ruleStyle, ...parseStyleAttribute(element) }
}

function parseCssLength(value: string | undefined, relative = REPORT_DECK_CANVAS.editorWidthPx): number | null {
  const raw = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s*!important\s*$/i, '')
    .trim()
  if (!raw || raw === 'auto') return null
  const numeric = Number.parseFloat(raw)
  if (!Number.isFinite(numeric)) return null
  if (raw.endsWith('pt')) return numeric * PT_TO_EDITOR_PX
  if (raw.endsWith('px')) return numeric * PX_TO_EDITOR_PX
  if (raw.endsWith('in')) return numeric * EDITOR_PX_PER_INCH
  if (raw.endsWith('%')) return (numeric / 100) * relative
  return numeric
}

function parseSvgPresentationLength(
  value: string | null | undefined,
  relative = REPORT_DECK_CANVAS.editorWidthPx
): number | null {
  const raw = String(value || '').trim()
  if (!raw) return null
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) return Number(raw) * PT_TO_EDITOR_PX
  return parseCssLength(raw, relative)
}

function rgbCssToHex(value: string): string | null {
  const match = value.trim().match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i)
  if (!match) return null
  const alpha = match[4] === undefined ? 1 : Number(match[4])
  if (!Number.isFinite(alpha) || alpha <= 0.01) return null
  const toHex = (raw: string) =>
    Math.max(0, Math.min(255, Math.round(Number(raw))))
      .toString(16)
      .padStart(2, '0')
  return `#${toHex(match[1])}${toHex(match[2])}${toHex(match[3])}`
}

function normalizeColor(value: string | undefined, fallback: string): string {
  const raw = String(value || '').trim()
  if (
    !raw ||
    raw === 'inherit' ||
    raw === 'initial' ||
    raw === 'transparent' ||
    /^rgba?\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)$/i.test(raw) ||
    /^rgba\([^)]*,\s*0\s*\)$/i.test(raw)
  ) {
    return fallback
  }
  const hex = rgbCssToHex(raw)
  if (hex) return hex
  return raw
}

function normalizePptxColor(value: string | undefined, fallback = '#000000'): PptxColor {
  const makeFallback = (): PptxColor => {
    const rawFallback = String(fallback || '#000000').trim()
    if (rawFallback === value) return { color: '000000', alpha: 1 }
    if (rawFallback && rawFallback !== '#000000') return normalizePptxColor(rawFallback, '#000000')
    return { color: '000000', alpha: 1 }
  }
  const fallbackColor = makeFallback()
  const raw = String(value || '').trim()
  if (!raw || raw === 'inherit' || raw === 'initial') return fallbackColor
  if (raw === 'transparent') return { color: fallbackColor.color, alpha: 0, transparency: 100 }

  const hexMatch = raw.match(/^#([0-9a-f]{3,8})$/i)
  if (hexMatch) {
    const hex = hexMatch[1]
    const expand = (chunk: string) =>
      chunk
        .split('')
        .map((char) => `${char}${char}`)
        .join('')
    const rgb =
      hex.length === 3 || hex.length === 4 ? expand(hex.slice(0, 3)) : hex.length >= 6 ? hex.slice(0, 6) : '000000'
    const alphaHex = hex.length === 4 ? expand(hex.slice(3, 4)) : hex.length === 8 ? hex.slice(6, 8) : ''
    const alpha = alphaHex ? Math.max(0, Math.min(1, Number.parseInt(alphaHex, 16) / 255)) : 1
    return {
      color: rgb.toUpperCase(),
      alpha,
      ...(alpha < 1 ? { transparency: Math.round((1 - alpha) * 100) } : {})
    }
  }

  const rgbMatch = raw.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+%?))?\s*\)$/i)
  if (rgbMatch) {
    const toHex = (rawPart: string) =>
      Math.max(0, Math.min(255, Math.round(Number(rawPart))))
        .toString(16)
        .padStart(2, '0')
    const alphaRaw = rgbMatch[4]
    const alpha =
      alphaRaw === undefined
        ? 1
        : alphaRaw.endsWith('%')
          ? Math.max(0, Math.min(1, Number.parseFloat(alphaRaw) / 100))
          : Math.max(0, Math.min(1, Number(alphaRaw)))
    return {
      color: `${toHex(rgbMatch[1])}${toHex(rgbMatch[2])}${toHex(rgbMatch[3])}`.toUpperCase(),
      alpha,
      ...(alpha < 1 ? { transparency: Math.round((1 - alpha) * 100) } : {})
    }
  }

  return fallbackColor
}

export function normalizeReportPptxColorForTest(value: string | undefined, fallback = '#000000'): PptxColor {
  return normalizePptxColor(value, fallback)
}

function estimateTextHeight(text: string, fontSize: number, width: number): number {
  const normalized = String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
  const lineCapacity = Math.max(8, Math.floor(width / Math.max(8, fontSize * 0.58)))
  const lines = Math.max(
    1,
    normalized.split('\n').reduce((sum, line) => sum + Math.ceil(line.length / lineCapacity), 0)
  )
  return Math.min(420, Math.max(fontSize * 1.8, lines * fontSize * 1.45))
}

function normalizeFormulaToLatex(value: string): string {
  return String(value || '')
    .trim()
    .replace(/^\${1,2}|\${1,2}$/g, '')
    .replace(/^\\\(|\\\)$/g, '')
    .replace(/^\\\[|\\\]$/g, '')
    .replace(/[，。；;,.]\s*$/g, '')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/Ŝ/g, '\\hat{S}')
    .replace(/ŝ/g, '\\hat{s}')
    .replace(/⊙/g, '\\odot ')
    .replace(/ψ/g, '\\psi')
    .replace(/λ\s*([0-9]+)/g, '\\lambda_$1 ')
    .replace(/\bL[_\s]?(cls|den|cons|unc)\b/gi, (_match, name) => `L_{${String(name).toLowerCase()}}`)
    .replace(/\bR\^([A-Za-z0-9]+)/g, 'R^{$1}')
    .replace(/\s+/g, ' ')
}

function renderLatexHtml(latex: string, displayMode = false): string {
  const normalized = normalizeFormulaToLatex(latex)
  if (!normalized) return ''
  try {
    const html = katex.renderToString(normalized, {
      displayMode,
      output: 'mathml',
      throwOnError: false,
      trust: false
    })
    return `<span class="easyidea-formula" data-easyidea-latex="${escapeHtml(normalized)}">${html}</span>`
  } catch {
    return `<span class="easyidea-formula" data-easyidea-latex="${escapeHtml(normalized)}" style="font-family: Cambria Math, 'Times New Roman', serif; font-style: italic;">${escapeHtml(normalized)}</span>`
  }
}

function renderPlainFormulaText(value: string): string {
  const normalized = normalizeFormulaToLatex(value)
  return normalized ? renderLatexHtml(normalized, false) : escapeHtml(value)
}

function isLatexModeMarker(value: string): boolean {
  return /^(block|display|inline|true|false|math|latex)$/i.test(String(value || '').trim())
}

function renderFormulaRuns(text: string): string {
  const source = String(text || '')
  if (!source) return ''
  const delimited = /(\$\$[^$]+\$\$|\$[^$\n]+\$|\\\([^)]*\\\)|\\\[[\s\S]*?\\\])/g
  let lastIndex = 0
  let html = ''
  for (const match of source.matchAll(delimited)) {
    const index = match.index ?? 0
    html += renderUndelimitedFormulaRuns(source.slice(lastIndex, index))
    const raw = match[0]
    html += renderLatexHtml(raw, raw.startsWith('$$') || raw.startsWith('\\['))
    lastIndex = index + raw.length
  }
  html += renderUndelimitedFormulaRuns(source.slice(lastIndex))
  return html
}

function renderUndelimitedFormulaRuns(text: string): string {
  const source = String(text || '')
  if (!source) return ''
  const formula =
    /([0-9]+(?:\.\d+)?\s*\\times\s*10\^\{?-?[0-9]+\}?|\\(?:mathcal|lambda|hat|frac|sqrt|odot|times|alpha|beta|gamma|delta|epsilon|theta|mu|sigma|omega)\b(?:\s*(?:\{[^{}]*\}|_[{]?[A-Za-z0-9]+[}]?|\^[{]?[A-Za-z0-9+-]+[}]?|\\[A-Za-z]+|[A-Za-z0-9+\-=])){0,28}|[A-Za-zŜŝ]\s*=\s*[^，。；;,.<>]{4,120}|[A-Za-z]\s*∈\s*R\^?[A-Za-z0-9]+)/g
  let lastIndex = 0
  let html = ''
  for (const match of source.matchAll(formula)) {
    const index = match.index ?? 0
    html += escapeHtml(source.slice(lastIndex, index))
    html += renderPlainFormulaText(match[0])
    lastIndex = index + match[0].length
  }
  html += escapeHtml(source.slice(lastIndex))
  return html
}

function isLikelyDeckDiagramSvg(svg: Element): boolean {
  if (svg.hasAttribute('data-easyidea-diagram') || svg.hasAttribute('data-diagram')) return true
  const width = Number.parseFloat(String(svg.getAttribute('width') || ''))
  const height = Number.parseFloat(String(svg.getAttribute('height') || ''))
  if (Number.isFinite(width) && Number.isFinite(height) && width >= 120 && height >= 60) return true
  return svg.querySelectorAll('rect,path,line,polyline,polygon,text').length >= 4
}

function normalizeAbsoluteSvgSizing(svg: Element): boolean {
  const style = parseStyleAttribute(svg)
  if (!/absolute|fixed/i.test(String(style.position || ''))) return false
  if (style.width || style.height) return false
  if (!isLikelyDeckDiagramSvg(svg)) return false

  const width = String(svg.getAttribute('width') || '').trim()
  const height = String(svg.getAttribute('height') || '').trim()
  if (!/^\d+(?:\.\d+)?$/.test(width) || !/^\d+(?:\.\d+)?$/.test(height)) return false

  svg.setAttribute(
    'style',
    serializeStyleDeclaration({
      ...style,
      width: `${width}pt`,
      height: `${height}pt`
    })
  )
  return true
}

function normalizeSlideHtmlFormulas(html: string): string {
  if (typeof DOMParser === 'undefined') return html
  const source = String(html || '')
  if (!source.trim()) return source

  const { doc, root } = getRootForSlideHtml(source)
  let changed = false
  for (const textEl of Array.from(root.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li'))) {
    if (textEl.closest('[data-easyidea-latex],math,table,svg')) continue
    if (textEl.querySelector('img,svg,table,math,script')) continue
    if (textEl.children.length > 0) continue
    const text = textEl.textContent?.replace(/\s+/g, ' ').trim() || ''
    if (!text) continue
    const rendered = renderFormulaRuns(text)
    if (rendered && rendered !== escapeHtml(text)) {
      textEl.innerHTML = rendered
      changed = true
    }
  }
  for (const svg of Array.from(root.querySelectorAll('svg'))) {
    if (normalizeAbsoluteSvgSizing(svg)) changed = true
  }
  if (!changed) return source
  if (/<html[\s>]/i.test(source) || /<body[\s>]/i.test(source)) return doc.documentElement.outerHTML
  return root === doc.body ? doc.body.innerHTML : root.outerHTML
}

function getLineHeightRatio(style: Record<string, string>, fontSize: number): number {
  const raw = String(style['line-height'] || '')
    .trim()
    .toLowerCase()
  if (!raw || raw === 'normal') return 1.45
  const unitless = Number(raw)
  if (Number.isFinite(unitless) && unitless > 0 && !/[a-z%]/i.test(raw)) {
    return Math.max(1, Math.min(2.4, unitless))
  }
  const lineHeight = parseCssLength(raw, fontSize)
  if (lineHeight && fontSize > 0) return Math.max(1, Math.min(2.4, lineHeight / fontSize))
  return 1.45
}

function expandTextBounds(
  bounds: { left: number; top: number; width: number; height: number },
  style: Record<string, string>,
  text: string
) {
  const fontSize = parseCssLength(style['font-size'], 16) ?? 16
  const estimated = estimateTextHeight(text, fontSize, bounds.width)
  const padding = Math.max(5, fontSize * 0.55)
  return {
    ...bounds,
    height: Math.max(bounds.height + padding, Math.min(REPORT_DECK_CANVAS.editorHeightPx - bounds.top, estimated))
  }
}

function getInheritedStyle(element: Element): Record<string, string> {
  const own = getElementStyle(element)
  const parent = element.parentElement ? getElementStyle(element.parentElement) : {}
  return { ...parent, ...own }
}

function hasPositionOffset(style: Record<string, string>): boolean {
  return /absolute|relative|fixed|sticky/i.test(String(style.position || ''))
}

function getAncestorOffset(element: Element): { left: number; top: number } {
  let left = 0
  let top = 0
  let current = element.parentElement
  while (current && !['BODY', 'HTML'].includes(current.tagName.toUpperCase())) {
    const style = getElementStyle(current)
    if (hasPositionOffset(style)) {
      left += parseCssLength(style.left, REPORT_DECK_CANVAS.editorWidthPx) ?? 0
      top += parseCssLength(style.top, REPORT_DECK_CANVAS.editorHeightPx) ?? 0
    }
    current = current.parentElement
  }
  return { left, top }
}

function getElementAttributeBounds(element: Element): { width: number | null; height: number | null } {
  if (element.tagName.toLowerCase() !== 'svg') return { width: null, height: null }
  return {
    width: parseSvgPresentationLength(element.getAttribute('width'), REPORT_DECK_CANVAS.editorWidthPx),
    height: parseSvgPresentationLength(element.getAttribute('height'), REPORT_DECK_CANVAS.editorHeightPx)
  }
}

function getElementBounds(
  element: Element,
  fallback: { left: number; top: number; width: number; height?: number },
  textForEstimate = ''
) {
  const style = getElementStyle(element)
  const parentStyle = element.parentElement ? getElementStyle(element.parentElement) : {}
  const ancestorOffset = getAncestorOffset(element)
  const ownLeft = parseCssLength(style.left, REPORT_DECK_CANVAS.editorWidthPx)
  const ownTop = parseCssLength(style.top, REPORT_DECK_CANVAS.editorHeightPx)
  const parentLeft = parseCssLength(parentStyle.left, REPORT_DECK_CANVAS.editorWidthPx)
  const parentTop = parseCssLength(parentStyle.top, REPORT_DECK_CANVAS.editorHeightPx)
  const left =
    ownLeft !== null ? ancestorOffset.left + ownLeft : parentLeft !== null ? ancestorOffset.left : fallback.left
  const top = ownTop !== null ? ancestorOffset.top + ownTop : parentTop !== null ? ancestorOffset.top : fallback.top
  const right = parseCssLength(style.right, REPORT_DECK_CANVAS.editorWidthPx)
  const bottom = parseCssLength(style.bottom, REPORT_DECK_CANVAS.editorHeightPx)
  const attrBounds = getElementAttributeBounds(element)
  const width =
    parseCssLength(style.width, REPORT_DECK_CANVAS.editorWidthPx) ??
    attrBounds.width ??
    (right !== null ? REPORT_DECK_CANVAS.editorWidthPx - left - right : fallback.width)
  const inheritedWidth =
    width === fallback.width ? parseCssLength(parentStyle.width, REPORT_DECK_CANVAS.editorWidthPx) : null
  const effectiveWidth = inheritedWidth && inheritedWidth < REPORT_DECK_CANVAS.editorWidthPx ? inheritedWidth : width
  const fontSize = parseCssLength(style['font-size'] || parentStyle['font-size'], 16) ?? 16
  const estimatedHeight = estimateTextHeight(textForEstimate, fontSize, effectiveWidth)
  const height =
    parseCssLength(style.height, REPORT_DECK_CANVAS.editorHeightPx) ??
    attrBounds.height ??
    (bottom !== null ? REPORT_DECK_CANVAS.editorHeightPx - top - bottom : fallback.height || estimatedHeight)
  return {
    left: Math.max(0, left),
    top: Math.max(0, top),
    width: Math.max(8, effectiveWidth),
    height: Math.max(8, height)
  }
}

function toEditorBounds(rect: DOMRect, canvasRect: DOMRect) {
  const left = (rect.left - canvasRect.left) * PX_TO_EDITOR_PX
  const top = (rect.top - canvasRect.top) * PX_TO_EDITOR_PX
  const width = rect.width * PX_TO_EDITOR_PX
  const height = rect.height * PX_TO_EDITOR_PX
  return {
    left: Math.max(0, Math.min(REPORT_DECK_CANVAS.editorWidthPx, left)),
    top: Math.max(0, Math.min(REPORT_DECK_CANVAS.editorHeightPx, top)),
    width: Math.max(1, Math.min(REPORT_DECK_CANVAS.editorWidthPx, width)),
    height: Math.max(1, Math.min(REPORT_DECK_CANVAS.editorHeightPx, height))
  }
}

function getComputedStyleMap(element: Element): Record<string, string> {
  if (typeof window === 'undefined' || !window.getComputedStyle) return getInheritedStyle(element)
  const view = element.ownerDocument?.defaultView || window
  const computed = view.getComputedStyle(element)
  return {
    background: computed.background,
    'background-color': computed.backgroundColor,
    'background-image': computed.backgroundImage,
    border: computed.border,
    'border-color': computed.borderColor || computed.borderTopColor,
    'border-style': computed.borderStyle || computed.borderTopStyle,
    'border-width': computed.borderWidth || computed.borderTopWidth,
    'box-shadow': computed.boxShadow,
    color: computed.color,
    display: computed.display,
    'font-family': computed.fontFamily,
    'font-size': computed.fontSize,
    'font-style': computed.fontStyle,
    'font-weight': computed.fontWeight,
    'line-height': computed.lineHeight,
    opacity: computed.opacity,
    'text-align': computed.textAlign,
    'text-decoration': computed.textDecorationLine || computed.textDecoration,
    visibility: computed.visibility
  }
}

function isHiddenByComputedStyle(style: Record<string, string>): boolean {
  return (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    style.visibility === 'collapse' ||
    Number(style.opacity || 1) <= 0.01
  )
}

function hasVisibleBorder(style: Record<string, string>): boolean {
  const borderWidth = parseCssLength(style['border-width'], REPORT_DECK_CANVAS.editorWidthPx) ?? 0
  return borderWidth > 0 && !/none|hidden/i.test(style['border-style'] || '')
}

function isUsableLayoutRect(rect: DOMRect): boolean {
  return rect.width > 1 && rect.height > 1
}

function hasMeaningfulOverlap(
  a: { left: number; top: number; width: number; height: number },
  b: { left: number; top: number; width: number; height: number }
): boolean {
  const xOverlap = Math.max(0, Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left))
  const yOverlap = Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top))
  const overlapArea = xOverlap * yOverlap
  if (overlapArea <= 0) return false
  const minArea = Math.max(1, Math.min(a.width * a.height, b.width * b.height))
  return overlapArea / minArea > 0.18
}

function getDirectText(element: Element): string {
  return Array.from(element.childNodes)
    .filter((node) => node.nodeType === 3)
    .map((node) => node.textContent || '')
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
}

function getRootForSlideHtml(html: string): { doc: Document; root: HTMLElement } {
  const parser = new DOMParser()
  const doc = parser.parseFromString(String(html || ''), 'text/html')
  const root =
    (doc.querySelector('[data-slide-root]') as HTMLElement | null) ||
    (doc.querySelector('.slide') as HTMLElement | null) ||
    doc.body
  return { doc, root }
}

function extractHeadStyles(doc: Document): string {
  return Array.from(doc.querySelectorAll('style'))
    .map((style) => style.textContent || '')
    .filter(Boolean)
    .join('\n')
}

function extractSlideBodyHtml(html: string): string {
  const { doc, root } = getRootForSlideHtml(html)
  if (/<html[\s>]/i.test(html) || /<body[\s>]/i.test(html)) {
    return doc.body?.innerHTML || ''
  }
  if (root && root !== doc.body && root.classList.contains('slide')) {
    return root.innerHTML
  }
  return String(html || '')
}

function getSlideTitle(html: string, fallback: string): string {
  const { root } = getRootForSlideHtml(html)
  const title =
    root.querySelector('h1,h2,h3,.slide-title,.slide-heading')?.textContent?.replace(/\s+/g, ' ').trim() ||
    root.getAttribute('data-title') ||
    ''
  return title || fallback
}

function parseSerializedSlideInput(value: unknown): Partial<HtmlDeckSlideInput> | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null
  try {
    const parsed = JSON.parse(trimmed) as Partial<HtmlDeckSlideInput>
    if (parsed && typeof parsed.html === 'string' && parsed.html.trim()) return parsed
  } catch {
    return null
  }
  return null
}

function normalizeHtmlDeckSlideInput(slide: unknown, index: number): HtmlDeckSlideInput | null {
  const parsedSlide = parseSerializedSlideInput(slide)
  if (parsedSlide) return normalizeHtmlDeckSlideInput(parsedSlide, index)
  if (!slide || typeof slide !== 'object') return null

  const raw = slide as Partial<HtmlDeckSlideInput>
  const parsedHtml = parseSerializedSlideInput(raw.html)
  const normalized = parsedHtml
    ? {
        ...raw,
        ...parsedHtml,
        id: raw.id || parsedHtml.id,
        title: raw.title || parsedHtml.title,
        speakerNotes: raw.speakerNotes || parsedHtml.speakerNotes
      }
    : raw

  const html = String(normalized.html || '').trim()
  if (!html) return null
  return {
    id: normalized.id || `slide-${index + 1}`,
    title: normalized.title,
    html,
    speakerNotes: normalized.speakerNotes
  }
}

function hasDiagramLikeStructure(html: string): boolean {
  const { doc } = getRootForSlideHtml(html)
  if (
    doc.querySelector(
      [
        '[data-easyidea-diagram]',
        '[data-diagram]',
        '.diagram',
        '.flow',
        '.flowchart',
        '.pipeline',
        '.architecture',
        '.workflow',
        '.connector',
        '.arrow',
        'svg'
      ].join(',')
    )
  ) {
    return true
  }

  let visualBlocks = 0
  let connectorBlocks = 0
  for (const div of Array.from(doc.querySelectorAll('div'))) {
    const style = getElementStyle(div)
    const hasBlockVisual = Boolean(
      normalizeColor(style['background-color'] || style.background, '') || hasVisualContainerStyle(style)
    )
    const width = parseCssLength(style.width, REPORT_DECK_CANVAS.editorWidthPx)
    const height = parseCssLength(style.height, REPORT_DECK_CANVAS.editorHeightPx)
    if (hasBlockVisual && (div.querySelector('p,h1,h2,h3,h4,h5,h6,li') || getDirectText(div))) visualBlocks += 1
    if (
      hasBlockVisual &&
      width !== null &&
      height !== null &&
      ((width >= 24 && height <= 8) || (height >= 24 && width <= 8))
    ) {
      connectorBlocks += 1
    }
  }

  return visualBlocks >= 3 && connectorBlocks >= 2
}

function expectsDiagramSlide(slide: HtmlDeckSlideInput): boolean {
  const title = String(slide.title || getSlideTitle(slide.html, ''))
  const { root } = getRootForSlideHtml(slide.html)
  const slideType = String(
    root.getAttribute('data-slide-type') || root.getAttribute('data-easyidea-slide-type') || ''
  ).toLowerCase()
  if (/cover|title|section|agenda|toc|contents|thanks/.test(slideType)) return false
  if (/^(封面|标题页|目录|大纲|章节|小结|致谢|谢谢)/.test(title.trim())) return false
  const plainText = `${title} ${textFromHtml(slide.html)}`
  return /方法|框架|架构|流程|管线|总览|pipeline|workflow|architecture|framework|process/i.test(plainText)
}

function getDeckDir(project: Project, itemId: string): string {
  return joinPath(project.dataPath, 'reports', itemId, 'deck')
}

function getDefaultTheme(style: ReportStylePreset): SlideTheme {
  return {
    backgroundColor: style.backgroundColor || '#ffffff',
    themeColors: [style.accentColor || '#2563eb', '#14b8a6', '#f59e0b', '#64748b', '#0f172a', '#e2e8f0'],
    fontColor: style.backgroundColor === '#18181b' ? '#f8fafc' : '#1f2937',
    fontName: 'Microsoft YaHei',
    outline: { width: 1, color: style.accentColor || '#2563eb', style: 'solid' },
    shadow: { h: 2, v: 2, blur: 4, color: '#94a3b8' }
  }
}

function wrapSlideHtml(params: { html: string; title: string; slideId: string; style: ReportStylePreset }): string {
  return normalizeReportSlideHtmlDocument(params)
}

function buildManifest(params: {
  itemId: string
  styleId: string
  customStylePrompt?: string
  slides: ReportDeckManifestSlide[]
  assets: ReportDeckManifestAsset[]
  exportWarnings?: string[]
}): ReportDeckManifest {
  return {
    version: 1,
    itemId: params.itemId,
    styleId: params.styleId,
    ...(params.customStylePrompt ? { customStylePrompt: params.customStylePrompt } : {}),
    canvas: {
      widthPt: REPORT_DECK_CANVAS.widthPt,
      heightPt: REPORT_DECK_CANVAS.heightPt
    },
    slides: params.slides,
    assets: params.assets,
    updatedAt: new Date().toISOString(),
    ...(params.exportWarnings?.length ? { exportWarnings: params.exportWarnings } : {})
  }
}

function buildDeckIndexHtml(manifest: ReportDeckManifest): string {
  const deckManifest = manifest.slides.map((slide, index) => ({
    id: slide.id,
    label: slide.title || `Slide ${index + 1}`,
    file: `slides/${slide.fileName}`
  }))

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>EasyIdea Report Deck</title>
<style>
  * { box-sizing: border-box; }
  html, body { width: 100%; height: 100%; margin: 0; overflow: hidden; }
  body { background: #0f172a; font-family: system-ui, -apple-system, "Microsoft YaHei", sans-serif; color: #fff; }
  #stage {
    position: fixed;
    top: 0;
    left: 0;
    width: ${REPORT_DECK_CANVAS.renderWidthPx}px;
    height: ${REPORT_DECK_CANVAS.renderHeightPx}px;
    transform-origin: top left;
    background: #fff;
    box-shadow: 0 18px 60px rgba(0,0,0,.35);
  }
  iframe { width: 100%; height: 100%; border: 0; display: block; background: white; }
  .nav-zone { position: fixed; top: 0; bottom: 0; width: 16%; z-index: 10; cursor: pointer; }
  .nav-zone.left { left: 0; }
  .nav-zone.right { right: 0; }
  .nav-hint {
    position: absolute;
    top: 50%;
    width: 42px;
    height: 42px;
    border-radius: 999px;
    transform: translateY(-50%);
    display: grid;
    place-items: center;
    color: rgba(255,255,255,.72);
    background: rgba(15,23,42,.42);
    opacity: 0;
    transition: opacity .18s ease;
    user-select: none;
  }
  .nav-zone.left .nav-hint { left: 22px; }
  .nav-zone.right .nav-hint { right: 22px; }
  .nav-zone:hover .nav-hint { opacity: 1; }
  .counter {
    position: fixed;
    right: 18px;
    bottom: 16px;
    z-index: 20;
    padding: 6px 12px;
    border-radius: 999px;
    background: rgba(15,23,42,.68);
    color: rgba(255,255,255,.92);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    user-select: none;
  }
  .counter .label { color: rgba(255,255,255,.64); margin-left: 8px; }
  #printStack { display: none; }
  @media print {
    @page { size: ${REPORT_DECK_CANVAS.renderWidthPx}px ${REPORT_DECK_CANVAS.renderHeightPx}px; margin: 0; }
    html, body { width: auto; height: auto; overflow: visible; background: #fff; }
    #stage, .nav-zone, .counter { display: none !important; }
    #printStack { display: block; }
    #printStack iframe {
      display: block;
      width: ${REPORT_DECK_CANVAS.renderWidthPx}px;
      height: ${REPORT_DECK_CANVAS.renderHeightPx}px;
      page-break-after: always;
    }
  }
</style>
</head>
<body data-easyidea-report-deck="true" data-style-id="${escapeHtml(manifest.styleId)}">
<div id="stage"><iframe id="frame" title="EasyIdea slide" src="about:blank"></iframe></div>
<div class="nav-zone left" id="navPrev"><div class="nav-hint">‹</div></div>
<div class="nav-zone right" id="navNext"><div class="nav-hint">›</div></div>
<div class="counter" id="counter">1 / ${manifest.slides.length}</div>
<div id="printStack"></div>
<script>
window.EASYIDEA_DECK_MANIFEST = ${jsonForScript(deckManifest)};
window.EASYIDEA_DECK_CANVAS = ${jsonForScript({
    width: REPORT_DECK_CANVAS.renderWidthPx,
    height: REPORT_DECK_CANVAS.renderHeightPx
  })};
</script>
<script type="application/json" id="easyidea-report-manifest">${jsonForScript(manifest)}</script>
<script>
(() => {
  const deck = window.EASYIDEA_DECK_MANIFEST || [];
  const canvas = window.EASYIDEA_DECK_CANVAS || { width: 1280, height: 720 };
  const stage = document.getElementById('stage');
  const frame = document.getElementById('frame');
  const counter = document.getElementById('counter');
  const printStack = document.getElementById('printStack');
  const storageKey = 'easyidea-report-deck:' + location.pathname;
  let current = 0;

  function fit() {
    const scale = Math.min(window.innerWidth / canvas.width, window.innerHeight / canvas.height);
    const left = (window.innerWidth - canvas.width * scale) / 2;
    const top = (window.innerHeight - canvas.height * scale) / 2;
    stage.style.transform = 'translate(' + left + 'px,' + top + 'px) scale(' + scale + ')';
  }

  function show(index) {
    if (!deck.length) return;
    current = Math.max(0, Math.min(index, deck.length - 1));
    const slide = deck[current];
    frame.src = slide.file;
    counter.innerHTML = String(current + 1) + ' / ' + deck.length + '<span class="label">' + (slide.label || '') + '</span>';
    try { localStorage.setItem(storageKey, String(current)); } catch (_) {}
    const nextHash = '#slide-' + String(current + 1);
    if (location.hash !== nextHash) history.replaceState(null, '', nextHash);
  }

  function next() { show(current + 1); }
  function prev() { show(current - 1); }

  window.addEventListener('resize', fit);
  window.addEventListener('hashchange', () => {
    const match = location.hash.match(/^#(?:slide-)?(\\d+)$/);
    if (match) show(Number(match[1]) - 1);
  });
  document.addEventListener('keydown', (event) => {
    const tag = (event.target && event.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (['ArrowRight', 'PageDown', ' '].includes(event.key)) { event.preventDefault(); next(); }
    else if (['ArrowLeft', 'PageUp'].includes(event.key)) { event.preventDefault(); prev(); }
    else if (event.key === 'Home') { event.preventDefault(); show(0); }
    else if (event.key === 'End') { event.preventDefault(); show(deck.length - 1); }
    else if (event.key === 'p' || event.key === 'P') { window.print(); }
    else if (/^[1-9]$/.test(event.key)) { event.preventDefault(); show(Number(event.key) - 1); }
  });
  document.getElementById('navPrev').addEventListener('click', prev);
  document.getElementById('navNext').addEventListener('click', next);
  window.addEventListener('beforeprint', () => {
    printStack.innerHTML = deck
      .map((slide) => '<iframe title="' + (slide.label || '') + '" src="' + slide.file + '"></iframe>')
      .join('');
  });
  window.addEventListener('afterprint', () => { printStack.innerHTML = ''; });

  const hashMatch = location.hash.match(/^#(?:slide-)?(\\d+)$/);
  if (hashMatch) current = Number(hashMatch[1]) - 1;
  else {
    try {
      const saved = Number(localStorage.getItem(storageKey));
      if (Number.isInteger(saved)) current = saved;
    } catch (_) {}
  }
  fit();
  show(current);
})();
</script>
</body>
</html>`
}

function buildSlidesHtmlSnapshot(slides: Array<HtmlDeckSlideInput & { id: string }>): string {
  return slides
    .map((slide, index) => {
      const body = extractSlideBodyHtml(slide.html)
      const title = slide.title || getSlideTitle(slide.html, `Slide ${index + 1}`)
      return `<section class="slide html-deck-slide" data-slide-type="${index === 0 ? 'title' : 'content'}" data-slide-id="${escapeHtml(slide.id)}" data-title="${escapeHtml(title)}">${body}<span class="slide-number">${index + 1}</span></section>`
    })
    .join('\n')
}

function buildStandaloneDeckHtml(deck: ReportDeckReadResult): string {
  const slides = deck.slides || []
  const sections = slides
    .map((slide, index) => {
      const html = String(slide.html || '')
      const { doc } = getRootForSlideHtml(html)
      const style = extractHeadStyles(doc)
      return `<section class="standalone-slide" data-slide-id="${escapeHtml(slide.id)}">
<style>${style}</style>
${extractSlideBodyHtml(html)}
<span class="standalone-page-number">${index + 1}</span>
</section>`
    })
    .join('\n')
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>EasyIdea Report Export</title>
<style>
  body { margin: 0; background: #f1f5f9; font-family: system-ui, -apple-system, "Microsoft YaHei", sans-serif; }
  .standalone-slide { position: relative; width: 960pt; height: 540pt; overflow: hidden; margin: 24px auto; background: white; box-shadow: 0 8px 28px rgba(15,23,42,.18); }
  .standalone-page-number { position: absolute; right: 18pt; bottom: 12pt; color: rgba(100,116,139,.65); font-size: 9pt; }
  @media print {
    body { background: white; }
    .standalone-slide { margin: 0; box-shadow: none; page-break-after: always; }
  }
</style>
</head>
<body>
${sections}
</body>
</html>`
}

function hasVisualContainerStyle(style: Record<string, string>): boolean {
  return Boolean(
    style.background ||
      style['background-color'] ||
      style.border ||
      style['border-color'] ||
      style['box-shadow'] ||
      style.shadow
  )
}

function hasCssGradientValue(value: string | undefined): boolean {
  return /linear-gradient|radial-gradient|conic-gradient/i.test(String(value || ''))
}

function hasCssBackgroundImageValue(value: string | undefined): boolean {
  const raw = String(value || '').trim()
  return Boolean(raw && raw !== 'none' && (/url\(/i.test(raw) || hasCssGradientValue(raw)))
}

function getStyleBackgroundImageValue(style: Record<string, string>): string {
  return String(style['background-image'] || style.background || '')
}

function validateOneSlide(html: string, slideIndex: number): ReportDeckValidationIssue[] {
  const issues: ReportDeckValidationIssue[] = []
  if (!String(html || '').trim()) {
    return [
      {
        level: 'error',
        slideIndex,
        code: 'empty_slide',
        message: 'slide HTML 不能为空。'
      }
    ]
  }

  if (/linear-gradient|radial-gradient|conic-gradient/i.test(html)) {
    issues.push({
      level: 'error',
      slideIndex,
      code: 'css_gradient',
      message: '可编辑 PPTX 路径不支持 CSS 渐变，请改用纯色或分段色块。'
    })
  }

  const { doc, root } = getRootForSlideHtml(html)
  const bodyStyle = getElementStyle(doc.body)
  const rootStyle = getElementStyle(root)
  const widthRaw = bodyStyle.width || rootStyle.width || ''
  const heightRaw = bodyStyle.height || rootStyle.height || ''
  const hasWideCanvas = /960\s*pt|1280\s*px|13\.333/i.test(widthRaw)
  const hasHighCanvas = /540\s*pt|720\s*px|7\.5/i.test(heightRaw)
  const parsedWidth = parseCssLength(widthRaw, REPORT_DECK_CANVAS.editorWidthPx)
  const parsedHeight = parseCssLength(heightRaw, REPORT_DECK_CANVAS.editorHeightPx)
  if (
    (parsedWidth !== null && Math.abs(parsedWidth - REPORT_DECK_CANVAS.editorWidthPx) > 4) ||
    (parsedHeight !== null && Math.abs(parsedHeight - REPORT_DECK_CANVAS.editorHeightPx) > 4)
  ) {
    issues.push({
      level: 'error',
      slideIndex,
      code: 'canvas_size_wrong',
      message: 'slide 画布尺寸必须匹配 960pt x 540pt（或等价的 1280px x 720px / 13.333in x 7.5in）。'
    })
  } else if (!hasWideCanvas || !hasHighCanvas) {
    issues.push({
      level: 'warning',
      slideIndex,
      code: 'canvas_size_missing',
      message: '建议在 body 上显式设置 width: 960pt; height: 540pt，以保证 PPTX 可编辑导出稳定。'
    })
  }

  for (const div of Array.from(doc.querySelectorAll('div'))) {
    if (getDirectText(div)) {
      issues.push({
        level: 'error',
        slideIndex,
        code: 'div_naked_text',
        message: 'div 中存在直接文字，请包裹到 <p>、<h1>-<h6> 或 <li> 中。'
      })
    }
    const style = getElementStyle(div)
    const divBackgroundImage = getStyleBackgroundImageValue(style)
    if (hasCssBackgroundImageValue(divBackgroundImage)) {
      issues.push({
        level: 'error',
        slideIndex,
        code: 'div_background_image',
        message: 'div 不应使用 background-image；请改用 <img> 标签。'
      })
    }
  }

  for (const span of Array.from(doc.querySelectorAll('span'))) {
    if (span.closest('p,h1,h2,h3,h4,h5,h6,li,svg,[data-easyidea-latex],[data-latex],[data-formula]')) continue
    if (!getDirectText(span)) continue
    issues.push({
      level: 'error',
      slideIndex,
      code: 'span_standalone_text',
      message: 'span 不能作为独立主文字容器；请改为 <p>、<h1>-<h6> 或 <li>，span 仅用于段落内局部样式。'
    })
  }

  const textBounds: Array<{ text: string; bounds: { left: number; top: number; width: number; height: number } }> = []
  for (const textEl of Array.from(doc.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li'))) {
    const style = getElementStyle(textEl)
    if (hasVisualContainerStyle(style)) {
      issues.push({
        level: 'error',
        slideIndex,
        code: 'text_visual_container',
        message: '文字标签不应承载背景、边框或阴影；请把这些样式放到外层 div。'
      })
    }
    const text = getTextForConversion(textEl)
    if (textEl.tagName !== 'LI' && MANUAL_BULLET_TEXT_RE.test(text.trimStart())) {
      issues.push({
        level: 'error',
        slideIndex,
        code: 'manual_bullet_text',
        message: '文字标签不应使用手写项目符号；请使用 <ul>/<ol><li> 结构，让 PPTX 导出为真正列表。'
      })
    }
    const bounds = getElementBounds(textEl, { left: 60, top: 60, width: 840 }, text)
    if (text) textBounds.push({ text, bounds })
    if (bounds.top + bounds.height > REPORT_DECK_CANVAS.editorHeightPx + 2) {
      issues.push({
        level: 'warning',
        slideIndex,
        code: 'text_overflow',
        message: '检测到文本框可能超出 16:9 画布底部，请减少内容或调整字号/位置。'
      })
    }
  }

  for (const img of Array.from(doc.querySelectorAll('img'))) {
    if (!String(img.getAttribute('src') || '').trim()) {
      issues.push({
        level: 'error',
        slideIndex,
        code: 'image_missing_src',
        message: 'img 缺少 src，无法导出到 HTML/PPTX/PDF。'
      })
    }
  }

  for (const visual of Array.from(doc.querySelectorAll('img,svg'))) {
    const visualBounds = getElementBounds(visual, { left: 60, top: 140, width: 840, height: 260 })
    const overlappedText = textBounds.find(
      (entry) => entry.text.length >= 4 && hasMeaningfulOverlap(entry.bounds, visualBounds)
    )
    if (overlappedText) {
      issues.push({
        level: 'error',
        slideIndex,
        code: 'text_visual_overlap',
        message: `检测到文字"${overlappedText.text.slice(0, 18)}"与图片/图示重叠，请调整图示位置或拆分页面。`
      })
    }
  }

  return issues
}

export function validateHtmlDeckSlides(
  slides: HtmlDeckSlideInput[],
  options?: { strict?: boolean }
): ReportDeckValidationResult {
  const issues = slides.flatMap((slide, index) => {
    const slideIssues = validateOneSlide(slide.html, index)
    if (expectsDiagramSlide(slide) && !hasDiagramLikeStructure(slide.html)) {
      slideIssues.push({
        level: 'error',
        slideIndex: index,
        code: 'missing_required_diagram',
        message:
          '方法/框架/流程类页面必须包含真实流程图、架构图或管线图结构；请使用 SVG 或带 data-easyidea-diagram 的 HTML 图示，不要只用文字卡片。'
      })
    }
    return slideIssues
  })
  if (slides.length >= 5 && !slides.some((slide) => hasDiagramLikeStructure(slide.html))) {
    issues.push({
      level: 'warning',
      slideIndex: 0,
      code: 'deck_missing_diagram',
      message: '5 页及以上汇报建议至少包含 1 页真实流程图/架构图/管线图，以避免整套报告退化为纯文字卡片。'
    })
  }
  const strict = options?.strict === true
  const errorCount = issues.filter((issue) => issue.level === 'error' || (strict && issue.level === 'warning')).length
  const warningCount = issues.filter((issue) => issue.level === 'warning').length
  return {
    success: true,
    valid: errorCount === 0,
    issueCount: issues.length,
    errorCount,
    warningCount,
    issues
  }
}

function toFileBaseHref(dirPath: string | undefined): string | undefined {
  const normalized = normalizePath(String(dirPath || '').trim()).replace(/\/?$/, '/')
  if (!normalized) return undefined
  if (/^[a-zA-Z]:\//.test(normalized)) return encodeURI(`file:///${normalized}`)
  if (normalized.startsWith('/')) return encodeURI(`file://${normalized}`)
  return undefined
}

function injectBaseHref(html: string, baseHref?: string): string {
  if (!baseHref) return html
  const baseTag = `<base href="${escapeHtml(baseHref)}">`
  if (/<base\s/i.test(html)) return html
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head([^>]*)>/i, `<head$1>${baseTag}`)
  return `${baseTag}${html}`
}

function readPositiveCssPixels(value: string | undefined): number | null {
  const parsed = Number.parseFloat(String(value || ''))
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function getFrameBodyLayoutSize(frameDoc: Document): { width: number; height: number } {
  const view = frameDoc.defaultView || window
  const body = frameDoc.body
  const docEl = frameDoc.documentElement
  const bodyStyle = view.getComputedStyle(body)
  const bodyRect = body.getBoundingClientRect()
  const docElRect = docEl.getBoundingClientRect()
  const candidates = [
    {
      width: readPositiveCssPixels(bodyStyle.width),
      height: readPositiveCssPixels(bodyStyle.height)
    },
    { width: bodyRect.width, height: bodyRect.height },
    { width: docEl.clientWidth, height: docEl.clientHeight },
    { width: docElRect.width, height: docElRect.height },
    { width: body.scrollWidth, height: body.scrollHeight }
  ]

  const matched = candidates.find(
    (candidate) =>
      Number.isFinite(candidate.width) &&
      Number.isFinite(candidate.height) &&
      (candidate.width || 0) > 0 &&
      (candidate.height || 0) > 0
  )

  return {
    width: matched?.width || 0,
    height: matched?.height || 0
  }
}

function waitForAnimationFrame(): Promise<void> {
  return new Promise((resolve) => window.requestAnimationFrame(() => resolve()))
}

async function waitForFrameImages(frameDoc: Document): Promise<void> {
  const view = frameDoc.defaultView || window
  const images = Array.from(frameDoc.images || [])
  if (!images.length) return
  await Promise.race([
    Promise.all(
      images.map(
        (img) =>
          new Promise<void>((resolve) => {
            if (img.complete) {
              resolve()
              return
            }
            img.addEventListener('load', () => resolve(), { once: true })
            img.addEventListener('error', () => resolve(), { once: true })
          })
      )
    ),
    new Promise<void>((resolve) => view.setTimeout(resolve, 800))
  ])
}

async function waitForSlideIframeReady(iframe: HTMLIFrameElement): Promise<Document | null> {
  await new Promise<void>((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      iframe.removeEventListener('load', finish)
      resolve()
    }
    const timer = window.setTimeout(finish, 1800)
    iframe.addEventListener('load', finish, { once: true })
  })

  for (let attempt = 0; attempt < 12; attempt += 1) {
    const frameDoc = iframe.contentDocument
    if (frameDoc?.body && frameDoc.readyState !== 'loading') {
      await waitForAnimationFrame()
      await waitForAnimationFrame()
      return frameDoc
    }
    await waitForAnimationFrame()
  }
  return iframe.contentDocument?.body ? iframe.contentDocument : null
}

async function withSlideIframe<T>(
  html: string,
  run: (doc: Document) => T | Promise<T>,
  options?: { baseHref?: string }
): Promise<T | null> {
  if (typeof document === 'undefined' || !document.body) return null
  const iframe = document.createElement('iframe')
  iframe.setAttribute('aria-hidden', 'true')
  iframe.style.position = 'fixed'
  iframe.style.left = '-10000px'
  iframe.style.top = '0'
  iframe.style.width = `${REPORT_DECK_CANVAS.renderWidthPx}px`
  iframe.style.height = `${REPORT_DECK_CANVAS.renderHeightPx}px`
  iframe.style.border = '0'
  iframe.style.visibility = 'hidden'
  iframe.style.pointerEvents = 'none'
  iframe.style.zIndex = '-1'

  try {
    document.body.appendChild(iframe)
    const frameReady = waitForSlideIframeReady(iframe)
    iframe.srcdoc = injectBaseHref(html, options?.baseHref)

    const frameDoc = await frameReady
    if (!frameDoc?.body) return null
    const fontsReady = (frameDoc as Document & { fonts?: { ready?: Promise<unknown> } }).fonts?.ready
    if (fontsReady) {
      await Promise.race([fontsReady.catch(() => undefined), new Promise((resolve) => window.setTimeout(resolve, 160))])
    }
    await waitForFrameImages(frameDoc)
    await waitForAnimationFrame()
    return await run(frameDoc)
  } finally {
    iframe.remove()
  }
}

async function collectBrowserLayoutIssues(slides: HtmlDeckSlideInput[]): Promise<ReportDeckValidationIssue[]> {
  const issues: ReportDeckValidationIssue[] = []
  if (typeof document === 'undefined' || !document.body) return issues

  for (const [slideIndex, slide] of slides.entries()) {
    const html = String(slide.html || '').trim()
    if (!html) continue
    const layoutIssues = await withSlideIframe(html, (frameDoc) => {
      const frameIssues: ReportDeckValidationIssue[] = []
      const canvasRect = frameDoc.body.getBoundingClientRect()
      const bodySize = getFrameBodyLayoutSize(frameDoc)
      const bodyStyle = frameDoc.defaultView?.getComputedStyle(frameDoc.body)
      const bodyWidth = bodySize.width
      const bodyHeight = bodySize.height
      const bodyWidthInches = pxToInch(bodyWidth)
      const bodyHeightInches = pxToInch(bodyHeight)
      if (Math.abs(bodyWidthInches - 13.333333) > 0.1 || Math.abs(bodyHeightInches - 7.5) > 0.1) {
        frameIssues.push({
          level: 'error',
          slideIndex,
          code: 'canvas_size_wrong',
          message: `真实浏览器布局检测到 body 尺寸为 ${bodyWidthInches.toFixed(
            2
          )}" x ${bodyHeightInches.toFixed(2)}"，必须匹配 LAYOUT_WIDE 13.33" x 7.5"。`
        })
      }
      if (hasCssGradientValue(bodyStyle?.backgroundImage)) {
        frameIssues.push({
          level: 'error',
          slideIndex,
          code: 'css_gradient',
          message: '真实浏览器布局检测到 CSS 渐变；可编辑 PPTX 路径不支持渐变，请改用纯色或图片资源。'
        })
      }
      const widthOverflowPx = Math.max(0, frameDoc.body.scrollWidth - bodyWidth - 1)
      const heightOverflowPx = Math.max(0, frameDoc.body.scrollHeight - bodyHeight - 1)
      if (widthOverflowPx > 0 || heightOverflowPx > 0) {
        frameIssues.push({
          level: 'error',
          slideIndex,
          code: 'body_overflow',
          message: `HTML 内容超出 960pt x 540pt 画布：水平 ${Math.round(widthOverflowPx)}px，垂直 ${Math.round(heightOverflowPx)}px。`
        })
      }

      const view = frameDoc.defaultView || window
      for (const div of Array.from(frameDoc.body.querySelectorAll('div'))) {
        const style = view.getComputedStyle(div)
        const backgroundImage = style.backgroundImage || style.background
        if (hasCssGradientValue(backgroundImage)) {
          frameIssues.push({
            level: 'error',
            slideIndex,
            code: 'css_gradient',
            message: '真实浏览器布局检测到 div 使用 CSS 渐变；可编辑 PPTX 路径请改用纯色或图片资源。'
          })
        } else if (hasCssBackgroundImageValue(backgroundImage)) {
          frameIssues.push({
            level: 'error',
            slideIndex,
            code: 'div_background_image',
            message: '真实浏览器布局检测到 div 使用 background-image；请改用 <img> 标签。'
          })
        }
      }

      const textBounds: Array<{ text: string; bounds: { left: number; top: number; width: number; height: number } }> =
        []
      for (const textEl of Array.from(frameDoc.body.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li'))) {
        if (textEl.closest('table')) continue
        const style = getComputedStyleMap(textEl)
        if (isHiddenByComputedStyle(style)) continue
        const hasTextBackground =
          normalizeColor(style['background-color'] || style.background, '') ||
          hasVisibleBorder(style) ||
          (style['box-shadow'] && style['box-shadow'] !== 'none')
        if (hasTextBackground) {
          frameIssues.push({
            level: 'error',
            slideIndex,
            code: 'text_visual_container',
            message: '真实浏览器布局检测到文字标签承载背景、边框或阴影；请把视觉样式放到外层 div。'
          })
        }
        const rect = textEl.getBoundingClientRect()
        if (!isUsableLayoutRect(rect)) continue
        const bounds = toEditorBounds(rect, canvasRect)
        const text = getTextForConversion(textEl)
        if (!text) continue
        if (textEl.tagName !== 'LI' && MANUAL_BULLET_TEXT_RE.test(text.trimStart())) {
          frameIssues.push({
            level: 'error',
            slideIndex,
            code: 'manual_bullet_text',
            message: '真实浏览器布局检测到手写项目符号；请使用 <ul>/<ol><li> 结构生成真正列表。'
          })
        }
        if (
          bounds.left + bounds.width > REPORT_DECK_CANVAS.editorWidthPx + 2 ||
          bounds.top + bounds.height > REPORT_DECK_CANVAS.editorHeightPx + 2
        ) {
          frameIssues.push({
            level: 'warning',
            slideIndex,
            code: 'layout_overflow',
            message: `文本"${text.slice(0, 24)}"在真实浏览器布局中接近或超出画布边界，请缩短文字或调整字号/位置。`
          })
        }
        textBounds.push({ text, bounds })
      }

      for (let i = 0; i < textBounds.length; i += 1) {
        for (let j = i + 1; j < textBounds.length; j += 1) {
          if (hasMeaningfulOverlap(textBounds[i].bounds, textBounds[j].bounds)) {
            frameIssues.push({
              level: 'error',
              slideIndex,
              code: 'text_overlap',
              message: `检测到文本重叠："${textBounds[i].text.slice(0, 18)}" 与 "${textBounds[j].text.slice(0, 18)}"。`
            })
            return frameIssues
          }
        }
      }

      for (const visual of Array.from(frameDoc.body.querySelectorAll('img,svg'))) {
        const rect = visual.getBoundingClientRect()
        if (!isUsableLayoutRect(rect)) continue
        const bounds = toEditorBounds(rect, canvasRect)
        const overlappedText = textBounds.find(
          (entry) => entry.text.length >= 4 && hasMeaningfulOverlap(entry.bounds, bounds)
        )
        if (overlappedText) {
          frameIssues.push({
            level: 'error',
            slideIndex,
            code: 'text_visual_overlap',
            message: `检测到文字"${overlappedText.text.slice(0, 18)}"与图片/图示重叠，请调整图示位置或拆分页面。`
          })
          return frameIssues
        }
      }

      return frameIssues
    })
    if (layoutIssues?.length) issues.push(...layoutIssues)
  }

  return issues
}

async function validateHtmlDeckSlidesWithBrowserLayout(
  slides: HtmlDeckSlideInput[],
  options?: { strict?: boolean }
): Promise<ReportDeckValidationResult> {
  const base = validateHtmlDeckSlides(slides, options)
  const layoutIssues = await collectBrowserLayoutIssues(slides)
  if (!layoutIssues.length) return base
  return summarizeValidation([...base.issues, ...layoutIssues], options?.strict)
}

function makeTextElement(opts: {
  text: string
  bounds: { left: number; top: number; width: number; height: number }
  style: Record<string, string>
  theme: SlideTheme
  textType?: SlideTextElement['textType']
}): SlideTextElement {
  const fontSize = parseCssLength(opts.style['font-size'], 16) ?? 16
  const color = normalizeColor(opts.style.color, opts.theme.fontColor)
  const fontFamily = String(opts.style['font-family'] || opts.theme.fontName || 'Microsoft YaHei')
    .split(',')[0]
    .replace(/["']/g, '')
    .trim()
  const weight = String(opts.style['font-weight'] || '').toLowerCase()
  const align = opts.style['text-align'] || ''
  const fontStyle = String(opts.style['font-style'] || '').toLowerCase()
  const textDecoration = String(opts.style['text-decoration'] || '').toLowerCase()
  const lineHeight = getLineHeightRatio(opts.style, fontSize)
  const contentStyle = [
    `font-size: ${fontSize}px`,
    `color: ${color}`,
    `line-height: ${lineHeight}`,
    weight === 'bold' || Number(weight) >= 600 ? 'font-weight: bold' : '',
    fontStyle.includes('italic') ? 'font-style: italic' : '',
    textDecoration.includes('underline') ? 'text-decoration: underline' : '',
    align ? `text-align: ${align}` : ''
  ]
    .filter(Boolean)
    .join('; ')
  const paragraphs = String(opts.text || '')
    .split('\n')
    .map((line) => `<p style="${contentStyle}">${renderFormulaRuns(line)}</p>`)
    .join('')
  return {
    id: nanoid(10),
    type: 'text',
    left: opts.bounds.left,
    top: opts.bounds.top,
    width: opts.bounds.width,
    height: opts.bounds.height,
    rotate: 0,
    content: paragraphs,
    defaultFontName: fontFamily,
    defaultColor: color,
    lineHeight,
    paragraphSpace: 0,
    textType: opts.textType
  }
}

function makeLatexElement(opts: {
  latex: string
  bounds: { left: number; top: number; width: number; height: number }
  style: Record<string, string>
  theme: SlideTheme
}): SlideLatexElement {
  const fontSize = parseCssLength(opts.style['font-size'], 18) ?? 18
  return {
    id: nanoid(10),
    type: 'latex',
    left: opts.bounds.left,
    top: opts.bounds.top,
    width: Math.max(opts.bounds.width, fontSize * 6),
    height: Math.max(opts.bounds.height, fontSize * 1.8),
    rotate: 0,
    latex: normalizeFormulaToLatex(opts.latex),
    color: normalizeColor(opts.style.color, opts.theme.fontColor),
    fixedRatio: false
  }
}

function getExplicitLatexFromElement(element: Element): string {
  const directFormula = element.getAttribute('data-formula')
  if (directFormula) return directFormula
  const directLatex = element.getAttribute('data-latex')
  if (directLatex && !isLatexModeMarker(directLatex)) return directLatex
  if (element.matches('script[type^="math/tex"]') && element.textContent?.trim()) return element.textContent.trim()
  return ''
}

function getTextForConversion(element: Element): string {
  const clone = element.cloneNode(true) as Element
  for (const formula of Array.from(clone.querySelectorAll('[data-easyidea-latex],[data-latex],[data-formula]'))) {
    const latex = formula.getAttribute('data-latex')
    formula.textContent =
      formula.getAttribute('data-easyidea-latex') ||
      formula.getAttribute('data-formula') ||
      (latex && !isLatexModeMarker(latex) ? latex : '') ||
      formula.textContent ||
      ''
  }
  return clone.textContent?.replace(/\s+/g, ' ').trim() || ''
}

function isFormulaDominantText(text: string): boolean {
  const normalized = String(text || '').trim()
  if (!normalized) return false
  if (/^\${1,2}[\s\S]+\${1,2}$/.test(normalized) || /^\\\([\s\S]+\\\)$/.test(normalized)) return true
  if (/^\\\[[\s\S]+\\\]$/.test(normalized)) return true
  const hasNarrativeText = /[\u4e00-\u9fff]/.test(normalized)
  if (
    /^\\(?:mathcal|lambda|hat|frac|sqrt|odot|times|alpha|beta|gamma|delta|epsilon|theta|mu|sigma|omega)\b/.test(
      normalized
    )
  ) {
    return !hasNarrativeText && normalized.length <= 180
  }
  return !hasNarrativeText && /^[A-Za-zŜŝ]\s*=/.test(normalized) && normalized.length <= 120
}

function resolveTextElementOverlaps(elements: SlideElement[]): SlideElement[] {
  const textElements = elements
    .map((element, index) => ({ element, index }))
    .filter((entry): entry is { element: SlideTextElement; index: number } => entry.element.type === 'text')
    .sort((a, b) => a.element.top - b.element.top || a.element.left - b.element.left || a.index - b.index)
    .map((entry) => entry.element)

  const bottomLimit = REPORT_DECK_CANVAS.editorHeightPx - 8
  for (let i = 0; i < textElements.length; i += 1) {
    const current = textElements[i]
    for (let j = i + 1; j < textElements.length; j += 1) {
      const next = textElements[j]
      const horizontalOverlap = Math.max(
        0,
        Math.min(current.left + current.width, next.left + next.width) - Math.max(current.left, next.left)
      )
      const minWidth = Math.max(1, Math.min(current.width, next.width))
      if (horizontalOverlap / minWidth < 0.2) continue
      const verticallyTooClose = next.top < current.top + Math.max(10, current.height * 0.75)
      if (!hasMeaningfulOverlap(current, next) && !verticallyTooClose) continue

      const nextTop = Math.min(bottomLimit - Math.max(18, next.height), current.top + current.height + 4)
      if (nextTop > next.top) {
        next.top = nextTop
        if (next.top + next.height > bottomLimit) {
          next.height = Math.max(18, bottomLimit - next.top)
        }
      }
    }
  }

  return elements
}

function makeRectShapeElement(opts: {
  bounds: { left: number; top: number; width: number; height: number }
  fill: string
  outlineColor?: string
}): SlideShapeElement {
  return {
    id: nanoid(10),
    type: 'shape',
    left: opts.bounds.left,
    top: opts.bounds.top,
    width: opts.bounds.width,
    height: opts.bounds.height,
    rotate: 0,
    viewBox: [100, 100],
    path: 'M 0 0 L 100 0 L 100 100 L 0 100 Z',
    fixedRatio: false,
    fill: opts.fill,
    outline: opts.outlineColor ? { width: 1, color: opts.outlineColor, style: 'solid' } : undefined
  }
}

function sanitizeSvgForImage(svg: Element): Element {
  const clone = svg.cloneNode(true) as Element
  if (!clone.getAttribute('xmlns')) clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  clone.removeAttribute('x')
  clone.removeAttribute('y')

  const style = parseStyleAttribute(clone)
  for (const key of SVG_LAYOUT_STYLE_PROPS) {
    delete style[key]
  }
  const styleText = serializeStyleDeclaration(style)
  if (styleText) clone.setAttribute('style', styleText)
  else clone.removeAttribute('style')

  return clone
}

function svgToDataUri(svg: Element): string {
  const svgString = new XMLSerializer().serializeToString(sanitizeSvgForImage(svg))
  const encoded =
    typeof btoa === 'function'
      ? `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svgString)))}`
      : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`
  return encoded
}

function makeImageElement(element: Element, fallbackTop: number): SlideImageElement {
  const bounds = getElementBounds(element, { left: 80, top: fallbackTop, width: 840, height: 320 })
  return makeImageElementFromBounds(element, bounds)
}

function makeImageElementFromBounds(
  element: Element,
  bounds: { left: number; top: number; width: number; height: number }
): SlideImageElement {
  return {
    id: nanoid(10),
    type: 'image',
    left: bounds.left,
    top: bounds.top,
    width: bounds.width,
    height: bounds.height,
    rotate: 0,
    fixedRatio: true,
    src: element.tagName.toLowerCase() === 'svg' ? svgToDataUri(element) : String(element.getAttribute('src') || '')
  }
}

function tableToElement(table: Element, fallbackTop: number, theme: SlideTheme): SlideTableElement | null {
  const rows = Array.from(table.querySelectorAll('tr'))
  if (!rows.length) return null
  const data: TableCell[][] = rows.map((row, rowIndex) =>
    Array.from(row.querySelectorAll('th,td')).map((cell) => {
      const isHeader = rowIndex === 0 || cell.tagName.toLowerCase() === 'th'
      return {
        id: nanoid(10),
        colspan: Number(cell.getAttribute('colspan') || 1),
        rowspan: Number(cell.getAttribute('rowspan') || 1),
        text: cell.textContent?.trim() || '',
        style: {
          bold: isHeader,
          color: isHeader ? '#ffffff' : theme.fontColor,
          backcolor: isHeader ? theme.themeColors[0] : rowIndex % 2 === 0 ? '#f8fafc' : '#ffffff',
          align: 'center'
        }
      }
    })
  )
  const maxCols = Math.max(...data.map((row) => row.length), 1)
  const bounds = getElementBounds(table, {
    left: 70,
    top: fallbackTop,
    width: 860,
    height: Math.min(360, rows.length * 42)
  })
  return {
    id: nanoid(10),
    type: 'table',
    left: bounds.left,
    top: bounds.top,
    width: bounds.width,
    height: bounds.height,
    rotate: 0,
    outline: { width: 1, color: '#cbd5e1', style: 'solid' },
    colWidths: Array(maxCols).fill(1 / maxCols),
    cellMinHeight: 34,
    data,
    theme: {
      color: theme.themeColors[0],
      rowHeader: true,
      rowFooter: false,
      colHeader: false,
      colFooter: false
    }
  }
}

export function htmlDeckToSlides(
  slides: HtmlDeckSlideInput[],
  options?: { styleId?: string; theme?: Partial<SlideTheme> }
): HtmlDeckToSlidesResult {
  const style = getReportStylePreset(options?.styleId)
  const theme = { ...getDefaultTheme(style), ...options?.theme }
  const warnings: string[] = []

  const convertedSlides: Slide[] = slides.map((slideInput, index) => {
    const html = wrapSlideHtml({
      html: normalizeSlideHtmlFormulas(slideInput.html),
      title: slideInput.title || `Slide ${index + 1}`,
      slideId: slideInput.id || `slide-${index + 1}`,
      style
    })
    const { doc, root } = getRootForSlideHtml(html)
    const elements: SlideElement[] = []
    const bodyStyle = getElementStyle(doc.body)
    const rootStyle = getElementStyle(root)
    const backgroundColor = normalizeColor(
      bodyStyle['background-color'] || bodyStyle.background || rootStyle['background-color'] || rootStyle.background,
      theme.backgroundColor
    )

    for (const div of Array.from(doc.querySelectorAll('div'))) {
      const styleMap = getElementStyle(div)
      const fill = normalizeColor(styleMap['background-color'] || styleMap.background, '')
      if (fill && fill !== 'transparent') {
        const bounds = getElementBounds(div, { left: 60, top: 60, width: 860, height: 120 })
        elements.push(makeRectShapeElement({ bounds, fill, outlineColor: styleMap['border-color'] }))
      }
    }

    let flowTop = 42
    const textSelectors = 'h1,h2,h3,h4,h5,h6,p,li'
    for (const textEl of Array.from(root.querySelectorAll(textSelectors))) {
      const text = getTextForConversion(textEl)
      if (!text) continue
      if (textEl.closest('table')) continue
      const styleMap = getInheritedStyle(textEl)
      const tag = textEl.tagName.toLowerCase()
      const fallbackWidth = tag === 'h1' ? 840 : 820
      const nextText = tag === 'li' ? `• ${text}` : text
      const bounds = expandTextBounds(
        getElementBounds(textEl, { left: 70, top: flowTop, width: fallbackWidth }, text),
        styleMap,
        nextText
      )
      const explicitLatex = getExplicitLatexFromElement(textEl)
      if (explicitLatex || isFormulaDominantText(text)) {
        elements.push(
          makeLatexElement({
            latex: explicitLatex || text,
            bounds,
            style: styleMap,
            theme
          })
        )
        if (!getElementStyle(textEl).top && !getElementStyle(textEl.parentElement || undefined).top) {
          flowTop = Math.min(REPORT_DECK_CANVAS.editorHeightPx - 40, bounds.top + bounds.height + 16)
        }
        continue
      }
      elements.push(
        makeTextElement({
          text: nextText,
          bounds,
          style: styleMap,
          theme,
          textType: tag === 'h1' || tag === 'h2' ? 'title' : tag === 'li' ? 'item' : 'content'
        })
      )
      if (!getElementStyle(textEl).top && !getElementStyle(textEl.parentElement || undefined).top) {
        flowTop = Math.min(REPORT_DECK_CANVAS.editorHeightPx - 40, bounds.top + bounds.height + 16)
      }
    }

    const tables = Array.from(root.querySelectorAll('table'))
    for (const table of tables) {
      const tableElement = tableToElement(table, flowTop, theme)
      if (tableElement) {
        elements.push(tableElement)
        flowTop = Math.min(REPORT_DECK_CANVAS.editorHeightPx - 40, tableElement.top + tableElement.height + 16)
      }
    }

    for (const img of Array.from(root.querySelectorAll('img'))) {
      const image = makeImageElement(img, flowTop)
      if (image.src) elements.push(image)
      else warnings.push(`第 ${index + 1} 页存在缺少 src 的图片，已跳过。`)
    }
    for (const svg of Array.from(root.querySelectorAll('svg'))) {
      elements.push(makeImageElement(svg, flowTop))
    }

    if (!elements.length) {
      const fallbackText = stripHtml(root.innerHTML)
      if (fallbackText) {
        elements.push(
          makeTextElement({
            text: fallbackText,
            bounds: { left: 70, top: 70, width: 860, height: 420 },
            style: { 'font-size': '18px', color: theme.fontColor },
            theme,
            textType: 'content'
          })
        )
      }
    }

    resolveTextElementOverlaps(elements)

    return {
      id: slideInput.id || `slide-${index + 1}`,
      type: index === 0 ? 'cover' : 'content',
      background: { type: 'solid', color: backgroundColor },
      elements,
      ...(slideInput.speakerNotes ? { remark: `<p>${escapeHtml(slideInput.speakerNotes)}</p>` } : {})
    }
  })

  return { slides: convertedSlides, theme, warnings }
}

async function convertOneSlideWithBrowserLayout(params: {
  slideInput: HtmlDeckSlideInput
  index: number
  style: ReportStylePreset
  theme: SlideTheme
}): Promise<{ slide: Slide; warnings: string[] } | null> {
  const { slideInput, index, style, theme } = params
  const html = wrapSlideHtml({
    html: normalizeSlideHtmlFormulas(slideInput.html),
    title: slideInput.title || `Slide ${index + 1}`,
    slideId: slideInput.id || `slide-${index + 1}`,
    style
  })

  return await withSlideIframe(html, (frameDoc) => {
    const canvasRect = frameDoc.body.getBoundingClientRect()
    if (!isUsableLayoutRect(canvasRect)) return null

    const warnings: string[] = []
    const elements: SlideElement[] = []
    const bodyStyle = getComputedStyleMap(frameDoc.body)
    const backgroundColor = normalizeColor(bodyStyle['background-color'] || bodyStyle.background, theme.backgroundColor)

    for (const div of Array.from(frameDoc.body.querySelectorAll('div'))) {
      const styleMap = getComputedStyleMap(div)
      if (isHiddenByComputedStyle(styleMap)) continue
      const rect = div.getBoundingClientRect()
      if (!isUsableLayoutRect(rect)) continue
      if (rect.width >= canvasRect.width * 0.96 && rect.height >= canvasRect.height * 0.96) continue
      const fill = normalizeColor(styleMap['background-color'] || styleMap.background, '')
      const borderColor = normalizeColor(styleMap['border-color'], '')
      if (!fill && !hasVisibleBorder(styleMap)) continue
      elements.push(
        makeRectShapeElement({
          bounds: toEditorBounds(rect, canvasRect),
          fill: fill || backgroundColor,
          outlineColor: borderColor || undefined
        })
      )
    }

    for (const table of Array.from(frameDoc.body.querySelectorAll('table'))) {
      const tableElement = tableToElement(table, 120, theme)
      const rect = table.getBoundingClientRect()
      if (tableElement && isUsableLayoutRect(rect)) {
        const bounds = toEditorBounds(rect, canvasRect)
        elements.push({ ...tableElement, ...bounds })
      }
    }

    for (const img of Array.from(frameDoc.body.querySelectorAll('img'))) {
      const rect = img.getBoundingClientRect()
      if (!isUsableLayoutRect(rect)) continue
      const image = makeImageElementFromBounds(img, toEditorBounds(rect, canvasRect))
      if (image.src) elements.push(image)
      else warnings.push(`第 ${index + 1} 页存在缺少 src 的图片，已跳过。`)
    }
    for (const svg of Array.from(frameDoc.body.querySelectorAll('svg'))) {
      const rect = svg.getBoundingClientRect()
      if (!isUsableLayoutRect(rect)) continue
      elements.push(makeImageElementFromBounds(svg, toEditorBounds(rect, canvasRect)))
    }

    for (const textEl of Array.from(frameDoc.body.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li'))) {
      if (textEl.closest('table')) continue
      const text = getTextForConversion(textEl)
      if (!text) continue
      const styleMap = getComputedStyleMap(textEl)
      if (isHiddenByComputedStyle(styleMap)) continue
      const rect = textEl.getBoundingClientRect()
      if (!isUsableLayoutRect(rect)) continue
      const tag = textEl.tagName.toLowerCase()
      const nextText = tag === 'li' ? `• ${text}` : text
      const bounds = expandTextBounds(toEditorBounds(rect, canvasRect), styleMap, nextText)
      const explicitLatex = getExplicitLatexFromElement(textEl)
      if (explicitLatex || isFormulaDominantText(text)) {
        elements.push(
          makeLatexElement({
            latex: explicitLatex || text,
            bounds,
            style: styleMap,
            theme
          })
        )
        continue
      }
      elements.push(
        makeTextElement({
          text: nextText,
          bounds,
          style: styleMap,
          theme,
          textType: tag === 'h1' || tag === 'h2' ? 'title' : tag === 'li' ? 'item' : 'content'
        })
      )
    }

    if (!elements.length) return null
    resolveTextElementOverlaps(elements)

    return {
      slide: {
        id: slideInput.id || `slide-${index + 1}`,
        type: index === 0 ? 'cover' : 'content',
        background: { type: 'solid', color: backgroundColor },
        elements,
        ...(slideInput.speakerNotes ? { remark: `<p>${escapeHtml(slideInput.speakerNotes)}</p>` } : {})
      },
      warnings
    }
  })
}

export async function htmlDeckToSlidesWithBrowserLayout(
  slides: HtmlDeckSlideInput[],
  options?: { styleId?: string; theme?: Partial<SlideTheme> }
): Promise<HtmlDeckToSlidesResult | null> {
  if (typeof document === 'undefined' || !document.body) return null
  const style = getReportStylePreset(options?.styleId)
  const theme = { ...getDefaultTheme(style), ...options?.theme }
  const convertedSlides: Slide[] = []
  const warnings: string[] = []

  for (const [index, slideInput] of slides.entries()) {
    const converted = await convertOneSlideWithBrowserLayout({ slideInput, index, style, theme })
    if (!converted) return null
    convertedSlides.push(converted.slide)
    warnings.push(...converted.warnings)
  }

  warnings.push(...collectEditorOverlapWarnings(convertedSlides))
  return { slides: convertedSlides, theme, warnings }
}

function collectEditorOverlapWarnings(slides: Slide[]): string[] {
  const warnings: string[] = []
  for (const [slideIndex, slide] of slides.entries()) {
    const textElements = slide.elements.filter((element): element is SlideTextElement => element.type === 'text')
    for (let i = 0; i < textElements.length; i += 1) {
      for (let j = i + 1; j < textElements.length; j += 1) {
        if (hasMeaningfulOverlap(textElements[i], textElements[j])) {
          warnings.push(
            `第 ${slideIndex + 1} 页同步为可编辑 Slide JSON 后检测到文本框重叠，请调整 HTML 布局或减少文字。`
          )
          return warnings
        }
      }
    }
  }
  return warnings
}

async function readTextIfExists(filePath: string): Promise<string | null> {
  try {
    const text = await window.api.fs.readText(filePath)
    return typeof text === 'string' ? text : null
  } catch {
    return null
  }
}

async function readBinaryIfExists(filePath: string): Promise<string | Uint8Array | null> {
  try {
    if (!window.api.fs.read) return await readTextIfExists(filePath)
    const data = await window.api.fs.read(filePath)
    if (typeof data === 'string') return data
    if (data instanceof Uint8Array) return data
    if (data instanceof ArrayBuffer) return new Uint8Array(data)
    if (Array.isArray(data)) return new Uint8Array(data)
    if (data && typeof data === 'object' && Array.isArray((data as { data?: number[] }).data)) {
      return new Uint8Array((data as { data: number[] }).data)
    }
  } catch {
    return null
  }
  return null
}

async function writeTextFile(filePath: string, content: string | Uint8Array): Promise<void> {
  const dir = getDirName(filePath)
  if (dir) await window.api.file.mkdir(dir).catch(() => undefined)
  await window.api.file.write(filePath, content)
}

async function readDeckManifest(deckDir: string): Promise<ReportDeckManifest | null> {
  const raw = await readTextIfExists(joinPath(deckDir, 'manifest.json'))
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (parsed?.version === 1 && Array.isArray(parsed?.slides)) return parsed as ReportDeckManifest
  } catch {
    return null
  }
  return null
}

async function loadExistingSlidesFromManifest(
  deckDir: string,
  manifest: ReportDeckManifest
): Promise<HtmlDeckSlideInput[]> {
  const slides: HtmlDeckSlideInput[] = []
  for (const slide of manifest.slides) {
    const html = await readTextIfExists(joinPath(deckDir, 'slides', slide.fileName))
    if (html) {
      slides.push({
        id: slide.id,
        title: slide.title,
        html,
        speakerNotes: slide.speakerNotes
      })
    }
  }
  return slides
}

async function copyDeckFileIfExists(sourcePath: string, targetPath: string): Promise<boolean> {
  const content = await readBinaryIfExists(sourcePath)
  if (content === null) return false
  await writeTextFile(targetPath, content)
  return true
}

async function writeDeckBundle(params: {
  sourceDeckDir: string
  sourceIndexPath?: string
  targetDeckDir: string
  manifest: ReportDeckManifest
}): Promise<{ indexPath: string; warnings: string[] }> {
  const warnings: string[] = []
  await window.api.file.mkdir(joinPath(params.targetDeckDir, 'slides')).catch(() => undefined)
  await window.api.file.mkdir(joinPath(params.targetDeckDir, 'assets')).catch(() => undefined)

  const indexSource = params.sourceIndexPath || joinPath(params.sourceDeckDir, 'index.html')
  const indexTarget = joinPath(params.targetDeckDir, 'index.html')
  const copiedIndex = await copyDeckFileIfExists(indexSource, indexTarget)
  if (!copiedIndex) {
    await writeTextFile(indexTarget, buildDeckIndexHtml(params.manifest))
    warnings.push('未找到原 index.html，已根据 manifest 重建 deck shell。')
  }
  await writeTextFile(joinPath(params.targetDeckDir, 'manifest.json'), JSON.stringify(params.manifest, null, 2))

  for (const slide of params.manifest.slides) {
    const sourcePath = joinPath(params.sourceDeckDir, 'slides', slide.fileName)
    const targetPath = joinPath(params.targetDeckDir, 'slides', slide.fileName)
    if (!(await copyDeckFileIfExists(sourcePath, targetPath))) {
      warnings.push(`缺少 slide 文件: ${slide.fileName}`)
    }
  }

  for (const asset of params.manifest.assets || []) {
    const sourcePath = resolveDeckResourcePath(params.sourceDeckDir, asset.path)
    const targetPath = resolveDeckResourcePath(params.targetDeckDir, asset.path)
    if (!sourcePath || !targetPath) continue
    if (!(await copyDeckFileIfExists(sourcePath, targetPath))) {
      warnings.push(`缺少资源文件: ${asset.path}`)
    }
  }

  return { indexPath: indexTarget, warnings }
}

export async function reportSaveHtmlDeck(request: ReportSaveHtmlDeckRequest): Promise<ReportSaveHtmlDeckResult> {
  try {
    const itemId = String(request.itemId || '').trim()
    if (!itemId) return { success: false, error: 'itemId 不能为空' }
    const item = await db.report_items.get(itemId)
    if (!item) return { success: false, error: `报告子项不存在: ${itemId}` }
    const project = await db.projects.get(item.projectId)
    if (!project?.dataPath) return { success: false, error: `项目不存在或缺少 dataPath: ${item.projectId}` }

    const styleId = normalizeReportStyleId(request.styleId || item.style || item.templateId)
    const customStylePrompt = String(request.customStylePrompt ?? item.customStylePrompt ?? '').trim()
    const style = getReportStylePreset(styleId, customStylePrompt)
    const deckDir = getDeckDir(project, itemId)
    const slidesDir = joinPath(deckDir, 'slides')
    const assetsDir = joinPath(deckDir, 'assets')
    await window.api.file.mkdir(slidesDir).catch(() => undefined)
    await window.api.file.mkdir(assetsDir).catch(() => undefined)

    const incomingSlides = Array.isArray(request.slides)
      ? request.slides
          .map((slide, index) => normalizeHtmlDeckSlideInput(slide, index))
          .filter((slide): slide is HtmlDeckSlideInput => Boolean(slide))
      : []
    if (!incomingSlides.length) return { success: false, error: 'slides 不能为空' }

    const mode = request.mode === 'append' ? 'append' : 'replace'
    let baseSlides: HtmlDeckSlideInput[] = []
    let baseAssets: ReportDeckManifestAsset[] = []
    if (mode === 'append') {
      const existingManifest = await readDeckManifest(deckDir)
      if (existingManifest) {
        baseSlides = await loadExistingSlidesFromManifest(deckDir, existingManifest)
        baseAssets = existingManifest.assets || []
      }
    }

    const usedSlideIds = new Set<string>()
    const combinedSlides = [...baseSlides, ...incomingSlides].map((slide, index) => {
      const requestedId = String(slide.id || '').trim()
      let id = requestedId && !usedSlideIds.has(requestedId) ? requestedId : `slide-${index + 1}`
      let duplicateSuffix = 2
      while (usedSlideIds.has(id)) {
        id = `slide-${index + 1}-${duplicateSuffix}`
        duplicateSuffix += 1
      }
      usedSlideIds.add(id)
      const title = slide.title || getSlideTitle(slide.html, `Slide ${index + 1}`)
      const html = normalizeSlideHtmlFormulas(slide.html)
      return {
        ...slide,
        id,
        title,
        html: wrapSlideHtml({ html, title, slideId: id, style })
      }
    })

    const validation = await validateHtmlDeckSlidesWithBrowserLayout(combinedSlides)
    if (!validation.valid) {
      return {
        success: false,
        itemId,
        styleId,
        validation,
        warnings: validation.issues.map((issue) => issue.message),
        error: 'HTML deck 校验未通过，请修复 error 后再保存。'
      }
    }

    const manifestSlides: ReportDeckManifestSlide[] = []
    for (const [index, slide] of combinedSlides.entries()) {
      const fileName = `${String(index + 1).padStart(2, '0')}-${slugify(slide.title || slide.id, `slide-${index + 1}`)}.html`
      await writeTextFile(joinPath(slidesDir, fileName), slide.html)
      manifestSlides.push({
        id: slide.id,
        title: slide.title,
        fileName,
        ...(slide.speakerNotes ? { speakerNotes: slide.speakerNotes } : {})
      })
    }

    const assets = [...baseAssets, ...(request.assets || [])]
    const exportWarnings = validation.issues.filter((issue) => issue.level === 'warning').map((issue) => issue.message)
    const manifest = buildManifest({
      itemId,
      styleId,
      customStylePrompt: styleId === CUSTOM_REPORT_STYLE_ID ? customStylePrompt : undefined,
      slides: manifestSlides,
      assets,
      exportWarnings
    })
    if (request.updatedAt) manifest.updatedAt = request.updatedAt
    const manifestPath = joinPath(deckDir, 'manifest.json')
    const indexPath = joinPath(deckDir, 'index.html')
    await writeTextFile(manifestPath, JSON.stringify(manifest, null, 2))
    await writeTextFile(indexPath, buildDeckIndexHtml(manifest))

    const slidesHtml = buildSlidesHtmlSnapshot(combinedSlides)
    const speakerNotes = combinedSlides
      .map((slide, index) => ({ slideIndex: index, content: String(slide.speakerNotes || '').trim() }))
      .filter((note) => note.content)
    await db.report_items.update(itemId, {
      htmlFilePath: indexPath,
      htmlDeckUpdatedAt: manifest.updatedAt,
      slidesHtml,
      speakerNotesJson: speakerNotes.length ? JSON.stringify(speakerNotes) : item.speakerNotesJson,
      style: styleId,
      customStylePrompt: styleId === CUSTOM_REPORT_STYLE_ID ? customStylePrompt : ''
    })
    if (!request.suppressUiRefresh) {
      try {
        window.dispatchEvent(
          new CustomEvent(REPORT_DECK_SAVED_EVENT, {
            detail: {
              itemId,
              projectId: item.projectId,
              slideCount: manifestSlides.length,
              updatedAt: manifest.updatedAt
            }
          })
        )
      } catch {
        // UI refresh events are best-effort; the persisted deck remains the source of truth.
      }
    }

    return {
      success: true,
      itemId,
      styleId,
      deckDir,
      indexPath,
      manifestPath,
      slideCount: manifestSlides.length,
      updatedAt: manifest.updatedAt,
      warnings: exportWarnings,
      validation
    }
  } catch (error) {
    logger.error('Failed to save report HTML deck', error instanceof Error ? error : new Error(String(error)), {
      itemId: request.itemId
    })
    return { success: false, error: String(error) }
  }
}

export async function reportUpdateHtmlDeckSpeakerNotes(
  itemId: string,
  notes:
    | Array<{ slideIndex: number; content: string }>
    | {
        slideIndex: number
        content: string
      },
  options?: { suppressUiRefresh?: boolean; updatedAt?: string }
): Promise<ReportUpdateHtmlDeckSpeakerNotesResult> {
  const normalizedItemId = String(itemId || '').trim()
  try {
    if (!normalizedItemId) return { success: false, itemId: normalizedItemId, error: 'itemId 不能为空' }
    const item = await db.report_items.get(normalizedItemId)
    if (!item) return { success: false, itemId: normalizedItemId, error: '报告不存在' }
    const project = await db.projects.get(item.projectId)
    if (!project?.dataPath) return { success: false, itemId: normalizedItemId, error: '项目不存在或缺少 dataPath' }

    const deckDir = item.htmlFilePath ? getDirName(item.htmlFilePath) : getDeckDir(project, normalizedItemId)
    const manifest = await readDeckManifest(deckDir)
    const slideCount = manifest?.slides.length
    const notePatches = normalizeReportSpeakerNotesInput(Array.isArray(notes) ? notes : [notes], slideCount, {
      keepEmptyContent: true,
      indexBase: 'zero'
    })

    let currentNotes: Array<{ slideIndex: number; content: string }> = []
    try {
      const parsed = JSON.parse(item.speakerNotesJson || '[]')
      currentNotes = normalizeReportSpeakerNotesInput(parsed, slideCount, { indexBase: 'zero' })
    } catch {
      currentNotes = []
    }

    const notesMap = new Map<number, string>()
    currentNotes.forEach((note) => notesMap.set(note.slideIndex, note.content))
    notePatches.forEach((note) => {
      if (note.content) {
        notesMap.set(note.slideIndex, note.content)
      } else {
        notesMap.delete(note.slideIndex)
      }
    })
    const mergedNotes = Array.from(notesMap.entries())
      .sort(([left], [right]) => left - right)
      .map(([slideIndex, content]) => ({ slideIndex, content }))

    const updatedAt = options?.updatedAt || new Date().toISOString()
    if (manifest) {
      const manifestNotes = new Map(mergedNotes.map((note) => [note.slideIndex, note.content]))
      const nextManifest: ReportDeckManifest = {
        ...manifest,
        updatedAt,
        slides: manifest.slides.map((slide, index) => {
          const content = manifestNotes.get(index)
          const nextSlide: ReportDeckManifestSlide = { ...slide }
          if (content) {
            nextSlide.speakerNotes = content
          } else {
            delete nextSlide.speakerNotes
          }
          return nextSlide
        })
      }
      await writeTextFile(joinPath(deckDir, 'manifest.json'), JSON.stringify(nextManifest, null, 2))
      await writeTextFile(joinPath(deckDir, 'index.html'), buildDeckIndexHtml(nextManifest))
    }

    await db.report_items.update(normalizedItemId, {
      speakerNotesJson: JSON.stringify(mergedNotes),
      htmlDeckUpdatedAt: manifest ? updatedAt : item.htmlDeckUpdatedAt
    })

    if (!options?.suppressUiRefresh) {
      try {
        window.dispatchEvent(
          new CustomEvent(REPORT_DECK_SAVED_EVENT, {
            detail: {
              itemId: normalizedItemId,
              projectId: item.projectId,
              updatedAt
            }
          })
        )
      } catch {
        // UI refresh events are best-effort.
      }
    }

    return { success: true, itemId: normalizedItemId, updatedAt: manifest ? updatedAt : item.htmlDeckUpdatedAt }
  } catch (error) {
    logger.error(
      'Failed to update report HTML deck speaker notes',
      error instanceof Error ? error : new Error(String(error)),
      {
        itemId: normalizedItemId
      }
    )
    return { success: false, itemId: normalizedItemId, error: String(error) }
  }
}

export async function reportResyncHtmlDeckSlidesJson(itemId: string): Promise<
  | {
      success: true
      itemId: string
      slides: Slide[]
      theme: SlideTheme
      warnings: string[]
    }
  | { success: false; itemId: string; error: string }
> {
  const normalizedItemId = String(itemId || '').trim()
  const item = await db.report_items.get(normalizedItemId)
  if (!item) return { success: false, itemId: normalizedItemId, error: '报告不存在' }

  const deck = await reportGetDeck(normalizedItemId, { includeHtml: true })
  if (!deck.success || !deck.slides?.length) {
    return { success: false, itemId: normalizedItemId, error: deck.error || '当前报告没有可同步的 HTML deck' }
  }

  const styleId = normalizeReportStyleId(deck.styleId || item.style || item.templateId)
  const deckSlides = deck.slides.map((slide) => ({
    id: slide.id,
    title: slide.title,
    html: slide.html || '',
    speakerNotes: slide.speakerNotes
  }))
  const converted =
    (await htmlDeckToSlidesWithBrowserLayout(deckSlides, { styleId })) || htmlDeckToSlides(deckSlides, { styleId })
  const slidesHtml = buildSlidesHtmlSnapshot(
    deckSlides.map((slide, index) => ({
      ...slide,
      id: slide.id || `slide-${index + 1}`,
      title: slide.title || `Slide ${index + 1}`
    }))
  )
  await db.report_items.update(normalizedItemId, {
    slidesHtml,
    slidesJson: JSON.stringify({
      slides: converted.slides,
      theme: converted.theme,
      deckManifest: deck.manifest,
      deckSyncVersion: REPORT_DECK_SYNC_VERSION
    }),
    htmlDeckUpdatedAt: deck.manifest?.updatedAt || item.htmlDeckUpdatedAt,
    style: styleId
  })

  return {
    success: true,
    itemId: normalizedItemId,
    slides: converted.slides,
    theme: converted.theme,
    warnings: converted.warnings
  }
}

export async function reportGetDeck(
  itemId: string,
  options?: { includeHtml?: boolean }
): Promise<ReportDeckReadResult> {
  const normalizedItemId = String(itemId || '').trim()
  const item = await db.report_items.get(normalizedItemId)
  if (!item) return { success: false, itemId: normalizedItemId, error: '报告不存在' }
  const project = await db.projects.get(item.projectId)
  if (!project?.dataPath) return { success: false, itemId: normalizedItemId, error: '项目不存在或缺少 dataPath' }

  const deckDir = item.htmlFilePath ? getDirName(item.htmlFilePath) : getDeckDir(project, normalizedItemId)
  const manifest = await readDeckManifest(deckDir)
  if (manifest) {
    const slides = await Promise.all(
      manifest.slides.map(async (slide) => ({
        ...slide,
        ...(options?.includeHtml
          ? { html: (await readTextIfExists(joinPath(deckDir, 'slides', slide.fileName))) || '' }
          : {})
      }))
    )
    return {
      success: true,
      itemId: normalizedItemId,
      styleId: manifest.styleId,
      customStylePrompt: manifest.customStylePrompt || item.customStylePrompt || '',
      deckDir,
      indexPath: item.htmlFilePath || joinPath(deckDir, 'index.html'),
      manifest,
      slides,
      assets: manifest.assets
    }
  }

  if (item.slidesHtml) {
    const parser = new DOMParser()
    const doc = parser.parseFromString(`<div>${item.slidesHtml}</div>`, 'text/html')
    const slideNodes = Array.from(doc.querySelectorAll('.slide'))
    const slides = slideNodes.map((node, index) => ({
      id: node.getAttribute('data-slide-id') || `legacy-slide-${index + 1}`,
      title: node.getAttribute('data-title') || node.querySelector('h1,h2,h3')?.textContent || `Slide ${index + 1}`,
      fileName: `${String(index + 1).padStart(2, '0')}-legacy.html`,
      ...(options?.includeHtml ? { html: (node as HTMLElement).outerHTML } : {})
    }))
    return {
      success: true,
      itemId: normalizedItemId,
      styleId: normalizeReportStyleId(item.style || item.templateId),
      customStylePrompt: item.customStylePrompt || '',
      deckDir,
      indexPath: item.htmlFilePath,
      slides,
      assets: []
    }
  }

  return { success: false, itemId: normalizedItemId, error: '当前报告没有 HTML deck 或 legacy slidesHtml' }
}

function summarizeValidation(issues: ReportDeckValidationIssue[], strict?: boolean): ReportDeckValidationResult {
  const errorCount = issues.filter((issue) => issue.level === 'error' || (strict && issue.level === 'warning')).length
  const warningCount = issues.filter((issue) => issue.level === 'warning').length
  return {
    success: true,
    valid: errorCount === 0,
    issueCount: issues.length,
    errorCount,
    warningCount,
    issues
  }
}

async function collectAssetReferenceIssues(
  deckDir: string,
  slides: Array<{ html?: string }>,
  assets: ReportDeckManifestAsset[] = []
): Promise<ReportDeckValidationIssue[]> {
  const issues: ReportDeckValidationIssue[] = []
  const candidates = new Map<string, number>()

  slides.forEach((slide, index) => {
    const { doc } = getRootForSlideHtml(slide.html || '')
    for (const img of Array.from(doc.querySelectorAll('img'))) {
      const src = String(img.getAttribute('src') || '').trim()
      if (!src || isExternalResource(src)) continue
      candidates.set(src, index)
    }
  })

  for (const asset of assets) {
    const path = String(asset.path || '').trim()
    if (path && !isExternalResource(path)) candidates.set(path, -1)
  }

  for (const [assetPath, slideIndex] of candidates.entries()) {
    const resolvedFromDeck = resolveDeckResourcePath(deckDir, assetPath)
    const resolvedFromSlides = resolveDeckResourcePath(deckDir, assetPath, 'slides')
    if (!resolvedFromDeck && !resolvedFromSlides) continue
    const exists =
      (resolvedFromDeck ? await readBinaryIfExists(resolvedFromDeck) : null) ||
      (resolvedFromSlides ? await readBinaryIfExists(resolvedFromSlides) : null)
    if (!exists) {
      issues.push({
        level: 'warning',
        slideIndex: Math.max(slideIndex, 0),
        code: 'asset_missing',
        message: `资源引用未找到: ${assetPath}`
      })
    }
  }

  return issues
}

export async function reportValidateHtmlDeck(args: {
  itemId?: string
  slides?: HtmlDeckSlideInput[]
  strict?: boolean
}): Promise<ReportDeckValidationResult | { success: false; error: string }> {
  const explicitSlides = Array.isArray(args.slides) ? args.slides : []
  if (explicitSlides.length > 0)
    return await validateHtmlDeckSlidesWithBrowserLayout(explicitSlides, { strict: args.strict })
  const itemId = String(args.itemId || '').trim()
  if (!itemId) return { success: false, error: 'itemId 或 slides 至少提供一个' }
  const deck = await reportGetDeck(itemId, { includeHtml: true })
  if (!deck.success) return { success: false, error: deck.error || '读取 deck 失败' }
  const slides = (deck.slides || []).map((slide) => ({ id: slide.id, title: slide.title, html: slide.html || '' }))
  const base = await validateHtmlDeckSlidesWithBrowserLayout(slides, { strict: args.strict })
  const assetIssues = deck.deckDir
    ? await collectAssetReferenceIssues(deck.deckDir, deck.slides || [], deck.assets)
    : []
  return summarizeValidation([...base.issues, ...assetIssues], args.strict)
}

export async function snapshotReportDeckForRelease(
  itemId: string,
  releaseId: string
): Promise<ReportDeckSnapshotResult> {
  const normalizedItemId = String(itemId || '').trim()
  const normalizedReleaseId = String(releaseId || '').trim()
  if (!normalizedItemId || !normalizedReleaseId) {
    return {
      success: false,
      itemId: normalizedItemId,
      releaseId: normalizedReleaseId,
      error: 'itemId/releaseId 不能为空'
    }
  }

  const item = await db.report_items.get(normalizedItemId)
  if (!item) return { success: false, itemId: normalizedItemId, releaseId: normalizedReleaseId, error: '报告不存在' }
  const project = await db.projects.get(item.projectId)
  if (!project?.dataPath) {
    return {
      success: false,
      itemId: normalizedItemId,
      releaseId: normalizedReleaseId,
      error: '项目不存在或缺少 dataPath'
    }
  }

  const sourceDeckDir = item.htmlFilePath ? getDirName(item.htmlFilePath) : getDeckDir(project, normalizedItemId)
  const manifest = await readDeckManifest(sourceDeckDir)
  if (!manifest) {
    return {
      success: false,
      itemId: normalizedItemId,
      releaseId: normalizedReleaseId,
      error: '当前报告没有可快照的 HTML deck manifest'
    }
  }

  const targetDeckDir = joinPath(project.dataPath, 'reports', normalizedItemId, 'releases', normalizedReleaseId, 'deck')
  const bundle = await writeDeckBundle({
    sourceDeckDir,
    sourceIndexPath: item.htmlFilePath,
    targetDeckDir,
    manifest
  })

  return {
    success: true,
    itemId: normalizedItemId,
    releaseId: normalizedReleaseId,
    deckDir: targetDeckDir,
    htmlFilePath: bundle.indexPath,
    warnings: bundle.warnings.map((warning) => `发布快照${warning}`)
  }
}

function pxToInch(px: number): number {
  return px / 96
}

function pxToPoint(value: string | undefined): number | undefined {
  const numeric = Number.parseFloat(String(value || ''))
  return Number.isFinite(numeric) ? numeric * 0.75 : undefined
}

function cssLengthToPoint(value: string | undefined): number | undefined {
  const raw = String(value || '')
    .trim()
    .toLowerCase()
  const numeric = Number.parseFloat(raw)
  if (!Number.isFinite(numeric)) return undefined
  if (raw.endsWith('pt')) return numeric
  if (raw.endsWith('px')) return numeric * 0.75
  if (raw.endsWith('in')) return numeric * 72
  return numeric * 0.75
}

function rectToPptxRect(rect: DOMRect, canvasRect: DOMRect): PptxRect {
  return {
    x: pxToInch(rect.left - canvasRect.left),
    y: pxToInch(rect.top - canvasRect.top),
    w: Math.max(0.01, pxToInch(rect.width)),
    h: Math.max(0.01, pxToInch(rect.height))
  }
}

function getPptxTextAlign(value: string | undefined): 'left' | 'center' | 'right' | 'justify' {
  const normalized = String(value || '')
    .trim()
    .toLowerCase()
  if (normalized === 'center') return 'center'
  if (normalized === 'right' || normalized === 'end') return 'right'
  if (normalized === 'justify') return 'justify'
  return 'left'
}

function getPptxVerticalAlign(value: string | undefined): 'top' | 'middle' | 'bottom' {
  const normalized = String(value || '')
    .trim()
    .toLowerCase()
  if (normalized === 'middle' || normalized === 'center') return 'middle'
  if (normalized === 'bottom') return 'bottom'
  return 'top'
}

function getComputedFontFace(style: CSSStyleDeclaration): string {
  return String(style.fontFamily || 'Microsoft YaHei')
    .split(',')[0]
    .replace(/["']/g, '')
    .trim()
}

function applyTextTransform(text: string, transform: string): string {
  if (transform === 'uppercase') return text.toUpperCase()
  if (transform === 'lowercase') return text.toLowerCase()
  if (transform === 'capitalize') return text.replace(/\b\w/g, (char) => char.toUpperCase())
  return text
}

function getPptxTextRunOptions(style: CSSStyleDeclaration): Record<string, unknown> {
  const color = normalizePptxColor(style.color, '#111827')
  const fontSize = pxToPoint(style.fontSize) || 12
  const weight = Number.parseInt(style.fontWeight || '', 10)
  const options: Record<string, unknown> = {
    fontFace: getComputedFontFace(style),
    fontSize,
    color: color.color
  }
  if (color.transparency !== undefined) options.transparency = color.transparency
  if (style.fontStyle === 'italic') options.italic = true
  if (style.textDecorationLine?.includes('underline') || style.textDecoration?.includes('underline')) {
    options.underline = true
  }
  if (style.fontWeight === 'bold' || (Number.isFinite(weight) && weight >= 600)) options.bold = true
  return options
}

function getPptxTextBoxOptions(element: Element, rect: DOMRect, canvasRect: DOMRect): Record<string, unknown> {
  const view = element.ownerDocument?.defaultView || window
  const style = view.getComputedStyle(element)
  const box = rectToPptxRect(rect, canvasRect)
  const options: Record<string, unknown> = {
    ...box,
    ...getPptxTextRunOptions(style),
    align: getPptxTextAlign(style.textAlign),
    valign: 'top',
    fit: 'shrink',
    inset: 0
  }
  const lineSpacing = pxToPoint(style.lineHeight)
  if (lineSpacing !== undefined) options.lineSpacing = lineSpacing
  const paraSpaceBefore = pxToPoint(style.marginTop)
  const paraSpaceAfter = pxToPoint(style.marginBottom)
  if (paraSpaceBefore !== undefined) options.paraSpaceBefore = paraSpaceBefore
  if (paraSpaceAfter !== undefined) options.paraSpaceAfter = paraSpaceAfter
  const padLeft = pxToPoint(style.paddingLeft) || 0
  const padRight = pxToPoint(style.paddingRight) || 0
  const padBottom = pxToPoint(style.paddingBottom) || 0
  const padTop = pxToPoint(style.paddingTop) || 0
  if (padLeft || padRight || padBottom || padTop) options.margin = [padLeft, padRight, padBottom, padTop]
  return options
}

function parseInlineTextRuns(
  element: Element,
  baseOptions: Record<string, unknown> = {},
  transformText: (value: string) => string = (value) => value
): PptxTextRun[] {
  const runs: PptxTextRun[] = []
  for (const node of Array.from(element.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = transformText(node.textContent?.replace(/\s+/g, ' ') || '')
      if (text) runs.push({ text, options: { ...baseOptions } })
      continue
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue
    const child = node as Element
    if (child.tagName === 'BR') {
      runs.push({ text: '\n', options: { ...baseOptions } })
      continue
    }
    if (isFormulaLikeElement(child)) continue
    if (!child.textContent?.trim()) continue
    const view = child.ownerDocument?.defaultView || window
    const style = view.getComputedStyle(child)
    const childOptions = { ...baseOptions, ...getPptxTextRunOptions(style) }
    const textTransform = style.textTransform && style.textTransform !== 'none' ? style.textTransform : ''
    const nextTransform = textTransform
      ? (value: string) => applyTextTransform(transformText(value), textTransform)
      : transformText
    runs.push(...parseInlineTextRuns(child, childOptions, nextTransform))
  }
  if (runs.length) {
    runs[0].text = runs[0].text.replace(/^\s+/, '')
    runs[runs.length - 1].text = runs[runs.length - 1].text.replace(/\s+$/, '')
  }
  return runs.filter((run) => run.text.length > 0)
}

function getTextContentForPptx(element: Element): string {
  return element.textContent?.replace(/\s+/g, ' ').trim() || ''
}

function isFormulaLikeElement(element: Element): boolean {
  return Boolean(
    element.matches('[data-easyidea-latex],[data-latex],[data-formula],math,.katex') ||
      element.querySelector('[data-easyidea-latex],[data-latex],[data-formula],math,.katex')
  )
}

function isFormulaVisualRoot(element: Element): boolean {
  if (element.matches('[data-easyidea-latex],[data-latex],[data-formula],math,.katex')) return true
  return Boolean(element.querySelector('[data-easyidea-latex],[data-latex],[data-formula],math,.katex'))
}

function getLatexLabel(element: Element): string {
  const latex =
    element.getAttribute('data-easyidea-latex') ||
    element.getAttribute('data-formula') ||
    element.getAttribute('data-latex') ||
    element.querySelector('[data-easyidea-latex]')?.getAttribute('data-easyidea-latex') ||
    element.querySelector('[data-formula]')?.getAttribute('data-formula') ||
    element.querySelector('[data-latex]')?.getAttribute('data-latex') ||
    element.querySelector('annotation[encoding="application/x-tex"]')?.textContent ||
    ''
  return normalizeFormulaToLatex(latex)
}

function getPptxBorderOption(border: ReturnType<typeof parseBorderSide>): pptxgen.BorderProps {
  if (border.width <= 0 || /none|hidden/i.test(border.borderStyle)) {
    return { type: 'none', color: 'FFFFFF', pt: 0 }
  }
  return {
    type: /dash|dotted/i.test(border.borderStyle) ? 'dash' : 'solid',
    color: border.color.color,
    pt: Math.max(0.25, border.width)
  }
}

function getPptxTableCellOptions(cell: Element, row?: Element): pptxgen.TableCellProps {
  const view = cell.ownerDocument?.defaultView || window
  const style = view.getComputedStyle(cell)
  const rowStyle = row ? view.getComputedStyle(row) : null
  const fill = normalizePptxColor(style.backgroundColor, '#FFFFFF')
  const rowFill = normalizePptxColor(rowStyle?.backgroundColor, '#FFFFFF')
  const effectiveFill = fill.alpha > 0.01 ? fill : rowFill.alpha > 0.01 ? rowFill : null
  const options: pptxgen.TableCellProps = {
    ...getPptxTextRunOptions(style),
    align: getPptxTextAlign(style.textAlign),
    valign: getPptxVerticalAlign(style.verticalAlign),
    margin: 0.06,
    border: [
      getPptxBorderOption(parseBorderSide(style, 'Top')),
      getPptxBorderOption(parseBorderSide(style, 'Right')),
      getPptxBorderOption(parseBorderSide(style, 'Bottom')),
      getPptxBorderOption(parseBorderSide(style, 'Left'))
    ]
  }
  const colspan = Number.parseInt(cell.getAttribute('colspan') || '1', 10)
  const rowspan = Number.parseInt(cell.getAttribute('rowspan') || '1', 10)
  if (Number.isFinite(colspan) && colspan > 1) options.colspan = colspan
  if (Number.isFinite(rowspan) && rowspan > 1) options.rowspan = rowspan
  if (effectiveFill) {
    options.fill = {
      color: effectiveFill.color,
      ...(effectiveFill.transparency !== undefined ? { transparency: effectiveFill.transparency } : {})
    }
  }
  return options
}

function getDirectTableCells(row: Element): Element[] {
  return Array.from(row.children).filter((child) => {
    const tag = child.tagName.toLowerCase()
    return tag === 'th' || tag === 'td'
  })
}

function getTableColumnCount(rows: Element[]): number {
  return Math.max(
    1,
    ...rows.map((row) =>
      getDirectTableCells(row).reduce((sum, cell) => {
        const colspan = Number.parseInt(cell.getAttribute('colspan') || '1', 10)
        return sum + (Number.isFinite(colspan) && colspan > 0 ? colspan : 1)
      }, 0)
    )
  )
}

function getPptxTableColumnWidths(table: Element, rows: Element[], tableRect: DOMRect, colCount: number): number[] {
  const widths = Array(colCount).fill(0)
  const measuringRow = rows.find((row) =>
    getDirectTableCells(row).some((cell) => cell.getBoundingClientRect().width > 1)
  )
  if (measuringRow) {
    let colIndex = 0
    for (const cell of getDirectTableCells(measuringRow)) {
      const colspan = Math.max(1, Number.parseInt(cell.getAttribute('colspan') || '1', 10) || 1)
      const cellWidth = cell.getBoundingClientRect().width / colspan
      for (let offset = 0; offset < colspan && colIndex + offset < colCount; offset += 1) {
        widths[colIndex + offset] = cellWidth
      }
      colIndex += colspan
    }
  }

  const fallbackWidth =
    (tableRect.width || table.getBoundingClientRect().width || REPORT_DECK_CANVAS.renderWidthPx) / colCount
  return widths.map((width) => pxToInch(width > 1 ? width : fallbackWidth))
}

function getPptxTableRowHeights(rows: Element[], tableRect: DOMRect): number[] {
  const fallbackHeight = (tableRect.height || rows.length * 40) / Math.max(1, rows.length)
  return rows.map((row) => {
    const height = row.getBoundingClientRect().height
    return pxToInch(height > 1 ? height : fallbackHeight)
  })
}

function buildPptxTableFromHtml(
  table: Element,
  rect: DOMRect,
  canvasRect: DOMRect
): { rows: pptxgen.TableRow[]; options: pptxgen.TableProps } | null {
  const rows = Array.from(table.querySelectorAll('tr')).filter((row) => getDirectTableCells(row).length)
  if (!rows.length) return null
  const tableRows: pptxgen.TableRow[] = rows.map((row) =>
    getDirectTableCells(row).map((cell) => ({
      text: getTextContentForPptx(cell),
      options: getPptxTableCellOptions(cell, row)
    }))
  )
  const colCount = getTableColumnCount(rows)
  const tableOptions: pptxgen.TableProps = {
    ...rectToPptxRect(rect, canvasRect),
    colW: getPptxTableColumnWidths(table, rows, rect, colCount),
    rowH: getPptxTableRowHeights(rows, rect),
    margin: 0.06,
    border: { type: 'none', color: 'FFFFFF', pt: 0 },
    valign: 'middle'
  }
  return { rows: tableRows, options: tableOptions }
}

function addTableElementToPptx(pptxSlide: pptxgen.Slide, table: Element, rect: DOMRect, canvasRect: DOMRect) {
  const tableExport = buildPptxTableFromHtml(table, rect, canvasRect)
  if (!tableExport) return
  pptxSlide.addTable(tableExport.rows, tableExport.options)
}

export function buildReportTableForPptxForTest(
  table: Element,
  rect: DOMRect,
  canvasRect: DOMRect
): { rows: pptxgen.TableRow[]; options: pptxgen.TableProps } | null {
  return buildPptxTableFromHtml(table, rect, canvasRect)
}

async function addElementPngImageToPptx(
  pptxSlide: pptxgen.Slide,
  element: Element,
  rect: DOMRect,
  canvasRect: DOMRect,
  warnings: string[],
  label: string
): Promise<void> {
  try {
    const data = await toPng(element as HTMLElement, {
      pixelRatio: 2,
      cacheBust: true,
      backgroundColor: 'transparent'
    })
    pptxSlide.addImage({ data, ...rectToPptxRect(rect, canvasRect) })
  } catch (error) {
    warnings.push(`${label} 渲染为图片失败: ${String(error)}`)
  }
}

function extractCssUrl(value: string | undefined): string | null {
  const match = String(value || '').match(/url\((?:"([^"]+)"|'([^']+)'|([^)]*))\)/i)
  return String(match?.[1] || match?.[2] || match?.[3] || '').trim() || null
}

function pptxImageSourceFromUrl(value: string | undefined): PptxImageSource | null {
  const src = String(value || '').trim()
  if (!src) return null
  if (/^data:image\//i.test(src)) return { data: src }
  if (/^file:\/\//i.test(src)) {
    try {
      const url = new URL(src)
      const pathName = decodeURIComponent(url.pathname).replace(/^\/([a-zA-Z]:\/)/, '$1')
      return { path: pathName }
    } catch {
      return { path: src.replace(/^file:\/\//i, '') }
    }
  }
  if (/^https?:\/\//i.test(src)) return { path: src }
  if (isAbsolutePath(src)) return { path: src }
  return null
}

function getImageSourceForPptx(img: HTMLImageElement): PptxImageSource | null {
  return pptxImageSourceFromUrl(img.currentSrc || img.src || img.getAttribute('src') || '')
}

function hasDeclaredBackgroundStyle(style: Record<string, string>): boolean {
  return Boolean(style.background || style['background-color'] || style['background-image'])
}

function getDeclaredBackgroundImage(style: Record<string, string>): string {
  const image = String(style['background-image'] || '').trim()
  if (image && image !== 'none') return image
  const background = String(style.background || '').trim()
  return hasCssBackgroundImageValue(background) ? background : ''
}

function isFullSlideBackgroundCandidate(element: Element, canvasRect: DOMRect): boolean {
  const view = element.ownerDocument?.defaultView || window
  const style = view.getComputedStyle(element)
  const rect = element.getBoundingClientRect()
  const width = rect.width || readPositiveCssPixels(style.width) || 0
  const height = rect.height || readPositiveCssPixels(style.height) || 0
  const canvasWidth = canvasRect.width || REPORT_DECK_CANVAS.renderWidthPx
  const canvasHeight = canvasRect.height || REPORT_DECK_CANVAS.renderHeightPx
  return width >= canvasWidth * 0.96 && height >= canvasHeight * 0.96
}

function getElementBackgroundForPptx(element: Element, requireFullSlide = false): pptxgen.BackgroundProps | null {
  const view = element.ownerDocument?.defaultView || window
  const declaredStyle = getElementStyle(element)
  if (!hasDeclaredBackgroundStyle(declaredStyle)) return null
  if (
    requireFullSlide &&
    !isFullSlideBackgroundCandidate(element, element.ownerDocument.body.getBoundingClientRect())
  ) {
    return null
  }

  const style = view.getComputedStyle(element)
  const declaredBackgroundImage = getDeclaredBackgroundImage(declaredStyle)
  const backgroundImage = style.backgroundImage || ''
  if (
    declaredBackgroundImage &&
    backgroundImage &&
    backgroundImage !== 'none' &&
    !hasCssGradientValue(backgroundImage)
  ) {
    const source = pptxImageSourceFromUrl(extractCssUrl(backgroundImage) || '')
    if (source?.data || source?.path) return source
  }

  const background = normalizePptxColor(style.backgroundColor, '#FFFFFF')
  if (background.alpha > 0.01) return { color: background.color }

  return null
}

function getSlideRootBackgroundCandidates(frameDoc: Document): Element[] {
  const candidates = new Set<Element>()
  for (const selector of ['.slide', '.cover-slide', '.content-slide', '[data-slide-background]']) {
    for (const element of Array.from(frameDoc.body.querySelectorAll(selector))) {
      candidates.add(element)
    }
  }
  if (frameDoc.body.firstElementChild) candidates.add(frameDoc.body.firstElementChild)
  return Array.from(candidates)
}

function getSlideBackgroundForPptx(frameDoc: Document): pptxgen.BackgroundProps {
  const view = frameDoc.defaultView || window
  const bodyStyle = view.getComputedStyle(frameDoc.body)
  const htmlStyle = view.getComputedStyle(frameDoc.documentElement)
  for (const candidate of getSlideRootBackgroundCandidates(frameDoc)) {
    const background = getElementBackgroundForPptx(candidate, true)
    if (background) return background
  }

  const bodyDeclaredStyle = getElementStyle(frameDoc.body)
  const htmlDeclaredStyle = getElementStyle(frameDoc.documentElement)
  const bodyHasDeclaredBackground = hasDeclaredBackgroundStyle(bodyDeclaredStyle)
  const htmlHasDeclaredBackground = hasDeclaredBackgroundStyle(htmlDeclaredStyle)
  const bodyDeclaredBackgroundImage = getDeclaredBackgroundImage(bodyDeclaredStyle)
  const htmlDeclaredBackgroundImage = getDeclaredBackgroundImage(htmlDeclaredStyle)
  const backgroundImage = bodyStyle?.backgroundImage || ''
  if (
    bodyDeclaredBackgroundImage &&
    backgroundImage &&
    backgroundImage !== 'none' &&
    !hasCssGradientValue(backgroundImage)
  ) {
    const source = pptxImageSourceFromUrl(extractCssUrl(backgroundImage) || '')
    if (source?.data || source?.path) return source
  }

  const htmlBackgroundImage = htmlStyle?.backgroundImage || ''
  if (
    htmlDeclaredBackgroundImage &&
    htmlBackgroundImage &&
    htmlBackgroundImage !== 'none' &&
    !hasCssGradientValue(htmlBackgroundImage)
  ) {
    const source = pptxImageSourceFromUrl(extractCssUrl(htmlBackgroundImage) || '')
    if (source?.data || source?.path) return source
  }

  const background = normalizePptxColor(bodyStyle?.backgroundColor, '#FFFFFF')
  if (background.alpha > 0.01 && (bodyHasDeclaredBackground || background.color !== '000000')) {
    return { color: background.color }
  }

  const htmlBackground = normalizePptxColor(htmlStyle?.backgroundColor, '#FFFFFF')
  if (htmlBackground.alpha > 0.01 && (htmlHasDeclaredBackground || background.color === '000000')) {
    return { color: htmlBackground.color }
  }

  if (background.alpha > 0.01) return { color: background.color }

  return { color: 'FFFFFF' }
}

export function resolveReportSlideBackgroundForPptxForTest(frameDoc: Document): pptxgen.BackgroundProps {
  return getSlideBackgroundForPptx(frameDoc)
}

function parseBorderSide(style: CSSStyleDeclaration, side: 'Top' | 'Right' | 'Bottom' | 'Left') {
  const width = cssLengthToPoint(style[`border${side}Width` as keyof CSSStyleDeclaration] as string) || 0
  const borderStyle = String(style[`border${side}Style` as keyof CSSStyleDeclaration] || '')
  const color = normalizePptxColor(style[`border${side}Color` as keyof CSSStyleDeclaration] as string, '#000000')
  return { width, borderStyle, color }
}

function parseBoxShadowForPptx(boxShadow: string | undefined): Record<string, unknown> | undefined {
  const raw = String(boxShadow || '').trim()
  if (!raw || raw === 'none' || raw.includes('inset')) return undefined
  const colorMatch = raw.match(/rgba?\([^)]+\)/)
  const lengths = raw.match(/-?[\d.]+px/g)?.map((value) => Number.parseFloat(value)) || []
  if (lengths.length < 2) return undefined
  const [offsetX, offsetY, blur = 0] = lengths
  const color = normalizePptxColor(colorMatch?.[0], '#000000')
  const angle = Math.round((Math.atan2(offsetY, offsetX) * 180) / Math.PI + 360) % 360
  return {
    type: 'outer',
    color: color.color,
    opacity: color.alpha,
    blur: blur * 0.75,
    angle,
    offset: Math.sqrt(offsetX * offsetX + offsetY * offsetY) * 0.75
  }
}

function addDivShapeToPptx(pptxSlide: pptxgen.Slide, element: Element, rect: DOMRect, canvasRect: DOMRect) {
  const view = element.ownerDocument?.defaultView || window
  const style = view.getComputedStyle(element)
  const fill = normalizePptxColor(style.backgroundColor, '#FFFFFF')
  const borders = [
    parseBorderSide(style, 'Top'),
    parseBorderSide(style, 'Right'),
    parseBorderSide(style, 'Bottom'),
    parseBorderSide(style, 'Left')
  ]
  const hasFill =
    fill.alpha > 0 && style.backgroundColor !== 'rgba(0, 0, 0, 0)' && style.backgroundColor !== 'transparent'
  const visibleBorders = borders.filter((border) => border.width > 0 && !/none|hidden/i.test(border.borderStyle))
  if (!hasFill && !visibleBorders.length) return

  const uniformBorder =
    visibleBorders.length === 4 &&
    borders.every(
      (border) =>
        border.width === borders[0].width &&
        border.color.color === borders[0].color.color &&
        border.borderStyle === borders[0].borderStyle
    )
  const shapeOptions: Record<string, unknown> = {
    ...rectToPptxRect(rect, canvasRect)
  }
  if (hasFill) {
    shapeOptions.fill = {
      color: fill.color,
      ...(fill.transparency !== undefined ? { transparency: fill.transparency } : {})
    }
  } else {
    shapeOptions.fill = { transparency: 100 }
  }
  if (uniformBorder) {
    shapeOptions.line = { color: borders[0].color.color, width: borders[0].width }
  } else {
    shapeOptions.line = { transparency: 100 }
  }
  const radius = cssLengthToPoint(style.borderTopLeftRadius || style.borderRadius)
  if (radius && radius > 0) shapeOptions.rectRadius = Math.min(1, radius / 72)
  const shadow = parseBoxShadowForPptx(style.boxShadow)
  if (shadow) shapeOptions.shadow = shadow
  pptxSlide.addShape(
    (radius && radius > 0 ? 'roundRect' : 'rect') as pptxgen.ShapeType,
    shapeOptions as pptxgen.ShapeProps
  )

  if (!uniformBorder && visibleBorders.length) {
    const box = rectToPptxRect(rect, canvasRect)
    const lineDefs = [
      { border: borders[0], x: box.x, y: box.y, w: box.w, h: 0 },
      { border: borders[1], x: box.x + box.w, y: box.y, w: 0, h: box.h },
      { border: borders[2], x: box.x, y: box.y + box.h, w: box.w, h: 0 },
      { border: borders[3], x: box.x, y: box.y, w: 0, h: box.h }
    ]
    for (const line of lineDefs) {
      if (line.border.width <= 0 || /none|hidden/i.test(line.border.borderStyle)) continue
      pptxSlide.addShape(
        'line' as pptxgen.ShapeType,
        {
          x: line.x,
          y: line.y,
          w: line.w,
          h: line.h,
          line: { color: line.border.color.color, width: line.border.width }
        } as pptxgen.ShapeProps
      )
    }
  }
}

function addTextElementToPptx(pptxSlide: pptxgen.Slide, element: Element, rect: DOMRect, canvasRect: DOMRect) {
  const text = getTextContentForPptx(element)
  if (!text) return
  const view = element.ownerDocument?.defaultView || window
  const style = view.getComputedStyle(element)
  const options = getPptxTextBoxOptions(element, rect, canvasRect)
  const hasInlineFormatting = Boolean(element.querySelector('span,b,strong,i,em,u,br'))
  const transform = style.textTransform && style.textTransform !== 'none' ? style.textTransform : ''
  if (hasInlineFormatting) {
    const runs = parseInlineTextRuns(element, {}, (value) => (transform ? applyTextTransform(value, transform) : value))
    if (runs.length) {
      pptxSlide.addText(runs as Parameters<pptxgen.Slide['addText']>[0], options as pptxgen.TextPropsOptions)
      return
    }
  }
  pptxSlide.addText(transform ? applyTextTransform(text, transform) : text, options as pptxgen.TextPropsOptions)
}

function addListElementToPptx(pptxSlide: pptxgen.Slide, list: Element, rect: DOMRect, canvasRect: DOMRect) {
  const view = list.ownerDocument?.defaultView || window
  const listStyle = view.getComputedStyle(list)
  const items = Array.from(list.querySelectorAll(':scope > li'))
  if (!items.length) return
  const runs: PptxTextRun[] = []
  for (const [index, li] of items.entries()) {
    const liStyle = view.getComputedStyle(li)
    const liRuns = parseInlineTextRuns(li, getPptxTextRunOptions(liStyle))
    const cleaned = liRuns.length
      ? liRuns
      : [{ text: getTextContentForPptx(li), options: getPptxTextRunOptions(liStyle) }]
    if (!cleaned.length) continue
    cleaned[0].text = cleaned[0].text.replace(/^[•\-*▪▸○●◆◇■□]\s*/, '')
    cleaned[0].options = {
      ...cleaned[0].options,
      bullet: { indent: Math.max(12, cssLengthToPoint(listStyle.paddingLeft) || 18) }
    }
    if (index < items.length - 1) cleaned[cleaned.length - 1].options.breakLine = true
    runs.push(...cleaned)
  }
  if (!runs.length) return
  pptxSlide.addText(runs, {
    ...getPptxTextBoxOptions(list, rect, canvasRect),
    margin: [cssLengthToPoint(listStyle.paddingLeft) || 18, 0, 0, 0]
  } as pptxgen.TextPropsOptions)
}

function assertPptxCompatibleBody(frameDoc: Document, slideIndex: number, title: string) {
  const { width, height } = getFrameBodyLayoutSize(frameDoc)
  const widthInches = pxToInch(width)
  const heightInches = pxToInch(height)
  if (Math.abs(widthInches - 13.333333) > 0.1 || Math.abs(heightInches - 7.5) > 0.1) {
    throw new Error(
      `第 ${slideIndex + 1} 页「${title}」canvas_size_wrong: HTML body 尺寸为 ${widthInches.toFixed(
        2
      )}" x ${heightInches.toFixed(2)}"，必须匹配 LAYOUT_WIDE 13.33" x 7.5"。`
    )
  }
  const widthOverflowPx = Math.max(0, frameDoc.body.scrollWidth - width - 1)
  const heightOverflowPx = Math.max(0, frameDoc.body.scrollHeight - height - 1)
  if (widthOverflowPx > 0 || heightOverflowPx > 0) {
    throw new Error(
      `第 ${slideIndex + 1} 页「${title}」body_overflow: HTML 内容超出画布，水平 ${Math.round(
        widthOverflowPx
      )}px，垂直 ${Math.round(heightOverflowPx)}px。`
    )
  }
}

async function addOneHtmlSlideToEditablePptx(params: {
  pptx: pptxgen
  slideInput: HtmlDeckSlideInput
  index: number
  style: ReportStylePreset
  baseHref?: string
}): Promise<string[]> {
  const { pptx, slideInput, index, style, baseHref } = params
  const title = slideInput.title || `Slide ${index + 1}`
  const html = wrapSlideHtml({
    html: normalizeSlideHtmlFormulas(slideInput.html),
    title,
    slideId: slideInput.id || `slide-${index + 1}`,
    style
  })
  const warnings: string[] = []
  const result = await withSlideIframe(
    html,
    async (frameDoc) => {
      assertPptxCompatibleBody(frameDoc, index, title)
      const pptxSlide = pptx.addSlide()
      pptxSlide.background = getSlideBackgroundForPptx(frameDoc)
      const canvasRect = frameDoc.body.getBoundingClientRect()
      const processed = new Set<Element>()

      for (const div of Array.from(frameDoc.body.querySelectorAll('div'))) {
        const rect = div.getBoundingClientRect()
        if (!isUsableLayoutRect(rect)) continue
        if (rect.width >= canvasRect.width * 0.96 && rect.height >= canvasRect.height * 0.96) continue
        addDivShapeToPptx(pptxSlide, div, rect, canvasRect)
      }

      for (const table of Array.from(frameDoc.body.querySelectorAll('table'))) {
        const rect = table.getBoundingClientRect()
        if (!isUsableLayoutRect(rect)) continue
        addTableElementToPptx(pptxSlide, table, rect, canvasRect)
        processed.add(table)
      }

      for (const img of Array.from(frameDoc.body.querySelectorAll('img'))) {
        const rect = img.getBoundingClientRect()
        if (!isUsableLayoutRect(rect)) continue
        const source = getImageSourceForPptx(img)
        if (source?.data) pptxSlide.addImage({ data: source.data, ...rectToPptxRect(rect, canvasRect) })
        else if (source?.path) pptxSlide.addImage({ path: source.path, ...rectToPptxRect(rect, canvasRect) })
        else await addElementPngImageToPptx(pptxSlide, img, rect, canvasRect, warnings, `第 ${index + 1} 页图片`)
        processed.add(img)
      }

      for (const svg of Array.from(frameDoc.body.querySelectorAll('svg'))) {
        const rect = svg.getBoundingClientRect()
        if (!isUsableLayoutRect(rect)) continue
        pptxSlide.addImage({ data: svgToDataUri(svg), ...rectToPptxRect(rect, canvasRect) })
        processed.add(svg)
        warnings.push(`第 ${index + 1} 页包含 SVG 图示，PPTX 中将作为图片对象导出，SVG 内部文字/形状不可逐项编辑。`)
      }

      for (const formula of Array.from(
        frameDoc.body.querySelectorAll('[data-easyidea-latex],[data-latex],[data-formula],math,.katex')
      )) {
        if (Array.from(processed).some((processedElement) => processedElement.contains(formula))) continue
        const visualRoot = formula.closest('p,h1,h2,h3,h4,h5,h6,li') || formula
        const rect = visualRoot.getBoundingClientRect()
        if (!isUsableLayoutRect(rect)) continue
        await addElementPngImageToPptx(pptxSlide, visualRoot, rect, canvasRect, warnings, `第 ${index + 1} 页公式`)
        processed.add(visualRoot)
        const latex = getLatexLabel(formula)
        warnings.push(`第 ${index + 1} 页公式${latex ? `「${latex.slice(0, 48)}」` : ''}已按视觉图片导出。`)
      }

      for (const list of Array.from(frameDoc.body.querySelectorAll('ul,ol'))) {
        if (Array.from(processed).some((processedElement) => processedElement.contains(list))) continue
        const rect = list.getBoundingClientRect()
        if (!isUsableLayoutRect(rect)) continue
        addListElementToPptx(pptxSlide, list, rect, canvasRect)
        processed.add(list)
        for (const li of Array.from(list.querySelectorAll('li'))) processed.add(li)
      }

      for (const textEl of Array.from(frameDoc.body.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li'))) {
        if (Array.from(processed).some((processedElement) => processedElement.contains(textEl))) continue
        if (textEl.closest('table')) continue
        if (isFormulaVisualRoot(textEl)) continue
        const rect = textEl.getBoundingClientRect()
        if (!isUsableLayoutRect(rect)) continue
        addTextElementToPptx(pptxSlide, textEl, rect, canvasRect)
        processed.add(textEl)
      }

      for (const span of Array.from(frameDoc.body.querySelectorAll('span'))) {
        if (Array.from(processed).some((processedElement) => processedElement.contains(span))) continue
        if (span.closest('p,h1,h2,h3,h4,h5,h6,li,table,svg,[data-easyidea-latex],[data-latex],[data-formula]')) continue
        const rect = span.getBoundingClientRect()
        if (!isUsableLayoutRect(rect) || !getTextContentForPptx(span)) continue
        addDivShapeToPptx(pptxSlide, span, rect, canvasRect)
        addTextElementToPptx(pptxSlide, span, rect, canvasRect)
        warnings.push(`第 ${index + 1} 页存在独立 span 文本，已按标签文本框导出；后续生成请改用 p/h/li。`)
      }

      if (slideInput.speakerNotes) pptxSlide.addNotes(slideInput.speakerNotes)
      return warnings
    },
    { baseHref }
  )
  if (!result) {
    throw new Error(`第 ${index + 1} 页「${title}」dom_unavailable: 当前环境没有可用 DOM，无法执行 HTML deck -> PPTX。`)
  }
  return result
}

function formatDeckValidationFailure(validation: ReportDeckValidationResult): string {
  const blocking = validation.issues.filter((issue) => issue.level === 'error')
  const issue = blocking[0] || validation.issues[0]
  if (!issue) return 'HTML deck 校验未通过，无法导出可编辑 PPTX。'
  return `第 ${issue.slideIndex + 1} 页 ${issue.code}: ${issue.message}`
}

async function exportHtmlDeckToEditablePptx(
  deckSlides: HtmlDeckSlideInput[],
  outputPath: string,
  styleId?: string,
  options?: { slidesDir?: string }
): Promise<string[]> {
  const style = getReportStylePreset(styleId)
  const normalizedDeckSlides = deckSlides.map((slideInput, index) => {
    const title = slideInput.title || `Slide ${index + 1}`
    const id = slideInput.id || `slide-${index + 1}`
    return {
      ...slideInput,
      id,
      title,
      html: wrapSlideHtml({
        html: normalizeSlideHtmlFormulas(slideInput.html),
        title,
        slideId: id,
        style
      })
    }
  })
  const validation = await validateHtmlDeckSlidesWithBrowserLayout(normalizedDeckSlides)
  if (!validation.valid) {
    throw new Error(formatDeckValidationFailure(validation))
  }

  const pptx = new pptxgen()
  pptx.layout = 'LAYOUT_WIDE'
  const warnings: string[] = []
  const baseHref = toFileBaseHref(options?.slidesDir)
  for (const [index, slideInput] of normalizedDeckSlides.entries()) {
    warnings.push(...(await addOneHtmlSlideToEditablePptx({ pptx, slideInput, index, style, baseHref })))
  }
  const arrayBuffer = (await pptx.write({ outputType: 'arraybuffer' })) as ArrayBuffer
  await writeTextFile(outputPath, new Uint8Array(arrayBuffer))
  return warnings
}

async function renderSlideToPngDataUrl(html: string): Promise<string> {
  if (typeof document === 'undefined' || !document.body) {
    throw new Error('当前环境没有 DOM，无法渲染 PDF')
  }
  const host = document.createElement('div')
  host.style.position = 'fixed'
  host.style.left = '-10000px'
  host.style.top = '0'
  host.style.width = `${REPORT_DECK_CANVAS.renderWidthPx}px`
  host.style.height = `${REPORT_DECK_CANVAS.renderHeightPx}px`
  host.style.overflow = 'hidden'
  host.style.background = '#ffffff'
  const { doc } = getRootForSlideHtml(html)
  const styles = extractHeadStyles(doc)
  host.innerHTML = `<style>${styles}</style><div style="position:relative;width:${REPORT_DECK_CANVAS.renderWidthPx}px;height:${REPORT_DECK_CANVAS.renderHeightPx}px;overflow:hidden;">${extractSlideBodyHtml(html)}</div>`
  document.body.appendChild(host)
  try {
    return await toPng(host, {
      width: REPORT_DECK_CANVAS.renderWidthPx,
      height: REPORT_DECK_CANVAS.renderHeightPx,
      pixelRatio: 1,
      cacheBust: true,
      // the copy html-to-image draws keeps the host's off-screen fixed position, which left every PDF page blank
      style: { position: 'static', left: '0px', top: '0px' }
    })
  } finally {
    host.remove()
  }
}

export { renderSlideToPngDataUrl as renderSlideToPngDataUrlForTest }

async function exportDeckToPdf(deck: ReportDeckReadResult, outputPath: string): Promise<string[]> {
  const warnings: string[] = []
  const pdf = await PDFDocument.create()
  for (const [index, slide] of (deck.slides || []).entries()) {
    try {
      const dataUrl = await renderSlideToPngDataUrl(slide.html || '')
      const pngBytes = Uint8Array.from(atob(dataUrl.split(',')[1] || ''), (char) => char.charCodeAt(0))
      const png = await pdf.embedPng(pngBytes)
      const page = pdf.addPage([REPORT_DECK_CANVAS.widthPt, REPORT_DECK_CANVAS.heightPt])
      page.drawImage(png, {
        x: 0,
        y: 0,
        width: REPORT_DECK_CANVAS.widthPt,
        height: REPORT_DECK_CANVAS.heightPt
      })
    } catch (error) {
      warnings.push(`第 ${index + 1} 页 PDF 渲染失败: ${String(error)}`)
    }
  }
  if (pdf.getPageCount() === 0) throw new Error('没有任何页面成功渲染为 PDF')
  await writeTextFile(outputPath, await pdf.save())
  return warnings
}

function defaultExportPath(item: ReportItem, format: 'pptx' | 'pdf' | 'html'): string {
  const baseDir = item.htmlFilePath ? joinPath(getDirName(item.htmlFilePath), 'exports') : ''
  const safeTitle = slugify(item.title || 'easyidea-report', 'easyidea-report')
  const date = new Date().toISOString().slice(0, 10)
  if (format === 'html') return joinPath(baseDir, `${safeTitle}-${date}-html`, 'index.html')
  return joinPath(baseDir, `${safeTitle}-${date}.${format}`)
}

export async function reportExportDeck(args: {
  itemId: string
  format: 'pptx' | 'pdf' | 'html'
  outputPath?: string
}): Promise<ReportDeckExportResult> {
  const itemId = String(args.itemId || '').trim()
  const format = args.format
  const item = await db.report_items.get(itemId)
  if (!item) return { success: false, itemId, format, error: '报告不存在' }
  const deck = await reportGetDeck(itemId, { includeHtml: true })
  if (!deck.success) return { success: false, itemId, format, error: deck.error || '读取 deck 失败' }
  if (!deck.manifest || !deck.deckDir || !deck.slides?.length) {
    return {
      success: false,
      itemId,
      format,
      error:
        '当前报告缺少 manifest.json 或 slides/*.html 真源，请先用 report_save_html_slide 或 report_save_html_deck 保存为 huashu 多文件 HTML deck 后再导出。'
    }
  }
  const outputPath = args.outputPath ? normalizePath(args.outputPath) : defaultExportPath(item, format)
  try {
    if (format === 'html') {
      const outputIsHtmlFile = /\.html?$/i.test(outputPath)
      const targetDeckDir = outputIsHtmlFile ? getDirName(outputPath) : outputPath
      const outputRequestsBundle = !outputIsHtmlFile || /\/index\.html?$/i.test(outputPath)
      const canBundle = outputRequestsBundle && Boolean(deck.deckDir && deck.manifest)
      if (canBundle) {
        const bundle = await writeDeckBundle({
          sourceDeckDir: deck.deckDir!,
          sourceIndexPath: deck.indexPath,
          targetDeckDir,
          manifest: deck.manifest!
        })
        return {
          success: true,
          itemId,
          format,
          outputPath: bundle.indexPath,
          strategy: 'html',
          warnings: bundle.warnings
        }
      }
      await writeTextFile(
        outputIsHtmlFile ? outputPath : joinPath(outputPath, 'index.html'),
        buildStandaloneDeckHtml(deck)
      )
      return {
        success: true,
        itemId,
        format,
        outputPath: outputIsHtmlFile ? outputPath : joinPath(outputPath, 'index.html'),
        strategy: 'html',
        warnings: deck.manifest ? [] : ['当前报告缺少 manifest，已导出 standalone HTML。']
      }
    }

    if (format === 'pptx') {
      const deckSlides = (deck.slides || []).map((slide) => ({
        id: slide.id,
        title: slide.title,
        html: slide.html || '',
        speakerNotes: slide.speakerNotes
      }))
      if (!deckSlides.length) {
        throw new Error('当前报告没有可导出的 HTML deck 页面，请先保存 HTML-first 汇报源。')
      }
      const warnings = await exportHtmlDeckToEditablePptx(deckSlides, outputPath, deck.styleId, {
        slidesDir: deck.deckDir ? joinPath(deck.deckDir, 'slides') : undefined
      })
      return {
        success: true,
        itemId,
        format,
        outputPath,
        strategy: 'html-to-editable-pptx',
        warnings
      }
    }

    const warnings = await exportDeckToPdf(deck, outputPath)
    return { success: true, itemId, format, outputPath, strategy: 'pdf-raster', warnings }
  } catch (error) {
    logger.error('Failed to export report HTML deck', error instanceof Error ? error : new Error(String(error)), {
      itemId,
      format,
      outputPath
    })
    return { success: false, itemId, format, outputPath, error: String(error) }
  }
}

export function getReportStylesForTool() {
  return [...REPORT_STYLE_PRESETS, getCustomReportStylePreset()].map((preset) => ({
    id: preset.id,
    name: preset.name,
    prompt: preset.prompt,
    // 只放该风格的配色约束；通用设计要求见 report_get_styles 返回的 designBrief
    visualRules: preset.visualRules,
    editablePptxRules: preset.editablePptxRules,
    legacyTemplateId: preset.legacyTemplateId,
    accentColor: preset.accentColor,
    backgroundColor: preset.backgroundColor
  }))
}
