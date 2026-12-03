/**
 * Academic Search Service
 * 使用多个学术 API 搜索论文，按优先级尝试：
 * 1. OpenAlex - 完全免费，限流宽松（10次/秒），覆盖2亿+论文
 * 2. Semantic Scholar - 免费但限流严格
 * 3. arXiv - 预印本，作为最后的 fallback
 */
import { loggerService } from '@logger'
import axios from 'axios'

const logger = loggerService.withContext('AcademicSearchService')

const OPENALEX_API = 'https://api.openalex.org'
const SEMANTIC_SCHOLAR_API = 'https://api.semanticscholar.org/graph/v1'
const ARXIV_API = 'https://export.arxiv.org/api/query'

// 简单的内存缓存（5分钟过期）
const searchCache = new Map<string, { data: AcademicPaper[]; timestamp: number }>()
const CACHE_TTL = 5 * 60 * 1000 // 5分钟

// 速率限制：最少间隔1秒
let lastRequestTime = 0
const MIN_REQUEST_INTERVAL = 1000 // 1秒

// Semantic Scholar 被限流后的冷却时间（60秒内不再尝试）
let semanticScholarCooldownUntil = 0
const RATE_LIMIT_COOLDOWN = 60 * 1000 // 60秒

export interface AcademicPaper {
  paperId: string
  title: string
  authors: string[]
  year: number | null
  abstract: string | null
  venue: string | null
  citationCount: number | null
  url: string
  pdfUrl?: string | null
  externalIds?: {
    DOI?: string
    ArXiv?: string
  }
}

export interface AcademicSearchOptions {
  query: string
  /** 起始年份，默认当前年份-2 */
  yearFrom?: number
  /** 结束年份，默认当前年份 */
  yearTo?: number
  /** 返回数量，默认5 */
  limit?: number
  /** 按引用量排序 */
  sortByCitations?: boolean
}

const ACADEMIC_QUERY_TERM_MAP: Array<{ pattern: RegExp; replacements: string[] }> = [
  { pattern: /水声|水下声学|声呐/g, replacements: ['underwater acoustic', 'sonar'] },
  { pattern: /目标识别/g, replacements: ['target recognition', 'target classification'] },
  { pattern: /目标分类/g, replacements: ['target classification'] },
  { pattern: /故障诊断/g, replacements: ['fault diagnosis', 'fault detection'] },
  { pattern: /轴承/g, replacements: ['bearing', 'rolling bearing'] },
  { pattern: /图像识别/g, replacements: ['image recognition', 'image classification'] },
  { pattern: /图像分类/g, replacements: ['image classification'] },
  { pattern: /目标检测/g, replacements: ['object detection'] },
  { pattern: /图像分割/g, replacements: ['image segmentation'] },
  { pattern: /医学影像/g, replacements: ['medical imaging'] },
  { pattern: /多模态/g, replacements: ['multimodal'] },
  { pattern: /小样本/g, replacements: ['few-shot'] },
  { pattern: /弱监督/g, replacements: ['weakly supervised'] },
  { pattern: /自监督/g, replacements: ['self-supervised'] },
  { pattern: /时序/g, replacements: ['time series', 'sequential'] }
]

const stripAcademicQueryNoise = (query: string) =>
  query
    .replace(/[：:]/g, ' ')
    .replace(/[，,。；;、/\\()[\]{}"'“”‘’]/g, ' ')
    .replace(/\b(?:project|paper|idea map)\b/gi, ' ')
    .replace(
      /(?:新建|创建|继续|重做|重新做|开始|先做|做一个|项目|论文|课题|导图|主线|研究|方案|基于|关于|面向|针对|我想|请帮我|帮我)/g,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim()

const escapeAcademicRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const extractAcademicQueryVariants = (query: string): string[] => {
  const raw = query.trim()
  const cleaned = stripAcademicQueryNoise(raw)
  const englishTerms = new Set<string>()
  const variants: string[] = []
  const pushVariant = (value?: string) => {
    const nextValue = value?.trim().replace(/\s+/g, ' ')
    if (!nextValue || variants.includes(nextValue)) return
    variants.push(nextValue)
  }

  for (const token of cleaned.match(/[A-Za-z][A-Za-z0-9+._-]*/g) || []) {
    englishTerms.add(token)
  }

  for (const item of ACADEMIC_QUERY_TERM_MAP) {
    if (item.pattern.test(cleaned)) {
      item.replacements.forEach((replacement) => englishTerms.add(replacement))
    }
    item.pattern.lastIndex = 0
  }

  pushVariant(raw)
  pushVariant(cleaned)

  if (englishTerms.size > 0) {
    const englishQuery = Array.from(englishTerms).join(' ')
    pushVariant(englishQuery)

    if (englishTerms.has('underwater acoustic') && englishTerms.has('target recognition')) {
      pushVariant(`${englishQuery} underwater acoustic target classification`)
    }
    if (englishTerms.has('bearing') && englishTerms.has('fault diagnosis')) {
      pushVariant(`${englishQuery} rolling bearing fault diagnosis`)
    }
  }

  return variants.slice(0, 5)
}

const normalizeAcademicText = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const buildAcademicRelevanceTokens = (variants: string[]) => {
  const tokens = new Set<string>()
  for (const variant of variants) {
    const normalized = normalizeAcademicText(variant)
    if (!normalized) continue
    tokens.add(normalized)
    for (const token of normalized.split(' ')) {
      if (token.length >= 3) {
        tokens.add(token)
      }
    }
  }
  return Array.from(tokens)
}

const scoreAcademicPaperRelevance = (paper: AcademicPaper, tokens: string[]) => {
  if (tokens.length === 0) return 0
  const haystack = normalizeAcademicText(`${paper.title || ''} ${paper.abstract || ''}`)
  let score = 0
  for (const token of tokens) {
    if (!token) continue
    if (token.includes(' ')) {
      if (haystack.includes(token)) score += 4
      continue
    }
    if (new RegExp(`\\b${escapeAcademicRegExp(token)}\\b`, 'i').test(haystack)) {
      score += token.length >= 5 ? 2 : 1
    }
  }
  return score
}

const mergeAcademicPapers = (collections: AcademicPaper[][], tokens: string[], limit: number) => {
  const merged = new Map<string, AcademicPaper>()
  for (const papers of collections) {
    for (const paper of papers) {
      const key = paper.externalIds?.DOI || paper.paperId || normalizeAcademicText(paper.title || '') || paper.url
      if (!key) continue
      const existing = merged.get(key)
      if (!existing || (paper.citationCount || 0) > (existing.citationCount || 0)) {
        merged.set(key, {
          ...paper,
          pdfUrl: paper.pdfUrl || existing?.pdfUrl || null,
          externalIds: {
            ...existing?.externalIds,
            ...paper.externalIds
          }
        })
      } else if (!existing.pdfUrl && paper.pdfUrl) {
        merged.set(key, { ...existing, pdfUrl: paper.pdfUrl })
      }
    }
  }

  return Array.from(merged.values())
    .sort((left, right) => {
      const relevanceDelta = scoreAcademicPaperRelevance(right, tokens) - scoreAcademicPaperRelevance(left, tokens)
      if (relevanceDelta !== 0) return relevanceDelta
      return (right.citationCount || 0) - (left.citationCount || 0)
    })
    .slice(0, limit)
}

export class AcademicSearchService {
  /**
   * 搜索学术论文（优先级：OpenAlex -> Semantic Scholar -> arXiv）
   */
  static async search(options: AcademicSearchOptions): Promise<AcademicPaper[]> {
    const currentYear = new Date().getFullYear()
    const { query, yearFrom = currentYear - 2, yearTo = currentYear, limit = 5, sortByCitations = true } = options
    const queryVariants = extractAcademicQueryVariants(query)
    const relevanceTokens = buildAcademicRelevanceTokens(queryVariants)

    // 生成缓存key
    const cacheKey = `${queryVariants.join('||')}|${yearFrom}|${yearTo}|${limit}`

    // 检查缓存
    const cached = searchCache.get(cacheKey)
    if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
      logger.debug('Returning cached academic papers', { query, count: cached.data.length })
      return cached.data
    }

    // 速率限制：确保请求间隔
    const now = Date.now()
    const timeSinceLastRequest = now - lastRequestTime
    if (timeSinceLastRequest < MIN_REQUEST_INTERVAL) {
      const waitTime = MIN_REQUEST_INTERVAL - timeSinceLastRequest
      logger.debug(`Rate limiting: waiting ${waitTime}ms`)
      await new Promise((resolve) => setTimeout(resolve, waitTime))
    }
    lastRequestTime = Date.now()

    const searchLimit = Math.min(Math.max(limit, 6), 12)
    const providerCollections: AcademicPaper[][] = []

    for (const variant of queryVariants.slice(0, 3)) {
      const openAlexPapers = await this.searchOpenAlex(variant, yearFrom, yearTo, searchLimit)
      if (openAlexPapers.length > 0) {
        providerCollections.push(openAlexPapers)
      }
    }

    let papers = mergeAcademicPapers(providerCollections, relevanceTokens, limit)
    const semanticQuery = queryVariants.find((variant) => /[A-Za-z]/.test(variant)) || queryVariants[0] || query
    const topRelevance = papers[0] ? scoreAcademicPaperRelevance(papers[0], relevanceTokens) : 0
    const needsSemanticScholar = papers.length < Math.min(limit, 3) || topRelevance < 2

    if (needsSemanticScholar && Date.now() >= semanticScholarCooldownUntil) {
      logger.info('OpenAlex results are weak, trying Semantic Scholar', {
        query: semanticQuery,
        currentCount: papers.length,
        topRelevance
      })
      const semanticPapers = await this.searchSemanticScholar(
        semanticQuery,
        yearFrom,
        yearTo,
        searchLimit,
        sortByCitations
      )
      if (semanticPapers.length > 0) {
        providerCollections.push(semanticPapers)
        papers = mergeAcademicPapers(providerCollections, relevanceTokens, limit)
      }
    }

    if (papers.length === 0 && yearFrom > currentYear - 5 && Date.now() >= semanticScholarCooldownUntil) {
      const broaderYearFrom = currentYear - 5
      logger.info('No papers found in recent window, broadening search window', {
        query: semanticQuery,
        broaderYearFrom,
        yearTo
      })
      const broaderPapers = await this.searchSemanticScholar(
        semanticQuery,
        broaderYearFrom,
        yearTo,
        searchLimit,
        sortByCitations
      )
      if (broaderPapers.length > 0) {
        providerCollections.push(broaderPapers)
        papers = mergeAcademicPapers(providerCollections, relevanceTokens, limit)
      }
    }

    // 最后尝试 arXiv
    if (papers.length === 0) {
      logger.info('No results from OpenAlex/Semantic Scholar, falling back to arXiv', { query: semanticQuery })
      const arxivPapers = await this.searchArxiv(semanticQuery, searchLimit)
      if (arxivPapers.length > 0) {
        providerCollections.push(arxivPapers)
        papers = mergeAcademicPapers(providerCollections, relevanceTokens, limit)
      }
    }

    // 按引用量排序（relevance 已在 mergeAcademicPapers 中作为第一排序条件）
    if (sortByCitations && papers.length > 0) {
      papers.sort((a, b) => {
        const relevanceDelta =
          scoreAcademicPaperRelevance(b, relevanceTokens) - scoreAcademicPaperRelevance(a, relevanceTokens)
        if (relevanceDelta !== 0) return relevanceDelta
        return (b.citationCount || 0) - (a.citationCount || 0)
      })
    }

    // 缓存结果
    if (papers.length > 0) {
      searchCache.set(cacheKey, { data: papers, timestamp: Date.now() })
    }

    logger.debug(`Found ${papers.length} papers total`, { queryVariants })
    return papers
  }

  /**
   * 从 OpenAlex 搜索（推荐，限流宽松）
   * 文档: https://docs.openalex.org/
   */
  private static async searchOpenAlex(
    query: string,
    yearFrom: number,
    yearTo: number,
    limit: number
  ): Promise<AcademicPaper[]> {
    try {
      logger.debug('Searching OpenAlex', { query, yearFrom, yearTo, limit })

      const response = await axios.get(`${OPENALEX_API}/works`, {
        params: {
          search: query,
          filter: `publication_year:${yearFrom}-${yearTo}`,
          per_page: Math.min(limit, 25),
          sort: 'cited_by_count:desc',
          mailto: 'easyidea@example.com' // 礼貌池，提高限流额度
        },
        timeout: 15000
      })

      const papers: AcademicPaper[] = (response.data?.results || []).map((work: any) => {
        // 提取 DOI
        const doi = work.doi ? work.doi.replace('https://doi.org/', '') : undefined
        // 提取 arXiv ID
        const arxivId = work.ids?.openalex?.includes('arxiv') ? work.ids.openalex : undefined

        return {
          paperId: work.id || `openalex:${work.ids?.openalex}`,
          title: work.title || 'Untitled',
          authors: (work.authorships || []).map((a: any) => a.author?.display_name).filter(Boolean),
          year: work.publication_year,
          abstract: work.abstract_inverted_index ? this.reconstructAbstract(work.abstract_inverted_index) : null,
          venue: work.primary_location?.source?.display_name || work.host_venue?.display_name || null,
          citationCount: work.cited_by_count || 0,
          url: work.doi || work.id || `https://openalex.org/works/${work.ids?.openalex}`,
          pdfUrl:
            work.primary_location?.pdf_url ||
            work.best_oa_location?.pdf_url ||
            work.open_access?.oa_url ||
            work.locations?.find((location: any) => location?.pdf_url)?.pdf_url ||
            null,
          externalIds: {
            DOI: doi,
            ArXiv: arxivId
          }
        }
      })

      logger.debug(`OpenAlex found ${papers.length} papers`)
      return papers
    } catch (error) {
      logger.error('OpenAlex search failed', error as Error)
      return []
    }
  }

  /**
   * 从 OpenAlex 的倒排索引重建摘要
   */
  private static reconstructAbstract(invertedIndex: Record<string, number[]>): string {
    if (!invertedIndex) return ''
    const words: [string, number][] = []
    for (const [word, positions] of Object.entries(invertedIndex)) {
      for (const pos of positions) {
        words.push([word, pos])
      }
    }
    words.sort((a, b) => a[1] - b[1])
    return words.map((w) => w[0]).join(' ')
  }

  /**
   * 从 Semantic Scholar 搜索
   */
  private static async searchSemanticScholar(
    query: string,
    yearFrom: number,
    yearTo: number,
    limit: number,
    _sortByCitations: boolean
  ): Promise<AcademicPaper[]> {
    try {
      logger.debug('Searching Semantic Scholar', { query, yearFrom, yearTo, limit })

      const response = await axios.get(`${SEMANTIC_SCHOLAR_API}/paper/search`, {
        params: {
          query,
          year: `${yearFrom}-${yearTo}`,
          limit: Math.min(limit, 20),
          fields: 'paperId,title,authors,year,abstract,venue,citationCount,externalIds,url,openAccessPdf'
        },
        timeout: 15000
      })

      const papers: AcademicPaper[] = (response.data?.data || []).map((paper: any) => ({
        paperId: paper.paperId,
        title: paper.title || 'Untitled',
        authors: (paper.authors || []).map((a: any) => a.name),
        year: paper.year,
        abstract: paper.abstract,
        venue: paper.venue,
        citationCount: paper.citationCount,
        url: paper.url || `https://www.semanticscholar.org/paper/${paper.paperId}`,
        pdfUrl: paper.openAccessPdf?.url || null,
        externalIds: paper.externalIds
      }))

      logger.debug(`Semantic Scholar found ${papers.length} papers`)
      return papers
    } catch (error: any) {
      // 检查是否为 429 限流错误
      if (error?.response?.status === 429) {
        logger.warn('Semantic Scholar rate limited (429), entering cooldown')
        semanticScholarCooldownUntil = Date.now() + RATE_LIMIT_COOLDOWN
      } else {
        logger.error('Semantic Scholar search failed', error as Error)
      }
      return []
    }
  }

  /**
   * 从 arXiv 搜索（作为 fallback）
   */
  private static async searchArxiv(query: string, limit: number): Promise<AcademicPaper[]> {
    try {
      logger.debug('Searching arXiv', { query, limit })

      // arXiv API 使用 Atom 格式
      // 使用 OR 连接使搜索更宽松，提高召回率
      const searchQuery = query
        .split(' ')
        .filter((w) => w.length > 2)
        .join('+OR+')
      const response = await axios.get(ARXIV_API, {
        params: {
          search_query: `all:${searchQuery}`,
          start: 0,
          max_results: Math.min(limit, 20),
          sortBy: 'relevance',
          sortOrder: 'descending'
        },
        timeout: 15000
      })

      // 解析 Atom XML 响应
      const papers = this.parseArxivResponse(response.data)
      logger.debug(`arXiv found ${papers.length} papers`)
      return papers
    } catch (error) {
      logger.error('arXiv search failed', error as Error)
      return []
    }
  }

  /**
   * 解析 arXiv Atom XML 响应
   */
  private static parseArxivResponse(xml: string): AcademicPaper[] {
    const papers: AcademicPaper[] = []

    // 简单的 XML 解析（不依赖额外库）
    const entryRegex = /<entry>([\s\S]*?)<\/entry>/g
    let match

    while ((match = entryRegex.exec(xml)) !== null) {
      const entry = match[1]

      const getId = (tag: string) => {
        const m = entry.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))
        return m ? m[1].trim() : ''
      }

      const getAttr = (tag: string) => {
        const m = entry.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`))
        return m ? m[1].trim() : ''
      }

      // 提取作者列表
      const authorRegex = /<author>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/g
      const authors: string[] = []
      let authorMatch
      while ((authorMatch = authorRegex.exec(entry)) !== null) {
        authors.push(authorMatch[1].trim())
      }

      // 提取 arXiv ID
      const idUrl = getId('id')
      const arxivId = idUrl.replace('http://arxiv.org/abs/', '').replace('https://arxiv.org/abs/', '')

      // 提取年份
      const published = getAttr('published')
      const year = published ? parseInt(published.substring(0, 4), 10) : null

      papers.push({
        paperId: `arxiv:${arxivId}`,
        title: getAttr('title').replace(/\s+/g, ' '),
        authors,
        year,
        abstract: getAttr('summary').replace(/\s+/g, ' '),
        venue: 'arXiv',
        citationCount: null, // arXiv 不提供引用量
        url: `https://arxiv.org/abs/${arxivId}`,
        pdfUrl: `https://arxiv.org/pdf/${arxivId}.pdf`,
        externalIds: { ArXiv: arxivId }
      })
    }

    return papers
  }

  /**
   * 将论文列表格式化为可供 AI 参考的文本
   */
  static formatPapersForPrompt(papers: AcademicPaper[]): string {
    if (papers.length === 0) return ''

    return papers
      .map((p, i) => {
        const authors = p.authors.slice(0, 3).join(', ') + (p.authors.length > 3 ? ' et al.' : '')
        const venue = p.venue ? ` ${p.venue},` : ''
        const year = p.year ? ` ${p.year}` : ''
        const citations = p.citationCount ? ` (被引${p.citationCount}次)` : ''
        const abstract = p.abstract ? `\n   摘要: ${p.abstract.substring(0, 200)}...` : ''
        return `${i + 1}. ${authors}.${venue}${year}.${citations}\n   "${p.title}"${abstract}`
      })
      .join('\n\n')
  }
}

export default AcademicSearchService
