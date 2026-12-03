import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import fsAsync from 'node:fs/promises'
import path from 'node:path'

import { loggerService } from '@logger'
import { Readability } from '@mozilla/readability'
import type {
  PaperFetchRequest,
  PaperFetchResult,
  PaperLandingPageOpenRequest,
  PaperLandingPageOpenResult,
  PaperPdfTextExtractRequest,
  PaperPdfTextExtractResult,
  PaperWebFetchRequest,
  PaperWebFetchResult
} from '@shared/paperFetch'
import { app, BrowserWindow, net, session } from 'electron'
import { JSDOM } from 'jsdom'
import TurndownService from 'turndown'

import {
  BROWSER_USER_AGENT,
  buildOpenAlexWorkUrl,
  buildPdfCandidateList,
  buildPdfRequestHeaders,
  buildUnpaywallUrl,
  deriveLandingPageUrl,
  extractOpenAlexCandidates,
  extractPmcId,
  extractUnpaywallCandidates,
  normalizeHttpUrl,
  type OaLookupResult,
  resolvePaperFetchContactEmail
} from './paperFetchCandidates'
import { pythonRuntimeService } from './PythonRuntimeService'

const logger = loggerService.withContext('PaperFetchService')

const PAPER_FETCH_TIMEOUT_SECONDS = 30
const MAX_DIRECT_PDF_SIZE = 50 * 1024 * 1024
const MAX_WEB_MARKDOWN_CHARS = 300_000
const WEB_PREVIEW_CHARS = 3000
const DIRECT_USER_AGENT = 'EasyIdea/PaperFetch'
// net.fetch 没有默认超时：服务器接了连接却一直不回时会无限挂起（曾让“加入文献库”挂了半个多小时）
const LOOKUP_REQUEST_TIMEOUT_MS = 20_000
const WEB_PAGE_REQUEST_TIMEOUT_MS = 45_000
const PDF_DOWNLOAD_TIMEOUT_MS = 120_000
const SEMANTIC_SCHOLAR_SEARCH_API = 'https://api.semanticscholar.org/graph/v1/paper/search'
const CROSSREF_WORKS_API = 'https://api.crossref.org/works'
const DOI_PATTERN = /\b10\.\d{4,9}\/[!-~]+/i
const ARXIV_ID_PATTERN = /arxiv\.org\/(?:abs|pdf)\/([^/?#]+?)(?:\.pdf)?$/i
const OA_LOOKUP_TIMEOUT_MS = 12_000
const PAPER_BROWSER_PARTITION = 'persist:easyidea-paper-browser'

type PaperLookupMeta = {
  doi?: string
  arxivId?: string
  title?: string
  year?: number | null
  authors?: string[]
  pdfUrl?: string
  source?: string
  sourceUrl?: string
}

type PdfJsTextItem = {
  str?: string
  transform?: number[]
  width?: number
}

class PaperFetchDOMMatrix {
  a = 1
  b = 0
  c = 0
  d = 1
  e = 0
  f = 0

  constructor(init?: number[] | PaperFetchDOMMatrix) {
    if (Array.isArray(init)) {
      this.a = Number(init[0] ?? 1)
      this.b = Number(init[1] ?? 0)
      this.c = Number(init[2] ?? 0)
      this.d = Number(init[3] ?? 1)
      this.e = Number(init[4] ?? 0)
      this.f = Number(init[5] ?? 0)
    } else if (init) {
      this.a = init.a
      this.b = init.b
      this.c = init.c
      this.d = init.d
      this.e = init.e
      this.f = init.f
    }
  }

  translate(x = 0, y = 0) {
    return new PaperFetchDOMMatrix(this).translateSelf(x, y)
  }

  translateSelf(x = 0, y = 0) {
    this.e += this.a * x + this.c * y
    this.f += this.b * x + this.d * y
    return this
  }

  scale(scaleX = 1, scaleY = scaleX) {
    return new PaperFetchDOMMatrix(this).scaleSelf(scaleX, scaleY)
  }

  scaleSelf(scaleX = 1, scaleY = scaleX) {
    this.a *= scaleX
    this.b *= scaleX
    this.c *= scaleY
    this.d *= scaleY
    return this
  }

  multiplySelf(other: PaperFetchDOMMatrix) {
    const next = multiplyDomMatrices(this, other)
    Object.assign(this, next)
    return this
  }

  preMultiplySelf(other: PaperFetchDOMMatrix) {
    const next = multiplyDomMatrices(other, this)
    Object.assign(this, next)
    return this
  }

  invertSelf() {
    const determinant = this.a * this.d - this.b * this.c || 1
    const next = {
      a: this.d / determinant,
      b: -this.b / determinant,
      c: -this.c / determinant,
      d: this.a / determinant,
      e: (this.c * this.f - this.d * this.e) / determinant,
      f: (this.b * this.e - this.a * this.f) / determinant
    }
    Object.assign(this, next)
    return this
  }
}

function multiplyDomMatrices(left: PaperFetchDOMMatrix, right: PaperFetchDOMMatrix): PaperFetchDOMMatrix {
  return new PaperFetchDOMMatrix([
    left.a * right.a + left.c * right.b,
    left.b * right.a + left.d * right.b,
    left.a * right.c + left.c * right.d,
    left.b * right.c + left.d * right.d,
    left.a * right.e + left.c * right.f + left.e,
    left.b * right.e + left.d * right.f + left.f
  ])
}

function ensurePdfJsDomPolyfills(): void {
  const globalScope = globalThis as Record<string, unknown>

  if (!globalScope.DOMMatrix) {
    globalScope.DOMMatrix = PaperFetchDOMMatrix
  }
  if (!globalScope.ImageData) {
    globalScope.ImageData = class PaperFetchImageData {
      colorSpace = 'srgb'
      data: Uint8ClampedArray
      height: number
      width: number

      constructor(data: Uint8ClampedArray, width: number, height?: number) {
        this.data = data
        this.width = width
        this.height = height || Math.max(1, Math.floor(data.length / 4 / Math.max(1, width)))
      }
    }
  }
  if (!globalScope.Path2D) {
    globalScope.Path2D = class PaperFetchPath2D {}
  }
}

function normalizeWhitespace(value: string): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizePdfTextLine(value: string): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizePdfExtractedText(value: string): string {
  return String(value || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function extractPageTextFromPdfItems(items: PdfJsTextItem[]): string {
  const lines: string[] = []
  let previousY: number | null = null
  let lineParts: string[] = []

  for (const item of items) {
    const text = normalizePdfTextLine(item.str || '')
    if (!text) continue

    const y = Array.isArray(item.transform) ? Math.round(Number(item.transform[5] || 0)) : null
    if (previousY !== null && y !== null && Math.abs(previousY - y) > 3 && lineParts.length) {
      lines.push(lineParts.join(' '))
      lineParts = []
    }

    lineParts.push(text)
    if (y !== null) previousY = y
  }

  if (lineParts.length) {
    lines.push(lineParts.join(' '))
  }

  return normalizePdfExtractedText(lines.join('\n'))
}

function normalizeDoi(value?: string | null): string {
  return normalizeWhitespace(String(value || '').replace(/^https?:\/\/doi\.org\//i, '')).toLowerCase()
}

function extractDoi(...candidates: Array<string | undefined | null>): string {
  for (const candidate of candidates) {
    const value = String(candidate || '').trim()
    if (!value) continue
    const match = value.match(DOI_PATTERN)
    if (match?.[0]) {
      return normalizeDoi(match[0])
    }
  }
  return ''
}

function extractArxivId(...candidates: Array<string | undefined | null>): string {
  for (const candidate of candidates) {
    const value = String(candidate || '').trim()
    if (!value) continue
    const urlMatch = value.match(ARXIV_ID_PATTERN)
    if (urlMatch?.[1]) {
      return urlMatch[1].replace(/v\d+$/i, '').trim()
    }
    const rawMatch = value.match(/\b\d{4}\.\d{4,5}(?:v\d+)?\b/i)
    if (rawMatch?.[0]) {
      return rawMatch[0].replace(/v\d+$/i, '').trim()
    }
  }
  return ''
}

function sanitizeFileName(value: string, fallback = 'paper'): string {
  const normalized = normalizeWhitespace(value)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\.+$/g, '')
    .trim()
  return normalized || fallback
}

function ensureDirectorySync(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true })
  }
}

function getPaperFetchOutputDir(request: PaperFetchRequest): string {
  if (request.outputDir?.trim()) {
    return request.outputDir.trim()
  }
  const projectDataPath = String(request.projectDataPath || '').trim()
  if (projectDataPath) {
    const refId = sanitizeFileName(request.refId || 'shared', 'shared')
    return path.join(projectDataPath, 'references', '.paper-fetch-cache', refId)
  }
  return path.join(app.getPath('temp'), 'easyidea-paper-fetch')
}

function buildOutputFilePath(outputDir: string, title?: string, doi?: string): string {
  const stem = sanitizeFileName(title || doi || 'paper', 'paper')
  return path.join(outputDir, `${stem}.pdf`)
}

function findExistingPdfInDirectory(dirPath: string): string | null {
  try {
    if (!fs.existsSync(dirPath)) return null
    const entries = fs.readdirSync(dirPath, { withFileTypes: true })
    const pdfFiles = entries
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.pdf'))
      .map((entry) => path.join(dirPath, entry.name))
    if (pdfFiles.length === 0) return null
    pdfFiles.sort((left, right) => {
      const rightStat = fs.statSync(right)
      const leftStat = fs.statSync(left)
      return rightStat.mtimeMs - leftStat.mtimeMs
    })
    return pdfFiles[0] || null
  } catch {
    return null
  }
}

function resolveExistingFetchedPdfPath(filePath: string | null | undefined, outputDir: string): string | null {
  const normalizedPath = String(filePath || '').trim()
  if (normalizedPath && fs.existsSync(normalizedPath)) {
    return normalizedPath
  }

  const fileName = normalizedPath ? path.basename(normalizedPath) : ''
  if (fileName) {
    const outputDirCandidate = path.join(outputDir, fileName)
    if (fs.existsSync(outputDirCandidate)) {
      return outputDirCandidate
    }
  }

  return findExistingPdfInDirectory(outputDir) || normalizedPath || null
}

function getPaperWebOutputDir(request: PaperWebFetchRequest): string {
  const projectDataPath = String(request.projectDataPath || '').trim()
  const refId = sanitizeFileName(request.refId || 'shared', 'shared')
  if (projectDataPath) {
    return path.join(projectDataPath, 'references', `${refId}_web_text`)
  }
  return path.join(app.getPath('temp'), 'easyidea-paper-web-fetch', refId)
}

function buildWebMarkdownPath(request: PaperWebFetchRequest): string {
  return path.join(getPaperWebOutputDir(request), 'document.md')
}

function normalizeUrl(value?: string | null): string {
  const trimmed = String(value || '').trim()
  if (!trimmed) return ''
  try {
    return new URL(trimmed).toString()
  } catch {
    return ''
  }
}

function addUniqueUrl(candidates: string[], value?: string | null): void {
  const normalized = normalizeUrl(value)
  if (normalized && !candidates.includes(normalized)) {
    candidates.push(normalized)
  }
}

function buildArxivHtmlCandidates(arxivId: string): string[] {
  const normalized = arxivId.replace(/v\d+$/i, '').trim()
  if (!normalized) return []
  return [
    `https://ar5iv.labs.arxiv.org/html/${normalized}`,
    `https://arxiv.org/html/${normalized}`,
    `https://arxiv.org/abs/${normalized}`
  ]
}

function deriveHtmlCandidatesFromPdfUrl(pdfUrl?: string | null): string[] {
  const normalized = normalizeUrl(pdfUrl)
  if (!normalized) return []

  const arxivId = extractArxivId(normalized)
  if (arxivId) {
    return buildArxivHtmlCandidates(arxivId)
  }

  try {
    const url = new URL(normalized)
    if (/mdpi\.com$/i.test(url.hostname) && /\/pdf$/i.test(url.pathname)) {
      url.pathname = url.pathname.replace(/\/pdf$/i, '')
      url.search = ''
      return [url.toString()]
    }
  } catch {
    return []
  }

  return []
}

async function fetchWebHtml(url: string): Promise<{ html: string; finalUrl: string; contentType: string }> {
  const response = await net.fetch(url, {
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    },
    signal: AbortSignal.timeout(WEB_PAGE_REQUEST_TIMEOUT_MS)
  })

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`)
  }

  const contentType = response.headers.get('content-type') || ''
  const html = await response.text()
  if (/application\/pdf/i.test(contentType) || html.startsWith('%PDF')) {
    throw new Error('Response is a PDF, not an HTML full-text page.')
  }

  return {
    html,
    finalUrl: response.url || url,
    contentType
  }
}

function normalizeMarkdown(value: string): string {
  return String(value || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()
}

function classifyWebContent(markdown: string): Pick<PaperWebFetchResult, 'contentKind' | 'fullTextLikely'> {
  const plainText = normalizeWhitespace(markdown.replace(/```[\s\S]*?```/g, ' ').replace(/[#>*_`|[\]()]/g, ' '))
  const lower = plainText.toLowerCase()
  const hasMethodSection = /\b(method|methodology|materials and methods|approach|model architecture)\b/i.test(lower)
  const hasExperimentSection = /\b(experiment|evaluation|result|ablation|dataset|benchmark)\b/i.test(lower)
  const hasPaperSections = hasMethodSection && hasExperimentSection
  const fullTextLikely = plainText.length >= 8000 && hasPaperSections

  if (fullTextLikely) {
    return { contentKind: 'html_full_text', fullTextLikely: true }
  }
  if (plainText.length >= 1500) {
    return { contentKind: 'html_landing_or_abstract', fullTextLikely: false }
  }
  if (plainText.length > 0) {
    return { contentKind: 'metadata_only', fullTextLikely: false }
  }
  return { contentKind: 'unknown', fullTextLikely: false }
}

function extractMarkdownFromHtml(params: { html: string; sourceUrl: string; fallbackTitle?: string }): {
  title: string
  markdown: string
} {
  const dom = new JSDOM(params.html, { url: params.sourceUrl })
  try {
    const document = dom.window.document
    for (const element of Array.from(document.querySelectorAll('script, style, noscript, svg'))) {
      const removable = element as { remove: () => void }
      removable.remove()
    }

    const readabilityDocument = document.cloneNode(true) as any
    const article = new Readability(readabilityDocument).parse()
    const contentHtml = article?.content || document.body?.innerHTML || params.html
    const title = normalizeWhitespace(article?.title || document.title || params.fallbackTitle || '')
    const turndownService = new TurndownService({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
      bulletListMarker: '-'
    })
    const markdown = normalizeMarkdown(turndownService.turndown(contentHtml))
    return { title, markdown }
  } finally {
    dom.window.close()
  }
}

function buildWebMarkdownDocument(params: {
  title?: string | null
  sourceUrl: string
  finalUrl: string
  contentKind?: string | null
  fullTextLikely?: boolean
  markdown: string
}): string {
  const header = [
    `# ${params.title || 'Web Full Text Fallback'}`,
    '',
    `Source URL: ${params.sourceUrl}`,
    `Final URL: ${params.finalUrl}`,
    `Web content coverage: ${params.contentKind || 'unknown'}`,
    `Full text likely: ${params.fullTextLikely ? 'yes' : 'no'}`,
    '',
    '> This Markdown was fetched from the source web page because the PDF pipeline was unavailable or insufficient. If coverage is not `html_full_text`, use it only as weak evidence and keep searching for readable full text.',
    '',
    '---',
    ''
  ].join('\n')

  return normalizeMarkdown(`${header}${params.markdown}`)
}

async function writeWebMarkdown(request: PaperWebFetchRequest, markdown: string): Promise<string> {
  const markdownPath = buildWebMarkdownPath(request)
  ensureDirectorySync(path.dirname(markdownPath))
  await fsAsync.writeFile(markdownPath, markdown, 'utf8')
  return markdownPath
}

function isPdfBuffer(buffer: Buffer): boolean {
  return buffer.subarray(0, 4).toString('utf8') === '%PDF'
}

async function requestJson<T>(url: string, timeoutMs?: number): Promise<T> {
  const response = await net.fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': DIRECT_USER_AGENT
    },
    signal: AbortSignal.timeout(timeoutMs ?? LOOKUP_REQUEST_TIMEOUT_MS)
  })
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`)
  }
  return (await response.json()) as T
}

async function resolveBySemanticScholar(title: string): Promise<PaperLookupMeta | null> {
  const query = normalizeWhitespace(title)
  if (!query) return null

  const url = new URL(SEMANTIC_SCHOLAR_SEARCH_API)
  url.searchParams.set('query', query)
  url.searchParams.set('limit', '5')
  url.searchParams.set('fields', 'title,authors,year,externalIds,url,openAccessPdf')

  try {
    const payload = await requestJson<{ data?: Array<any> }>(url.toString())
    const candidate = (payload.data || []).find(
      (item) => item?.externalIds?.DOI || item?.externalIds?.ArXiv || item?.openAccessPdf?.url
    )
    if (!candidate) return null
    return {
      doi: normalizeDoi(candidate?.externalIds?.DOI),
      arxivId: extractArxivId(candidate?.externalIds?.ArXiv),
      title: normalizeWhitespace(candidate?.title || query),
      year: typeof candidate?.year === 'number' ? candidate.year : null,
      authors: Array.isArray(candidate?.authors)
        ? candidate.authors.map((entry: any) => String(entry?.name || '').trim()).filter(Boolean)
        : [],
      pdfUrl: String(candidate?.openAccessPdf?.url || '').trim() || undefined,
      source: 'semanticscholar',
      sourceUrl: String(candidate?.url || '').trim() || undefined
    }
  } catch (error) {
    logger.warn('Semantic Scholar title lookup failed', {
      title: query,
      error: error instanceof Error ? error.message : String(error)
    })
    return null
  }
}

async function resolveByCrossref(title: string): Promise<PaperLookupMeta | null> {
  const query = normalizeWhitespace(title)
  if (!query) return null

  const url = new URL(CROSSREF_WORKS_API)
  url.searchParams.set('query.title', query)
  url.searchParams.set('rows', '5')

  try {
    const payload = await requestJson<{ message?: { items?: Array<any> } }>(url.toString())
    const candidate = (payload.message?.items || []).find((item) => item?.DOI)
    if (!candidate) return null
    return {
      doi: normalizeDoi(candidate.DOI),
      title: normalizeWhitespace(Array.isArray(candidate.title) ? candidate.title[0] : query),
      year:
        Number(candidate?.published?.['date-parts']?.[0]?.[0] || candidate?.issued?.['date-parts']?.[0]?.[0] || 0) ||
        null,
      authors: Array.isArray(candidate.author)
        ? candidate.author
            .map((author: any) => normalizeWhitespace(`${author?.given || ''} ${author?.family || ''}`))
            .filter(Boolean)
        : [],
      source: 'crossref',
      sourceUrl: normalizeDoi(candidate.DOI) ? `https://doi.org/${normalizeDoi(candidate.DOI)}` : undefined
    }
  } catch (error) {
    logger.warn('Crossref title lookup failed', {
      title: query,
      error: error instanceof Error ? error.message : String(error)
    })
    return null
  }
}

async function resolveLookupMeta(request: PaperFetchRequest): Promise<PaperLookupMeta> {
  const hintedPdfUrl = String(request.pdfUrl || '').trim() || undefined
  const hintedSourceUrl = String(request.sourceUrl || '').trim() || undefined
  const hintedTitle = normalizeWhitespace(request.title || '')
  const arxivId = extractArxivId(request.sourceUrl, request.pdfUrl)
  if (arxivId) {
    return {
      arxivId,
      title: hintedTitle,
      pdfUrl: hintedPdfUrl || `https://arxiv.org/pdf/${arxivId}.pdf`,
      source: 'arxiv',
      sourceUrl: hintedSourceUrl || `https://arxiv.org/abs/${arxivId}`
    }
  }

  const directDoi = extractDoi(request.doi, request.sourceUrl, request.pdfUrl)
  if (directDoi) {
    const arxivDoiId = /^10\.48550\/arxiv\.(.+)$/i.exec(directDoi)?.[1]
    if (arxivDoiId) {
      const normalizedArxivId = arxivDoiId.replace(/v\d+$/i, '').trim()
      return {
        arxivId: normalizedArxivId,
        doi: directDoi,
        title: hintedTitle,
        pdfUrl: hintedPdfUrl || `https://arxiv.org/pdf/${normalizedArxivId}.pdf`,
        source: 'arxiv',
        sourceUrl: hintedSourceUrl || `https://arxiv.org/abs/${normalizedArxivId}`
      }
    }

    return {
      doi: directDoi,
      title: hintedTitle,
      pdfUrl: hintedPdfUrl,
      sourceUrl: hintedSourceUrl
    }
  }

  if (!hintedTitle) {
    return {
      pdfUrl: hintedPdfUrl,
      sourceUrl: hintedSourceUrl
    }
  }

  const semantic = await resolveBySemanticScholar(hintedTitle)
  if (semantic?.doi || semantic?.arxivId || semantic?.pdfUrl) {
    return {
      ...semantic,
      title: semantic.title || hintedTitle,
      pdfUrl: hintedPdfUrl || semantic.pdfUrl,
      sourceUrl: hintedSourceUrl || semantic.sourceUrl
    }
  }

  const crossref = await resolveByCrossref(hintedTitle)
  if (crossref?.doi) {
    return {
      ...crossref,
      title: crossref.title || hintedTitle,
      pdfUrl: hintedPdfUrl,
      sourceUrl: hintedSourceUrl || crossref.sourceUrl
    }
  }

  return {
    title: hintedTitle,
    pdfUrl: hintedPdfUrl,
    sourceUrl: hintedSourceUrl
  }
}

function resolvePaperFetchScriptPath(): string {
  const candidates = [
    path.join(process.resourcesPath || '', 'paper-fetch', 'fetch.py'),
    path.join(app.getAppPath(), 'resources', 'paper-fetch', 'fetch.py'),
    path.join(process.cwd(), 'resources', 'paper-fetch', 'fetch.py')
  ]

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate
    }
  }

  throw new Error('Paper fetch script is missing from application resources.')
}

function parsePaperFetchEnvelope(output: string): PaperFetchResult {
  const parsed = JSON.parse(output) as any
  if (parsed?.ok === false) {
    return {
      success: false,
      retryable: Boolean(parsed?.error?.retryable),
      errorCode: String(parsed?.error?.code || 'internal_error'),
      errorMessage: String(parsed?.error?.message || 'Paper fetch failed'),
      failureSource: String(parsed?.error?.source || '').trim() || null,
      blockedHost: String(parsed?.error?.blocked_host || '').trim() || null,
      blockedUrl: String(parsed?.error?.blocked_url || '').trim() || null,
      sourcesTried: Array.isArray(parsed?.meta?.sources_tried) ? parsed.meta.sources_tried : undefined,
      meta: parsed?.meta
    }
  }

  const result = Array.isArray(parsed?.data?.results) ? parsed.data.results[0] : parsed?.data
  if (!result) {
    return {
      success: false,
      retryable: false,
      errorCode: 'invalid_response',
      errorMessage: 'Paper fetch returned an empty result envelope.',
      meta: parsed?.meta
    }
  }

  return {
    success: Boolean(result?.success ?? parsed?.ok),
    source: result?.source ?? null,
    pdfUrl: result?.pdf_url ?? null,
    filePath: result?.file ?? null,
    doi: result?.doi ?? null,
    resolvedDoi: result?.doi ?? null,
    title: result?.meta?.title ?? null,
    year: typeof result?.meta?.year === 'number' ? result.meta.year : null,
    authors: result?.meta?.author ? [String(result.meta.author)] : [],
    retryable: Boolean(result?.error?.retryable),
    errorCode: result?.error?.code ?? null,
    errorMessage: result?.error?.message ?? null,
    failureSource: String(result?.error?.source || result?.source || '').trim() || null,
    blockedHost: String(result?.error?.blocked_host || '').trim() || null,
    blockedUrl: String(result?.error?.blocked_url || '').trim() || null,
    sourcesTried: Array.isArray(result?.sources_tried) ? result.sources_tried : undefined,
    meta: parsed?.meta
  }
}

type PaperFetchProgressEvent = {
  event?: string
  source?: string
  reason?: string
  url?: string
  host?: string
}

function parsePaperFetchDiagnostics(
  stderr: string
): Pick<PaperFetchResult, 'failureSource' | 'blockedHost' | 'blockedUrl'> {
  let failureSource: string | null = null
  let blockedHost: string | null = null
  let blockedUrl: string | null = null

  for (const line of String(stderr || '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const event = JSON.parse(trimmed) as PaperFetchProgressEvent
      if (event.event === 'download_error') {
        if (!failureSource && event.source) {
          failureSource = String(event.source).trim() || null
        }
        if (event.reason === 'host_not_allowed') {
          blockedUrl = String(event.url || '').trim() || blockedUrl
          blockedHost =
            String(event.host || '').trim() ||
            (() => {
              try {
                return blockedUrl ? new URL(blockedUrl).hostname : ''
              } catch {
                return ''
              }
            })() ||
            blockedHost
        }
      }
    } catch {
      continue
    }
  }

  return {
    failureSource,
    blockedHost,
    blockedUrl
  }
}

async function fetchPdfWithBrowserHeaders(url: string, landingPageUrl: string, timeoutMs: number): Promise<Response> {
  const headers = buildPdfRequestHeaders(url, landingPageUrl)
  try {
    return await net.fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) })
  } catch (error) {
    // 个别 Electron 版本不允许手动设置 Referer；去掉后再试一次
    if (headers.Referer && /header|referer/i.test(error instanceof Error ? error.message : String(error))) {
      const { Referer: _referer, ...withoutReferer } = headers
      return await net.fetch(url, { headers: withoutReferer, signal: AbortSignal.timeout(timeoutMs) })
    }
    throw error
  }
}

async function downloadPdfDirect(
  url: string,
  destinationPath: string,
  options: { landingPageUrl?: string; timeoutMs?: number } = {}
): Promise<void> {
  const response = await fetchPdfWithBrowserHeaders(
    url,
    options.landingPageUrl || '',
    options.timeoutMs ?? PDF_DOWNLOAD_TIMEOUT_MS
  )

  if (!response.ok) {
    throw new Error(`download_network_error: HTTP ${response.status}`)
  }

  const arrayBuffer = await response.arrayBuffer()
  const buffer = Buffer.from(arrayBuffer)
  if (buffer.byteLength > MAX_DIRECT_PDF_SIZE) {
    throw new Error('download_size_exceeded: Response exceeded 50 MB limit')
  }
  if (!isPdfBuffer(buffer)) {
    throw new Error('download_not_a_pdf: Response is not a PDF file')
  }

  await fsAsync.writeFile(destinationPath, buffer)
}

async function lookupOpenAccessLocations(
  doi: string,
  contactEmail: string
): Promise<{ unpaywall: OaLookupResult | null; openAlex: OaLookupResult | null }> {
  const [unpaywall, openAlex] = await Promise.all([
    requestJson<unknown>(buildUnpaywallUrl(doi, contactEmail), OA_LOOKUP_TIMEOUT_MS)
      .then(extractUnpaywallCandidates)
      .catch((error) => {
        logger.info('Unpaywall lookup failed', { doi, error: error instanceof Error ? error.message : String(error) })
        return null
      }),
    requestJson<unknown>(buildOpenAlexWorkUrl(doi, contactEmail), OA_LOOKUP_TIMEOUT_MS)
      .then(extractOpenAlexCandidates)
      .catch((error) => {
        logger.info('OpenAlex lookup failed', { doi, error: error instanceof Error ? error.message : String(error) })
        return null
      })
  ])
  return { unpaywall, openAlex }
}

async function readPdfPageTexts(sourcePath: string): Promise<string[]> {
  ensurePdfJsDomPolyfills()
  const data = new Uint8Array(await fsAsync.readFile(sourcePath))
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const documentTask = (pdfjs.getDocument as any)({
    data,
    disableWorker: true,
    useSystemFonts: true
  })
  const document = await documentTask.promise
  const pageTexts: string[] = []

  try {
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber)
      const content = await page.getTextContent()
      pageTexts.push(extractPageTextFromPdfItems(content.items as PdfJsTextItem[]))
    }
  } finally {
    await document.destroy()
  }

  return pageTexts
}

class PaperFetchService {
  public async extractPdfText(request: PaperPdfTextExtractRequest): Promise<PaperPdfTextExtractResult> {
    const pdfPath = String(request?.pdfPath || '').trim()
    if (!pdfPath) {
      return {
        success: false,
        retryable: false,
        errorCode: 'missing_pdf_path',
        errorMessage: 'PDF path is required.'
      }
    }
    if (!fs.existsSync(pdfPath)) {
      return {
        success: false,
        retryable: false,
        errorCode: 'pdf_not_found',
        errorMessage: `PDF file does not exist: ${pdfPath}`
      }
    }

    try {
      const pageTexts = await readPdfPageTexts(pdfPath)
      const plainText = normalizePdfExtractedText(pageTexts.join('\n\n'))
      if (!plainText) {
        return {
          success: false,
          pageTexts,
          plainText,
          pageCount: pageTexts.length,
          textLength: 0,
          retryable: false,
          errorCode: 'pdf_no_text_layer',
          errorMessage: 'PDF has no extractable text layer.'
        }
      }

      return {
        success: true,
        pageTexts,
        plainText,
        pageCount: pageTexts.length,
        textLength: plainText.length,
        retryable: false
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logger.warn('Main-process PDF text extraction failed', {
        pdfPath,
        error: message
      })
      return {
        success: false,
        retryable: false,
        errorCode: 'pdf_text_extract_failed',
        errorMessage: message
      }
    }
  }

  public async fetchPaperWebMarkdown(request: PaperWebFetchRequest): Promise<PaperWebFetchResult> {
    const lookup = await resolveLookupMeta(request)
    const title = normalizeWhitespace(lookup.title || request.title || '')
    const doi = normalizeDoi(request.doi || lookup.doi)
    const arxivId = extractArxivId(request.sourceUrl, request.pdfUrl, lookup.sourceUrl, lookup.pdfUrl, lookup.arxivId)
    const candidates: string[] = []

    for (const url of request.urls || []) {
      addUniqueUrl(candidates, url)
    }
    for (const url of arxivId ? buildArxivHtmlCandidates(arxivId) : []) {
      addUniqueUrl(candidates, url)
    }
    for (const url of deriveHtmlCandidatesFromPdfUrl(request.pdfUrl || lookup.pdfUrl)) {
      addUniqueUrl(candidates, url)
    }
    addUniqueUrl(candidates, request.sourceUrl)
    addUniqueUrl(candidates, lookup.sourceUrl)
    if (doi) {
      addUniqueUrl(candidates, `https://doi.org/${doi}`)
    }

    if (candidates.length === 0) {
      return {
        success: false,
        retryable: false,
        errorCode: 'missing_web_source',
        errorMessage: 'No source URL, DOI, arXiv ID, or web candidate is available for this reference.',
        candidatesTried: []
      }
    }

    const errors: string[] = []
    for (const candidate of candidates) {
      try {
        const { html, finalUrl, contentType } = await fetchWebHtml(candidate)
        const extracted = extractMarkdownFromHtml({
          html,
          sourceUrl: finalUrl || candidate,
          fallbackTitle: title
        })
        if (!extracted.markdown || extracted.markdown.length < 300) {
          throw new Error('Fetched page did not contain enough readable text.')
        }

        const classification = classifyWebContent(extracted.markdown)
        const documentMarkdown = buildWebMarkdownDocument({
          title: extracted.title || title,
          sourceUrl: candidate,
          finalUrl: finalUrl || candidate,
          contentKind: classification.contentKind,
          fullTextLikely: classification.fullTextLikely,
          markdown: extracted.markdown
        }).slice(
          0,
          Math.max(10_000, Math.min(Number(request.maxChars || MAX_WEB_MARKDOWN_CHARS), MAX_WEB_MARKDOWN_CHARS))
        )
        const markdownPath = await writeWebMarkdown(request, documentMarkdown)

        return {
          success: true,
          sourceUrl: candidate,
          finalUrl: finalUrl || candidate,
          markdownPath,
          preview: documentMarkdown.slice(0, WEB_PREVIEW_CHARS),
          title: extracted.title || title || null,
          fullTextLength: documentMarkdown.length,
          ...classification,
          candidatesTried: candidates,
          retryable: false,
          meta: { contentType }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        errors.push(`${candidate}: ${message}`)
        logger.warn('Web Markdown fallback candidate failed', {
          refId: request.refId,
          url: candidate,
          error: message
        })
      }
    }

    return {
      success: false,
      retryable: true,
      errorCode: 'web_fetch_failed',
      errorMessage: errors[0] || 'All web Markdown fallback candidates failed.',
      candidatesTried: candidates,
      meta: { errors }
    }
  }

  /**
   * 自动下载失败时，在内置浏览器窗口打开文章页，让用户自己点下载（可完成机构登录、人机验证）。
   * 窗口独立会话、开启沙箱；窗口里下载到的 PDF 保存到临时目录，下载完成后自动关窗并返回路径，
   * 由渲染进程挂到对应文献上。
   */
  public async openLandingPage(request: PaperLandingPageOpenRequest): Promise<PaperLandingPageOpenResult> {
    const url = normalizeHttpUrl(request?.url)
    if (!url) {
      return { opened: false, downloadedPdfPath: null, errorMessage: 'Invalid landing page URL.' }
    }

    const downloadDir = path.join(
      app.getPath('temp'),
      'easyidea-paper-browser',
      sanitizeFileName(request.refId || randomUUID(), 'paper')
    )
    ensureDirectorySync(downloadDir)

    const browserSession = session.fromPartition(PAPER_BROWSER_PARTITION)
    const browserWindow = new BrowserWindow({
      width: 1200,
      height: 860,
      show: true,
      autoHideMenuBar: true,
      webPreferences: {
        session: browserSession,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    browserWindow.webContents.setUserAgent(BROWSER_USER_AGENT)
    // 出版商的“下载 PDF”常在新标签打开：留在同一窗口里，才能接住下载
    browserWindow.webContents.setWindowOpenHandler(({ url: nextUrl }) => {
      if (normalizeHttpUrl(nextUrl)) {
        browserWindow.loadURL(nextUrl).catch(() => undefined)
      }
      return { action: 'deny' }
    })

    let downloadedPdfPath: string | null = null
    const handleDownload = (_event: Electron.Event, item: Electron.DownloadItem, contents: Electron.WebContents) => {
      if (browserWindow.isDestroyed() || contents !== browserWindow.webContents) return
      const fileName = sanitizeFileName(item.getFilename() || 'paper.pdf', 'paper.pdf')
      const savePath = path.join(downloadDir, /\.pdf$/i.test(fileName) ? fileName : `${fileName}.pdf`)
      item.setSavePath(savePath)
      item.once('done', (_doneEvent, state) => {
        if (state !== 'completed') return
        try {
          const header = fs.readFileSync(savePath).subarray(0, 4)
          if (!isPdfBuffer(header)) {
            logger.warn('Downloaded file from landing page is not a PDF', { savePath })
            return
          }
        } catch {
          return
        }
        downloadedPdfPath = savePath
        if (!browserWindow.isDestroyed()) browserWindow.close()
      })
    }
    browserSession.on('will-download', handleDownload)

    return await new Promise<PaperLandingPageOpenResult>((resolve) => {
      browserWindow.once('closed', () => {
        browserSession.removeListener('will-download', handleDownload)
        resolve({ opened: true, downloadedPdfPath })
      })
      browserWindow.loadURL(url).catch((error) => {
        logger.warn('Failed to load paper landing page', {
          url,
          error: error instanceof Error ? error.message : String(error)
        })
      })
    })
  }

  public async fetchPaperPdf(request: PaperFetchRequest): Promise<PaperFetchResult> {
    const outputDir = getPaperFetchOutputDir(request)
    ensureDirectorySync(outputDir)

    const lookup = await resolveLookupMeta(request)
    const title = normalizeWhitespace(lookup.title || request.title || '')
    const timeoutSeconds = Math.max(5, Math.min(Number(request.timeoutSeconds || PAPER_FETCH_TIMEOUT_SECONDS), 120))
    const hintedPdfUrl = String(request.pdfUrl || '').trim()
    const landingPageUrl = deriveLandingPageUrl({
      sourceUrl: request.sourceUrl || lookup.sourceUrl,
      doi: lookup.doi,
      pdfUrl: hintedPdfUrl || lookup.pdfUrl
    })
    const knownPmcId = extractPmcId(request.sourceUrl, request.pdfUrl, lookup.pdfUrl, lookup.sourceUrl)
    const directFilePath = buildOutputFilePath(
      outputDir,
      title || lookup.arxivId || lookup.doi || 'paper',
      request.doi || lookup.doi
    )
    const triedUrls = new Set<string>()
    const sourcesTried: string[] = []
    const buildSuccess = (candidateUrl: string, source: string): PaperFetchResult => ({
      success: true,
      source,
      pdfUrl: candidateUrl,
      filePath: directFilePath,
      doi: lookup.doi || null,
      resolvedDoi: lookup.doi || null,
      arxivId: lookup.arxivId || null,
      title: title || null,
      year: lookup.year ?? null,
      authors: lookup.authors || [],
      retryable: false,
      landingPageUrl: landingPageUrl || null,
      sourcesTried: sourcesTried.length > 0 ? [...sourcesTried] : [source]
    })

    let lastDirectFailure: PaperFetchResult | null = null
    const tryDirectCandidates = async (
      candidates: Array<{ url: string; source: string; landingPageUrl?: string }>
    ): Promise<PaperFetchResult | null> => {
      for (const candidate of candidates) {
        if (triedUrls.has(candidate.url)) continue
        triedUrls.add(candidate.url)
        if (!sourcesTried.includes(candidate.source)) sourcesTried.push(candidate.source)

        if (!request.force && fs.existsSync(directFilePath)) {
          return buildSuccess(candidate.url, candidate.source)
        }

        try {
          await downloadPdfDirect(candidate.url, directFilePath, {
            landingPageUrl: candidate.landingPageUrl || landingPageUrl,
            timeoutMs: timeoutSeconds * 1000
          })
          return buildSuccess(candidate.url, candidate.source)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          logger.warn('Direct PDF download failed', {
            refId: request.refId,
            pdfUrl: candidate.url,
            source: candidate.source,
            error: message
          })
          lastDirectFailure = {
            success: false,
            source: candidate.source,
            pdfUrl: candidate.url,
            filePath: null,
            doi: lookup.doi || null,
            resolvedDoi: lookup.doi || null,
            arxivId: lookup.arxivId || null,
            title: title || null,
            retryable: /network|size_exceeded|timeout|abort/i.test(message),
            errorCode: message.split(':')[0] || 'download_failed',
            errorMessage: message,
            failureSource: candidate.source,
            blockedUrl: candidate.url,
            landingPageUrl: landingPageUrl || null,
            sourcesTried: [...sourcesTried]
          }
        }
      }
      return null
    }

    // 1) 调用方给的链接 + 元数据查到的链接（PMC 优先换成 Europe PMC）
    const hintedCandidates = buildPdfCandidateList({
      urls: [hintedPdfUrl, lookup.pdfUrl],
      pmcId: knownPmcId
    }).map((url) => ({
      url,
      source: /europepmc\.org/i.test(url)
        ? 'europepmc'
        : url === hintedPdfUrl
          ? 'direct_hint'
          : lookup.source || 'direct'
    }))
    const hintedHit = await tryDirectCandidates(hintedCandidates)
    if (hintedHit) return hintedHit

    const doi = normalizeDoi(lookup.doi)

    // 2) 有 DOI 时查 Unpaywall + OpenAlex 的全部开放获取位置
    if (doi && !lookup.arxivId) {
      const { unpaywall, openAlex } = await lookupOpenAccessLocations(doi, resolvePaperFetchContactEmail())
      const oaPmcId = knownPmcId || unpaywall?.pmcId || openAlex?.pmcId || ''
      const sourceByUrl = new Map<string, string>()
      for (const url of unpaywall?.pdfUrls || []) sourceByUrl.set(url, 'unpaywall')
      for (const url of openAlex?.pdfUrls || []) if (!sourceByUrl.has(url)) sourceByUrl.set(url, 'openalex')
      const oaLandingPageUrl = unpaywall?.landingPageUrls[0] || openAlex?.landingPageUrls[0] || landingPageUrl
      const oaCandidates = buildPdfCandidateList({
        urls: [...sourceByUrl.keys()],
        pmcId: oaPmcId
      }).map((url) => ({
        url,
        source: /europepmc\.org/i.test(url) ? 'europepmc' : sourceByUrl.get(url) || 'open_access',
        landingPageUrl: oaLandingPageUrl
      }))
      const oaHit = await tryDirectCandidates(oaCandidates)
      if (oaHit) return oaHit
    }

    if (!doi) {
      if (lastDirectFailure) {
        return lastDirectFailure
      }
      return {
        success: false,
        retryable: Boolean(title),
        errorCode: 'not_found',
        errorMessage: title
          ? 'No legal open-access PDF was found for this paper yet. You can keep the metadata and retry later.'
          : 'Missing DOI/title/source information for paper fetch.',
        title: title || null,
        arxivId: lookup.arxivId || null,
        pdfUrl: lookup.pdfUrl || null,
        landingPageUrl: landingPageUrl || null,
        sourcesTried: sourcesTried.length > 0 ? sourcesTried : lookup.source ? [lookup.source] : undefined
      }
    }

    const runtime = await pythonRuntimeService.getRuntimeInfo()
    if (runtime.health !== 'ready' || !runtime.executablePath) {
      return {
        success: false,
        retryable: false,
        errorCode: 'python_runtime_unavailable',
        errorMessage: runtime.message || 'Python runtime is unavailable.'
      }
    }

    const scriptPath = resolvePaperFetchScriptPath()
    const env = await pythonRuntimeService.buildProcessEnv({
      PAPER_FETCH_NO_AUTO_UPDATE: '1',
      PYTHONIOENCODING: 'utf-8',
      PYTHONUTF8: '1',
      UNPAYWALL_EMAIL: resolvePaperFetchContactEmail(),
      PAPER_FETCH_ALLOWED_HOSTS: process.env.PAPER_FETCH_ALLOWED_HOSTS
    })
    const args = [
      scriptPath,
      doi,
      '--out',
      outputDir,
      '--format',
      'json',
      '--timeout',
      String(timeoutSeconds),
      '--idempotency-key',
      request.refId?.trim() || randomUUID()
    ]
    if (request.force) {
      args.push('--overwrite')
    }

    logger.info('Fetching paper PDF via bundled paper-fetch', {
      doi,
      refId: request.refId,
      outputDir,
      scriptPath
    })

    const child = spawn(runtime.executablePath, args, {
      cwd: path.dirname(scriptPath),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    })
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')

    const stdoutChunks: string[] = []
    const stderrChunks: string[] = []
    const timeoutMs = (timeoutSeconds + 10) * 1000

    const result = await new Promise<PaperFetchResult>((resolve) => {
      const timer = setTimeout(() => {
        child.kill()
        resolve({
          success: false,
          retryable: true,
          errorCode: 'timeout',
          errorMessage: `Paper fetch timed out after ${timeoutSeconds} seconds.`
        })
      }, timeoutMs)

      child.stdout.on('data', (chunk) => stdoutChunks.push(String(chunk || '')))
      child.stderr.on('data', (chunk) => stderrChunks.push(String(chunk || '')))
      child.on('error', (error) => {
        clearTimeout(timer)
        resolve({
          success: false,
          retryable: false,
          errorCode: 'spawn_failed',
          errorMessage: error.message
        })
      })
      child.on('close', () => {
        clearTimeout(timer)
        const stdout = stdoutChunks.join('').trim()
        const stderr = stderrChunks.join('').trim()
        const diagnostics = parsePaperFetchDiagnostics(stderr)
        if (!stdout) {
          resolve({
            success: false,
            retryable: /network|download/i.test(stderr),
            errorCode: 'empty_response',
            errorMessage: stderr || 'Paper fetch returned no output.',
            ...diagnostics
          })
          return
        }

        try {
          const parsed = parsePaperFetchEnvelope(stdout)
          const filePath = parsed.success
            ? resolveExistingFetchedPdfPath(parsed.filePath, outputDir)
            : parsed.filePath || null
          if (parsed.success && (!filePath || !fs.existsSync(filePath))) {
            resolve({
              ...diagnostics,
              ...parsed,
              success: false,
              filePath: null,
              retryable: true,
              errorCode: 'download_file_missing',
              errorMessage: `Paper fetch reported success but the PDF file was not found: ${parsed.filePath || 'unknown'}`
            })
            return
          }
          resolve({
            ...diagnostics,
            ...parsed,
            filePath,
            doi: parsed.doi || doi,
            resolvedDoi: parsed.resolvedDoi || doi,
            title: parsed.title || title || null,
            authors: parsed.authors?.length ? parsed.authors : lookup.authors || [],
            year: parsed.year ?? lookup.year ?? null,
            arxivId: parsed.arxivId || lookup.arxivId || null,
            pdfUrl: parsed.pdfUrl || lookup.pdfUrl || null,
            failureSource: parsed.failureSource || diagnostics.failureSource || parsed.source || null,
            blockedHost: parsed.blockedHost || diagnostics.blockedHost || null,
            blockedUrl: parsed.blockedUrl || diagnostics.blockedUrl || null
          })
        } catch (error) {
          logger.error('Failed to parse paper-fetch output', error as Error, {
            stdout,
            stderr,
            doi
          })
          resolve({
            success: false,
            retryable: false,
            errorCode: 'invalid_response',
            errorMessage: stderr || (error instanceof Error ? error.message : 'Failed to parse paper fetch output.'),
            ...diagnostics
          })
        }
      })
    })

    if (!result.success) {
      return { ...result, landingPageUrl: result.landingPageUrl || landingPageUrl || null }
    }
    return result
  }
}

export const paperFetchService = new PaperFetchService()
