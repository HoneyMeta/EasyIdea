import type { PdfPreviewSelectionRect, PdfSemanticBlockRecord } from '@renderer/components/Preview/pdfPreviewTypes'
import { repairPdfBytes } from '@renderer/components/Preview/pdfRepair'
import AuthService from '@renderer/services/AuthService'
import { ensureCloudPdfParseConsent } from '@renderer/services/CloudPdfParseConsent'
import { loggerService } from '@renderer/services/LoggerService'

const logger = loggerService.withContext('PaddleOcrOfficialService')

/** PaddleOCR async job API limit for local file uploads (URL inputs allow 200 MB; at most 1000 pages per job). */
export const PADDLE_OCR_MAX_UPLOAD_BYTES = 50 * 1024 * 1024
const PADDLE_OCR_FAILURE_DETAIL_MAX_LENGTH = 200
const REPAIRABLE_PADDLE_FAILURE_PATTERN = /PADDLEOCR_JOB_FAILED|errorCode"?\s*[:=]\s*10004\b/

const IMAGE_MARKDOWN_PATTERN = /<img\b[^>]*>/gi
const EXCLUDED_PADDLE_BLOCK_LABELS = new Set([
  'header',
  'header_image',
  'footer',
  'footnote',
  'page_number',
  'formula_number',
  'watermark',
  'seal'
])
const PADDLE_BLOCK_DISPLAY_LABELS: Record<string, string> = {
  abstract: '摘要',
  chart: '图表',
  doc_title: '标题',
  display_formula: '公式',
  formula_caption: '公式说明',
  image: '插图',
  list: '列表',
  paragraph_title: '章节标题',
  reference: '参考文献',
  table: '表格',
  table_caption: '表注',
  text: '正文'
}

type ProgressCallback = (progress: number, stage: string) => void

type PaddleJsonlApiResponse = {
  success?: boolean
  data?: {
    jsonlText?: string
    jobId?: string
    jsonUrl?: string
  }
  jsonlText?: string
  error?: string
  message?: string
}

type PaddleJsonlLine = {
  result?: {
    layoutParsingResults?: Array<{
      markdown?: {
        text?: string
        images?: Record<string, string>
      }
      outputImages?: Record<string, string>
      prunedResult?: {
        width?: number
        height?: number
        parsing_res_list?: Array<{
          block_label?: string
          block_content?: string
          block_bbox?: number[]
          block_id?: number | string
          block_order?: number | null
          group_id?: number | string | null
        }>
      }
    }>
  }
}

export interface OfficialPaddleOcrResult {
  combinedMarkdown: string
  plainText: string
  markdownPath: string
  outputDir: string
  imagePaths: string[]
  jsonlPath: string
}

function getPathSeparator(filePath: string): string {
  return filePath.includes('\\') ? '\\' : '/'
}

function getBaseFileName(filePath: string): string {
  return filePath.split(/[\\/]/).pop() || filePath
}

function trimTrailingSlash(value: string): string {
  return value.replace(/[\\/]+$/, '')
}

function joinPath(basePath: string, ...segments: string[]): string {
  const separator = getPathSeparator(basePath)
  const normalizedBase = trimTrailingSlash(basePath)
  const normalizedSegments = segments
    .map((segment) =>
      String(segment || '')
        .replace(/[\\/]+/g, separator)
        .replace(/^[/\\]+|[/\\]+$/g, '')
    )
    .filter(Boolean)

  if (normalizedSegments.length === 0) {
    return normalizedBase
  }

  return `${normalizedBase}${separator}${normalizedSegments.join(separator)}`
}

function dirnameOf(filePath: string): string {
  const parts = String(filePath || '').split(/[\\/]/)
  parts.pop()
  return parts.join(getPathSeparator(filePath))
}

function sanitizeFileName(name: string, fallback: string): string {
  const invalidChars = new Set(['<', '>', ':', '"', '/', '\\', '|', '?', '*'])
  const sanitized = Array.from(String(name || ''))
    .map((char) => (invalidChars.has(char) || char.charCodeAt(0) < 32 ? '_' : char))
    .join('')
    .trim()

  return sanitized || fallback
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

function round(value: number, digits: number): number {
  return Number(value.toFixed(digits))
}

function normalizePaddleBlockLabel(label?: string): string {
  return String(label || '')
    .trim()
    .toLowerCase()
}

function getPaddleBlockDisplayLabel(label: string): string {
  return PADDLE_BLOCK_DISPLAY_LABELS[label] || label || '内容块'
}

function normalizePaddleBlockRect(
  bbox: number[] | undefined,
  pageWidth: number,
  pageHeight: number
): PdfPreviewSelectionRect | null {
  if (!Array.isArray(bbox) || bbox.length < 4 || pageWidth <= 0 || pageHeight <= 0) {
    return null
  }

  const [rawLeft, rawTop, rawRight, rawBottom] = bbox.map((value) => Number(value) || 0)
  const left = clamp(Math.min(rawLeft, rawRight) / pageWidth, 0, 1)
  const top = clamp(Math.min(rawTop, rawBottom) / pageHeight, 0, 1)
  const width = clamp(Math.abs(rawRight - rawLeft) / pageWidth, 0, 1)
  const height = clamp(Math.abs(rawBottom - rawTop) / pageHeight, 0, 1)

  if (width <= 0 || height <= 0) {
    return null
  }

  return {
    left: round(left, 4),
    top: round(top, 4),
    width: round(width, 4),
    height: round(height, 4)
  }
}

function buildMarkdownTableFromPipeText(content: string): string {
  const lines = String(content || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  if (lines.length < 2 || !lines.every((line) => line.includes('|'))) {
    return String(content || '').trim()
  }

  const rows = lines.map((line) => line.split('|').map((cell) => cell.trim()))
  const columnCount = Math.max(...rows.map((row) => row.length))
  if (!Number.isFinite(columnCount) || columnCount < 2) {
    return String(content || '').trim()
  }

  const normalizedRows = rows.map((row) => {
    const cells = [...row]
    while (cells.length < columnCount) {
      cells.push('')
    }
    return cells
  })

  const [header, ...body] = normalizedRows
  return [
    `| ${header.join(' | ')} |`,
    `| ${Array.from({ length: columnCount }, () => '---').join(' | ')} |`,
    ...body.map((row) => `| ${row.join(' | ')} |`)
  ].join('\n')
}

function resolvePaddleBlockMarkdown(blockContent: string, label: string, imageSnippet?: string): string {
  const trimmedContent = String(blockContent || '').trim()

  if (label === 'image') {
    return String(imageSnippet || trimmedContent).trim()
  }

  if (label === 'chart' && trimmedContent) {
    return buildMarkdownTableFromPipeText(trimmedContent)
  }

  return trimmedContent
}

function resolvePaddleBlockText(blockContent: string, markdown: string, label: string): string {
  const trimmedContent = String(blockContent || '').trim()
  if (trimmedContent) {
    return trimmedContent
  }

  const plainText = richMarkdownToPlainText(markdown)
  if (plainText) {
    return plainText
  }

  return label === 'image' ? '图像块' : ''
}

export function richMarkdownToPlainText(markdown: string): string {
  return decodeHtmlEntities(String(markdown || ''))
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|table|tr|li|ul|ol|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`{1,3}[^`]*`{1,3}/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/\|/g, ' ')
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

export function parsePaddleSemanticBlocks(jsonlText: string): PdfSemanticBlockRecord[] {
  const blocks: PdfSemanticBlockRecord[] = []
  const blockByGroupKey = new Map<string, PdfSemanticBlockRecord>()
  const lines = String(jsonlText || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  let pageNumber = 0

  for (const line of lines) {
    let payload: PaddleJsonlLine

    try {
      payload = JSON.parse(line) as PaddleJsonlLine
    } catch (error) {
      logger.warn('Failed to parse PaddleOCR jsonl line', {
        error: error instanceof Error ? error.message : String(error),
        linePreview: line.slice(0, 160)
      })
      continue
    }

    const layoutResults = payload.result?.layoutParsingResults || []

    for (const result of layoutResults) {
      pageNumber += 1

      const pageWidth = Number(result.prunedResult?.width) || 0
      const pageHeight = Number(result.prunedResult?.height) || 0
      const imageSnippets = String(result.markdown?.text || '').match(IMAGE_MARKDOWN_PATTERN) || []
      let imageSnippetCursor = 0

      for (const block of result.prunedResult?.parsing_res_list || []) {
        const label = normalizePaddleBlockLabel(block.block_label)
        if (!label || EXCLUDED_PADDLE_BLOCK_LABELS.has(label)) {
          continue
        }

        const rect = normalizePaddleBlockRect(block.block_bbox, pageWidth, pageHeight)
        if (!rect) {
          continue
        }

        const imageSnippet = label === 'image' ? imageSnippets[imageSnippetCursor++] || '' : undefined
        const markdown = resolvePaddleBlockMarkdown(String(block.block_content || ''), label, imageSnippet)
        const text = resolvePaddleBlockText(String(block.block_content || ''), markdown, label)
        const groupId = block.group_id == null ? '' : String(block.group_id)
        const groupKey = groupId ? `${pageNumber}:${label}:${groupId}` : ''
        const groupedBlock = groupKey ? blockByGroupKey.get(groupKey) : undefined

        if (!markdown && !text) {
          if (groupedBlock) {
            groupedBlock.rects.push(rect)
          }
          continue
        }

        if (groupedBlock) {
          groupedBlock.rects.push(rect)

          if (text.length > groupedBlock.text.length) {
            groupedBlock.text = text
          }

          if (markdown.length > groupedBlock.markdown.length) {
            groupedBlock.markdown = markdown
          }

          continue
        }

        const nextBlock: PdfSemanticBlockRecord = {
          id: `paddle-${pageNumber}-${String(block.block_id ?? blocks.length)}-${label}`,
          pageNumber,
          label,
          labelDisplayName: getPaddleBlockDisplayLabel(label),
          order: typeof block.block_order === 'number' ? block.block_order : null,
          text,
          markdown,
          rects: [rect]
        }

        blocks.push(nextBlock)

        if (groupKey) {
          blockByGroupKey.set(groupKey, nextBlock)
        }
      }
    }
  }

  return blocks.sort((left, right) => {
    if (left.pageNumber !== right.pageNumber) {
      return left.pageNumber - right.pageNumber
    }

    const hasLeftOrder = typeof left.order === 'number'
    const hasRightOrder = typeof right.order === 'number'
    if (hasLeftOrder && hasRightOrder && left.order !== right.order) {
      return Number(left.order) - Number(right.order)
    }

    const leftRect = left.rects[0]
    const rightRect = right.rects[0]
    if (leftRect && rightRect && leftRect.top !== rightRect.top) {
      return leftRect.top - rightRect.top
    }

    if (leftRect && rightRect && leftRect.left !== rightRect.left) {
      return leftRect.left - rightRect.left
    }

    return left.id.localeCompare(right.id)
  })
}

function getFileExtensionFromUrl(url: string, fallback: string): string {
  try {
    const parsed = new URL(url)
    const pathname = parsed.pathname || ''
    const extension = pathname.match(/(\.[a-z0-9]+)$/i)?.[1]
    return extension || fallback
  } catch {
    return fallback
  }
}

function normalizeRelativeAssetPath(rawPath: string, fallbackName: string): string {
  const normalized = String(rawPath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+/g, '/')

  if (!normalized || normalized.split('/').some((segment) => segment === '..')) {
    return fallbackName
  }

  return normalized
}

export function derivePaddleResultJsonlPath(markdownPath?: string | null): string | null {
  const normalizedMarkdownPath = String(markdownPath || '').trim()
  if (!normalizedMarkdownPath) {
    return null
  }

  return joinPath(dirnameOf(normalizedMarkdownPath), 'result.jsonl')
}

function isLikelyTextOnlyHeading(text: string): boolean {
  const normalized = String(text || '').trim()
  if (!normalized || normalized.length > 160) {
    return false
  }

  return /^(abstract|keywords?|introduction|related work|method|methodology|experiments?|results?|discussion|conclusion|references|\d+(?:\.\d+){0,3}\s+)/i.test(
    normalized
  )
}

function parseTextOnlyMarkdownPages(markdown: string): Array<{ pageNumber: number; text: string }> {
  const normalized = String(markdown || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
  const markerPattern = /<!--\s*page\s+(\d+)\s*-->/gi
  const matches = Array.from(normalized.matchAll(markerPattern))

  if (matches.length === 0) {
    return [{ pageNumber: 1, text: normalized }]
  }

  return matches.map((match, index) => {
    const start = (match.index || 0) + match[0].length
    const end = matches[index + 1]?.index ?? normalized.length
    return {
      pageNumber: Number(match[1] || index + 1) || index + 1,
      text: normalized.slice(start, end)
    }
  })
}

function splitTextOnlyPageParagraphs(text: string): string[] {
  const blankSeparated = String(text || '')
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)

  if (blankSeparated.length > 1) {
    return blankSeparated
  }

  const paragraphs: string[] = []
  let buffer: string[] = []
  let bufferChars = 0
  const flush = () => {
    const paragraph = buffer.join('\n').trim()
    if (paragraph) {
      paragraphs.push(paragraph)
    }
    buffer = []
    bufferChars = 0
  }

  for (const line of String(text || '').split(/\n+/)) {
    const trimmed = line.trim()
    if (!trimmed) {
      flush()
      continue
    }

    if (isLikelyTextOnlyHeading(trimmed)) {
      flush()
      paragraphs.push(trimmed)
      continue
    }

    if (bufferChars > 0 && bufferChars + trimmed.length > 1200) {
      flush()
    }

    buffer.push(trimmed)
    bufferChars += trimmed.length
  }

  flush()
  return paragraphs
}

function buildTextOnlySemanticBlocks(markdown: string): PdfSemanticBlockRecord[] {
  const blocks: PdfSemanticBlockRecord[] = []
  const pages = parseTextOnlyMarkdownPages(markdown)

  for (const page of pages) {
    const paragraphs = splitTextOnlyPageParagraphs(page.text)

    paragraphs.forEach((paragraph, paragraphIndex) => {
      const plainText = richMarkdownToPlainText(paragraph)
      if (!plainText) {
        return
      }

      const label =
        blocks.length === 0 && plainText.length <= 240
          ? 'doc_title'
          : isLikelyTextOnlyHeading(plainText)
            ? 'paragraph_title'
            : 'text'

      blocks.push({
        id: `text-page-${page.pageNumber}-${paragraphIndex + 1}`,
        pageNumber: page.pageNumber,
        label,
        labelDisplayName: getPaddleBlockDisplayLabel(label),
        order: paragraphIndex,
        text: plainText,
        markdown: paragraph,
        rects: []
      })
    })
  }

  return blocks
}

export async function loadPaddleSemanticBlocks(markdownPath?: string | null): Promise<PdfSemanticBlockRecord[]> {
  const jsonlPath = derivePaddleResultJsonlPath(markdownPath)
  if (!jsonlPath) {
    return []
  }

  const jsonlText = await window.api.fs.readText(jsonlPath).catch(() => '')
  if (jsonlText.trim()) {
    return parsePaddleSemanticBlocks(jsonlText)
  }

  const markdown = await window.api.fs.readText(markdownPath || '').catch(() => '')
  return buildTextOnlySemanticBlocks(markdown)
}

async function ensureDirForFile(filePath: string): Promise<void> {
  const dirPath = dirnameOf(filePath)
  if (dirPath) {
    await window.api.file.mkdir(dirPath)
  }
}

async function writeBinaryFile(filePath: string, data: ArrayBuffer): Promise<void> {
  await ensureDirForFile(filePath)
  await window.api.file.write(filePath, new Uint8Array(data))
}

async function downloadToFile(url: string, filePath: string): Promise<void> {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Failed to download asset: HTTP ${response.status}`)
  }

  const data = await response.arrayBuffer()
  await writeBinaryFile(filePath, data)
}

/** Figures are optional: a failed (expired / blocked) asset URL must not throw away the parsed text. */
async function tryDownloadToFile(url: string, filePath: string): Promise<boolean> {
  try {
    await downloadToFile(url, filePath)
    return true
  } catch (error) {
    logger.warn('PaddleOCR asset download failed; keeping the parsed text', {
      url,
      error: error instanceof Error ? error.message : String(error)
    })
    return false
  }
}

/** Maps raw server / PaddleOCR / network failures to a message users can act on. */
export function describePaddleOcrFailure(raw: string): string {
  const text = String(raw || '').trim()
  if (/OCR_FILE_TOO_LARGE|PAYLOAD_TOO_LARGE|BODY_TOO_LARGE|HTTP 413\b|:413:/i.test(text)) {
    return 'PDF 超过云端解析上限（50 MB），可压缩或拆分后重试；原文阅读不受影响。'
  }
  if (/HTTP 401\b|UNAUTHORIZED/i.test(text)) {
    return '云端 PDF 解析需要登录 EasyIdea 账号（未登录或登录已过期），请登录后重试。'
  }
  if (/HTTP 402\b|INSUFFICIENT_(?:BALANCE|QUOTA)|QUOTA_EXCEEDED/i.test(text)) {
    return '云端 PDF 解析额度不足，请检查账户额度后重试。'
  }
  if (/errorCode"?\s*[:=]\s*12001\b/i.test(text)) {
    return '云端解析服务今日页数额度已用完，请稍后重试。'
  }
  if (/errorCode"?\s*[:=]\s*12002\b|HTTP 429\b|:429:/i.test(text)) {
    return '云端解析请求过于频繁，请稍后重试。'
  }
  if (/errorCode"?\s*[:=]\s*10004\b/i.test(text)) {
    return '云端解析器无法读取该 PDF：文件格式不受支持（可能不是标准 PDF 或文件已损坏）。'
  }
  if (
    /PADDLEOCR_JOB_TIMEOUT|HTTP 50[34]\b|HTTP 524\b|Failed to fetch|NetworkError|network error|ERR_(?:CONNECTION|EMPTY_RESPONSE|NETWORK|TIMED_OUT)|ECONNRESET|ETIMEDOUT|socket hang up/i.test(
      text
    )
  ) {
    return '云端解析超时或连接中断（页数较多的 PDF 需要更长时间），请重试；原文阅读不受影响。'
  }
  if (/PADDLEOCR_JOB_FAILED|password|encrypt/i.test(text)) {
    return '云端解析器无法读取该 PDF（文件结构可能损坏，或设置了打开密码）。'
  }
  if (/PADDLEOCR_JSON_URL_MISSING|PADDLEOCR_JSONL_(?:EMPTY|DOWNLOAD_FAILED)|did not include jsonlText/i.test(text)) {
    return '云端解析没有返回结果，请重试。'
  }
  if (/HTTP 502\b/i.test(text)) {
    return '云端解析服务暂时不可用，请稍后重试。'
  }
  return text || 'PDF 文档解析失败'
}

async function getLocalFileSize(filePath: string): Promise<number | null> {
  try {
    const stat = await window.api.file.statExternal(filePath)
    return stat?.exists && typeof stat.size === 'number' ? stat.size : null
  } catch {
    return null
  }
}

/** Readable message first, raw detail kept in brackets for support/debugging. */
export function formatPaddleOcrFailure(raw: string): string {
  const detail = String(raw || '').trim()
  const friendly = describePaddleOcrFailure(detail)
  if (!detail || friendly === detail) {
    return friendly
  }
  return `${friendly}［${detail.slice(0, PADDLE_OCR_FAILURE_DETAIL_MAX_LENGTH)}］`
}

function buildCombinedMarkdown(pageMarkdowns: string[]): string {
  return pageMarkdowns
    .map((markdown, index) => {
      const body = String(markdown || '').trim()
      if (!body) {
        return ''
      }
      return [`<!-- page ${index + 1} -->`, '', body].join('\n')
    })
    .filter(Boolean)
    .join('\n\n')
}

async function requestEasyIdeaPaddleJsonl(pdfPath: string, onProgress?: ProgressCallback): Promise<string> {
  onProgress?.(8, 'submitting_job')
  const fileSize = await getLocalFileSize(pdfPath)
  if (fileSize !== null && fileSize > PADDLE_OCR_MAX_UPLOAD_BYTES) {
    throw new Error(
      `PDF 大小为 ${(fileSize / 1024 / 1024).toFixed(1)} MB，超过云端解析上限 50 MB，可压缩或拆分后重试；原文阅读不受影响。`
    )
  }
  const fileBase64 = await window.api.fs.read(pdfPath, 'base64')

  onProgress?.(18, 'running')
  let response: Response
  try {
    response = await AuthService.authFetch('/api/easyidea/v1/ocr/paddle-jsonl', {
      method: 'POST',
      body: JSON.stringify({
        fileBase64,
        fileName: getBaseFileName(pdfPath),
        fileType: 'pdf',
        mimeType: 'application/pdf'
      })
    })
  } catch (error) {
    // The connection was dropped (proxy timeout while the cloud job was still running) or the network is down.
    throw new Error(formatPaddleOcrFailure(error instanceof Error ? error.message : String(error)))
  }

  const payload = (await response.json().catch(() => ({}))) as PaddleJsonlApiResponse
  if (!response.ok) {
    const raw = [`HTTP ${response.status}`, payload.error, payload.message].filter(Boolean).join(' ')
    logger.warn('EasyIdea PaddleOCR request failed', { status: response.status, raw })
    throw new Error(formatPaddleOcrFailure(raw))
  }

  const jsonlText = payload.data?.jsonlText || payload.jsonlText || ''
  if (!jsonlText.trim()) {
    throw new Error(formatPaddleOcrFailure('EasyIdea PaddleOCR response did not include jsonlText'))
  }

  onProgress?.(84, 'downloading_result')
  return jsonlText
}

async function writeRepairedPdfCopy(pdfPath: string, outputDir: string): Promise<string | null> {
  const original = (await window.api.fs.read(pdfPath)) as Uint8Array
  const repaired = await repairPdfBytes(original)
  if (!repaired) {
    return null
  }
  const repairedPath = joinPath(outputDir, 'source.repaired.pdf')
  await window.api.file.write(repairedPath, new Uint8Array(repaired))
  return repairedPath
}

export async function parsePdfWithOfficialPaddleOcr(params: {
  pdfPath: string
  referenceId: string
  projectDataPath?: string
  onProgress?: ProgressCallback
}): Promise<OfficialPaddleOcrResult> {
  const { pdfPath, referenceId, projectDataPath, onProgress } = params
  const referencesDir = projectDataPath ? joinPath(projectDataPath, 'references') : ''
  if (!referencesDir) {
    throw new Error('Project data path is required for PaddleOCR parsing')
  }
  // 云端解析要把 PDF 上传到 EasyIdea 服务器：先确认用户知情同意（可选“不再询问”）
  await ensureCloudPdfParseConsent()

  const outputDir = joinPath(referencesDir, `${referenceId}_paddleocr`)
  const markdownPath = joinPath(outputDir, 'document.md')
  const pagesDir = joinPath(outputDir, 'pages')
  const jsonlPath = joinPath(outputDir, 'result.jsonl')

  await window.api.file.deleteExternalDir(outputDir).catch(() => undefined)
  await window.api.file.mkdir(outputDir)
  await window.api.file.mkdir(pagesDir)

  let jsonlText: string
  try {
    jsonlText = await requestEasyIdeaPaddleJsonl(pdfPath, onProgress)
  } catch (error) {
    // The cloud parser opens PDFs with PDFium (PaddleX -> pypdfium2), so files with a damaged
    // xref/trailer or a truncated tail fail there exactly like in our viewer. Retry once with a
    // structurally repaired copy; the original PDF is left untouched.
    const message = error instanceof Error ? error.message : String(error)
    if (!REPAIRABLE_PADDLE_FAILURE_PATTERN.test(message)) {
      throw error
    }
    const repairedPath = await writeRepairedPdfCopy(pdfPath, outputDir).catch(() => null)
    if (!repairedPath) {
      throw error
    }
    logger.info('Retrying PaddleOCR with a structurally repaired PDF copy', { pdfPath, repairedPath })
    jsonlText = await requestEasyIdeaPaddleJsonl(repairedPath, onProgress)
  }
  await window.api.file.write(jsonlPath, jsonlText)

  onProgress?.(88, 'writing_assets')

  const pageMarkdowns: string[] = []
  const imagePaths: string[] = []
  const lines = jsonlText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  let pageNumber = 0

  let parsedLineCount = 0

  for (const line of lines) {
    let payload: PaddleJsonlLine

    try {
      payload = JSON.parse(line) as PaddleJsonlLine
    } catch (error) {
      logger.warn('Failed to parse PaddleOCR jsonl line', {
        error: error instanceof Error ? error.message : String(error),
        linePreview: line.slice(0, 160)
      })
      continue
    }

    parsedLineCount += 1
    const layoutResults = payload.result?.layoutParsingResults || []

    for (const result of layoutResults) {
      pageNumber += 1
      const pageMarkdown = String(result.markdown?.text || '').trim()
      const pageFileName = `page-${String(pageNumber).padStart(3, '0')}.md`
      const pageMarkdownPath = joinPath(pagesDir, pageFileName)
      await window.api.file.write(pageMarkdownPath, pageMarkdown)
      pageMarkdowns.push(pageMarkdown)

      const markdownImages = result.markdown?.images || {}
      for (const [rawRelativePath, assetUrl] of Object.entries(markdownImages)) {
        const safeRelativePath = normalizeRelativeAssetPath(
          rawRelativePath,
          joinPath('assets', sanitizeFileName(getBaseFileName(rawRelativePath), `page-${pageNumber}.png`))
        )
        const targetPath = joinPath(outputDir, safeRelativePath)
        if (await tryDownloadToFile(assetUrl, targetPath)) {
          imagePaths.push(targetPath)
        }
      }

      const outputImages = result.outputImages || {}
      for (const [imageName, assetUrl] of Object.entries(outputImages)) {
        const extension = getFileExtensionFromUrl(assetUrl, '.jpg')
        const outputImageBaseName = sanitizeFileName(
          String(imageName || '').replace(/\.[a-z0-9]+$/i, ''),
          `page-${pageNumber}-image`
        )
        const safeFileName = `${outputImageBaseName}${extension}`
        const relativePath = joinPath('output_images', `page-${String(pageNumber).padStart(3, '0')}`, safeFileName)
        const targetPath = joinPath(outputDir, relativePath)
        if (await tryDownloadToFile(assetUrl, targetPath)) {
          imagePaths.push(targetPath)
        }
      }
    }
  }

  if (lines.length > 0 && parsedLineCount === 0) {
    throw new Error(formatPaddleOcrFailure('PADDLEOCR_JSONL_EMPTY: every result line was malformed'))
  }

  const combinedMarkdown = buildCombinedMarkdown(pageMarkdowns)
  await window.api.file.write(markdownPath, combinedMarkdown)

  onProgress?.(96, 'extracting_metadata')

  const plainText = richMarkdownToPlainText(combinedMarkdown)

  onProgress?.(100, 'completed')

  return {
    combinedMarkdown,
    plainText,
    markdownPath,
    outputDir,
    imagePaths,
    jsonlPath
  }
}

export function buildPaddlePreviewText(markdown: string, limit = 2000): string {
  const plainText = richMarkdownToPlainText(markdown)
  if (plainText.length <= limit) {
    return plainText
  }

  return `${plainText.slice(0, limit)}...(完整内容见Markdown)`
}
