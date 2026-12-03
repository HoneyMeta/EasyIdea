export interface PaperFetchRequest {
  refId?: string
  doi?: string
  title?: string
  sourceUrl?: string
  pdfUrl?: string
  projectDataPath?: string
  outputDir?: string
  force?: boolean
  timeoutSeconds?: number
}

export interface PaperFetchResult {
  success: boolean
  source?: string | null
  pdfUrl?: string | null
  filePath?: string | null
  doi?: string | null
  resolvedDoi?: string | null
  arxivId?: string | null
  title?: string | null
  year?: number | null
  authors?: string[]
  retryable?: boolean
  errorCode?: string | null
  errorMessage?: string | null
  failureSource?: string | null
  blockedHost?: string | null
  blockedUrl?: string | null
  /** 文章落地页；自动下载失败时可在内置浏览器中打开它手动下载 */
  landingPageUrl?: string | null
  sourcesTried?: string[]
  meta?: Record<string, unknown>
}

export interface PaperLandingPageOpenRequest {
  url: string
  refId?: string
}

export interface PaperLandingPageOpenResult {
  opened: boolean
  /** 用户在窗口中下载到的 PDF（已校验是 PDF），窗口关闭后返回 */
  downloadedPdfPath: string | null
  errorMessage?: string | null
}

export interface PaperWebFetchRequest extends PaperFetchRequest {
  urls?: string[]
  maxChars?: number
}

export interface PaperWebFetchResult {
  success: boolean
  sourceUrl?: string | null
  finalUrl?: string | null
  markdownPath?: string | null
  markdown?: string | null
  preview?: string | null
  title?: string | null
  fullTextLength?: number
  fullTextLikely?: boolean
  contentKind?: 'html_full_text' | 'html_landing_or_abstract' | 'metadata_only' | 'unknown'
  candidatesTried?: string[]
  retryable?: boolean
  errorCode?: string | null
  errorMessage?: string | null
  meta?: Record<string, unknown>
}

export interface PaperPdfTextExtractRequest {
  pdfPath: string
}

export interface PaperPdfTextExtractResult {
  success: boolean
  pageTexts?: string[]
  plainText?: string
  pageCount?: number
  textLength?: number
  retryable?: boolean
  errorCode?: string | null
  errorMessage?: string | null
  meta?: Record<string, unknown>
}
