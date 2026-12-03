/**
 * 引用完整性检查（确定性）：正文 \cite 是否都有条目、条目是否都被引用、重复键/重复标题、缺 DOI/必填字段。
 * 输出可以并入 geng-skills 的 findings.json，让投稿前自查报告同时包含引用问题。
 * 文献是否真实存在、DOI 与标题是否对得上，交给 citation-qa 的 citation_verify_bundle 在线核对。
 */
import {
  type BibEntry,
  type CitationOccurrence,
  extractCitations,
  type LatexProjectSource,
  latexToPlainText,
  normalizeTitleForCompare,
  parseBibitems,
  parseBibtex
} from './latexSource'

export type IntegritySeverity = 'high' | 'medium' | 'low' | 'info'

export interface CitationIntegrityIssue {
  type:
    | 'undefined_citation'
    | 'unused_bib_entry'
    | 'duplicate_bib_key'
    | 'duplicate_bib_title'
    | 'missing_doi'
    | 'missing_required_fields'
    | 'missing_source_file'
  severity: IntegritySeverity
  location: string
  explanation: string
  stat: Record<string, unknown>
}

export interface CitationVerifyRecord {
  key: string
  title?: string
  doi?: string
  year?: string
  venue?: string
}

export interface CitationIntegrityReport {
  citedKeyCount: number
  citationCount: number
  bibEntryCount: number
  usesNociteAll: boolean
  undefinedKeys: string[]
  unusedKeys: string[]
  issues: CitationIntegrityIssue[]
  /** 被引用条目的元数据，可直接分批（≤50）交给 citation_verify_bundle */
  verifyRecords: CitationVerifyRecord[]
}

const REQUIRED_FIELDS_BY_TYPE: Record<string, string[]> = {
  article: ['author', 'title', 'journal', 'year'],
  inproceedings: ['author', 'title', 'booktitle', 'year'],
  conference: ['author', 'title', 'booktitle', 'year'],
  book: ['title', 'publisher', 'year'],
  phdthesis: ['author', 'title', 'school', 'year'],
  mastersthesis: ['author', 'title', 'school', 'year'],
  incollection: ['author', 'title', 'booktitle', 'year'],
  techreport: ['author', 'title', 'institution', 'year'],
  misc: ['title']
}

function shortPath(filePath: string): string {
  const normalized = String(filePath || '').replace(/\\/g, '/')
  return normalized.slice(normalized.lastIndexOf('/') + 1) || normalized
}

function locationOf(occurrences: Array<{ file: string; line: number }>, limit = 3): string {
  const parts = occurrences.slice(0, limit).map((item) => `${shortPath(item.file)}:${item.line}`)
  if (occurrences.length > limit) parts.push(`等 ${occurrences.length} 处`)
  return parts.join(', ')
}

export function collectBibEntries(source: LatexProjectSource): BibEntry[] {
  return [
    ...source.bibFiles.flatMap((file) => parseBibtex(file.content, file.path)),
    ...source.files.flatMap((file) => parseBibitems(file))
  ]
}

export function checkCitationIntegrity(input: {
  citations: CitationOccurrence[]
  entries: BibEntry[]
  missingFiles?: string[]
}): CitationIntegrityReport {
  const issues: CitationIntegrityIssue[] = []
  const usesNociteAll = input.citations.some((item) => item.command.startsWith('nocite') && item.key === '*')
  const citations = input.citations.filter((item) => item.key !== '*')

  const occurrencesByKey = new Map<string, CitationOccurrence[]>()
  for (const occurrence of citations) {
    const list = occurrencesByKey.get(occurrence.key) || []
    list.push(occurrence)
    occurrencesByKey.set(occurrence.key, list)
  }

  const entriesByKey = new Map<string, BibEntry[]>()
  for (const entry of input.entries) {
    const list = entriesByKey.get(entry.key) || []
    list.push(entry)
    entriesByKey.set(entry.key, list)
  }

  for (const missing of input.missingFiles || []) {
    issues.push({
      type: 'missing_source_file',
      severity: 'medium',
      location: missing,
      explanation: '工程里引用了这个文件（\\input / \\include / \\bibliography），但没能读到。相关内容未参与检查。',
      stat: { path: missing }
    })
  }

  const undefinedKeys = [...occurrencesByKey.keys()].filter((key) => !entriesByKey.has(key))
  for (const key of undefinedKeys) {
    const occurrences = occurrencesByKey.get(key) || []
    issues.push({
      type: 'undefined_citation',
      severity: 'high',
      location: locationOf(occurrences),
      explanation: `正文引用了 \\cite{${key}}，但参考文献里没有这个条目。编译后会显示为 [?]，需要补条目或改正键名。`,
      stat: { key, occurrences: occurrences.length }
    })
  }

  const unusedKeys = usesNociteAll ? [] : [...entriesByKey.keys()].filter((key) => !occurrencesByKey.has(key))
  for (const key of unusedKeys) {
    const entry = (entriesByKey.get(key) || [])[0]
    // thebibliography 里未引用的条目会直接印出来，比 .bib 里未引用（不会出现）更值得注意
    issues.push({
      type: 'unused_bib_entry',
      severity: entry?.type === 'bibitem' ? 'medium' : 'low',
      location: entry ? `${shortPath(entry.file)}:${entry.line}` : key,
      explanation:
        entry?.type === 'bibitem'
          ? `参考文献表里列了 ${key}，但正文没有引用它。`
          : `参考文献库里有 ${key}，但正文没有引用（BibTeX 不会把它列出来；如果学校要求"参考文献须在正文引用"，确认是否漏引）。`,
      stat: { key, entryType: entry?.type }
    })
  }

  for (const [key, list] of entriesByKey) {
    if (list.length > 1) {
      issues.push({
        type: 'duplicate_bib_key',
        severity: 'medium',
        location: locationOf(list.map((entry) => ({ file: entry.file, line: entry.line }))),
        explanation: `参考文献键 ${key} 定义了 ${list.length} 次，BibTeX 只会用其中一条。`,
        stat: { key, count: list.length }
      })
    }
  }

  const byTitle = new Map<string, BibEntry[]>()
  for (const entry of input.entries) {
    if (entry.type === 'bibitem') continue
    const normalized = normalizeTitleForCompare(entry.fields.title || '')
    if (normalized.length < 12) continue
    const list = byTitle.get(normalized) || []
    list.push(entry)
    byTitle.set(normalized, list)
  }
  for (const list of byTitle.values()) {
    const distinctKeys = [...new Set(list.map((entry) => entry.key))]
    if (distinctKeys.length > 1) {
      issues.push({
        type: 'duplicate_bib_title',
        severity: 'medium',
        location: locationOf(list.map((entry) => ({ file: entry.file, line: entry.line }))),
        explanation: `${distinctKeys.join('、')} 标题相同，可能是同一篇文献录入了多次（或预印本与正式版混用）。`,
        stat: { keys: distinctKeys, title: latexToPlainText(list[0].fields.title || '') }
      })
    }
  }

  const verifyRecords: CitationVerifyRecord[] = []
  for (const key of occurrencesByKey.keys()) {
    const entry = (entriesByKey.get(key) || [])[0]
    if (!entry || entry.type === 'bibitem') continue
    const fields = entry.fields
    const required = REQUIRED_FIELDS_BY_TYPE[entry.type] || ['title', 'year']
    const missing = required.filter((field) => !String(fields[field] || '').trim())
    if (missing.length > 0) {
      issues.push({
        type: 'missing_required_fields',
        severity: 'low',
        location: `${shortPath(entry.file)}:${entry.line}`,
        explanation: `@${entry.type}{${key}} 缺少字段：${missing.join('、')}。`,
        stat: { key, missing }
      })
    }
    const doi = String(fields.doi || '').trim()
    const isArticleLike = ['article', 'inproceedings', 'conference'].includes(entry.type)
    if (!doi && isArticleLike) {
      issues.push({
        type: 'missing_doi',
        severity: 'info',
        location: `${shortPath(entry.file)}:${entry.line}`,
        explanation: `@${entry.type}{${key}} 没有 DOI，无法在线核对该文献是否存在、标题是否一致。`,
        stat: { key }
      })
    }
    verifyRecords.push({
      key,
      title: latexToPlainText(fields.title || '') || undefined,
      doi: doi || undefined,
      year: String(fields.year || '').trim() || undefined,
      venue: latexToPlainText(fields.journal || fields.booktitle || '') || undefined
    })
  }

  return {
    citedKeyCount: occurrencesByKey.size,
    citationCount: citations.length,
    bibEntryCount: input.entries.length,
    usesNociteAll,
    undefinedKeys,
    unusedKeys,
    issues,
    verifyRecords
  }
}

export function checkLatexProjectCitations(source: LatexProjectSource): CitationIntegrityReport {
  return checkCitationIntegrity({
    citations: extractCitations(source.files),
    entries: collectBibEntries(source),
    missingFiles: source.missingFiles
  })
}

const TYPE_LABELS: Record<CitationIntegrityIssue['type'], string> = {
  undefined_citation: '引用：未定义的文献键',
  unused_bib_entry: '引用：未被引用的条目',
  duplicate_bib_key: '引用：重复的文献键',
  duplicate_bib_title: '引用：疑似重复文献',
  missing_doi: '引用：缺 DOI',
  missing_required_fields: '引用：缺必填字段',
  missing_source_file: '引用：文件未找到'
}

export interface GengFinding {
  id: string
  type: string
  severity: IntegritySeverity
  location: string
  explanation: string
  stat: Record<string, unknown>
}

export function toGengFindings(issues: Array<Omit<CitationIntegrityIssue, 'type'> & { type: string }>, prefix: string) {
  return issues.map<GengFinding>((issue, index) => ({
    id: `${prefix}-${String(index + 1).padStart(4, '0')}`,
    type: TYPE_LABELS[issue.type as CitationIntegrityIssue['type']] || issue.type,
    severity: issue.severity,
    location: issue.location,
    explanation: issue.explanation,
    stat: issue.stat
  }))
}

/**
 * 把新的 findings 并入 geng-skills 的 findings.json：先删掉同前缀的旧条目（重复运行不叠加），
 * 再追加并重算 severityCounts（报告页眉的风险统计读它）。
 */
export function mergeGengFindings(
  existing: unknown,
  additions: GengFinding[],
  prefix: string
): Record<string, unknown> & { findings: GengFinding[]; severityCounts: Record<string, number> } {
  const base: Record<string, unknown> =
    existing && typeof existing === 'object' && !Array.isArray(existing) ? { ...(existing as object) } : {}
  const previous = Array.isArray(base.findings) ? (base.findings as GengFinding[]) : []
  const findings = [...previous.filter((item) => !String(item?.id || '').startsWith(`${prefix}-`)), ...additions]
  const severityCounts: Record<string, number> = {}
  for (const finding of findings) {
    const severity = String(finding?.severity || '')
    if (!severity) continue
    severityCounts[severity] = (severityCounts[severity] || 0) + 1
  }
  return { ...base, findings, severityCounts }
}
