import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import {
  attachPdfToReference,
  parsePdfAndUpdateReference,
  type ProgressCallback
} from '@renderer/services/ReferenceImportService'
import type { Reference } from '@renderer/types/easyidea'
import type { PaperFetchRequest, PaperFetchResult, PaperWebFetchResult } from '@shared/paperFetch'

const logger = loggerService.withContext('ReferencePdfService')

export interface ReferencePdfDownloadOptions {
  referenceId: string
  doi?: string
  title?: string
  sourceUrl?: string
  pdfUrl?: string
  force?: boolean
  parsePdf?: boolean
  onProgress?: ProgressCallback
}

export interface ReferencePdfDownloadResult {
  success: boolean
  refId: string
  downloadSucceeded: boolean
  textExtractionCompleted: boolean
  /** @deprecated Kept for tool/output compatibility. Means local text extraction is complete. */
  ocrCompleted: boolean
  pdfPath?: string | null
  parsedMarkdownPath?: string | null
  parsedTextPath?: string | null
  alreadySatisfied?: boolean
  retryable: boolean
  errorCode?: string | null
  errorMessage?: string | null
  failureSource?: string | null
  blockedHost?: string | null
  blockedUrl?: string | null
  fetchResult?: PaperFetchResult
  webFallbackCompleted?: boolean
  webMarkdownPath?: string | null
  webSourceUrl?: string | null
  webFullTextLikely?: boolean
  webContentKind?: string | null
  webFetchResult?: PaperWebFetchResult | null
}

export type ReferencePdfVerificationUrlKind =
  | 'landing_page'
  | 'doi'
  | 'source'
  | 'web_fallback'
  | 'pdf_hint'
  | 'discovered_pdf'
  | 'blocked_pdf'
  | 'semantic_scholar_search'
  | 'google_scholar_search'

export interface ReferencePdfVerificationUrl {
  kind: ReferencePdfVerificationUrlKind
  label: string
  url: string
}

const DOI_PATTERN = /\b10\.\d{4,9}\/[^\s"'<>]+/i

function normalizeString(value?: string | null): string {
  return String(value || '').trim()
}

function normalizeVerificationUrl(value?: string | null): string {
  const trimmed = normalizeString(value)
  if (!trimmed) return ''

  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return ''
    }
    return url.toString()
  } catch {
    return ''
  }
}

function normalizeDoiForVerification(value?: string | null): string {
  const trimmed = normalizeString(value)
  if (!trimmed) return ''

  const withoutPrefix = trimmed.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '')
  const match = withoutPrefix.match(DOI_PATTERN) || trimmed.match(DOI_PATTERN)
  return normalizeString(match?.[0] || withoutPrefix)
    .replace(/[.,;]+$/g, '')
    .toLowerCase()
}

function addVerificationUrl(
  urls: ReferencePdfVerificationUrl[],
  kind: ReferencePdfVerificationUrlKind,
  label: string,
  rawUrl?: string | null
): void {
  const url = normalizeVerificationUrl(rawUrl)
  if (!url || urls.some((entry) => entry.url === url)) {
    return
  }

  urls.push({ kind, label, url })
}

function addSearchVerificationUrls(urls: ReferencePdfVerificationUrl[], query: string): void {
  const normalizedQuery = normalizeString(query)
  if (!normalizedQuery) return

  const encodedQuery = encodeURIComponent(normalizedQuery)
  addVerificationUrl(
    urls,
    'semantic_scholar_search',
    'Semantic Scholar 检索页',
    `https://www.semanticscholar.org/search?q=${encodedQuery}`
  )
  addVerificationUrl(
    urls,
    'google_scholar_search',
    'Google Scholar 检索页',
    `https://scholar.google.com/scholar?q=${encodedQuery}`
  )
}

export function buildReferencePdfVerificationUrls(params: {
  reference?: Pick<Reference, 'title' | 'doi' | 'sourceUrl'> | null
  options?: Pick<ReferencePdfDownloadOptions, 'doi' | 'title' | 'sourceUrl' | 'pdfUrl'> | null
  result?: Pick<ReferencePdfDownloadResult, 'blockedUrl' | 'fetchResult' | 'webFetchResult' | 'webSourceUrl'> | null
}): ReferencePdfVerificationUrl[] {
  const urls: ReferencePdfVerificationUrl[] = []
  const fetchResult = params.result?.fetchResult || null
  const webFetchResult = params.result?.webFetchResult || null
  const doi =
    normalizeDoiForVerification(params.options?.doi) ||
    normalizeDoiForVerification(params.reference?.doi) ||
    normalizeDoiForVerification(fetchResult?.resolvedDoi) ||
    normalizeDoiForVerification(fetchResult?.doi)
  const title =
    normalizeString(params.options?.title) ||
    normalizeString(params.reference?.title) ||
    normalizeString(fetchResult?.title)

  addVerificationUrl(urls, 'landing_page', '文章页（可手动下载 PDF）', fetchResult?.landingPageUrl)
  if (doi) {
    addVerificationUrl(urls, 'doi', 'DOI 入口页', `https://doi.org/${doi}`)
  }

  addVerificationUrl(urls, 'source', '论文来源页', params.options?.sourceUrl || params.reference?.sourceUrl)
  addVerificationUrl(
    urls,
    'web_fallback',
    '网页正文兜底来源',
    params.result?.webSourceUrl || webFetchResult?.finalUrl || webFetchResult?.sourceUrl
  )
  addVerificationUrl(urls, 'pdf_hint', 'PDF 直链提示', params.options?.pdfUrl)
  addVerificationUrl(urls, 'discovered_pdf', '自动发现的 PDF 链接', fetchResult?.pdfUrl)
  addVerificationUrl(urls, 'blocked_pdf', '被拦截的 PDF 链接', params.result?.blockedUrl || fetchResult?.blockedUrl)
  addSearchVerificationUrls(urls, title || doi)

  return urls.slice(0, 8)
}

/** 文章落地页：来源页（非 PDF 直链）优先，其次 DOI 入口页。 */
export function buildReferenceLandingPageUrl(
  reference?: Pick<Reference, 'doi' | 'sourceUrl'> | null,
  fetchResult?: Pick<PaperFetchResult, 'landingPageUrl'> | null
): string {
  const fromFetch = normalizeVerificationUrl(fetchResult?.landingPageUrl)
  if (fromFetch) return fromFetch

  const sourceUrl = normalizeVerificationUrl(reference?.sourceUrl)
  if (sourceUrl && !/\.pdf(?:$|[?#])/i.test(sourceUrl)) return sourceUrl

  const doi = normalizeDoiForVerification(reference?.doi)
  if (doi) return `https://doi.org/${doi}`

  return sourceUrl
}

export type ReferenceLandingPageDownloadResult =
  | { status: 'attached'; pdfPath: string }
  | { status: 'no_pdf' }
  | { status: 'unavailable'; message?: string }

/**
 * 自动下载失败后的手动兜底：在内置浏览器打开文章页，用户在窗口里下载 PDF，
 * 窗口关闭后把下载到的 PDF 挂到这条文献上（与「上传 PDF」同一路径）。
 */
export async function openReferenceLandingPageForManualDownload(
  referenceId: string
): Promise<ReferenceLandingPageDownloadResult> {
  const reference = await db.references.get(referenceId)
  const url = buildReferenceLandingPageUrl(reference)
  if (!reference || !url) {
    return { status: 'unavailable' }
  }

  const result = await window.api.paperFetch.openLandingPage({ url, refId: reference.id })
  if (!result.opened) {
    return { status: 'unavailable', message: result.errorMessage || undefined }
  }
  if (!result.downloadedPdfPath) {
    return { status: 'no_pdf' }
  }

  const project = await db.projects.get(reference.projectId)
  const pdfPath = await attachPdfToReference({
    referenceId: reference.id,
    pdfPath: result.downloadedPdfPath,
    projectDataPath: project?.dataPath,
    clearParsedAssets: true
  })
  await updateReferenceImportState(reference.id, {
    importStatus: 'completed',
    importStage: 'completed',
    importProgress: 100,
    importError: '',
    importCompletedAt: new Date().toISOString()
  })
  return { status: 'attached', pdfPath: pdfPath || result.downloadedPdfPath }
}

async function updateReferenceImportState(referenceId: string, updates: Partial<Reference>): Promise<void> {
  await db.references.update(referenceId, updates)
}

function buildFailureResult(params: {
  refId: string
  errorCode?: string | null
  errorMessage?: string | null
  retryable?: boolean
  downloadSucceeded?: boolean
  textExtractionCompleted?: boolean
  /** @deprecated Kept for compatibility with older callers. */
  ocrCompleted?: boolean
  pdfPath?: string | null
  parsedMarkdownPath?: string | null
  parsedTextPath?: string | null
  failureSource?: string | null
  blockedHost?: string | null
  blockedUrl?: string | null
  fetchResult?: PaperFetchResult
  webFallbackCompleted?: boolean
  webMarkdownPath?: string | null
  webSourceUrl?: string | null
  webFullTextLikely?: boolean
  webContentKind?: string | null
  webFetchResult?: PaperWebFetchResult | null
}): ReferencePdfDownloadResult {
  const textExtractionCompleted = Boolean(params.textExtractionCompleted ?? params.ocrCompleted)
  return {
    success: false,
    refId: params.refId,
    downloadSucceeded: Boolean(params.downloadSucceeded),
    textExtractionCompleted,
    ocrCompleted: textExtractionCompleted,
    pdfPath: params.pdfPath ?? null,
    parsedMarkdownPath: params.parsedMarkdownPath ?? null,
    parsedTextPath: params.parsedTextPath ?? null,
    retryable: Boolean(params.retryable),
    errorCode: params.errorCode ?? null,
    errorMessage: params.errorMessage ?? null,
    failureSource: params.failureSource ?? null,
    blockedHost: params.blockedHost ?? null,
    blockedUrl: params.blockedUrl ?? null,
    fetchResult: params.fetchResult,
    webFallbackCompleted: Boolean(params.webFallbackCompleted),
    webMarkdownPath: params.webMarkdownPath ?? null,
    webSourceUrl: params.webSourceUrl ?? null,
    webFullTextLikely: Boolean(params.webFullTextLikely),
    webContentKind: params.webContentKind ?? null,
    webFetchResult: params.webFetchResult ?? null
  }
}

async function markImportFailed(referenceId: string, message: string): Promise<void> {
  await updateReferenceImportState(referenceId, {
    importStatus: 'failed',
    importStage: 'failed',
    importProgress: 100,
    importError: message,
    importCompletedAt: new Date().toISOString()
  })
}

function formatFetchFailureMessage(fetchResult: PaperFetchResult): string {
  const failureSource = String(fetchResult.failureSource || fetchResult.source || '').trim()
  const sourceLabel =
    failureSource === 'semantic_scholar'
      ? 'Semantic Scholar'
      : failureSource === 'semanticscholar'
        ? 'Semantic Scholar'
        : failureSource === 'crossref'
          ? 'Crossref'
          : failureSource === 'openalex'
            ? 'OpenAlex'
            : failureSource === 'arxiv'
              ? 'arXiv'
              : failureSource || '当前来源'

  if (fetchResult.blockedHost) {
    return `${sourceLabel} 返回的 OA PDF 域名未通过允许列表校验：${fetchResult.blockedHost}。系统已保留文献信息，可稍后重试或改用左侧来源链接确认。`
  }

  return fetchResult.errorMessage || '未找到合法开放获取 PDF，已保留元数据，可稍后重试。'
}

function buildWebFallbackMessage(webResult: PaperWebFetchResult): string {
  if (!webResult.success) {
    return webResult.errorMessage || '网页正文兜底抓取失败。'
  }
  if (!webResult.fullTextLikely) {
    return `已抓取网页 Markdown，但内容覆盖度为 ${webResult.contentKind || 'unknown'}，不能当作正文级证据。`
  }
  return ''
}

async function persistWebMarkdownResult(reference: Reference, webResult: PaperWebFetchResult): Promise<void> {
  const markdownPath = normalizeString(webResult.markdownPath)
  if (!markdownPath) return

  const preview = normalizeString(webResult.preview).slice(0, 5000)
  const updates: Partial<Reference> = {
    parsedText: preview,
    parsedTextPath: markdownPath,
    parsedMarkdownPath: markdownPath,
    fullTextLength: webResult.fullTextLength || webResult.preview?.length || 0,
    importMode: 'simple',
    importStatus: webResult.fullTextLikely ? 'completed' : 'failed',
    importStage: webResult.fullTextLikely ? 'completed' : 'failed',
    importProgress: 100,
    importError: buildWebFallbackMessage(webResult),
    importCompletedAt: new Date().toISOString()
  }

  if (!reference.sourceUrl && webResult.finalUrl) {
    updates.sourceUrl = webResult.finalUrl
  }

  await db.references.update(reference.id, updates)
}

async function fetchWebMarkdownFallbackForReference(params: {
  reference: Reference
  projectDataPath: string
  doi?: string
  title?: string
  sourceUrl?: string
  pdfUrl?: string
}): Promise<ReferencePdfDownloadResult> {
  const { reference, projectDataPath } = params
  await updateReferenceImportState(reference.id, {
    importMode: 'simple',
    importStatus: 'analyzing',
    importStage: 'analyzing',
    importProgress: 72,
    importError: ''
  })

  const webResult = await window.api.paperFetch.fetchWebMarkdown({
    refId: reference.id,
    doi: normalizeString(params.doi || reference.doi) || undefined,
    title: normalizeString(params.title || reference.title) || undefined,
    sourceUrl: normalizeString(params.sourceUrl || reference.sourceUrl) || undefined,
    pdfUrl: normalizeString(params.pdfUrl) || undefined,
    projectDataPath
  })

  if (webResult.success && webResult.markdownPath) {
    await persistWebMarkdownResult(reference, webResult)
  } else {
    await markImportFailed(reference.id, buildWebFallbackMessage(webResult))
  }

  return {
    success: Boolean(webResult.success && webResult.fullTextLikely),
    refId: reference.id,
    downloadSucceeded: Boolean(reference.pdfPath),
    textExtractionCompleted: Boolean(webResult.success && webResult.markdownPath),
    ocrCompleted: Boolean(webResult.success && webResult.markdownPath),
    pdfPath: reference.pdfPath || null,
    parsedMarkdownPath: webResult.markdownPath || null,
    parsedTextPath: webResult.markdownPath || null,
    retryable: !webResult.success || !webResult.fullTextLikely,
    errorCode:
      webResult.success && webResult.fullTextLikely ? null : webResult.errorCode || 'web_fallback_not_full_text',
    errorMessage: buildWebFallbackMessage(webResult),
    webFallbackCompleted: Boolean(webResult.success && webResult.markdownPath),
    webMarkdownPath: webResult.markdownPath || null,
    webSourceUrl: webResult.finalUrl || webResult.sourceUrl || null,
    webFullTextLikely: Boolean(webResult.fullTextLikely),
    webContentKind: webResult.contentKind || null,
    webFetchResult: webResult
  }
}

async function applyWebFallbackAfterFailure(params: {
  reference: Reference
  projectDataPath: string
  failureResult: ReferencePdfDownloadResult
  doi?: string
  title?: string
  sourceUrl?: string
  pdfUrl?: string
}): Promise<ReferencePdfDownloadResult> {
  const webFallback = await fetchWebMarkdownFallbackForReference(params).catch((error) => {
    const message = error instanceof Error ? error.message : String(error)
    logger.warn('Reference web Markdown fallback failed', {
      referenceId: params.reference.id,
      error: message
    })
    return null
  })

  if (!webFallback) {
    return params.failureResult
  }

  // The web page fallback is a best-effort extra. When it does not succeed either, keep the primary
  // (PDF parse / download) error first so users see why the PDF itself failed.
  const errorMessage = webFallback.success
    ? webFallback.errorMessage
    : [
        params.failureResult.errorMessage,
        webFallback.errorMessage ? `（网页正文兜底也未成功：${webFallback.errorMessage}）` : ''
      ]
        .filter(Boolean)
        .join(' ') || null
  if (!webFallback.success && errorMessage) {
    // fetchWebMarkdownFallbackForReference stored only the web fallback message as importError.
    await markImportFailed(params.reference.id, errorMessage)
  }

  return {
    ...params.failureResult,
    success: webFallback.success,
    textExtractionCompleted: webFallback.textExtractionCompleted,
    ocrCompleted: webFallback.ocrCompleted,
    parsedMarkdownPath: webFallback.parsedMarkdownPath || params.failureResult.parsedMarkdownPath,
    parsedTextPath: webFallback.parsedTextPath || params.failureResult.parsedTextPath,
    retryable: webFallback.retryable,
    errorCode: webFallback.success ? webFallback.errorCode : params.failureResult.errorCode || webFallback.errorCode,
    errorMessage,
    webFallbackCompleted: webFallback.webFallbackCompleted,
    webMarkdownPath: webFallback.webMarkdownPath,
    webSourceUrl: webFallback.webSourceUrl,
    webFullTextLikely: webFallback.webFullTextLikely,
    webContentKind: webFallback.webContentKind,
    webFetchResult: webFallback.webFetchResult
  }
}

async function parseAttachedPdf(
  reference: Reference,
  projectDataPath: string,
  onProgress?: ProgressCallback
): Promise<ReferencePdfDownloadResult> {
  const referenceId = reference.id
  const pdfPath = normalizeString(reference.pdfPath)
  if (!pdfPath) {
    return buildFailureResult({
      refId: referenceId,
      errorCode: 'missing_pdf',
      errorMessage: 'Reference PDF is missing.',
      retryable: true
    })
  }

  onProgress?.(55, 'analyzing')
  await updateReferenceImportState(referenceId, {
    importMode: 'simple',
    importStatus: 'analyzing',
    importStage: 'analyzing',
    importProgress: 55,
    importError: ''
  })

  try {
    await parsePdfAndUpdateReference({
      referenceId,
      pdfPath,
      projectDataPath,
      onProgress: (progress, stage) => {
        const mappedProgress = Math.max(55, Math.min(95, Math.round(55 + progress * 0.4)))
        onProgress?.(mappedProgress, stage || 'analyzing')
        void updateReferenceImportState(referenceId, {
          importStatus: 'analyzing',
          importStage: 'analyzing',
          importProgress: mappedProgress,
          importError: ''
        })
      }
    })

    const refreshed = await db.references.get(referenceId)
    await updateReferenceImportState(referenceId, {
      importStatus: 'completed',
      importStage: 'completed',
      importProgress: 100,
      importError: '',
      importCompletedAt: new Date().toISOString()
    })
    onProgress?.(100, 'completed')

    return {
      success: true,
      refId: referenceId,
      downloadSucceeded: true,
      textExtractionCompleted: true,
      ocrCompleted: true,
      pdfPath,
      parsedMarkdownPath: refreshed?.parsedMarkdownPath || refreshed?.parsedTextPath || null,
      parsedTextPath: refreshed?.parsedTextPath || null,
      retryable: false
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.error('Failed to parse attached reference PDF', error as Error, { referenceId, pdfPath })
    await markImportFailed(referenceId, message)
    const refreshed = await db.references.get(referenceId)
    return buildFailureResult({
      refId: referenceId,
      downloadSucceeded: true,
      ocrCompleted: false,
      pdfPath,
      parsedMarkdownPath: refreshed?.parsedMarkdownPath || refreshed?.parsedTextPath || null,
      parsedTextPath: refreshed?.parsedTextPath || null,
      errorCode: 'text_extract_failed',
      errorMessage: message,
      retryable: true
    })
  }
}

export async function fetchReferenceWebMarkdownForReference(
  options: ReferencePdfDownloadOptions
): Promise<ReferencePdfDownloadResult> {
  const reference = await db.references.get(options.referenceId)
  if (!reference) {
    return buildFailureResult({
      refId: options.referenceId,
      errorCode: 'reference_not_found',
      errorMessage: 'Reference not found.',
      retryable: false
    })
  }

  const project = await db.projects.get(reference.projectId)
  if (!project?.dataPath) {
    const message = 'Project data directory is unavailable.'
    await markImportFailed(reference.id, message)
    return buildFailureResult({
      refId: reference.id,
      errorCode: 'project_data_path_missing',
      errorMessage: message,
      retryable: false
    })
  }

  return await fetchWebMarkdownFallbackForReference({
    reference,
    projectDataPath: project.dataPath,
    doi: options.doi,
    title: options.title,
    sourceUrl: options.sourceUrl,
    pdfUrl: options.pdfUrl
  })
}

export async function parseReferencePdfWithPaddleOcrForReference(
  options: Pick<ReferencePdfDownloadOptions, 'referenceId' | 'force'>
): Promise<ReferencePdfDownloadResult> {
  const reference = await db.references.get(options.referenceId)
  if (!reference) {
    return buildFailureResult({
      refId: options.referenceId,
      errorCode: 'reference_not_found',
      errorMessage: 'Reference not found.',
      retryable: false
    })
  }

  const project = await db.projects.get(reference.projectId)
  if (!project?.dataPath) {
    const message = 'Project data directory is unavailable.'
    await markImportFailed(reference.id, message)
    return buildFailureResult({
      refId: reference.id,
      errorCode: 'project_data_path_missing',
      errorMessage: message,
      retryable: false
    })
  }

  const pdfPath = normalizeString(reference.pdfPath)
  if (!pdfPath) {
    const message = 'Reference PDF is missing. Download or attach a PDF before parsing.'
    await markImportFailed(reference.id, message)
    return buildFailureResult({
      refId: reference.id,
      errorCode: 'missing_pdf',
      errorMessage: message,
      retryable: true
    })
  }

  const hasMarkdown = Boolean(
    normalizeString(reference.parsedMarkdownPath || reference.parsedTextPath || reference.parsedText)
  )
  const hasSatisfiedMarkdown = hasMarkdown && reference.importStatus !== 'failed'
  if (hasSatisfiedMarkdown && !options.force) {
    await updateReferenceImportState(reference.id, {
      importMode: 'simple',
      importStatus: 'completed',
      importStage: 'completed',
      importProgress: 100,
      importError: '',
      importCompletedAt: new Date().toISOString()
    })
    return {
      success: true,
      refId: reference.id,
      downloadSucceeded: true,
      textExtractionCompleted: true,
      ocrCompleted: true,
      pdfPath: reference.pdfPath || null,
      parsedMarkdownPath: reference.parsedMarkdownPath || reference.parsedTextPath || null,
      parsedTextPath: reference.parsedTextPath || null,
      alreadySatisfied: true,
      retryable: false
    }
  }

  await updateReferenceImportState(reference.id, {
    importMode: 'simple',
    importStatus: 'analyzing',
    importStage: 'analyzing',
    importProgress: 55,
    importError: '',
    importStartedAt: new Date().toISOString(),
    importCompletedAt: undefined
  })

  return await parseAttachedPdf(reference, project.dataPath)
}

export async function downloadReferencePdfForReference(
  options: ReferencePdfDownloadOptions
): Promise<ReferencePdfDownloadResult> {
  const reference = await db.references.get(options.referenceId)
  if (!reference) {
    return buildFailureResult({
      refId: options.referenceId,
      errorCode: 'reference_not_found',
      errorMessage: 'Reference not found.',
      retryable: false
    })
  }

  const project = await db.projects.get(reference.projectId)
  if (!project?.dataPath) {
    const message = 'Project data directory is unavailable.'
    await markImportFailed(reference.id, message)
    return buildFailureResult({
      refId: reference.id,
      errorCode: 'project_data_path_missing',
      errorMessage: message,
      retryable: false
    })
  }

  const shouldParsePdf = options.parsePdf === true
  const hasPdf = Boolean(normalizeString(reference.pdfPath))
  const hasMarkdown = Boolean(
    normalizeString(reference.parsedMarkdownPath || reference.parsedTextPath || reference.parsedText)
  )
  const hasSatisfiedMarkdown = hasMarkdown && reference.importStatus !== 'failed'
  if (hasPdf && hasSatisfiedMarkdown && !options.force) {
    options.onProgress?.(100, 'completed')
    await updateReferenceImportState(reference.id, {
      importMode: 'simple',
      importStatus: 'completed',
      importStage: 'completed',
      importProgress: 100,
      importError: '',
      importCompletedAt: new Date().toISOString()
    })
    return {
      success: true,
      refId: reference.id,
      downloadSucceeded: true,
      textExtractionCompleted: true,
      ocrCompleted: true,
      pdfPath: reference.pdfPath || null,
      parsedMarkdownPath: reference.parsedMarkdownPath || reference.parsedTextPath || null,
      parsedTextPath: reference.parsedTextPath || null,
      alreadySatisfied: true,
      retryable: false
    }
  }

  if (hasPdf && !shouldParsePdf && !options.force) {
    options.onProgress?.(100, 'completed')
    return {
      success: true,
      refId: reference.id,
      downloadSucceeded: true,
      textExtractionCompleted: false,
      ocrCompleted: false,
      pdfPath: reference.pdfPath || null,
      parsedMarkdownPath: reference.parsedMarkdownPath || reference.parsedTextPath || null,
      parsedTextPath: reference.parsedTextPath || null,
      retryable: false
    }
  }

  const startedAt = new Date().toISOString()
  options.onProgress?.(
    hasPdf && shouldParsePdf && !options.force ? 45 : 5,
    hasPdf && shouldParsePdf && !options.force ? 'analyzing' : 'preparing'
  )
  await updateReferenceImportState(reference.id, {
    importMode: 'simple',
    importStatus: hasPdf && shouldParsePdf && !options.force ? 'analyzing' : 'preparing',
    importStage: hasPdf && shouldParsePdf && !options.force ? 'analyzing' : 'preparing',
    importProgress: hasPdf && shouldParsePdf && !options.force ? 45 : 5,
    importError: '',
    importStartedAt: startedAt,
    importCompletedAt: undefined
  })

  if (hasPdf && shouldParsePdf && !options.force) {
    const parsedResult = await parseAttachedPdf(reference, project.dataPath, options.onProgress)
    if (parsedResult.success) {
      return parsedResult
    }
    return await applyWebFallbackAfterFailure({
      reference,
      projectDataPath: project.dataPath,
      failureResult: parsedResult,
      doi: options.doi,
      title: options.title,
      sourceUrl: options.sourceUrl,
      pdfUrl: options.pdfUrl
    })
  }

  const request: PaperFetchRequest = {
    refId: reference.id,
    doi: normalizeString(options.doi || reference.doi) || undefined,
    title: normalizeString(options.title || reference.title) || undefined,
    sourceUrl: normalizeString(options.sourceUrl || reference.sourceUrl) || undefined,
    pdfUrl: normalizeString(options.pdfUrl) || undefined,
    projectDataPath: project.dataPath,
    force: Boolean(options.force)
  }

  try {
    const fetchResult = await window.api.paperFetch.fetchPdf(request)
    const metadataPatch: Partial<Reference> = {}
    if (!reference.title && fetchResult.title) metadataPatch.title = fetchResult.title
    if (!reference.doi && (fetchResult.resolvedDoi || fetchResult.doi)) {
      metadataPatch.doi = normalizeString(fetchResult.resolvedDoi || fetchResult.doi)
    }
    if (!reference.sourceUrl && request.sourceUrl) metadataPatch.sourceUrl = request.sourceUrl
    if (Object.keys(metadataPatch).length > 0) {
      await db.references.update(reference.id, metadataPatch)
    }

    if (!fetchResult.success || !fetchResult.filePath) {
      const message = formatFetchFailureMessage(fetchResult)
      await markImportFailed(reference.id, message)
      const refreshed = await db.references.get(reference.id)
      const failureResult = buildFailureResult({
        refId: reference.id,
        downloadSucceeded: false,
        ocrCompleted: false,
        pdfPath: refreshed?.pdfPath || null,
        parsedMarkdownPath: refreshed?.parsedMarkdownPath || refreshed?.parsedTextPath || null,
        parsedTextPath: refreshed?.parsedTextPath || null,
        errorCode: fetchResult.errorCode || 'download_failed',
        errorMessage: message,
        failureSource: fetchResult.failureSource || fetchResult.source || null,
        blockedHost: fetchResult.blockedHost || null,
        blockedUrl: fetchResult.blockedUrl || null,
        retryable: fetchResult.retryable,
        fetchResult
      })
      if (!shouldParsePdf) {
        return failureResult
      }
      return await applyWebFallbackAfterFailure({
        reference: refreshed || reference,
        projectDataPath: project.dataPath,
        failureResult,
        doi: request.doi,
        title: request.title,
        sourceUrl: request.sourceUrl,
        pdfUrl: request.pdfUrl
      })
    }

    await updateReferenceImportState(reference.id, {
      importStatus: 'writing_result',
      importStage: 'writing_result',
      importProgress: 55,
      importError: ''
    })
    options.onProgress?.(55, 'writing_result')

    const storedPdfPath = await attachPdfToReference({
      referenceId: reference.id,
      pdfPath: fetchResult.filePath,
      projectDataPath: project.dataPath,
      clearParsedAssets: Boolean(reference.pdfPath && options.force && !shouldParsePdf)
    })

    const refreshedReference = ((await db.references.get(reference.id)) || reference) as Reference
    if (!shouldParsePdf) {
      await updateReferenceImportState(reference.id, {
        importStatus: 'completed',
        importStage: 'completed',
        importProgress: 100,
        importError: '',
        importCompletedAt: new Date().toISOString()
      })
      options.onProgress?.(100, 'completed')
      return {
        success: true,
        refId: reference.id,
        downloadSucceeded: true,
        textExtractionCompleted: false,
        ocrCompleted: false,
        pdfPath: storedPdfPath,
        parsedMarkdownPath: refreshedReference.parsedMarkdownPath || refreshedReference.parsedTextPath || null,
        parsedTextPath: refreshedReference.parsedTextPath || null,
        retryable: false,
        fetchResult
      }
    }

    const parsedResult = await parseAttachedPdf(
      { ...refreshedReference, pdfPath: storedPdfPath },
      project.dataPath,
      options.onProgress
    )

    const mergedResult = {
      ...parsedResult,
      fetchResult,
      downloadSucceeded: true,
      pdfPath: storedPdfPath
    }
    if (mergedResult.success) {
      return mergedResult
    }
    return await applyWebFallbackAfterFailure({
      reference: { ...refreshedReference, pdfPath: storedPdfPath },
      projectDataPath: project.dataPath,
      failureResult: mergedResult,
      doi: request.doi,
      title: request.title,
      sourceUrl: request.sourceUrl,
      pdfUrl: request.pdfUrl
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.error('Failed to download reference PDF', error as Error, {
      referenceId: reference.id,
      title: reference.title,
      doi: reference.doi
    })
    await markImportFailed(reference.id, message)
    const refreshed = await db.references.get(reference.id)
    const failureResult = buildFailureResult({
      refId: reference.id,
      downloadSucceeded: Boolean(refreshed?.pdfPath),
      ocrCompleted: Boolean(refreshed?.parsedMarkdownPath || refreshed?.parsedTextPath),
      pdfPath: refreshed?.pdfPath || null,
      parsedMarkdownPath: refreshed?.parsedMarkdownPath || refreshed?.parsedTextPath || null,
      parsedTextPath: refreshed?.parsedTextPath || null,
      errorCode: 'download_pipeline_failed',
      errorMessage: message,
      retryable: true
    })
    if (project?.dataPath && shouldParsePdf) {
      return await applyWebFallbackAfterFailure({
        reference: refreshed || reference,
        projectDataPath: project.dataPath,
        failureResult,
        doi: options.doi,
        title: options.title,
        sourceUrl: options.sourceUrl,
        pdfUrl: options.pdfUrl
      })
    }
    return failureResult
  }
}
