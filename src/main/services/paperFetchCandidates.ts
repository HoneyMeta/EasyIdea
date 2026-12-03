/**
 * 开放获取 PDF 候选链接的构造与排序（纯函数，便于单测）。
 *
 * 直链下载失败率高的主要原因：出版商（MDPI、PMC 等）拒绝非浏览器 UA，
 * 以及只拿到落地页没拿到 PDF 直链。这里集中处理：
 * - 浏览器请求头（UA / Accept / Referer=文章页）
 * - PMC 改走 Europe PMC 的 PDF 渲染接口
 * - Unpaywall / OpenAlex 返回的所有 OA 位置
 */

export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

/**
 * Unpaywall 要求带联系邮箱（example.com 之类会被拒）。默认用产品公开的联系邮箱，
 * 部署时可用环境变量 UNPAYWALL_EMAIL 覆盖。
 */
export const DEFAULT_PAPER_FETCH_CONTACT_EMAIL = 'dev@honeymeta.com'

export function resolvePaperFetchContactEmail(env: Record<string, string | undefined> = process.env): string {
  const configured = String(env.UNPAYWALL_EMAIL || '').trim()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(configured) ? configured : DEFAULT_PAPER_FETCH_CONTACT_EMAIL
}

function toHttpUrl(value?: string | null): URL | null {
  const trimmed = String(value || '').trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

export function normalizeHttpUrl(value?: string | null): string {
  return toHttpUrl(value)?.toString() || ''
}

/** 从 URL / 文本中提取 PMCID（PMC1234567）。OpenAlex 的 ids.pmcid 可能只有数字。 */
export function extractPmcId(...candidates: Array<string | undefined | null>): string {
  for (const candidate of candidates) {
    const value = String(candidate || '').trim()
    if (!value) continue
    const prefixed = value.match(/\bPMC(\d{4,10})\b/i)
    if (prefixed?.[1]) {
      return `PMC${prefixed[1]}`
    }
    const pmcPath = value.match(/\/pmc\/articles\/(\d{4,10})\b/i)
    if (pmcPath?.[1]) {
      return `PMC${pmcPath[1]}`
    }
  }
  return ''
}

export function buildEuropePmcPdfUrls(pmcId: string): string[] {
  const normalized = extractPmcId(pmcId)
  if (!normalized) return []
  return [
    `https://europepmc.org/backend/ptpmcrender.fcgi?accid=${normalized}&blobtype=pdf`,
    `https://europepmc.org/articles/${normalized}?pdf=render`
  ]
}

function isPmcHost(hostname: string): boolean {
  return /(^|\.)ncbi\.nlm\.nih\.gov$/i.test(hostname) || /(^|\.)europepmc\.org$/i.test(hostname)
}

export function buildUnpaywallUrl(doi: string, email: string): string {
  return `https://api.unpaywall.org/v2/${encodeURIComponent(doi)}?email=${encodeURIComponent(email)}`
}

export function buildOpenAlexWorkUrl(doi: string, email: string): string {
  return `https://api.openalex.org/works/doi:${encodeURIComponent(doi)}?mailto=${encodeURIComponent(email)}`
}

export type OaLookupResult = {
  pdfUrls: string[]
  landingPageUrls: string[]
  pmcId: string
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

function pushUnique(list: string[], value: unknown): void {
  const normalized = normalizeHttpUrl(typeof value === 'string' ? value : '')
  if (normalized && !list.includes(normalized)) {
    list.push(normalized)
  }
}

export function extractUnpaywallCandidates(payload: unknown): OaLookupResult {
  const record = asRecord(payload)
  const result: OaLookupResult = { pdfUrls: [], landingPageUrls: [], pmcId: '' }
  if (!record) return result

  const locations = [
    asRecord(record.best_oa_location),
    ...(Array.isArray(record.oa_locations) ? record.oa_locations : [])
  ]
  for (const entry of locations) {
    const location = asRecord(entry)
    if (!location) continue
    pushUnique(result.pdfUrls, location.url_for_pdf)
    pushUnique(result.landingPageUrls, location.url_for_landing_page)
    result.pmcId ||= extractPmcId(
      String(location.url_for_pdf || ''),
      String(location.url_for_landing_page || ''),
      String(location.pmh_id || '')
    )
  }
  return result
}

export function extractOpenAlexCandidates(payload: unknown): OaLookupResult {
  const record = asRecord(payload)
  const result: OaLookupResult = { pdfUrls: [], landingPageUrls: [], pmcId: '' }
  if (!record) return result

  const locations = [
    asRecord(record.best_oa_location),
    asRecord(record.primary_location),
    ...(Array.isArray(record.locations) ? record.locations : [])
  ]
  for (const entry of locations) {
    const location = asRecord(entry)
    if (!location || location.is_oa === false) continue
    pushUnique(result.pdfUrls, location.pdf_url)
    pushUnique(result.landingPageUrls, location.landing_page_url)
  }
  const openAccess = asRecord(record.open_access)
  if (typeof openAccess?.oa_url === 'string' && /\.pdf($|\?)|\/pdf\b/i.test(openAccess.oa_url)) {
    pushUnique(result.pdfUrls, openAccess.oa_url)
  }
  result.pmcId = extractPmcId(String(asRecord(record.ids)?.pmcid || ''), ...result.pdfUrls, ...result.landingPageUrls)
  return result
}

/**
 * 合并候选：去重，PMC 链接替换为 Europe PMC 渲染接口（NCBI 对脚本请求经常 403），
 * 原链接留作最后的兜底。
 */
export function buildPdfCandidateList(params: { urls: Array<string | undefined | null>; pmcId?: string }): string[] {
  const ordered: string[] = []
  const deferred: string[] = []
  let pmcId = extractPmcId(params.pmcId)

  for (const raw of params.urls) {
    const url = toHttpUrl(raw)
    if (!url) continue
    if (/(^|\.)ncbi\.nlm\.nih\.gov$/i.test(url.hostname)) {
      pmcId ||= extractPmcId(url.toString())
      pushUnique(deferred, url.toString())
      continue
    }
    pushUnique(ordered, url.toString())
  }

  const europePmc = pmcId ? buildEuropePmcPdfUrls(pmcId) : []
  // 有 PMCID 时 Europe PMC 最稳，排在出版商链接之前
  return Array.from(new Set([...europePmc, ...ordered, ...deferred]))
}

/** 文章落地页：直链下载需要它作 Referer；全部失败时也让用户在内置浏览器里打开它手动下载。 */
export function deriveLandingPageUrl(params: {
  sourceUrl?: string | null
  doi?: string | null
  pdfUrl?: string | null
}): string {
  const source = toHttpUrl(params.sourceUrl)
  if (source && !/\.pdf$/i.test(source.pathname)) {
    return source.toString()
  }
  const doi = String(params.doi || '').trim()
  if (doi) {
    return `https://doi.org/${doi}`
  }
  return deriveRefererForPdfUrl(params.pdfUrl || params.sourceUrl || '') || source?.toString() || ''
}

/** 按出版商规则从 PDF 链接推出文章页，作为 Referer。 */
export function deriveRefererForPdfUrl(pdfUrl: string, landingPageUrl?: string | null): string {
  const url = toHttpUrl(pdfUrl)
  if (!url) return normalizeHttpUrl(landingPageUrl)

  if (/(^|\.)mdpi\.com$/i.test(url.hostname) && /\/pdf$/i.test(url.pathname)) {
    return `${url.origin}${url.pathname.replace(/\/pdf$/i, '')}`
  }
  if (/(^|\.)arxiv\.org$/i.test(url.hostname) && url.pathname.startsWith('/pdf/')) {
    return `${url.origin}${url.pathname.replace(/^\/pdf\//, '/abs/').replace(/\.pdf$/i, '')}`
  }
  if (isPmcHost(url.hostname)) {
    const pmcId = extractPmcId(url.toString())
    if (pmcId) return `https://europepmc.org/article/PMC/${pmcId}`
  }
  const landing = toHttpUrl(landingPageUrl)
  if (landing && landing.hostname === url.hostname) {
    return landing.toString()
  }
  return `${url.origin}/`
}

export function buildPdfRequestHeaders(pdfUrl: string, landingPageUrl?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/pdf,application/octet-stream;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8',
    'User-Agent': BROWSER_USER_AGENT
  }
  const referer = deriveRefererForPdfUrl(pdfUrl, landingPageUrl)
  if (referer) {
    headers.Referer = referer
  }
  return headers
}
