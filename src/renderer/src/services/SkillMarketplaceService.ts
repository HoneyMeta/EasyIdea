import { loggerService } from '@logger'
import { fetchMarketplaceSkillsPage } from '@renderer/services/MarketplaceService'
import type { SkillMarketplaceEntry } from '@renderer/types'

const logger = loggerService.withContext('SkillMarketplaceService')

const SEARCH_LIMIT = 100
const MAX_SEARCH_PAGES = 3
const GITHUB_SEARCH_LIMIT = 40
const SKILLS_LLM_MAX_PAGES = 4

type SkillsMpEntry = Record<string, unknown>

type GitHubRepository = {
  name: string
  full_name: string
  html_url: string
  description?: string | null
  stargazers_count?: number
  language?: string | null
  topics?: string[]
  owner?: {
    login?: string
  }
}

function inferCategory(name: string, description?: string): string {
  const haystack = `${name} ${description || ''}`.toLowerCase()
  if (/(code|coding|dev|developer|api|tool|plugin|编程|代码|开发)/.test(haystack)) {
    return 'coding'
  }
  if (/(paper|writing|write|academic|论文|写作|学术)/.test(haystack)) {
    return 'writing'
  }
  if (/(data|analysis|chart|table|dataset|数据|分析|图表)/.test(haystack)) {
    return 'data'
  }
  if (/(git|release|deploy|workflow|automation|ops|运维|工作流|自动化)/.test(haystack)) {
    return 'automation'
  }
  if (/(research|reference|journal|literature|idea|灵感|研究|文献|期刊)/.test(haystack)) {
    return 'research'
  }
  return 'general'
}

function normalizeText(value?: string | null): string | undefined {
  const normalized = (value || '').replace(/\s+/g, ' ').trim()
  return normalized || undefined
}

function parseCount(value?: string | number | null): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }

  if (typeof value !== 'string') {
    return undefined
  }

  const parsed = Number.parseInt(value.replace(/,/g, '').trim(), 10)
  return Number.isFinite(parsed) ? parsed : undefined
}

function matchesQuery(query: string, values: Array<string | undefined>): boolean {
  const normalizedQuery = query.trim().toLowerCase()
  if (!normalizedQuery) {
    return true
  }

  const haystack = values
    .filter((value): value is string => Boolean(value))
    .join(' ')
    .toLowerCase()

  if (haystack.includes(normalizedQuery)) {
    return true
  }

  const tokens = normalizedQuery.split(/\s+/).filter(Boolean)
  if (tokens.length === 0) {
    return true
  }

  const matchedTokens = tokens.filter((token) => haystack.includes(token))
  return matchedTokens.length >= Math.min(2, tokens.length)
}

function buildTags(params: {
  provider: string
  installable: boolean
  category: string
  name: string
  description?: string
  extraTags?: string[]
}): string[] {
  const tags = new Set<string>([params.provider, params.category])
  tags.add(params.installable ? 'installable' : 'discovery')

  for (const extraTag of params.extraTags || []) {
    if (extraTag.trim()) {
      tags.add(extraTag.trim())
    }
  }

  const text = `${params.name} ${params.description || ''}`.toLowerCase()
  const keywordMap: Array<[RegExp, string]> = [
    [/(coding|code|developer|编程|代码)/, 'coding'],
    [/(prompt|workflow|agent)/, 'workflow'],
    [/(write|paper|academic|论文|写作)/, 'writing'],
    [/(data|analysis|chart|表格|数据)/, 'data'],
    [/(git|release|deploy|提交)/, 'git'],
    [/(translate|i18n|翻译)/, 'translation'],
    [/(research|reference|journal|研究|文献)/, 'research']
  ]

  for (const [pattern, tag] of keywordMap) {
    if (pattern.test(text)) {
      tags.add(tag)
    }
  }

  return Array.from(tags).slice(0, 10)
}

function buildClaudeMarketplaceEntry(
  skill: Awaited<ReturnType<typeof fetchMarketplaceSkillsPage>>['items'][number]
): SkillMarketplaceEntry {
  const owner = skill.metadata?.repoOwner ?? skill.namespace
  const repository = skill.metadata?.repoName
  const sourcePath = owner && repository ? `marketplace:skill:${owner}/${repository}/${skill.name}` : undefined
  const category = inferCategory(skill.name, skill.description ?? undefined)

  return {
    provider: 'claude-plugins.dev',
    scopeInstallable: sourcePath ? ['project', 'global'] : [],
    sourcePath,
    name: skill.name,
    description: skill.description ?? undefined,
    version: skill.version ?? undefined,
    author: skill.author ?? undefined,
    category,
    tags: buildTags({
      provider: 'claude-plugins.dev',
      installable: Boolean(sourcePath),
      category,
      name: skill.name,
      description: skill.description ?? undefined
    }),
    stats: {
      stars: skill.stars,
      installs: skill.installs
    },
    externalUrl: skill.sourceUrl ?? undefined
  }
}

function pickString(entry: SkillsMpEntry, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = entry[key]
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }

  return undefined
}

function pickNumber(entry: SkillsMpEntry, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = entry[key]
    if (typeof value === 'number') {
      return value
    }
  }

  return undefined
}

function mapSkillsMpEntry(entry: SkillsMpEntry): SkillMarketplaceEntry | null {
  const name = pickString(entry, ['name', 'title', 'skillName'])
  if (!name) {
    return null
  }

  const description = pickString(entry, ['description', 'summary'])
  const category = inferCategory(name, description)
  const slug = pickString(entry, ['slug'])
  const externalUrl =
    pickString(entry, ['externalUrl', 'url', 'website']) ??
    (slug ? `https://skillsmp.com/skills/${slug}` : 'https://skillsmp.com')

  return {
    provider: 'SkillsMP',
    scopeInstallable: [],
    name,
    description,
    version: pickString(entry, ['version']),
    author: pickString(entry, ['author', 'authorName', 'publisher']),
    category,
    tags: buildTags({
      provider: 'SkillsMP',
      installable: false,
      category,
      name,
      description
    }),
    stats: {
      downloads: pickNumber(entry, ['downloads', 'installCount', 'installs'])
    },
    externalUrl
  }
}

function mapGitHubRepositoryEntry(repository: GitHubRepository, query: string): SkillMarketplaceEntry | null {
  const name = normalizeText(repository.name)
  if (!name) {
    return null
  }

  const description = normalizeText(repository.description)
  const category = inferCategory(name, description)
  const extraTags = [repository.language || undefined, ...(repository.topics || []).slice(0, 6)]

  if (
    !matchesQuery(query, [
      name,
      repository.full_name,
      description,
      ...(repository.topics || []),
      repository.language || undefined
    ])
  ) {
    return null
  }

  return {
    provider: 'GitHub',
    scopeInstallable: [],
    name,
    description,
    author: normalizeText(repository.owner?.login),
    category,
    tags: buildTags({
      provider: 'GitHub',
      installable: false,
      category,
      name,
      description,
      extraTags: extraTags.filter((tag): tag is string => Boolean(tag))
    }),
    stats: {
      stars: repository.stargazers_count
    },
    externalUrl: repository.html_url
  }
}

function parseSkillsLlmEntries(html: string, query: string): SkillMarketplaceEntry[] {
  if (typeof DOMParser === 'undefined') {
    return []
  }

  const document = new DOMParser().parseFromString(html, 'text/html')
  const entries = new Map<string, SkillMarketplaceEntry>()

  for (const anchor of Array.from(document.querySelectorAll('a[href^="/skill/"]'))) {
    const href = normalizeText(anchor.getAttribute('href'))
    if (!href) {
      continue
    }

    const slug = href.replace(/^\/skill\//, '').replace(/\/$/, '')
    if (!slug || entries.has(slug)) {
      continue
    }

    const header = anchor.closest('[data-slot="card-header"]')
    const card = header?.parentElement
    const content = card?.querySelector('[data-slot="card-content"]')
    const statContainer = content?.children.item(1) ?? undefined
    const statSpans = Array.from(statContainer?.querySelectorAll('span') ?? [])
      .map((element) => normalizeText(element.textContent))
      .filter((value): value is string => Boolean(value))

    const name = normalizeText(anchor.textContent)
    if (!name) {
      continue
    }

    const description = normalizeText(content?.querySelector('[data-slot="card-description"]')?.textContent)
    const author = normalizeText(header?.querySelector('p a')?.textContent)
    const language = statSpans[2]

    if (!matchesQuery(query, [name, description, author, language])) {
      continue
    }

    const category = inferCategory(name, description)
    entries.set(slug, {
      provider: 'SkillsLLM',
      scopeInstallable: [],
      name,
      description,
      author,
      category,
      tags: buildTags({
        provider: 'SkillsLLM',
        installable: false,
        category,
        name,
        description,
        extraTags: language ? [language] : []
      }),
      stats: {
        stars: parseCount(statSpans[0])
      },
      externalUrl: `https://skillsllm.com/skill/${slug}`
    })
  }

  return Array.from(entries.values())
}

async function searchSkillsMp(query: string): Promise<SkillMarketplaceEntry[]> {
  const apiKey = await window.api.config.get('skillsMpApiKey')
  if (!apiKey) {
    return []
  }

  try {
    const response = await fetch(
      `https://skillsmp.com/api/v1/skills/search?q=${encodeURIComponent(query)}&limit=${SEARCH_LIMIT}`,
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'x-api-key': apiKey
        }
      }
    )

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        logger.warn('SkillsMP search skipped due to authentication failure', { status: response.status })
        return []
      }

      throw new Error(`SkillsMP search failed with status ${response.status}`)
    }

    const payload = await response.json()
    const items = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.skills)
        ? payload.skills
        : Array.isArray(payload?.data?.skills)
          ? payload.data.skills
          : Array.isArray(payload?.data)
            ? payload.data
            : []

    return items
      .map((item) => mapSkillsMpEntry((item ?? {}) as SkillsMpEntry))
      .filter((item): item is SkillMarketplaceEntry => item !== null)
  } catch (error) {
    logger.warn('SkillsMP search failed', {
      query,
      error: error instanceof Error ? error.message : String(error)
    })
    return []
  }
}

async function searchClaudeMarketplace(query: string): Promise<SkillMarketplaceEntry[]> {
  const normalizedQuery = query.trim()
  const maxPages = normalizedQuery ? MAX_SEARCH_PAGES : 1
  const entries: SkillMarketplaceEntry[] = []
  let offset = 0

  for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
    const page = await fetchMarketplaceSkillsPage({ query: normalizedQuery, limit: SEARCH_LIMIT, offset })
    entries.push(...page.items.map(buildClaudeMarketplaceEntry))

    if (!page.hasMore || page.items.length === 0) {
      break
    }

    offset += page.limit
  }

  return entries
}

async function searchGitHubQuery(query: string): Promise<SkillMarketplaceEntry[]> {
  try {
    const response = await fetch(
      `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=${GITHUB_SEARCH_LIMIT}`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28'
        }
      }
    )

    if (!response.ok) {
      logger.warn('GitHub repository search failed', { query, status: response.status })
      return []
    }

    const payload = (await response.json()) as { items?: GitHubRepository[] }
    return (payload.items || [])
      .map((repository) => mapGitHubRepositoryEntry(repository, query))
      .filter((entry): entry is SkillMarketplaceEntry => entry !== null)
  } catch (error) {
    logger.warn('GitHub repository search failed', {
      query,
      error: error instanceof Error ? error.message : String(error)
    })
    return []
  }
}

async function searchGitHubRepositories(query: string): Promise<SkillMarketplaceEntry[]> {
  const normalizedQuery = query.trim()
  const queryVariants = normalizedQuery
    ? [
        `${normalizedQuery} "claude code" skill in:name,description,readme`,
        `${normalizedQuery} "SKILL.md" in:readme`,
        `${normalizedQuery} "codex" skill in:name,description,readme`,
        `${normalizedQuery} topic:claude-code skill`,
        `${normalizedQuery} topic:prompt-engineering skill`
      ]
    : [
        '"claude code" skill in:name,description,readme',
        '"SKILL.md" in:readme',
        '"awesome claude skills" in:name,description,readme',
        'topic:claude-code skill',
        'topic:prompt-engineering skill'
      ]

  const settled = await Promise.all(queryVariants.map((variant) => searchGitHubQuery(variant)))
  return dedupeEntries(settled.flat())
}

async function fetchSkillsLlmPage(query: string, page: number): Promise<string> {
  const params = new URLSearchParams()
  if (query.trim()) {
    params.set('search', query.trim())
  }
  if (page > 1) {
    params.set('page', String(page))
  }

  const queryString = params.toString()
  const targetUrl = queryString ? `https://skillsllm.com/?${queryString}` : 'https://skillsllm.com/'
  const response = await fetch(targetUrl)

  if (!response.ok) {
    throw new Error(`SkillsLLM search failed with status ${response.status}`)
  }

  return await response.text()
}

async function searchSkillsLlm(query: string): Promise<SkillMarketplaceEntry[]> {
  const normalizedQuery = query.trim()

  try {
    const settled = await Promise.all(
      Array.from({ length: SKILLS_LLM_MAX_PAGES }, (_, index) => fetchSkillsLlmPage(normalizedQuery, index + 1))
    )

    return dedupeEntries(settled.flatMap((html) => parseSkillsLlmEntries(html, normalizedQuery)))
  } catch (error) {
    logger.warn('SkillsLLM search failed', {
      query,
      error: error instanceof Error ? error.message : String(error)
    })
    return []
  }
}

function buildEntryKey(entry: SkillMarketplaceEntry): string {
  return [entry.provider, entry.sourcePath || '', entry.externalUrl || '', entry.name.toLowerCase()].join('::')
}

function dedupeEntries(entries: SkillMarketplaceEntry[]): SkillMarketplaceEntry[] {
  const map = new Map<string, SkillMarketplaceEntry>()

  for (const entry of entries) {
    map.set(buildEntryKey(entry), entry)
  }

  return Array.from(map.values())
}

export function getCuratedEntries(_query: string): SkillMarketplaceEntry[] {
  return []
}

export const SkillMarketplaceService = {
  async search(query: string): Promise<SkillMarketplaceEntry[]> {
    const normalizedQuery = query.trim()
    const [claudeEntries, githubEntries, skillsLlmEntries, skillsMpEntries] = await Promise.all([
      searchClaudeMarketplace(normalizedQuery),
      searchGitHubRepositories(normalizedQuery),
      searchSkillsLlm(normalizedQuery),
      searchSkillsMp(normalizedQuery)
    ])

    return dedupeEntries([
      ...getCuratedEntries(normalizedQuery),
      ...claudeEntries,
      ...githubEntries,
      ...skillsLlmEntries,
      ...skillsMpEntries
    ])
  }
}
