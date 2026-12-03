import fs from 'node:fs'
import path from 'node:path'

import { loggerService } from '@logger'
import type {
  EIPaperAnnotation,
  EIPaperAnnotationKind,
  EIPaperDocxAsset,
  EIPaperDocxImportRequest,
  EIPaperDocxImportResult,
  EIPaperReportImportProgress,
  EIPaperReportImportRequest,
  EIPaperReportImportResult,
  EIPaperRiskLevel,
  EIPaperSectionRange
} from '@shared/eipaper'
import AdmZip from 'adm-zip'
import { v4 as uuid } from 'uuid'

const logger = loggerService.withContext('EIPaperImportService')

type ProgressCallback = (progress: EIPaperReportImportProgress) => void

type ParsedParagraph = {
  isToc: boolean
  level: number | null
  rawXml: string
  styleId: string
  styleName: string
  text: string
}

type StyleInfo = {
  name: string
  outlineLevel: number | null
}

type BodyParagraph = {
  end: number
  index: number
  sectionPath: string
  start: number
  text: string
}

type ReportFragment = {
  matching?: 'direct' | 'direct_only' | 'paragraph'
  score: number | null
  text: string
}

type PdfJsTextItem = {
  dir?: string
  fontName?: string
  hasEOL?: boolean
  str?: string
  transform?: number[]
  width?: number
}

type PdfPositionedTextItem = {
  pageNumber: number
  text: string
  width: number
  x: number
  y: number
}

type PdfTextLine = {
  items: PdfPositionedTextItem[]
  text: string
  y: number
}

type PdfReportExtraction = {
  aiRateFragments: ReportFragment[]
  plagiarismFragments: ReportFragment[]
  text: string
}

type NormalizedSearchIndex = {
  offsets: number[]
  sourceText: string
  text: string
}

type SearchNormalizeOptions = {
  ignoreCitations?: boolean
}

type TextRange = {
  end: number
  start: number
}

class EIPaperDOMMatrix {
  a = 1
  b = 0
  c = 0
  d = 1
  e = 0
  f = 0

  constructor(init?: number[] | EIPaperDOMMatrix) {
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
    return new EIPaperDOMMatrix(this).translateSelf(x, y)
  }

  translateSelf(x = 0, y = 0) {
    this.e += this.a * x + this.c * y
    this.f += this.b * x + this.d * y
    return this
  }

  scale(scaleX = 1, scaleY = scaleX) {
    return new EIPaperDOMMatrix(this).scaleSelf(scaleX, scaleY)
  }

  scaleSelf(scaleX = 1, scaleY = scaleX) {
    this.a *= scaleX
    this.b *= scaleX
    this.c *= scaleY
    this.d *= scaleY
    return this
  }

  multiplySelf(other: EIPaperDOMMatrix) {
    const next = multiplyDomMatrices(this, other)
    Object.assign(this, next)
    return this
  }

  preMultiplySelf(other: EIPaperDOMMatrix) {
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

function multiplyDomMatrices(left: EIPaperDOMMatrix, right: EIPaperDOMMatrix): EIPaperDOMMatrix {
  return new EIPaperDOMMatrix([
    left.a * right.a + left.c * right.b,
    left.b * right.a + left.d * right.b,
    left.a * right.c + left.c * right.d,
    left.b * right.c + left.d * right.d,
    left.a * right.e + left.c * right.f + left.e,
    left.b * right.e + left.d * right.f + left.f
  ])
}

function ensurePdfJsDomPolyfills() {
  const globalScope = globalThis as Record<string, unknown>

  if (!globalScope.DOMMatrix) {
    globalScope.DOMMatrix = EIPaperDOMMatrix
  }
  if (!globalScope.ImageData) {
    globalScope.ImageData = class EIPaperImageData {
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
    globalScope.Path2D = class EIPaperPath2D {}
  }
}

type PdfJsAssetOptions = {
  cMapUrl?: string
  cMapPacked?: boolean
  standardFontDataUrl?: string
}

let pdfJsAssetOptions: PdfJsAssetOptions | null = null

/**
 * Without cMaps pdf.js extracts no text from CJK fonts that are not embedded (common in CNKI-style
 * reports). pdfjs-dist is an externalized dependency of the main bundle, so its cmaps/ and
 * standard_fonts/ folders ship next to it (inside app.asar, readable through Electron's fs patch).
 */
function resolvePdfJsAssetOptions(): PdfJsAssetOptions {
  if (pdfJsAssetOptions) {
    return pdfJsAssetOptions
  }
  const options: PdfJsAssetOptions = {}
  try {
    const packageRoot = path.dirname(require.resolve('pdfjs-dist/package.json'))
    // pdf.js appends file names to these and requires a trailing slash.
    const toDirectoryUrl = (directory: string) => `${directory.split(path.sep).join('/')}/`
    const cMapDir = path.join(packageRoot, 'cmaps')
    const standardFontDir = path.join(packageRoot, 'standard_fonts')
    if (fs.existsSync(cMapDir)) {
      options.cMapUrl = toDirectoryUrl(cMapDir)
      options.cMapPacked = true
    }
    if (fs.existsSync(standardFontDir)) {
      options.standardFontDataUrl = toDirectoryUrl(standardFontDir)
    }
  } catch (error) {
    logger.warn('pdfjs-dist cmaps/standard_fonts could not be resolved; CJK text extraction may be incomplete', {
      error: error instanceof Error ? error.message : String(error)
    })
  }
  pdfJsAssetOptions = options
  return options
}

type DocxRelationship = {
  external: boolean
  target: string
  type: string
}

type DocxMarkdownBlock =
  | {
      kind: 'paragraph'
      level: number | null
      markdown: string
      text: string
    }
  | {
      kind: 'table'
      markdown: string
      text: string
    }

const HEADING_PATTERN =
  /^((?:第[一二三四五六七八九十百千万\d]+[章节部分篇])|(?:\d+(?:\.\d+){0,4}\s+)|(?:摘\s*要$)|(?:ABSTRACT$)|(?:参考文献$)|(?:致谢$))/i
const NUMERIC_HEADING_PATTERN = /^(\d+(?:\.\d+){0,4})\s+/
const CHAPTER_HEADING_PATTERN = /^第[一二三四五六七八九十百千万\d]+章/
const REFERENCE_HEADING_PATTERN = /^(参考文献|引用文献|参考资料)\s*[:：]?$/
const CAPTION_PATTERN = /^(图|表)\s*\d+|^(Figure|Table)\s+\d+/i
const PAGE_MARKER_PATTERN = /CNKI学位论文检测系统\s*\n\s*-\s*\d+\s*-/g
const SCORE_PATTERN =
  /((?:AI\s*(?:检测|生成|疑似)?\s*率)|(?:AI(?:GC|CG)\s*(?:(?:检测|生成|疑似)?\s*率|值))|(?:疑似\s*AI\s*率)|重复率|查重率|文字复制比|总文字复制比|相似度)\s*(?:为|是|[:：])?\s*(\d+(?:\.\d+)?)\s*[％%]?/i
const AIGC_VALUE_PATTERN = /AI(?:GC|CG)\s*值\s*[:：]?\s*(\d+(?:\.\d+)?)/i
const SECTION_SCORE_PATTERN = /(\d+(?:\.\d+)?)\s*[％%]\s*\((\d+)\)\s+(第[一二三四五六七八九十百千万\d]+章[^\n（(]*)/g

function clampScore(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.max(0, Math.min(100, value))
}

function normalizeReportScore(value: number, fractionAsPercent = false): number | null {
  const normalizedValue = fractionAsPercent && value > 0 && value <= 1 ? value * 100 : value
  return clampScore(Math.round(normalizedValue * 10) / 10)
}

function decodeXmlText(value: string): string {
  return String(value || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
}

function normalizeLineEndings(value: string): string {
  return String(value || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u0000/g, '')
}

function normalizeSpaces(value: string): string {
  return normalizeLineEndings(value)
    .replace(/[\t\u00a0]+/g, ' ')
    .replace(/[ \u3000]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function normalizeSearchText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^\u4e00-\u9fffA-Za-z0-9%％]+/g, '')
}

const CITATION_MARKER_PATTERN =
  /(?:\s*(?:\[[0-9,\s\-–—]+\]|［[0-9,\s\-–—]+］|【[0-9,\s\-–—]+】|\([0-9]+(?:[-.][0-9]+)*\)))+/g
const CITATION_MARKER_PREFIX_PATTERN =
  /^(?:\s*(?:\[[0-9,\s\-–—]+\]|［[0-9,\s\-–—]+］|【[0-9,\s\-–—]+】|\([0-9]+(?:[-.][0-9]+)*\)))+/
const CITATION_OR_SENTENCE_TAIL_PREFIX_PATTERN =
  /^(?:[ \t\u00a0\u3000]*(?:\[[0-9,\s\-–—]+\]|［[0-9,\s\-–—]+］|【[0-9,\s\-–—]+】|\([0-9]+(?:[-.][0-9]+)*\))|[ \t\u00a0\u3000]*[。！？!?；;，,、.])+/u

function stripCitationMarkers(value: string): string {
  return String(value || '').replace(CITATION_MARKER_PATTERN, '')
}

function normalizeSearchTextForMatch(value: string, options?: SearchNormalizeOptions): string {
  return normalizeSearchText(options?.ignoreCitations ? stripCitationMarkers(value) : value)
}

function normalizeComparableText(value: string, options?: SearchNormalizeOptions): string {
  return normalizeSearchTextForMatch(value, options)
    .replace(/(?:rid\d+)?image\d+(?:png|jpe?g|gif|bmp|webp|emf|wmf)/g, '')
    .replace(/图片/g, '')
}

function minimumDirectMatchLength(value: string): number {
  return /[\u4e00-\u9fff]/.test(value) ? 5 : 20
}

function compactReportText(value: string): string {
  return normalizeLineEndings(value)
    .replace(/[ \t\u00a0\u3000]+/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function stripAiRateReportRowReasonText(value: string): string {
  const lines: string[] = []
  for (const line of normalizeLineEndings(value).split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const reasonIndex = trimmed.search(/(?:检测原因|备注)[:：]/u)
    if (reasonIndex >= 0) {
      const beforeReason = trimmed.slice(0, reasonIndex).trim()
      if (beforeReason) lines.push(beforeReason)
      break
    }
    lines.push(trimmed)
  }
  return lines.join('\n')
}

function getCitationMarkerPrefixLength(value: string, index: number): number {
  const match = value.slice(index).match(CITATION_MARKER_PREFIX_PATTERN)
  return match?.[0]?.length || 0
}

function buildNormalizedSearchIndex(value: string, options?: SearchNormalizeOptions): NormalizedSearchIndex {
  const normalizedParts: string[] = []
  const offsets: number[] = []

  for (let index = 0; index < value.length; index += 1) {
    if (options?.ignoreCitations) {
      const citationLength = getCitationMarkerPrefixLength(value, index)
      if (citationLength > 0) {
        index += citationLength - 1
        continue
      }
    }
    const normalized = normalizeSearchText(value[index] || '')
    if (!normalized) continue
    for (const char of normalized) {
      normalizedParts.push(char)
      offsets.push(index)
    }
  }

  return {
    offsets,
    sourceText: value,
    text: normalizedParts.join('')
  }
}

function expandCitationInsensitiveRange(range: TextRange, searchIndex: NormalizedSearchIndex): TextRange {
  let end = range.end
  while (end < searchIndex.sourceText.length) {
    const match = searchIndex.sourceText.slice(end).match(CITATION_OR_SENTENCE_TAIL_PREFIX_PATTERN)
    const length = match?.[0]?.length || 0
    if (length <= 0) break
    end += length
  }
  return end === range.end ? range : { ...range, end }
}

function rangesOverlap(left: TextRange, right: TextRange): boolean {
  return left.start < right.end && right.start < left.end
}

function findDirectTextRange(
  fragmentText: string,
  searchIndex: NormalizedSearchIndex,
  usedRanges: TextRange[],
  options?: SearchNormalizeOptions
): TextRange | null {
  const normalizedFragment = normalizeSearchTextForMatch(fragmentText, options)
  if (normalizedFragment.length < minimumDirectMatchLength(fragmentText) || !searchIndex.text) return null

  let cursor = 0
  while (cursor < searchIndex.text.length) {
    const normalizedStart = searchIndex.text.indexOf(normalizedFragment, cursor)
    if (normalizedStart < 0) break

    const normalizedEnd = normalizedStart + normalizedFragment.length - 1
    const start = searchIndex.offsets[normalizedStart]
    const end = (searchIndex.offsets[normalizedEnd] ?? start) + 1
    const range = options?.ignoreCitations
      ? expandCitationInsensitiveRange({ start, end }, searchIndex)
      : { start, end }
    if (!usedRanges.some((usedRange) => rangesOverlap(range, usedRange))) {
      return range
    }
    cursor = normalizedStart + 1
  }

  return null
}

function basenameWithoutExtension(filePath: string): string {
  return path.basename(filePath).replace(/\.[^.]+$/, '')
}

function sanitizeFileSegment(value: string, fallback: string): string {
  const sanitized = String(value || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .trim()
  return sanitized || fallback
}

function toFileRenderUri(value: string): string {
  const raw = String(value || '').trim()
  if (!raw) return ''
  if (/^(data:|https?:\/\/|file:\/\/\/)/i.test(raw)) return raw

  const normalized = raw.replace(/\\/g, '/')
  // encodeURI leaves '#' and '?' alone, which would turn part of the path into a fragment / query.
  const encodePath = (input: string) => encodeURI(input).replace(/#/g, '%23').replace(/\?/g, '%3F')
  if (/^[A-Za-z]:\//.test(normalized)) {
    return `file:///${encodePath(normalized)}`
  }
  if (normalized.startsWith('/')) {
    return `file://${encodePath(normalized)}`
  }
  return `file:///${encodePath(normalized)}`
}

async function resolveUniqueEIPaperPath(targetDir: string, desiredFileName: string): Promise<string> {
  const resolvedTargetDir = path.resolve(targetDir)
  await fs.promises.mkdir(resolvedTargetDir, { recursive: true })

  const targetName = `${sanitizeFileSegment(desiredFileName, 'paper.eipaper').replace(/\.eipaper$/i, '')}.eipaper`
  const extension = path.extname(targetName)
  const baseName = targetName.slice(0, targetName.length - extension.length)
  let candidate = path.join(resolvedTargetDir, targetName)
  let index = 2

  while (fs.existsSync(candidate)) {
    candidate = path.join(resolvedTargetDir, `${baseName} ${index}${extension}`)
    index += 1
  }

  return candidate
}

async function materializeDocxAssetsInMain(params: {
  assets: EIPaperDocxAsset[]
  filePath: string
  markdown: string
}): Promise<string> {
  if (!params.assets.length) return params.markdown

  const assetsDir = `${params.filePath}.assets`
  await fs.promises.mkdir(assetsDir, { recursive: true })
  const usedNames = new Set<string>()
  let markdown = params.markdown

  for (const asset of params.assets) {
    const baseName = sanitizeFileSegment(asset.fileName, `${asset.id}.png`)
    const extension = baseName.includes('.') ? '' : asset.mimeType === 'image/jpeg' ? '.jpg' : '.png'
    let fileName = `${sanitizeFileSegment(asset.id, 'asset')}-${baseName}${extension}`
    let counter = 2
    while (usedNames.has(fileName.toLowerCase())) {
      fileName = `${sanitizeFileSegment(asset.id, 'asset')}-${counter}-${baseName}${extension}`
      counter += 1
    }
    usedNames.add(fileName.toLowerCase())

    const assetPath = path.join(assetsDir, fileName)
    const base64 = asset.dataUrl.split(',')[1] || ''
    await fs.promises.writeFile(assetPath, Buffer.from(base64, 'base64'))
    markdown = markdown.replaceAll(`eipaper-asset://${asset.id}`, toFileRenderUri(assetPath))
  }

  return markdown
}

async function writeImportedEIPaperFile(params: {
  imported: ReturnType<typeof parseDocxMarkdown>
  preferredFileName?: string
  sourcePath: string
  targetDir: string
  title: string
}): Promise<string> {
  const filePath = await resolveUniqueEIPaperPath(
    params.targetDir,
    params.preferredFileName || `${sanitizeFileSegment(params.title, 'paper')}.eipaper`
  )
  const now = new Date().toISOString()
  const markdown = await materializeDocxAssetsInMain({
    assets: params.imported.assets,
    filePath,
    markdown: params.imported.markdown || params.imported.bodyText
  })

  await fs.promises.writeFile(
    filePath,
    `${JSON.stringify(
      {
        kind: 'easyidea.paper',
        version: 3,
        meta: {
          title: params.title,
          sourcePath: params.sourcePath,
          importedAt: now,
          lastSavedAt: now
        },
        markdown,
        bodyText: params.imported.bodyText,
        sections: params.imported.sections,
        annotations: [],
        uiState: {
          activeAnnotationId: null,
          activeSectionId: params.imported.sections[0]?.id || null
        }
      },
      null,
      2
    )}\n`,
    'utf8'
  )

  return filePath
}

function scoreToRiskLevel(score: number | null): EIPaperRiskLevel {
  if (score === null) return 'low'
  if (score >= 50) return 'high'
  if (score >= 15) return 'medium'
  if (score > 0) return 'low'
  return 'safe'
}

function extractScore(text: string): number | null {
  const match = String(text || '').match(SCORE_PATTERN)
  if (!match?.[2]) return null
  return normalizeReportScore(Number(match[2]), /AI(?:GC|CG)\s*值/i.test(match[1] || ''))
}

function readZipText(zip: AdmZip, entryName: string): string {
  const entry = zip.getEntry(entryName)
  if (!entry) return ''
  return entry.getData().toString('utf-8')
}

function escapeMarkdownInline(value: string): string {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/`/g, '\\`')
}

function escapeMarkdownTableCell(value: string): string {
  return escapeMarkdownInline(value).replace(/\|/g, '\\|').replace(/\n+/g, '<br />').trim()
}

function guessMimeType(fileName: string): string {
  const extension = path.extname(fileName).toLowerCase()
  if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg'
  if (extension === '.gif') return 'image/gif'
  if (extension === '.webp') return 'image/webp'
  if (extension === '.svg') return 'image/svg+xml'
  if (extension === '.bmp') return 'image/bmp'
  return 'image/png'
}

function parseRelationships(relsXml: string): Map<string, DocxRelationship> {
  const relationships = new Map<string, DocxRelationship>()
  const relationshipPattern = /<Relationship\b([^>]+?)\/>/g
  let match: RegExpExecArray | null

  while ((match = relationshipPattern.exec(relsXml))) {
    const attributes = match[1] || ''
    const id = attributes.match(/\bId="([^"]+)"/)?.[1] || ''
    const target = decodeXmlText(attributes.match(/\bTarget="([^"]+)"/)?.[1] || '')
    const type = attributes.match(/\bType="([^"]+)"/)?.[1] || ''
    const targetMode = attributes.match(/\bTargetMode="([^"]+)"/)?.[1] || ''
    if (!id || !target) continue
    relationships.set(id, {
      external: targetMode.toLowerCase() === 'external' || /^https?:\/\//i.test(target),
      target,
      type
    })
  }

  return relationships
}

function normalizeDocxTarget(target: string): string {
  const normalizedTarget = String(target || '').replace(/\\/g, '/')
  if (!normalizedTarget) return ''
  if (normalizedTarget.startsWith('/')) return normalizedTarget.replace(/^\/+/, '')
  if (normalizedTarget.startsWith('word/')) return normalizedTarget
  return path.posix.normalize(`word/${normalizedTarget}`).replace(/\\/g, '/')
}

function markdownImageForRelationship(params: {
  altText?: string
  assets: EIPaperDocxAsset[]
  relationships: Map<string, DocxRelationship>
  relationshipId: string
  zip: AdmZip
}): string {
  const relationship = params.relationships.get(params.relationshipId)
  if (!relationship) return ''

  if (relationship.external) {
    return `![image](${relationship.target})`
  }

  const sourcePath = normalizeDocxTarget(relationship.target)
  if (!/\/media\//i.test(`/${sourcePath}`) && !/\/image$/i.test(relationship.type)) {
    return ''
  }

  const entry = sourcePath ? params.zip.getEntry(sourcePath) : null
  if (!entry) return ''

  const existingAsset = params.assets.find((asset) => asset.sourcePath === sourcePath)
  const altText = params.altText ?? existingAsset?.fileName ?? path.posix.basename(sourcePath)
  if (existingAsset) {
    return `![${altText}](eipaper-asset://${existingAsset.id})`
  }

  const fileName = path.posix.basename(sourcePath)
  const mimeType = guessMimeType(fileName)
  const dataUrl = `data:${mimeType};base64,${entry.getData().toString('base64')}`
  const asset: EIPaperDocxAsset = {
    id: params.relationshipId,
    fileName,
    mimeType,
    sourcePath,
    dataUrl
  }
  params.assets.push(asset)
  return `![${params.altText ?? fileName}](eipaper-asset://${asset.id})`
}

function docxCssSizeToPoints(value: string): number | null {
  const match = String(value || '')
    .trim()
    .match(/^(-?\d+(?:\.\d+)?)(pt|px|in|cm|mm)?$/i)
  if (!match?.[1]) return null
  const amount = Number(match[1])
  if (!Number.isFinite(amount) || amount <= 0) return null
  const unit = (match[2] || 'pt').toLowerCase()
  if (unit === 'px') return amount * 0.75
  if (unit === 'in') return amount * 72
  if (unit === 'cm') return amount * 28.3465
  if (unit === 'mm') return amount * 2.83465
  return amount
}

function extractDocxImageSizePoints(imageXml: string): { height: number | null; width: number | null } {
  const extent = imageXml.match(/<wp:extent\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/)
  if (extent?.[1] && extent[2]) {
    return {
      height: Number(extent[2]) / 12700,
      width: Number(extent[1]) / 12700
    }
  }

  const style = imageXml.match(/\bstyle="([^"]+)"/)?.[1] || ''
  const width = docxCssSizeToPoints(style.match(/(?:^|;)\s*width\s*:\s*([^;]+)/i)?.[1] || '')
  const height = docxCssSizeToPoints(style.match(/(?:^|;)\s*height\s*:\s*([^;]+)/i)?.[1] || '')
  return { height, width }
}

function isLikelyInlineDocxImage(imageXml: string): boolean {
  const size = extractDocxImageSizePoints(imageXml)
  const width = size.width ?? 0
  const height = size.height ?? 0
  if (width > 0 && height > 0) {
    return height <= 90 && width <= 300
  }
  return imageXml.startsWith('<w:object') || /<o:OLEObject\b/i.test(imageXml)
}

function extractTopLevelBlocks(bodyXml: string): Array<{ rawXml: string; tag: 'w:p' | 'w:tbl' }> {
  const blocks: Array<{ rawXml: string; tag: 'w:p' | 'w:tbl' }> = []
  const blockPattern = /<w:p(?:\s|>)[\s\S]*?<\/w:p>|<w:tbl(?:\s|>)[\s\S]*?<\/w:tbl>/g
  let match: RegExpExecArray | null

  while ((match = blockPattern.exec(bodyXml))) {
    const rawXml = match[0]
    blocks.push({
      rawXml,
      tag: rawXml.startsWith('<w:tbl') ? 'w:tbl' : 'w:p'
    })
  }

  return blocks
}

function markdownLineToPlainText(line: string): string {
  const trimmed = String(line || '')
  if (/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(trimmed)) return ''
  return trimmed
    .replace(/^\s{0,3}#{1,6}\s+/, '')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/<\/?(?:sup|sub)>/g, '')
    .replace(/[*_`~]/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/^\s*\|\s*/, '')
    .replace(/\s*\|\s*$/, '')
    .replace(/\s*\|\s*/g, '\t')
}

function markdownToPlainText(markdown: string): string {
  return normalizeLineEndings(markdown)
    .split('\n')
    .map((line) => markdownLineToPlainText(line))
    .join('\n')
}

function buildSectionsFromMarkdown(markdown: string): EIPaperSectionRange[] {
  const normalized = normalizeLineEndings(markdown)
  const lines = normalized.split('\n')
  const sections: EIPaperSectionRange[] = []
  const stack: Array<{ id: string; level: number }> = []
  let markdownOffset = 0
  let plainOffset = 0

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const headingMatch = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/)
    const plainLine = markdownLineToPlainText(line)

    if (headingMatch?.[1]) {
      const level = headingMatch[1].length
      const title = markdownLineToPlainText(line).replace(/\s+/g, ' ').trim()
      if (title) {
        while (stack.length > 0 && stack[stack.length - 1].level >= level) {
          stack.pop()
        }
        const markdownTextStart = markdownOffset + line.indexOf(headingMatch[2])
        const section: EIPaperSectionRange = {
          id: uuid(),
          title,
          level,
          parentId: stack[stack.length - 1]?.id || null,
          order: sections.length,
          start: plainOffset,
          end: plainOffset,
          markdownStart: markdownTextStart,
          markdownEnd: markdownOffset + line.length,
          lineStart: index + 1,
          lineEnd: index + 1
        }
        sections.push(section)
        stack.push({ id: section.id, level })
      }
    }

    plainOffset += plainLine.length + (index < lines.length - 1 ? 1 : 0)
    markdownOffset += line.length + (index < lines.length - 1 ? 1 : 0)
  }

  const plainText = markdownToPlainText(markdown)
  for (let index = 0; index < sections.length; index += 1) {
    const current = sections[index]
    const nextSameOrHigher = sections
      .slice(index + 1)
      .find((candidate) => candidate.level <= current.level && candidate.start > current.start)
    current.end = nextSameOrHigher ? Math.max(current.start, nextSameOrHigher.start - 1) : plainText.length
    current.lineEnd = nextSameOrHigher?.lineStart
      ? Math.max(current.lineStart || 1, nextSameOrHigher.lineStart - 1)
      : lines.length
  }

  if (!sections.length && plainText) {
    sections.push({
      id: uuid(),
      title: '正文',
      level: 1,
      parentId: null,
      order: 0,
      start: 0,
      end: plainText.length,
      markdownStart: 0,
      markdownEnd: normalized.length,
      lineStart: 1,
      lineEnd: lines.length
    })
  }

  return sections.map((section, index) => ({ ...section, order: index }))
}

function parseStyles(stylesXml: string): Map<string, StyleInfo> {
  const styles = new Map<string, StyleInfo>()
  const styleBlocks = stylesXml.match(/<w:style\b[\s\S]*?<\/w:style>/g) || []

  for (const block of styleBlocks) {
    const styleId = block.match(/\bw:styleId="([^"]+)"/)?.[1] || ''
    if (!styleId) continue

    const name = decodeXmlText(block.match(/<w:name\b[^>]*\bw:val="([^"]+)"/)?.[1] || styleId)
    const outlineMatch = block.match(/<w:outlineLvl\b[^>]*\bw:val="(\d+)"/)
    styles.set(styleId, {
      name,
      outlineLevel: outlineMatch ? Number(outlineMatch[1]) + 1 : null
    })
  }

  return styles
}

function extractParagraphText(paragraphXml: string): string {
  const parts: string[] = []
  const tokenPattern = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>|<w:cr\b[^>]*\/>/g
  let match: RegExpExecArray | null

  while ((match = tokenPattern.exec(paragraphXml))) {
    const token = match[0]
    if (token.startsWith('<w:tab')) {
      parts.push('\t')
    } else if (token.startsWith('<w:br') || token.startsWith('<w:cr')) {
      parts.push('\n')
    } else {
      parts.push(decodeXmlText(match[1] || ''))
    }
  }

  return parts
    .join('')
    .replace(/[ \u3000]+\n/g, '\n')
    .replace(/\n[ \u3000]+/g, '\n')
    .trim()
}

function extractOmmlText(mathXml: string): string {
  const parts: string[] = []
  const tokenPattern = /<m:t\b[^>]*>([\s\S]*?)<\/m:t>|<m:chr\b[^>]*\bm:val="([^"]+)"/g
  let match: RegExpExecArray | null

  while ((match = tokenPattern.exec(mathXml))) {
    parts.push(decodeXmlText(match[1] || match[2] || ''))
  }

  return parts
    .join('')
    .replace(/\s+/g, ' ')
    .replace(/\u2212/g, '-')
    .trim()
}

function extractRunMarkdown(params: {
  assets: EIPaperDocxAsset[]
  relationships: Map<string, DocxRelationship>
  runXml: string
  zip: AdmZip
}): string {
  const pieces: string[] = []
  const tokenPattern =
    /<m:oMathPara\b[\s\S]*?<\/m:oMathPara>|<m:oMath\b[\s\S]*?<\/m:oMath>|<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>|<w:cr\b[^>]*\/>|<w:drawing\b[\s\S]*?<\/w:drawing>|<w:pict\b[\s\S]*?<\/w:pict>|<w:object\b[\s\S]*?<\/w:object>/g
  let match: RegExpExecArray | null

  while ((match = tokenPattern.exec(params.runXml))) {
    const token = match[0]
    if (token.startsWith('<w:tab')) {
      pieces.push('\t')
    } else if (token.startsWith('<w:br') || token.startsWith('<w:cr')) {
      pieces.push('\n')
    } else if (token.startsWith('<m:oMathPara')) {
      const math = extractOmmlText(token)
      if (math) pieces.push(`\n\n$$\n${math}\n$$\n\n`)
    } else if (token.startsWith('<m:oMath')) {
      const math = extractOmmlText(token)
      if (math) pieces.push(`$${math}$`)
    } else if (token.startsWith('<w:drawing') || token.startsWith('<w:pict') || token.startsWith('<w:object')) {
      const inlineImage = isLikelyInlineDocxImage(token)
      const relationshipIds = Array.from(token.matchAll(/\br:(?:embed|link|id)="([^"]+)"/g)).map((item) => item[1])
      for (const relationshipId of relationshipIds) {
        const imageMarkdown = markdownImageForRelationship({
          altText: inlineImage ? '' : undefined,
          assets: params.assets,
          relationships: params.relationships,
          relationshipId,
          zip: params.zip
        })
        if (imageMarkdown) pieces.push(inlineImage ? imageMarkdown : `\n\n${imageMarkdown}\n\n`)
      }
    } else {
      pieces.push(escapeMarkdownInline(decodeXmlText(match[1] || '')))
    }
  }

  let markdown = pieces.join('')
  if (!markdown.trim()) return ''

  const verticalAlign = params.runXml.match(/<w:vertAlign\b[^>]*\bw:val="([^"]+)"/)?.[1] || ''
  if (verticalAlign === 'superscript') {
    return `<sup>${markdown}</sup>`
  }
  if (verticalAlign === 'subscript') {
    return `<sub>${markdown}</sub>`
  }

  const hasBold = /<w:b\b(?![^>]*\bw:val="(?:0|false)")/i.test(params.runXml)
  const hasItalic = /<w:i\b(?![^>]*\bw:val="(?:0|false)")/i.test(params.runXml)
  if (!markdown.includes('\n') && !markdown.includes('![')) {
    if (hasBold) markdown = `**${markdown}**`
    if (hasItalic) markdown = `*${markdown}*`
  }

  return markdown
}

function extractParagraphMarkdown(params: {
  assets: EIPaperDocxAsset[]
  inline?: boolean
  paragraphXml: string
  relationships: Map<string, DocxRelationship>
  zip: AdmZip
}): string {
  const pieces: string[] = []
  const tokenPattern =
    /<m:oMathPara\b[\s\S]*?<\/m:oMathPara>|<m:oMath\b[\s\S]*?<\/m:oMath>|<w:hyperlink\b[\s\S]*?<\/w:hyperlink>|<w:r\b[\s\S]*?<\/w:r>/g
  let match: RegExpExecArray | null

  while ((match = tokenPattern.exec(params.paragraphXml))) {
    const token = match[0]
    if (token.startsWith('<m:oMathPara')) {
      const math = extractOmmlText(token)
      if (math) {
        pieces.push(params.inline ? `$${math}$` : `\n\n$$\n${math}\n$$\n\n`)
      }
    } else if (token.startsWith('<m:oMath')) {
      const math = extractOmmlText(token)
      if (math) pieces.push(`$${math}$`)
    } else {
      pieces.push(
        extractRunMarkdown({
          assets: params.assets,
          relationships: params.relationships,
          runXml: token,
          zip: params.zip
        })
      )
    }
  }

  const markdown = pieces
    .join('')
    .replace(/[ \u3000]+\n/g, '\n')
    .replace(/\n[ \u3000]+/g, '\n')
    .trim()
  if (markdown) return markdown
  return escapeMarkdownInline(extractParagraphText(params.paragraphXml))
}

function parseTableMarkdown(params: {
  assets: EIPaperDocxAsset[]
  relationships: Map<string, DocxRelationship>
  tableXml: string
  zip: AdmZip
}): { markdown: string; text: string } {
  const rows = (params.tableXml.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) || [])
    .map((rowXml) =>
      (rowXml.match(/<w:tc\b[\s\S]*?<\/w:tc>/g) || []).map((cellXml) => {
        const cellParagraphs = cellXml.match(/<w:p\b[\s\S]*?<\/w:p>/g) || []
        const cellMarkdown = cellParagraphs
          .map((paragraphXml) =>
            extractParagraphMarkdown({
              assets: params.assets,
              inline: true,
              paragraphXml,
              relationships: params.relationships,
              zip: params.zip
            })
          )
          .filter(Boolean)
          .join('<br />')
        return escapeMarkdownTableCell(cellMarkdown || extractParagraphText(cellXml))
      })
    )
    .filter((row) => row.some((cell) => cell.trim()))

  if (!rows.length) {
    return { markdown: '', text: '' }
  }

  const columnCount = Math.max(...rows.map((row) => row.length))
  const normalizedRows = rows.map((row) => [...row, ...Array(Math.max(0, columnCount - row.length)).fill('')])
  const header = normalizedRows[0]
  const separator = Array(columnCount).fill('---')
  const bodyRows = normalizedRows.slice(1)
  const markdownRows = [header, separator, ...bodyRows].map((row) => `| ${row.join(' | ')} |`)
  const textRows = normalizedRows.map((row) => row.join('\t')).join('\n')
  return {
    markdown: markdownRows.join('\n'),
    text: textRows
  }
}

function parseDocxMarkdown(sourcePath: string): {
  assets: EIPaperDocxAsset[]
  bodyText: string
  markdown: string
  sections: EIPaperSectionRange[]
} {
  const zip = new AdmZip(sourcePath)
  const documentXml = readZipText(zip, 'word/document.xml')
  const bodyXml = documentXml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/)?.[1] || documentXml
  const styles = parseStyles(readZipText(zip, 'word/styles.xml'))
  const relationships = parseRelationships(readZipText(zip, 'word/_rels/document.xml.rels'))
  const assets: EIPaperDocxAsset[] = []
  const blocks: DocxMarkdownBlock[] = []

  for (const block of extractTopLevelBlocks(bodyXml)) {
    if (block.tag === 'w:tbl') {
      const table = parseTableMarkdown({
        assets,
        relationships,
        tableXml: block.rawXml,
        zip
      })
      if (table.markdown) {
        blocks.push({
          kind: 'table',
          markdown: table.markdown,
          text: table.text
        })
      }
      continue
    }

    const text = extractParagraphText(block.rawXml)
    const markdown = extractParagraphMarkdown({
      assets,
      paragraphXml: block.rawXml,
      relationships,
      zip
    })
    if (!text && !markdown) continue

    const styleId = block.rawXml.match(/<w:pStyle\b[^>]*\bw:val="([^"]+)"/)?.[1] || ''
    const style = styleId ? styles.get(styleId) : undefined
    const paragraphOutlineMatch = block.rawXml.match(/<w:outlineLvl\b[^>]*\bw:val="(\d+)"/)
    const paragraphOutlineLevel = paragraphOutlineMatch ? Number(paragraphOutlineMatch[1]) + 1 : null
    const styleName = style?.name || styleId
    const level =
      inferStyleHeadingLevel(styleId, styleName, paragraphOutlineLevel || style?.outlineLevel || null) ||
      inferTextHeadingLevel(text)
    const isToc =
      /^toc\d*$/i.test(styleId) ||
      /^toc\s*\d*$/i.test(styleName) ||
      /<w:instrText\b[^>]*>[\s\S]*?(TOC|PAGEREF)[\s\S]*?<\/w:instrText>/i.test(block.rawXml)

    if (isToc) continue

    blocks.push({
      kind: 'paragraph',
      level,
      markdown,
      text: text || markdownLineToPlainText(markdown)
    })
  }

  const markdown = blocks
    .map((block) => {
      if (block.kind === 'paragraph' && block.level) {
        const headingText = markdownLineToPlainText(block.markdown || block.text)
          .replace(/\s+/g, ' ')
          .trim()
        return `${'#'.repeat(Math.max(1, Math.min(6, block.level)))} ${headingText || block.text}`
      }
      return block.markdown
    })
    .filter((part) => part.trim())
    .join('\n\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()
  const bodyText = markdownToPlainText(markdown)
  const sections = buildSectionsFromMarkdown(markdown)

  return {
    assets,
    bodyText,
    markdown,
    sections
  }
}

function inferStyleHeadingLevel(styleId: string, styleName: string, outlineLevel: number | null): number | null {
  if (outlineLevel && outlineLevel > 0) {
    return Math.min(outlineLevel, 6)
  }

  const normalizedName = String(styleName || styleId || '')
    .replace(/\s+/g, '')
    .toLowerCase()
  const headingMatch = normalizedName.match(/(?:heading|标题|标)([1-6])/i)
  if (headingMatch?.[1]) {
    return Number(headingMatch[1])
  }

  return null
}

function inferTextHeadingLevel(text: string): number | null {
  const trimmed = text.trim()
  const looksLikeHeadingLine = trimmed.length <= 80 && !/[。；;]/.test(trimmed)
  if (!trimmed || !looksLikeHeadingLine) return null
  if (/^(摘\s*要|ABSTRACT|参考文献|致谢)$/i.test(trimmed)) return 1
  if (CHAPTER_HEADING_PATTERN.test(trimmed) && !/^第[一二三四五六七八九十百千万\d]+章[为是对在中]/.test(trimmed))
    return 1

  const numericHeading = trimmed.match(NUMERIC_HEADING_PATTERN)
  if (numericHeading?.[1]) {
    return Math.min(numericHeading[1].split('.').length, 6)
  }

  if (HEADING_PATTERN.test(trimmed)) return 1
  return null
}

function parseDocxParagraphs(sourcePath: string): ParsedParagraph[] {
  const zip = new AdmZip(sourcePath)
  const documentXml = readZipText(zip, 'word/document.xml')
  const styles = parseStyles(readZipText(zip, 'word/styles.xml'))
  const paragraphXmls = documentXml.match(/<w:p\b[\s\S]*?<\/w:p>/g) || []
  const paragraphs: ParsedParagraph[] = []

  for (const rawXml of paragraphXmls) {
    const text = extractParagraphText(rawXml)
    if (!text) continue

    const styleId = rawXml.match(/<w:pStyle\b[^>]*\bw:val="([^"]+)"/)?.[1] || ''
    const style = styleId ? styles.get(styleId) : undefined
    const paragraphOutlineMatch = rawXml.match(/<w:outlineLvl\b[^>]*\bw:val="(\d+)"/)
    const paragraphOutlineLevel = paragraphOutlineMatch ? Number(paragraphOutlineMatch[1]) + 1 : null
    const styleName = style?.name || styleId
    const styleLevel = inferStyleHeadingLevel(styleId, styleName, paragraphOutlineLevel || style?.outlineLevel || null)
    const textLevel = inferTextHeadingLevel(text)
    const isToc =
      /^toc\d*$/i.test(styleId) ||
      /^toc\s*\d*$/i.test(styleName) ||
      /<w:instrText\b[^>]*>[\s\S]*?(TOC|PAGEREF)[\s\S]*?<\/w:instrText>/i.test(rawXml)

    paragraphs.push({
      isToc,
      level: styleLevel || textLevel,
      rawXml,
      styleId,
      styleName,
      text
    })
  }

  return paragraphs
}

function collectBodyParagraphs(text: string): BodyParagraph[] {
  const normalized = normalizeLineEndings(text)
  const paragraphs: BodyParagraph[] = []
  const headingStack: Array<{ level: number; title: string }> = []
  const blockPattern = /[^\n](?:[\s\S]*?[^\n])?(?=\n{2,}|$)/g
  let match: RegExpExecArray | null
  let index = 0
  let inReferences = false

  while ((match = blockPattern.exec(normalized))) {
    const rawText = match[0]
    const start = match.index
    const end = start + rawText.length
    const trimmed = rawText.trim()
    if (!trimmed) continue

    const headingLevel = inferTextHeadingLevel(trimmed)
    if (headingLevel) {
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= headingLevel) {
        headingStack.pop()
      }
      headingStack.push({ level: headingLevel, title: trimmed.replace(/\s+/g, ' ') })
      if (REFERENCE_HEADING_PATTERN.test(trimmed)) {
        inReferences = true
      }
      continue
    }

    if (inReferences || CAPTION_PATTERN.test(trimmed) || trimmed.length < 24) {
      continue
    }

    paragraphs.push({
      end,
      index,
      sectionPath: headingStack.map((item) => item.title).join(' / '),
      start,
      text: trimmed
    })
    index += 1
  }

  return paragraphs
}

function detectVendor(reportText: string): string {
  if (/CNKI|知网|文字复制比/.test(reportText)) return 'cnki'
  if (/AI(?:GC|CG)|AI\s*(?:检测|生成|疑似)?\s*率/i.test(reportText)) return 'aigc'
  return 'unknown'
}

function detectLeadingOverallAiRate(reportText: string): number | null {
  const lines = normalizeLineEndings(reportText)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 24)

  for (const line of lines) {
    const percentMatches = Array.from(line.matchAll(/(\d+(?:\.\d+)?)\s*[％%]/g))
    if (percentMatches[0]?.[1]) return clampScore(Number(percentMatches[0][1]))
    if (/AI(?:GC|CG)|检测文献|检测结果|疑似片段分布图/.test(line)) break
  }

  return null
}

function detectOverallScore(reportText: string, kind: EIPaperAnnotationKind): number | null {
  if (kind === 'ai_rate') {
    const leadingAiRate = detectLeadingOverallAiRate(reportText)
    if (leadingAiRate !== null) return leadingAiRate
  }

  const patterns =
    kind === 'plagiarism'
      ? [/总文字复制比\s*[:：]?\s*(\d+(?:\.\d+)?)\s*[％%]?/i, /文字复制比\s*[:：]?\s*(\d+(?:\.\d+)?)\s*[％%]?/i]
      : [
          /AI(?:GC|CG)\s*(?:总体)?\s*疑似度\s*[:：]?\s*(\d+(?:\.\d+)?)\s*[％%]?/i,
          /AI\s*(?:检测|生成|疑似)?\s*率\s*[:：]?\s*(\d+(?:\.\d+)?)\s*[％%]?/i
        ]

  for (const pattern of patterns) {
    const match = reportText.match(pattern)
    if (match?.[1]) return clampScore(Number(match[1]))
  }

  return extractScore(reportText)
}

function parseSectionScores(reportText: string): Map<string, number> {
  const scores = new Map<string, number>()
  let match: RegExpExecArray | null
  while ((match = SECTION_SCORE_PATTERN.exec(reportText))) {
    const score = clampScore(Number(match[1]))
    const title = normalizeSearchText(match[3])
    if (title && score !== null && !scores.has(title)) {
      scores.set(title, score)
    }
  }
  return scores
}

function groupPdfTextLines(items: PdfPositionedTextItem[], tolerance = 3): PdfTextLine[] {
  const sortedItems = [...items].sort((left, right) => right.y - left.y || left.x - right.x)
  const lines: PdfTextLine[] = []

  for (const item of sortedItems) {
    const line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= tolerance)
    if (line) {
      line.items.push(item)
      line.y = (line.y * (line.items.length - 1) + item.y) / line.items.length
      continue
    }
    lines.push({
      items: [item],
      text: '',
      y: item.y
    })
  }

  return lines
    .map((line) => ({
      ...line,
      items: [...line.items].sort((left, right) => left.x - right.x),
      text: [...line.items]
        .sort((left, right) => left.x - right.x)
        .map((item) => item.text)
        .join('')
        .trim()
    }))
    .filter((line) => line.text)
    .sort((left, right) => right.y - left.y)
}

function extractAigcScoreFromText(text: string): number | null {
  const match = text.match(AIGC_VALUE_PATTERN)
  if (!match?.[1]) return null
  return normalizeReportScore(Number(match[1]), true)
}

function isAigcTableHeaderLine(text: string): boolean {
  const normalized = normalizeSearchText(text)
  return (
    normalized === '原文内容' ||
    normalized === '疑似ai写作率' ||
    normalized === '疑似aicg写作率' ||
    normalized === '疑似aicg率' ||
    normalized === '疑似ai率' ||
    normalized === '疑似片段分布图' ||
    (normalized.includes('原文内容') && normalized.includes('疑似ai'))
  )
}

function extractAiRateFragmentsFromPositionedItems(items: PdfPositionedTextItem[]): ReportFragment[] {
  const fragments: ReportFragment[] = []
  const pageNumbers = Array.from(new Set(items.map((item) => item.pageNumber))).sort((left, right) => left - right)

  for (const pageNumber of pageNumbers) {
    const pageItems = items.filter((item) => item.pageNumber === pageNumber)
    const lines = groupPdfTextLines(pageItems)
    const scoreAnchors = lines
      .map((line) => ({
        score: extractAigcScoreFromText(line.text),
        y: line.y
      }))
      .filter((anchor): anchor is { score: number; y: number } => anchor.score !== null)
      .sort((left, right) => right.y - left.y)

    if (!scoreAnchors.length) continue

    const pageMaxY = Math.max(...pageItems.map((item) => item.y))
    const pageMinY = Math.min(...pageItems.map((item) => item.y))
    for (let index = 0; index < scoreAnchors.length; index += 1) {
      const current = scoreAnchors[index]
      const tableHeaderY = lines
        .filter((line) => line.y > current.y && isAigcTableHeaderLine(line.text))
        .sort((left, right) => left.y - right.y)[0]?.y
      const upper = index === 0 ? (tableHeaderY ? tableHeaderY - 3 : pageMaxY + 4) : current.y + 3
      const lower = index === scoreAnchors.length - 1 ? pageMinY - 4 : scoreAnchors[index + 1].y + 2
      const rowLines = lines
        .filter((line) => line.y <= upper && line.y > lower)
        .map((line) => ({
          ...line,
          items: line.items.filter((item) => item.x >= 58 && item.x < 430)
        }))
        .map((line) => ({
          ...line,
          text: line.items
            .map((item) => item.text)
            .join('')
            .trim()
        }))
        .filter((line) => line.text && !isAigcTableHeaderLine(line.text))

      const text = compactReportText(stripAiRateReportRowReasonText(rowLines.map((line) => line.text).join('\n')))
      if (normalizeSearchText(text).length >= 24) {
        fragments.push({
          matching: 'direct',
          score: current.score,
          text
        })
      }
    }
  }

  return dedupeReportFragments(fragments)
}

function textFromPdfOperatorArg(arg: unknown): string {
  if (!Array.isArray(arg)) return ''
  return arg
    .map((glyph) => {
      if (typeof glyph === 'string') return glyph
      if (glyph && typeof glyph === 'object') {
        const candidate = glyph as { fontChar?: string; unicode?: string }
        return candidate.unicode || candidate.fontChar || ''
      }
      return ''
    })
    .join('')
}

function pdfColorArgsToHex(args: unknown): string {
  if (!Array.isArray(args) || !args.length) return ''
  if (typeof args[0] === 'string') return args[0].toLowerCase()
  if (args.length >= 3 && args.every((item) => typeof item === 'number')) {
    const channels = (args as number[]).slice(0, 3).map((value) => {
      const normalized = value <= 1 ? Math.round(value * 255) : Math.round(value)
      return Math.max(0, Math.min(255, normalized)).toString(16).padStart(2, '0')
    })
    return `#${channels.join('')}`
  }
  return ''
}

function isPdfRedFill(args: unknown): boolean {
  const hex = pdfColorArgsToHex(args)
  return hex === '#ff0000' || hex === '#f00'
}

function isPlagiarismRedFragmentCandidate(text: string): boolean {
  const compact = compactReportText(text)
  const normalized = normalizeSearchText(compact)
  if (normalized.length < minimumDirectMatchLength(compact)) return false
  if (!/[\u4e00-\u9fffA-Za-z]/.test(compact)) return false
  if (/^\d+(?:\.\d+)?[％%]?(?:（\d+）|\(\d+\))?$/.test(compact)) return false
  if (
    /^(?:第[一二三四五六七八九十百千万\d]+章|第[一二三四五六七八九十百千万\d]+节|[一二三四五六七八九十百千万\d.]+)\s*[\u4e00-\u9fffA-Za-z\s]{0,18}$/.test(
      compact
    )
  ) {
    return false
  }
  return true
}

function extractPlagiarismFragmentsFromOperatorList(
  operatorList: { argsArray: unknown[]; fnArray: number[] },
  operatorNames: Map<number, string>
): ReportFragment[] {
  const fragments: ReportFragment[] = []
  const fillStack: boolean[] = []
  let currentFillIsRed = false

  for (let index = 0; index < operatorList.fnArray.length; index += 1) {
    const operatorName = operatorNames.get(operatorList.fnArray[index]) || ''
    const args = operatorList.argsArray[index]

    if (operatorName === 'save') {
      fillStack.push(currentFillIsRed)
      continue
    }
    if (operatorName === 'restore') {
      currentFillIsRed = fillStack.pop() ?? currentFillIsRed
      continue
    }
    if (operatorName === 'setFillRGBColor' || operatorName === 'setFillColor') {
      currentFillIsRed = isPdfRedFill(args)
      continue
    }
    if (
      operatorName !== 'showText' &&
      operatorName !== 'showSpacedText' &&
      operatorName !== 'nextLineShowText' &&
      operatorName !== 'nextLineSetSpacingShowText'
    ) {
      continue
    }

    if (!currentFillIsRed) continue
    const textArg = Array.isArray(args) && Array.isArray(args[0]) ? args[0] : args
    const text = compactReportText(textFromPdfOperatorArg(textArg))
    if (!isPlagiarismRedFragmentCandidate(text)) continue
    fragments.push({
      matching: 'direct_only',
      score: null,
      text
    })
  }

  return dedupeReportFragments(fragments)
}

function dedupeReportFragments(fragments: ReportFragment[]): ReportFragment[] {
  const seen = new Set<string>()
  const deduped: ReportFragment[] = []

  for (const fragment of fragments) {
    const key = `${fragment.matching || ''}:${fragment.score ?? ''}:${normalizeSearchText(fragment.text)}`
    if (seen.has(key)) continue
    seen.add(key)
    deduped.push(fragment)
  }

  return deduped
}

function extractReportFragments(reportText: string): ReportFragment[] {
  const cleaned = normalizeLineEndings(reportText).replace(PAGE_MARKER_PATTERN, '\n')
  const fragments: ReportFragment[] = []
  const chunks = cleaned.split(/原文内容/g).slice(1)

  for (const chunk of chunks) {
    const beforeOriginal = cleaned.slice(Math.max(0, cleaned.indexOf(chunk) - 500), cleaned.indexOf(chunk))
    const score = extractScore(beforeOriginal) ?? extractScore(chunk.slice(0, 500))
    const text = chunk
      .split(/(?:相似文献列表|去除本人文献复制比|CNKI学位论文检测系统|报告编号|检测时间)/)[0]
      .replace(/^\s+/, '')
      .trim()
    if (text.length >= 40) {
      fragments.push({ matching: 'paragraph', score, text })
    }
  }

  if (fragments.length) return dedupeReportFragments(fragments)

  return dedupeReportFragments(
    normalizeLineEndings(reportText)
      .split(/\n\s*\n+/)
      .map((part) => normalizeSpaces(part))
      .filter((part) => part.length >= 80)
      .map((text) => ({ matching: 'paragraph' as const, score: extractScore(text), text }))
  )
}

function buildNgramSet(text: string, size = 3, options?: SearchNormalizeOptions): Set<string> {
  const normalized = normalizeComparableText(text, options)
  const gramSize = Math.max(1, Math.min(size, normalized.length))
  const grams = new Set<string>()
  for (let index = 0; index <= normalized.length - gramSize; index += 1) {
    grams.add(normalized.slice(index, index + gramSize))
  }
  return grams
}

function ngramSimilarityScore(left: string, right: string, options?: SearchNormalizeOptions): number {
  const leftGrams = buildNgramSet(left, 3, options)
  const rightGrams = buildNgramSet(right, 3, options)
  if (!leftGrams.size || !rightGrams.size) return 0

  let shared = 0
  const [smaller, larger] = leftGrams.size <= rightGrams.size ? [leftGrams, rightGrams] : [rightGrams, leftGrams]
  for (const gram of smaller) {
    if (larger.has(gram)) shared += 1
  }
  return (2 * shared) / Math.max(1, leftGrams.size + rightGrams.size)
}

function orderedCoverageScore(source: string, target: string): number {
  if (!source || !target || target.length < 20) return 0
  let cursor = 0
  let matched = 0

  for (const char of target) {
    const found = source.indexOf(char, cursor)
    if (found < 0) continue
    matched += 1
    cursor = found + 1
  }

  return matched / target.length
}

function orderedSimilarityScore(left: string, right: string, options?: SearchNormalizeOptions): number {
  const normalizedLeft = normalizeComparableText(left, options)
  const normalizedRight = normalizeComparableText(right, options)
  if (!normalizedLeft || !normalizedRight) return 0

  const shorter = normalizedLeft.length <= normalizedRight.length ? normalizedLeft : normalizedRight
  const longer = normalizedLeft.length <= normalizedRight.length ? normalizedRight : normalizedLeft
  const lengthWeight = Math.min(1, shorter.length / Math.max(32, Math.min(160, longer.length * 0.45)))
  return orderedCoverageScore(longer, shorter) * lengthWeight
}

function findBestParagraphMatch(
  fragment: ReportFragment,
  paragraphs: BodyParagraph[],
  usedIndexes: Set<number>,
  options?: SearchNormalizeOptions
) {
  const normalizedFragment = normalizeComparableText(fragment.text, options)
  let best: { paragraph: BodyParagraph; score: number } | null = null

  for (const paragraph of paragraphs) {
    if (usedIndexes.has(paragraph.index)) continue
    const normalizedParagraph = normalizeComparableText(paragraph.text, options)
    if (normalizedParagraph.length < 20) continue

    let score = 0
    if (normalizedFragment.includes(normalizedParagraph.slice(0, Math.min(normalizedParagraph.length, 220)))) {
      score = Math.min(1, normalizedParagraph.length / Math.max(normalizedFragment.length, 1)) + 0.4
    } else {
      const probeLength = Math.min(180, Math.max(60, Math.floor(normalizedParagraph.length * 0.45)))
      const probes = [
        normalizedParagraph.slice(0, probeLength),
        normalizedParagraph.slice(
          Math.max(0, Math.floor(normalizedParagraph.length / 2) - Math.floor(probeLength / 2)),
          Math.floor(normalizedParagraph.length / 2) + Math.floor(probeLength / 2)
        ),
        normalizedParagraph.slice(Math.max(0, normalizedParagraph.length - probeLength))
      ].filter((probe) => probe.length >= 30)
      const hits = probes.filter((probe) => normalizedFragment.includes(probe)).length
      score = hits / Math.max(probes.length, 1)
    }

    if (score < 0.34) {
      score = Math.max(score, ngramSimilarityScore(normalizedFragment, normalizedParagraph, options))
    }
    if (score < 0.34) {
      score = Math.max(score, orderedSimilarityScore(normalizedFragment, normalizedParagraph, options))
    }

    if (!best || score > best.score) {
      best = { paragraph, score }
    }
  }

  return best && best.score >= 0.3 ? best.paragraph : null
}

function findSectionScore(sectionPath: string, sectionScores: Map<string, number>): number | null {
  const normalizedPath = normalizeSearchText(sectionPath)
  if (!normalizedPath) return null

  for (const [title, score] of sectionScores.entries()) {
    if (normalizedPath.includes(title) || title.includes(normalizedPath)) {
      return score
    }
  }
  return null
}

function findParagraphForRange(paragraphs: BodyParagraph[], range: TextRange): BodyParagraph | null {
  return (
    paragraphs.find((paragraph) => range.start >= paragraph.start && range.start <= paragraph.end) ||
    paragraphs.find((paragraph) => range.start < paragraph.end && range.end > paragraph.start) ||
    null
  )
}

function isLikelyPlagiarismHeadingAnnotation(annotation: EIPaperAnnotation, originalText: string): boolean {
  const text = normalizeSpaces(originalText.slice(annotation.start, annotation.end)).replace(/\s+/g, '')
  if (!text || /[。！？!?；;，,：:]/.test(text)) return false
  if (/^(?:第[一二三四五六七八九十百千万\d]+章|第[一二三四五六七八九十百千万\d]+节|\d+(?:\.\d+)*)/.test(text)) {
    return true
  }
  if (text.length > 24) return false
  return /(?:绪论|研究背景|研究意义|研究内容|结构安排|文献综述|实验结果|对比实验|小结|结论|展望)/.test(text)
}

function mergeAdjacentPlagiarismAnnotations(
  annotations: EIPaperAnnotation[],
  originalText: string
): EIPaperAnnotation[] {
  const sortedAnnotations = [...annotations].sort((left, right) => left.start - right.start || left.end - right.end)
  const merged: EIPaperAnnotation[] = []

  for (const annotation of sortedAnnotations) {
    const previous = merged[merged.length - 1]
    const gap = previous ? originalText.slice(previous.end, annotation.start) : ''
    const canMerge =
      previous &&
      previous.kind === 'plagiarism' &&
      annotation.kind === 'plagiarism' &&
      previous.sourcePath === annotation.sourcePath &&
      annotation.start >= previous.end &&
      gap.length <= 4 &&
      !/[\r\n]/.test(gap) &&
      !normalizeSearchText(gap)

    if (!canMerge) {
      merged.push({ ...annotation })
      continue
    }

    previous.end = Math.max(previous.end, annotation.end)
    previous.score =
      typeof previous.score === 'number' && typeof annotation.score === 'number'
        ? Math.max(previous.score, annotation.score)
        : (previous.score ?? annotation.score)
    previous.riskLevel = scoreToRiskLevel(previous.score)
    previous.sourceExcerpt = originalText.slice(previous.start, previous.end).slice(0, 1200)
    previous.updatedAt = annotation.updatedAt
  }

  return merged.filter((annotation) => !isLikelyPlagiarismHeadingAnnotation(annotation, originalText))
}

function buildAnnotations(params: {
  fragments: ReportFragment[]
  kind: EIPaperAnnotationKind
  originalText: string
  reportText: string
  sourcePath: string
}): { annotations: EIPaperAnnotation[]; unmatchedBlocks: string[] } {
  const paragraphs = collectBodyParagraphs(params.originalText)
  const usedIndexes = new Set<number>()
  const annotations: EIPaperAnnotation[] = []
  const unmatchedBlocks: string[] = []
  const sectionScores = parseSectionScores(params.reportText)
  const searchNormalizeOptions: SearchNormalizeOptions | undefined =
    params.kind === 'ai_rate' ? { ignoreCitations: true } : undefined
  const searchIndex = buildNormalizedSearchIndex(params.originalText, searchNormalizeOptions)
  const usedRanges: TextRange[] = []
  const now = new Date().toISOString()

  for (const fragment of params.fragments) {
    if (params.kind === 'ai_rate' && typeof fragment.score === 'number' && fragment.score < 30) continue
    const strategy = fragment.matching || 'paragraph'
    if (strategy === 'direct' || strategy === 'direct_only') {
      const range = findDirectTextRange(fragment.text, searchIndex, usedRanges, searchNormalizeOptions)
      if (range) {
        usedRanges.push(range)
        const paragraph = findParagraphForRange(paragraphs, range)
        const score =
          params.kind === 'plagiarism'
            ? fragment.score
            : (fragment.score ?? findSectionScore(paragraph?.sectionPath || '', sectionScores))
        if (score !== null && score <= 0) continue
        if (params.kind === 'ai_rate' && typeof score === 'number' && score < 30) continue

        annotations.push({
          id: uuid(),
          kind: params.kind,
          origin: 'report',
          start: range.start,
          end: range.end,
          sectionId: null,
          riskLevel: scoreToRiskLevel(score),
          score,
          sourceExcerpt: fragment.text.slice(0, 1200),
          status: 'pending',
          sourcePath: params.sourcePath,
          createdAt: now,
          updatedAt: now
        })
        continue
      }

      if (strategy === 'direct_only') {
        unmatchedBlocks.push(fragment.text.slice(0, 400))
        continue
      }
    }

    const paragraph = findBestParagraphMatch(fragment, paragraphs, usedIndexes, searchNormalizeOptions)
    if (!paragraph) {
      unmatchedBlocks.push(fragment.text.slice(0, 400))
      continue
    }

    usedIndexes.add(paragraph.index)
    usedRanges.push({ start: paragraph.start, end: paragraph.end })
    const score = fragment.score ?? findSectionScore(paragraph.sectionPath, sectionScores)
    if (score !== null && score <= 0) continue
    if (params.kind === 'ai_rate' && typeof score === 'number' && score < 30) continue

    annotations.push({
      id: uuid(),
      kind: params.kind,
      origin: 'report',
      start: paragraph.start,
      end: paragraph.end,
      sectionId: null,
      riskLevel: scoreToRiskLevel(score),
      score,
      sourceExcerpt: fragment.text.slice(0, 1200),
      status: 'pending',
      sourcePath: params.sourcePath,
      createdAt: now,
      updatedAt: now
    })
  }

  if (
    !annotations.length &&
    params.kind !== 'ai_rate' &&
    sectionScores.size &&
    !params.fragments.some((fragment) => fragment.matching === 'direct_only')
  ) {
    for (const paragraph of paragraphs) {
      const score = findSectionScore(paragraph.sectionPath, sectionScores)
      if (score === null || score <= 0) continue
      annotations.push({
        id: uuid(),
        kind: params.kind,
        origin: 'report',
        start: paragraph.start,
        end: paragraph.end,
        sectionId: null,
        riskLevel: scoreToRiskLevel(score),
        score,
        sourceExcerpt: paragraph.text.slice(0, 800),
        status: 'pending',
        sourcePath: params.sourcePath,
        createdAt: now,
        updatedAt: now
      })
    }
  }

  return {
    annotations:
      params.kind === 'plagiarism' ? mergeAdjacentPlagiarismAnnotations(annotations, params.originalText) : annotations,
    unmatchedBlocks
  }
}

async function readPdfReportExtraction(sourcePath: string): Promise<PdfReportExtraction> {
  ensurePdfJsDomPolyfills()
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  if (!(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker) {
    await import('pdfjs-dist/legacy/build/pdf.worker.mjs')
  }
  ;(pdfjs as { GlobalWorkerOptions?: { workerSrc?: string } }).GlobalWorkerOptions!.workerSrc =
    'eipaper-main-thread-worker'
  const data = new Uint8Array(await fs.promises.readFile(sourcePath))
  const documentTask = (pdfjs.getDocument as any)({
    data,
    disableWorker: true,
    isEvalSupported: false,
    useWorkerFetch: false,
    useSystemFonts: true,
    ...resolvePdfJsAssetOptions()
  })
  const document = await documentTask.promise
  const pages: string[] = []
  const positionedItems: PdfPositionedTextItem[] = []
  const plagiarismFragments: ReportFragment[] = []
  const operatorNames = new Map<number, string>(
    Object.entries((pdfjs as { OPS?: Record<string, number> }).OPS || {}).map(([name, code]) => [code, name])
  )

  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber)
    const content = await page.getTextContent()
    const lines: string[] = []
    let previousY: number | null = null
    let lineParts: string[] = []

    for (const item of content.items as PdfJsTextItem[]) {
      const text = String(item.str || '').trim()
      if (!text) continue
      const y = Array.isArray(item.transform) ? Math.round(Number(item.transform[5] || 0)) : null
      const x = Array.isArray(item.transform) ? Number(item.transform[4] || 0) : 0
      if (y !== null) {
        positionedItems.push({
          pageNumber,
          text,
          width: Number(item.width || 0),
          x,
          y
        })
      }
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
    pages.push(lines.join('\n'))

    const operatorList = await page.getOperatorList()
    plagiarismFragments.push(
      ...extractPlagiarismFragmentsFromOperatorList(
        operatorList as { argsArray: unknown[]; fnArray: number[] },
        operatorNames
      )
    )
  }

  await document.destroy()
  return {
    aiRateFragments: extractAiRateFragmentsFromPositionedItems(positionedItems),
    plagiarismFragments: dedupeReportFragments(plagiarismFragments),
    text: normalizeLineEndings(pages.join('\n\n'))
  }
}

function readDocxText(sourcePath: string): string {
  return parseDocxParagraphs(sourcePath)
    .filter((paragraph) => !paragraph.isToc)
    .map((paragraph) => paragraph.text)
    .join('\n\n')
}

export class EIPaperImportService {
  async importDocx(request: EIPaperDocxImportRequest): Promise<EIPaperDocxImportResult> {
    const sourcePath = String(request?.sourcePath || '').trim()
    if (!sourcePath || !fs.existsSync(sourcePath)) {
      throw new Error(`DOCX 文件不存在: ${sourcePath}`)
    }

    const imported = parseDocxMarkdown(sourcePath)
    const title = basenameWithoutExtension(sourcePath) || 'Imported Paper'
    const targetDir = String(request?.targetDir || '').trim()
    const filePath = targetDir
      ? await writeImportedEIPaperFile({
          imported,
          preferredFileName: request?.preferredFileName,
          sourcePath,
          targetDir,
          title
        })
      : undefined

    logger.info('Imported EIPaper DOCX structure', {
      sourcePath,
      filePath,
      assetCount: imported.assets.length,
      markdownChars: imported.markdown.length,
      sectionCount: imported.sections.length,
      bodyChars: imported.bodyText.length
    })

    return {
      filePath,
      title,
      sourcePath,
      markdown: filePath ? '' : imported.markdown,
      bodyText: filePath ? '' : imported.bodyText,
      sections: filePath ? [] : imported.sections,
      assets: filePath ? [] : imported.assets,
      notes: [
        `识别到 ${imported.sections.length} 个大纲节点，正文 ${imported.bodyText.length} 字符。`,
        imported.assets.length ? `已内嵌 ${imported.assets.length} 个 Word 图片资源。` : '',
        filePath ? `已保存为 ${filePath}` : ''
      ].filter(Boolean)
    }
  }

  async importReport(
    request: EIPaperReportImportRequest,
    onProgress?: ProgressCallback
  ): Promise<EIPaperReportImportResult> {
    const sourcePath = String(request?.filePath || request?.sourcePath || '').trim()
    const kind = request.kind === 'ai_rate' ? 'ai_rate' : 'plagiarism'
    const originalText = normalizeLineEndings(request.originalText || '')
    if (!sourcePath || !fs.existsSync(sourcePath)) {
      throw new Error(`报告文件不存在: ${sourcePath}`)
    }
    if (!originalText.trim()) {
      throw new Error('导入报告前需要先导入或输入论文正文。')
    }

    onProgress?.({ step: 'reading', percent: 12, message: '正在读取报告文件' })
    const extension = path.extname(sourcePath).toLowerCase()

    try {
      onProgress?.({ step: 'extracting', percent: 32, message: '正在提取报告文本' })
      const pdfExtraction = extension === '.pdf' ? await readPdfReportExtraction(sourcePath) : null
      const reportText = pdfExtraction ? pdfExtraction.text : readDocxText(sourcePath)
      if (!reportText.trim()) {
        throw new Error('未能从报告中提取文本。')
      }

      onProgress?.({ step: 'matching', percent: 68, message: '正在匹配报告片段与论文原文' })
      const specializedFragments =
        kind === 'ai_rate' ? pdfExtraction?.aiRateFragments || [] : pdfExtraction?.plagiarismFragments || []
      const fragments = specializedFragments.length ? specializedFragments : extractReportFragments(reportText)
      const { annotations, unmatchedBlocks } = buildAnnotations({
        fragments,
        kind,
        originalText,
        reportText,
        sourcePath
      })

      onProgress?.({ step: 'rendering', percent: 90, message: '正在生成编辑器标注' })
      const result: EIPaperReportImportResult = {
        sessionId: uuid(),
        sourcePath,
        sourceName: path.basename(sourcePath),
        vendor: detectVendor(reportText),
        reportKind: kind,
        overallScore: detectOverallScore(reportText, kind),
        annotations,
        unmatchedBlocks,
        notes: [
          `提取报告片段 ${fragments.length} 个，匹配正文标注 ${annotations.length} 个。`,
          unmatchedBlocks.length ? `未匹配片段 ${unmatchedBlocks.length} 个。` : ''
        ].filter(Boolean),
        reportText
      }

      onProgress?.({ step: 'done', percent: 100, message: '报告导入完成' })
      logger.info('Imported EIPaper report', {
        sourcePath,
        kind,
        fragmentCount: fragments.length,
        specializedFragmentCount: specializedFragments.length,
        annotationCount: annotations.length,
        unmatchedCount: unmatchedBlocks.length
      })
      return result
    } catch (error) {
      logger.error('Failed to import EIPaper report', error as Error, {
        sourcePath,
        kind,
        extension
      })
      throw error
    }
  }
}

export const eipaperImportService = new EIPaperImportService()
