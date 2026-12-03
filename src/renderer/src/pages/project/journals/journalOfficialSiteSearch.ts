import type { JournalOfficialLink } from './journalDataService'
import { buildSubmissionBingQuery } from './journalSubmissionUtils'

export interface JournalOfficialSiteCandidate {
  title: string
  url: string
  snippet: string
  host: string
  score: number
}

export interface JournalOfficialSiteSearchResult {
  success: boolean
  query: string
  recommendedUrl?: string
  recommendedTitle?: string
  candidates: JournalOfficialSiteCandidate[]
  officialLinks: JournalOfficialLink[]
  officialLinksMarkdown: string
  error?: string
}

function normalizeOfficialSiteText(value: unknown): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
}

function decodeBingRedirectUrl(url: string): string {
  try {
    const parsed = new URL(url)
    const encodedUrl = parsed.searchParams.get('u')
    if (!encodedUrl || !encodedUrl.startsWith('a1')) {
      return url
    }

    const decoded = atob(encodedUrl.slice(2))
    return decoded.startsWith('http') ? decoded : url
  } catch {
    return url
  }
}

function scoreOfficialSiteCandidate(candidate: {
  title: string
  url: string
  snippet: string
  journalName: string
}): number {
  const haystack = `${candidate.title} ${candidate.url} ${candidate.snippet}`.toLowerCase()
  const host = (() => {
    try {
      return new URL(candidate.url).hostname.toLowerCase()
    } catch {
      return ''
    }
  })()

  const journalTokens = candidate.journalName
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .filter((token) => token.length >= 3)

  let score = 0
  journalTokens.forEach((token) => {
    if (haystack.includes(token)) {
      score += 2
    }
    if (host.includes(token)) {
      score += 3
    }
  })

  const positiveKeywords = [
    'official',
    'submit',
    'submission',
    'manuscript',
    'journal',
    'editorial',
    'publisher',
    'author guidelines',
    'guide for authors',
    'instructions for authors'
  ]
  positiveKeywords.forEach((keyword) => {
    if (haystack.includes(keyword)) {
      score += 2
    }
  })

  const negativeHosts = [
    'bing.com',
    'baidu.com',
    'google.com',
    'letpub.com',
    'resurchify.com',
    'scimagojr.com',
    'researchgate.net',
    'wikipedia.org',
    'facebook.com',
    'x.com',
    'twitter.com'
  ]
  if (negativeHosts.some((item) => host.includes(item))) {
    score -= 8
  }

  return score
}

function inferOfficialLinkLabel(candidate: JournalOfficialSiteCandidate, index: number): string {
  const haystack = `${candidate.title} ${candidate.url} ${candidate.snippet}`.toLowerCase()
  if (haystack.includes('author') || haystack.includes('guide for authors') || haystack.includes('instructions')) {
    return '作者指南'
  }
  if (haystack.includes('submit') || haystack.includes('submission') || haystack.includes('manuscript')) {
    return '投稿入口'
  }
  return index === 0 ? '官网' : '官网候选'
}

function buildOfficialLinksMarkdown(journalName: string, links: JournalOfficialLink[]): string {
  if (!links.length) {
    return ''
  }

  const label = normalizeOfficialSiteText(journalName) || '期刊'
  return `- ${label}: ${links.map((link) => `[${link.label}](${link.url})`).join(' / ')}`
}

const OPENALEX_SOURCES_API = 'https://api.openalex.org/sources'

function normalizeJournalTitleKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

interface OpenAlexSource {
  display_name?: string
  homepage_url?: string | null
  issn?: string[] | null
}

/**
 * 用 OpenAlex 的期刊（source）记录确定性地拿官网地址：有 ISSN 时按 ISSN 精确查，否则按刊名搜索并要求名称完全一致。
 * 搜索引擎抓取经常被反爬或排到聚合站，这一步作为首选来源。
 */
export async function lookupJournalHomepageFromOpenAlex(
  journalName: string,
  issn?: string
): Promise<JournalOfficialSiteCandidate | null> {
  const select = 'display_name,homepage_url,issn'
  const fetchJson = async (url: string) => {
    const response = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!response.ok) return null
    return (await response.json()) as unknown
  }
  try {
    let source: OpenAlexSource | null = null
    const issnValue = String(issn || '')
      .trim()
      .toUpperCase()
    if (/^\d{4}-?\d{3}[\dX]$/.test(issnValue)) {
      const normalizedIssn = issnValue.includes('-') ? issnValue : `${issnValue.slice(0, 4)}-${issnValue.slice(4)}`
      source = (await fetchJson(
        `${OPENALEX_SOURCES_API}/issn:${normalizedIssn}?select=${select}`
      )) as OpenAlexSource | null
    }
    if (!source?.homepage_url) {
      const wanted = normalizeJournalTitleKey(journalName)
      const data = (await fetchJson(
        `${OPENALEX_SOURCES_API}?search=${encodeURIComponent(journalName)}&per-page=5&select=${select}`
      )) as { results?: OpenAlexSource[] } | null
      source =
        (data?.results || []).find((item) => normalizeJournalTitleKey(String(item.display_name || '')) === wanted) ||
        null
    }
    const url = String(source?.homepage_url || '').trim()
    if (!url.startsWith('http')) return null
    let host = ''
    try {
      host = new URL(url).hostname
    } catch {
      return null
    }
    return {
      title: `${source?.display_name || journalName}（OpenAlex 期刊记录）`,
      url,
      snippet: 'OpenAlex 收录的期刊官方主页',
      host,
      score: 100
    }
  } catch {
    return null
  }
}

function normalizeSearchError(error: unknown): string {
  return error instanceof Error ? error.message : String(error || '官网搜索失败')
}

export async function searchJournalOfficialSite(input: {
  journalName: string
  issn?: string
  query?: string
  maxResults?: number
}): Promise<JournalOfficialSiteSearchResult> {
  const journalName = normalizeOfficialSiteText(input.journalName)
  const query = normalizeOfficialSiteText(input.query) || buildSubmissionBingQuery(journalName)
  const maxResults = Math.max(1, Math.min(8, Number(input.maxResults) || 5))
  const searchWindowId = `journal-official-site-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

  if (!journalName) {
    return {
      success: false,
      query,
      candidates: [],
      officialLinks: [],
      officialLinksMarkdown: '',
      error: '缺少 journalName，无法搜索期刊官网。'
    }
  }

  const openAlexCandidate = await lookupJournalHomepageFromOpenAlex(journalName, input.issn)

  try {
    const searchUrl = `https://cn.bing.com/search?q=${encodeURIComponent(query)}&ensearch=1`
    const html = await window.api.searchService.openUrlInSearchWindow(searchWindowId, searchUrl)
    const parser = new DOMParser()
    const doc = parser.parseFromString(String(html || ''), 'text/html')

    let candidates = Array.from(doc.querySelectorAll('#b_results li.b_algo'))
      .map((node) => {
        const anchor = node.querySelector('h2 a') as HTMLAnchorElement | null
        if (!anchor?.href) {
          return null
        }

        const decodedUrl = decodeBingRedirectUrl(anchor.href)
        if (!decodedUrl.startsWith('http')) {
          return null
        }

        let host = ''
        try {
          host = new URL(decodedUrl).hostname
        } catch {
          host = ''
        }

        const title = normalizeOfficialSiteText(anchor.textContent) || decodedUrl
        const snippet = normalizeOfficialSiteText(node.querySelector('.b_caption p')?.textContent)
        const score = scoreOfficialSiteCandidate({
          title,
          url: decodedUrl,
          snippet,
          journalName
        })

        return {
          title,
          url: decodedUrl,
          snippet,
          host,
          score
        } satisfies JournalOfficialSiteCandidate
      })
      .filter((candidate): candidate is JournalOfficialSiteCandidate => Boolean(candidate))
      .filter((candidate) => !openAlexCandidate || candidate.url !== openAlexCandidate.url)
    if (openAlexCandidate) candidates.unshift(openAlexCandidate)
    candidates = candidates.sort((left, right) => right.score - left.score).slice(0, maxResults)

    if (!candidates.length) {
      return {
        success: false,
        query,
        candidates: [],
        officialLinks: [],
        officialLinksMarkdown: '',
        error: '联网搜索没有返回可用的官网候选结果。'
      }
    }

    const officialLinks = candidates
      .filter((candidate, index) => index === 0 || candidate.score > 0)
      .slice(0, 3)
      .map((candidate, index) => ({
        label: inferOfficialLinkLabel(candidate, index),
        url: candidate.url
      }))

    return {
      success: true,
      query,
      recommendedUrl: candidates[0]?.url,
      recommendedTitle: candidates[0]?.title,
      candidates,
      officialLinks,
      officialLinksMarkdown: buildOfficialLinksMarkdown(journalName, officialLinks)
    }
  } catch (error) {
    if (openAlexCandidate) {
      const officialLinks = [{ label: '官网', url: openAlexCandidate.url }]
      return {
        success: true,
        query,
        recommendedUrl: openAlexCandidate.url,
        recommendedTitle: openAlexCandidate.title,
        candidates: [openAlexCandidate],
        officialLinks,
        officialLinksMarkdown: buildOfficialLinksMarkdown(journalName, officialLinks)
      }
    }
    return {
      success: false,
      query,
      candidates: [],
      officialLinks: [],
      officialLinksMarkdown: '',
      error: normalizeSearchError(error)
    }
  } finally {
    await window.api.searchService.closeSearchWindow(searchWindowId)
  }
}
