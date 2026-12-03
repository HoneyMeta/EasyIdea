import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import type { Reference } from '@renderer/types/easyidea'
import type { NotesTreeNode } from '@renderer/types/note'
import type { ZoteroLocalImportItem } from '@shared/zotero'
import { v4 as uuidv4 } from 'uuid'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'

import {
  attachPdfToReference,
  buildLazyPdfReferenceMetadata,
  parsePdfAndUpdateReference
} from './ReferenceImportService'

const logger = loggerService.withContext('ReferenceCorpusImportService')

export type CorpusImportSourceType = 'zotero_json' | 'markdown_folder' | 'pdf_folder'

export type CorpusImportCandidateStatus = 'ready' | 'duplicate' | 'metadata_pending' | 'failed'

export interface CorpusImportPreviewRequest {
  projectId: string
  projectDataPath: string
  sourceType: CorpusImportSourceType
  sourcePath?: string
  sourcePaths?: string[]
  zoteroItems?: ZoteroLocalImportItem[]
}

export interface CorpusImportCandidate {
  id: string
  sourceType: CorpusImportSourceType
  sourcePath: string
  sourceFileName: string
  title: string
  authors: string[]
  year: string
  venue: string
  doi: string
  abstract: string
  keywords: string[]
  sourceUrl: string
  bibtex: string
  citeKey?: string
  pdfPath?: string
  markdownPath?: string
  hasPdf: boolean
  status: CorpusImportCandidateStatus
  canCommit: boolean
  duplicateOfReferenceId?: string
  duplicateOfCandidateId?: string
  duplicateReason?: string
  warnings: string[]
  errors: string[]
  metadataPending: boolean
}

export interface ReferenceCorpusImportBatch {
  id: string
  projectId: string
  sourceType: CorpusImportSourceType
  sourcePath: string
  createdAt: string
  updatedAt: string
  artifactDir: string
  manifestPath: string
  passportPath: string
  rejectionLogPath: string
  commitResultPath?: string
  summary: CorpusImportBatchSummary
  candidates: CorpusImportCandidate[]
  commitResult?: CorpusImportCommitResult
}

export interface CorpusImportBatchSummary {
  total: number
  importable: number
  ready: number
  duplicates: number
  metadataPending: number
  failed: number
  withPdf: number
  warnings: number
}

export interface CorpusImportCommitRequest {
  projectId: string
  projectDataPath: string
  batchId: string
  selectedCandidateIds?: string[]
  parsePdf?: boolean
  overwriteExisting?: boolean
}

export type CorpusImportCommitAction = 'created' | 'updated' | 'skipped' | 'failed'

export interface CorpusImportCommitRecord {
  candidateId: string
  title: string
  action: CorpusImportCommitAction
  referenceId?: string
  duplicateMatchedBy?: 'doi' | 'title' | 'candidate' | ''
  pdfAttached: boolean
  pdfParsed: boolean
  markdownImported: boolean
  warnings: string[]
  errors: string[]
}

export interface CorpusImportCommitResult {
  batchId: string
  committedAt: string
  selectedCount: number
  created: number
  updated: number
  skipped: number
  failed: number
  pdfAttached: number
  pdfParsed: number
  pdfParseFailed: number
  markdownImported: number
  records: CorpusImportCommitRecord[]
}

type CandidateSeed = Omit<
  CorpusImportCandidate,
  'id' | 'sourceType' | 'sourceFileName' | 'hasPdf' | 'status' | 'canCommit' | 'warnings' | 'errors' | 'metadataPending'
> & {
  sourceType?: CorpusImportSourceType
  warnings?: string[]
  errors?: string[]
}

type ExistingReferenceIndexes = {
  byDoi: Map<string, Reference>
  byTitle: Map<string, Reference>
}

function getPathSeparator(filePath: string): string {
  return filePath.includes('\\') ? '\\' : '/'
}

function joinPath(basePath: string, ...segments: string[]): string {
  const sep = getPathSeparator(basePath)
  const normalizedBase = String(basePath || '').replace(/[\\/]+$/, '')
  const normalizedSegments = segments
    .map((segment) =>
      String(segment || '')
        .replace(/[\\/]+/g, sep)
        .replace(/^[/\\]+|[/\\]+$/g, '')
    )
    .filter(Boolean)
  return normalizedSegments.length ? `${normalizedBase}${sep}${normalizedSegments.join(sep)}` : normalizedBase
}

function getDirName(filePath: string): string {
  const normalized = String(filePath || '')
  const index = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
  return index >= 0 ? normalized.slice(0, index) : ''
}

function getBaseFileName(filePath: string): string {
  return (
    String(filePath || '')
      .split(/[\\/]/)
      .pop() || String(filePath || '')
  )
}

function getExtension(filePath: string): string {
  const fileName = getBaseFileName(filePath)
  const index = fileName.lastIndexOf('.')
  return index >= 0 ? fileName.slice(index).toLowerCase() : ''
}

function stripExtension(filePath: string): string {
  const fileName = getBaseFileName(filePath)
  const index = fileName.lastIndexOf('.')
  return index >= 0 ? fileName.slice(0, index) : fileName
}

function isAbsolutePath(filePath: string): boolean {
  const normalized = String(filePath || '').trim()
  return /^[a-z]:[\\/]/i.test(normalized) || normalized.startsWith('/') || normalized.startsWith('\\')
}

function resolveSiblingPath(baseFilePath: string, maybeRelativePath: string): string {
  const value = String(maybeRelativePath || '')
    .trim()
    .replace(/^<|>$/g, '')
  if (!value) return ''
  if (isAbsolutePath(value)) return value
  const dir = getDirName(baseFilePath)
  const normalizedRelative = value.replace(/^\.[\\/]+/, '')
  return dir ? joinPath(dir, normalizedRelative) : normalizedRelative
}

function normalizeAttachmentPathValue(value: unknown): string {
  const normalized = normalizeSpace(value)
    .replace(/^file:\/\//i, '')
    .replace(/^storage:/i, '')
    .replace(/^attachments?:/i, '')
    .replace(/^<|>$/g, '')
  try {
    return decodeURIComponent(normalized).replace(/^\/([a-z]:[\\/])/i, '$1')
  } catch {
    return normalized.replace(/^\/([a-z]:[\\/])/i, '$1')
  }
}

function normalizeAttachmentObjectPath(value: Record<string, unknown>): string {
  const directPath = getRecordString(value, [
    'path',
    'localPath',
    'filePath',
    'pdfPath',
    'uri',
    'url',
    'href',
    'filename',
    'fileName',
    'title'
  ])
  if (directPath) return directPath

  const nested = value.attachment || value.file || value.link
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    return normalizeAttachmentObjectPath(nested as Record<string, unknown>)
  }

  return ''
}

function resolvePdfAttachmentPath(baseFilePath: string, rawPath: unknown): string {
  const normalized = normalizeAttachmentPathValue(rawPath)
  if (!normalized || !/\.pdf(?:$|[?#])/i.test(normalized)) {
    return ''
  }
  if (/^https?:\/\//i.test(normalized)) {
    return ''
  }

  const withoutFragment = normalized.replace(/[?#].*$/g, '')
  return resolveSiblingPath(baseFilePath, withoutFragment)
}

function firstPdfPathFromUnknownAttachment(value: unknown, baseFilePath: string): string {
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = firstPdfPathFromUnknownAttachment(item, baseFilePath)
      if (hit) return hit
    }
    return ''
  }

  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const direct = resolvePdfAttachmentPath(baseFilePath, normalizeAttachmentObjectPath(record))
    if (direct) return direct

    for (const nestedKey of ['attachments', 'files', 'links', 'children', 'items']) {
      const hit = firstPdfPathFromUnknownAttachment(record[nestedKey], baseFilePath)
      if (hit) return hit
    }
    return ''
  }

  return resolvePdfAttachmentPath(baseFilePath, value)
}

function normalizeSpace(value: unknown): string {
  return String(value ?? '')
    .replaceAll('\u0000', '')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizePlainText(value: unknown): string {
  return String(value ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replaceAll('\u0000', '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function normalizeReferenceCorpusDoi(value: unknown): string {
  return normalizeSpace(value)
    .replace(/^doi\s*:\s*/i, '')
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi\.org\//i, '')
    .replace(/[.,;)\]}]+$/g, '')
    .trim()
    .toLowerCase()
}

export function normalizeReferenceCorpusTitle(value: unknown): string {
  return normalizeSpace(value)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[()[\]{}'"“”‘’`´]/g, '')
    .replace(/[.,:;!?，。；：！？、/\\|_*~\-–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function uniqueStrings(values: unknown[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of values) {
    const normalized = normalizeSpace(value)
    if (!normalized) continue
    const key = normalized.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(normalized)
  }
  return result
}

function normalizeKeywords(value: unknown): string[] {
  if (Array.isArray(value)) return uniqueStrings(value)
  const text = normalizeSpace(value)
  if (!text) return []
  return uniqueStrings(text.split(/[;,，、\n]+/))
}

function parseYearFromUnknown(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'number' && Number.isFinite(value)) {
    const year = Math.trunc(value)
    return year >= 1500 && year <= 2600 ? String(year) : ''
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const parsed = parseYearFromUnknown(item)
      if (parsed) return parsed
    }
    return ''
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    const dateParts = record['date-parts']
    if (Array.isArray(dateParts)) {
      const parsed = parseYearFromUnknown(dateParts)
      if (parsed) return parsed
    }
    for (const key of ['year', 'issued', 'date', 'literal', 'raw']) {
      const parsed = parseYearFromUnknown(record[key])
      if (parsed) return parsed
    }
    return ''
  }
  const match = normalizeSpace(value).match(
    /\b(15\d{2}|16\d{2}|17\d{2}|18\d{2}|19\d{2}|20\d{2}|21\d{2}|22\d{2}|23\d{2}|24\d{2}|25\d{2}|26\d{2})\b/
  )
  return match?.[1] || ''
}

function normalizeAuthorName(value: unknown): string {
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>
    const literal = normalizeSpace(record.literal || record.name)
    if (literal) return literal
    const given = normalizeSpace(record.given || record.firstName || record.first)
    const family = normalizeSpace(record.family || record.lastName || record.last)
    if (given || family) return [given, family].filter(Boolean).join(' ')
  }
  return normalizeSpace(value)
}

function normalizeAuthors(value: unknown): string[] {
  if (Array.isArray(value)) {
    return uniqueStrings(value.map(normalizeAuthorName))
  }

  if (typeof value === 'object' && value !== null) {
    return uniqueStrings([normalizeAuthorName(value)])
  }

  const text = normalizeSpace(value)
  if (!text) return []
  const delimiter = text.includes(';') ? /;/ : /,| and |；|，|、/i
  return uniqueStrings(text.split(delimiter))
}

function getRecordString(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = normalizeSpace(record[key])
    if (value) return value
  }
  return ''
}

function getRecordArray(record: Record<string, unknown>, keys: string[]): string[] {
  for (const key of keys) {
    const normalized = normalizeAuthors(record[key])
    if (normalized.length > 0) return normalized
  }
  return []
}

function extractFirstMarkdownHeading(content: string): string {
  const match = normalizePlainText(content).match(/^#\s+(.+)$/m)
  return normalizeSpace(match?.[1] || '')
}

function parseFrontMatter(content: string): { data: Record<string, unknown>; body: string; error?: string } {
  const normalized = String(content || '').replace(/^\uFEFF/, '')
  if (!normalized.startsWith('---')) {
    return { data: {}, body: normalized }
  }

  const endMatch = normalized.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/)
  if (!endMatch) {
    return {
      data: {},
      body: normalized,
      error: 'YAML frontmatter 未闭合，已按普通 Markdown 继续导入'
    }
  }

  try {
    const data = (parseYaml(endMatch[1]) || {}) as Record<string, unknown>
    const body = normalized.slice(endMatch[0].length)
    return {
      data: data && typeof data === 'object' && !Array.isArray(data) ? data : {},
      body
    }
  } catch (error) {
    return {
      data: {},
      body: normalized.slice(endMatch[0].length),
      error: error instanceof Error ? `YAML frontmatter 解析失败：${error.message}` : 'YAML frontmatter 解析失败'
    }
  }
}

function buildMinimalBibtex(candidate: {
  citeKey?: string
  title: string
  authors: string[]
  year: string
  venue: string
  doi: string
  sourceUrl: string
}): string {
  const citeKey = normalizeSpace(candidate.citeKey)
  if (!citeKey || !candidate.title) return ''
  const fields: string[] = [`  title = {${candidate.title.replace(/[{}]/g, '')}}`]
  if (candidate.authors.length > 0) fields.push(`  author = {${candidate.authors.join(' and ').replace(/[{}]/g, '')}}`)
  if (candidate.year) fields.push(`  year = {${candidate.year}}`)
  if (candidate.venue) fields.push(`  journal = {${candidate.venue.replace(/[{}]/g, '')}}`)
  if (candidate.doi) fields.push(`  doi = {${candidate.doi}}`)
  if (candidate.sourceUrl) fields.push(`  url = {${candidate.sourceUrl.replace(/[{}]/g, '')}}`)
  return `@article{${citeKey},\n${fields.join(',\n')}\n}`
}

function createCandidate(params: CandidateSeed, requestSourceType: CorpusImportSourceType): CorpusImportCandidate {
  const sourcePath = normalizeSpace(params.sourcePath)
  const sourceFileName = getBaseFileName(sourcePath)
  const warnings = [...(params.warnings || [])]
  const errors = [...(params.errors || [])]
  const authors = uniqueStrings(params.authors || [])
  const title = normalizeSpace(params.title) || stripExtension(sourcePath)
  const year = parseYearFromUnknown(params.year)
  const doi = normalizeReferenceCorpusDoi(params.doi)

  if (!title) errors.push('缺少标题，无法导入')
  if (authors.length === 0) warnings.push('缺少作者，导入后标记为元数据待补全')
  if (!year) warnings.push('缺少年份，导入后标记为元数据待补全')

  const metadataPending = authors.length === 0 || !year
  const canCommit = Boolean(title) && errors.length === 0
  const status: CorpusImportCandidateStatus = canCommit ? (metadataPending ? 'metadata_pending' : 'ready') : 'failed'
  const candidateForBibtex = {
    citeKey: params.citeKey,
    title,
    authors,
    year,
    venue: normalizeSpace(params.venue),
    doi,
    sourceUrl: normalizeSpace(params.sourceUrl)
  }

  return {
    id: `candidate_${uuidv4()}`,
    sourceType: params.sourceType || requestSourceType,
    sourcePath,
    sourceFileName,
    title,
    authors,
    year,
    venue: candidateForBibtex.venue,
    doi,
    abstract: normalizePlainText(params.abstract),
    keywords: uniqueStrings(params.keywords || []),
    sourceUrl: candidateForBibtex.sourceUrl,
    bibtex: normalizePlainText(params.bibtex) || buildMinimalBibtex(candidateForBibtex),
    citeKey: params.citeKey,
    pdfPath: normalizeSpace(params.pdfPath) || undefined,
    markdownPath: normalizeSpace(params.markdownPath) || undefined,
    hasPdf: Boolean(normalizeSpace(params.pdfPath)),
    status,
    canCommit,
    warnings: uniqueStrings(warnings),
    errors: uniqueStrings(errors),
    metadataPending
  }
}

function buildExistingReferenceIndexes(refs: Reference[]): ExistingReferenceIndexes {
  const byDoi = new Map<string, Reference>()
  const byTitle = new Map<string, Reference>()
  for (const ref of refs) {
    const doi = normalizeReferenceCorpusDoi(ref.doi)
    const title = normalizeReferenceCorpusTitle(ref.title)
    if (doi && !byDoi.has(doi)) byDoi.set(doi, ref)
    if (title && !byTitle.has(title)) byTitle.set(title, ref)
  }
  return { byDoi, byTitle }
}

function applyDuplicateStatus(candidates: CorpusImportCandidate[], refs: Reference[]): CorpusImportCandidate[] {
  const existing = buildExistingReferenceIndexes(refs)
  const batchDoi = new Map<string, CorpusImportCandidate>()
  const batchTitle = new Map<string, CorpusImportCandidate>()

  return candidates.map((candidate) => {
    if (!candidate.canCommit) return candidate

    const doi = normalizeReferenceCorpusDoi(candidate.doi)
    const title = normalizeReferenceCorpusTitle(candidate.title)
    const existingByDoi = doi ? existing.byDoi.get(doi) : undefined
    const existingByTitle = title ? existing.byTitle.get(title) : undefined
    const previousByDoi = doi ? batchDoi.get(doi) : undefined
    const previousByTitle = title ? batchTitle.get(title) : undefined

    if (doi && !previousByDoi) batchDoi.set(doi, candidate)
    if (title && !previousByTitle) batchTitle.set(title, candidate)

    const next = { ...candidate }
    if (existingByDoi || existingByTitle || previousByDoi || previousByTitle) {
      next.status = 'duplicate'
      next.duplicateOfReferenceId = existingByDoi?.id || existingByTitle?.id
      next.duplicateOfCandidateId = previousByDoi?.id || previousByTitle?.id
      next.duplicateReason = existingByDoi
        ? 'doi_matched_existing_reference'
        : existingByTitle
          ? 'title_matched_existing_reference'
          : previousByDoi
            ? 'doi_matched_candidate_in_batch'
            : 'title_matched_candidate_in_batch'
      next.warnings = uniqueStrings([...next.warnings, '命中重复项，提交时将补全已有文献或跳过重复创建'])
    }
    return next
  })
}

function summarizeCandidates(candidates: CorpusImportCandidate[]): CorpusImportBatchSummary {
  return {
    total: candidates.length,
    importable: candidates.filter((candidate) => candidate.canCommit).length,
    ready: candidates.filter((candidate) => candidate.status === 'ready').length,
    duplicates: candidates.filter((candidate) => candidate.status === 'duplicate').length,
    metadataPending: candidates.filter((candidate) => candidate.status === 'metadata_pending').length,
    failed: candidates.filter((candidate) => candidate.status === 'failed').length,
    withPdf: candidates.filter((candidate) => candidate.hasPdf).length,
    warnings: candidates.reduce((sum, candidate) => sum + candidate.warnings.length, 0)
  }
}

function buildPassportYaml(batch: ReferenceCorpusImportBatch): string {
  return stringifyYaml({
    kind: 'easyidea_reference_corpus_passport',
    version: 1,
    batchId: batch.id,
    projectId: batch.projectId,
    sourceType: batch.sourceType,
    sourcePath: batch.sourcePath,
    createdAt: batch.createdAt,
    summary: batch.summary,
    candidates: batch.candidates.map((candidate) => ({
      id: candidate.id,
      status: candidate.status,
      canCommit: candidate.canCommit,
      title: candidate.title,
      authors: candidate.authors,
      year: candidate.year || null,
      venue: candidate.venue || null,
      doi: candidate.doi || null,
      hasPdf: candidate.hasPdf,
      sourceFileName: candidate.sourceFileName,
      duplicateOfReferenceId: candidate.duplicateOfReferenceId || null,
      duplicateOfCandidateId: candidate.duplicateOfCandidateId || null,
      warnings: candidate.warnings
    }))
  })
}

function buildRejectionLogYaml(batch: ReferenceCorpusImportBatch): string {
  const rejectedOrNeedsReview = batch.candidates.filter(
    (candidate) => !candidate.canCommit || candidate.warnings.length > 0 || candidate.errors.length > 0
  )

  return stringifyYaml({
    kind: 'easyidea_reference_corpus_rejection_log',
    version: 1,
    batchId: batch.id,
    createdAt: batch.createdAt,
    sourcePath: batch.sourcePath,
    items: rejectedOrNeedsReview.map((candidate) => ({
      id: candidate.id,
      title: candidate.title || null,
      sourcePath: candidate.sourcePath,
      status: candidate.status,
      canCommit: candidate.canCommit,
      warnings: candidate.warnings,
      errors: candidate.errors
    }))
  })
}

function getImportBatchesDir(projectDataPath: string): string {
  return joinPath(projectDataPath, 'references', 'import_batches')
}

function getBatchArtifactDir(projectDataPath: string, batchId: string): string {
  return joinPath(getImportBatchesDir(projectDataPath), batchId)
}

function flattenTree(nodes: NotesTreeNode[] | undefined): NotesTreeNode[] {
  const result: NotesTreeNode[] = []
  for (const node of nodes || []) {
    result.push(node)
    if (node.children?.length) {
      result.push(...flattenTree(node.children))
    }
  }
  return result
}

function normalizeZoteroContainerTitle(item: Record<string, unknown>): string {
  const raw =
    item['container-title'] ||
    item['collection-title'] ||
    item['journalAbbreviation'] ||
    item.journal ||
    item.publicationTitle ||
    item.conferenceName ||
    item.booktitle
  if (Array.isArray(raw)) return normalizeSpace(raw[0])
  return normalizeSpace(raw)
}

function normalizeZoteroRecord(item: Record<string, unknown>): Record<string, unknown> {
  const data = item.data
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return item
  }

  return {
    ...item,
    ...(data as Record<string, unknown>)
  }
}

function firstPdfPathFromZoteroItem(item: Record<string, unknown>, sourcePath: string): string {
  const values = [
    item.pdfPath,
    item.pdf,
    item.file,
    item.path,
    item.attachment,
    item.attachments,
    item.files,
    item.links,
    item.enclosures
  ]

  for (const value of values) {
    const hit = firstPdfPathFromUnknownAttachment(value, sourcePath)
    if (hit) return hit
  }

  return ''
}

function isLocalPdfPath(pathValue: string): boolean {
  return Boolean(pathValue) && /\.pdf(?:$|[?#])/i.test(pathValue) && !/^https?:\/\//i.test(pathValue)
}

function firstPdfPathFromZoteroLocalItem(item: ZoteroLocalImportItem): string {
  for (const attachment of item.attachments || []) {
    const value = normalizeSpace(attachment.path || attachment.url)
    if (isLocalPdfPath(value)) {
      return value
    }
  }
  return ''
}

function normalizeZoteroLocalCreatorName(creator: unknown): string {
  if (!creator || typeof creator !== 'object') {
    return normalizeSpace(creator)
  }
  const record = creator as Record<string, unknown>
  const literal = normalizeSpace(record.name || record.literal)
  if (literal) return literal
  return [normalizeSpace(record.firstName || record.given), normalizeSpace(record.lastName || record.family)]
    .filter(Boolean)
    .join(' ')
}

function parseZoteroLocalItem(item: ZoteroLocalImportItem, index: number): CandidateSeed {
  const authors = uniqueStrings(
    (item.creators || [])
      .filter((creator) => !creator.creatorType || creator.creatorType === 'author')
      .map(normalizeZoteroLocalCreatorName)
  )
  const fallbackAuthors = item.author?.length ? uniqueStrings(item.author) : []

  return {
    sourcePath: `zotero:${item.key || item.id || index + 1}`,
    title: normalizeSpace(item.title),
    authors: authors.length ? authors : fallbackAuthors,
    year: parseYearFromUnknown(item.date),
    venue: normalizeSpace(item.publicationTitle || item.journal),
    doi: normalizeSpace(item.DOI),
    abstract: normalizePlainText(item.abstractNote),
    keywords: [],
    sourceUrl: normalizeSpace(item.url),
    bibtex: '',
    citeKey: normalizeSpace(item.key || item.id) || `zotero_${index + 1}`,
    pdfPath: firstPdfPathFromZoteroLocalItem(item)
  }
}

function parseZoteroItem(item: Record<string, unknown>, sourcePath: string, index: number): CandidateSeed {
  const record = normalizeZoteroRecord(item)
  const title = Array.isArray(record.title) ? normalizeSpace(record.title[0]) : normalizeSpace(record.title)
  const authors = getRecordArray(record, ['author', 'authors', 'creators', 'editor'])
  const doi = normalizeReferenceCorpusDoi(getRecordString(record, ['DOI', 'doi']))
  const sourceUrl = getRecordString(record, ['URL', 'url', 'sourceUrl'])
  const keywords = normalizeKeywords(record.keyword || record.keywords || record.tags)
  const citeKey = getRecordString(record, ['id', 'citation-key', 'citekey', 'key'])
  return {
    sourcePath,
    title,
    authors,
    year: parseYearFromUnknown(record.issued || record.year || record.date),
    venue: normalizeZoteroContainerTitle(record),
    doi,
    abstract: getRecordString(record, ['abstract', 'abstractNote', 'summary']),
    keywords,
    sourceUrl,
    bibtex: normalizePlainText(record.bibtex),
    citeKey: citeKey || `zotero_${index + 1}`,
    pdfPath: firstPdfPathFromZoteroItem(record, sourcePath)
  }
}

export function parseZoteroJsonCandidates(content: string, sourcePath: string): CandidateSeed[] {
  const parsed = JSON.parse(content) as unknown
  const items = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).items)
      ? ((parsed as Record<string, unknown>).items as unknown[])
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).references)
        ? ((parsed as Record<string, unknown>).references as unknown[])
        : []

  if (items.length === 0) {
    return [
      {
        sourcePath,
        title: stripExtension(sourcePath),
        authors: [],
        year: '',
        venue: '',
        doi: '',
        abstract: '',
        keywords: [],
        sourceUrl: '',
        bibtex: '',
        errors: ['未识别到 CSL JSON 条目数组']
      }
    ]
  }

  return items.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return {
        sourcePath,
        title: `Zotero 条目 ${index + 1}`,
        authors: [],
        year: '',
        venue: '',
        doi: '',
        abstract: '',
        keywords: [],
        sourceUrl: '',
        bibtex: '',
        errors: ['条目不是对象，无法解析']
      }
    }
    return parseZoteroItem(item as Record<string, unknown>, sourcePath, index)
  })
}

function firstPdfPathFromFrontMatter(record: Record<string, unknown>, markdownPath: string): string {
  const values = [
    record.pdf,
    record.pdfPath,
    record.file,
    record.path,
    record.attachment,
    record.attachments,
    record.files
  ]

  for (const value of values) {
    if (Array.isArray(value)) {
      const hit = value
        .map((item) => (typeof item === 'object' && item ? (item as Record<string, unknown>).path || item : item))
        .map((item) => normalizeSpace(item))
        .find((item) => /\.pdf$/i.test(item))
      if (hit) return resolveSiblingPath(markdownPath, hit)
    }
    const normalized = normalizeSpace(value)
    if (normalized && /\.pdf$/i.test(normalized)) {
      return resolveSiblingPath(markdownPath, normalized)
    }
  }
  return ''
}

export function parseMarkdownReferenceCandidate(content: string, markdownPath: string): CandidateSeed {
  const { data, body, error } = parseFrontMatter(content)
  const title =
    getRecordString(data, ['title', 'citation_title', 'name']) ||
    (Array.isArray(data.aliases) ? normalizeSpace(data.aliases[0]) : '') ||
    extractFirstMarkdownHeading(body) ||
    stripExtension(markdownPath)
  const year = parseYearFromUnknown(data.year || data.date || data.issued || data.publication_year)
  const authors = getRecordArray(data, ['authors', 'author', 'creators'])
  const warnings = error ? [error] : []

  return {
    sourcePath: markdownPath,
    markdownPath,
    pdfPath: firstPdfPathFromFrontMatter(data, markdownPath),
    title,
    authors,
    year,
    venue: getRecordString(data, ['venue', 'journal', 'container-title', 'publication', 'booktitle', 'conference']),
    doi: getRecordString(data, ['doi', 'DOI']),
    abstract: getRecordString(data, ['abstract', 'summary', 'description']),
    keywords: normalizeKeywords(data.keywords || data.tags),
    sourceUrl: getRecordString(data, ['sourceUrl', 'url', 'URL', 'source']),
    bibtex: normalizePlainText(data.bibtex),
    citeKey: getRecordString(data, ['citekey', 'citation-key', 'id']),
    warnings
  }
}

function trimPdfFileNameSeparators(value: string): string {
  return normalizeSpace(value)
    .replace(/^[\s.[\](){}:;,_\-–—]+/g, '')
    .replace(/[\s.[\](){}:;,_\-–—]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizePdfFileNameStem(pdfPath: string): string {
  const rawName = stripExtension(pdfPath)
  try {
    return decodeURIComponent(rawName)
  } catch {
    return rawName
  }
}

function cleanupPdfFileNameTitle(value: string): string {
  return trimPdfFileNameSeparators(value)
    .replace(/^\d{4}\.\d{4,5}(?:v\d+)?\s+/i, '')
    .replace(/^(?:arxiv|doi)\s*[:：]\s*/i, '')
    .replace(/\s+(?:accepted manuscript|author manuscript|full text|fulltext|preprint|camera ready|final|paper)$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function isLikelyPdfFileNameAuthor(value: string): boolean {
  const normalized = trimPdfFileNameSeparators(value)
    .replace(/\bet\s+al\.?$/i, '')
    .trim()
  if (!normalized || normalized.length > 96 || /\d|@|https?:\/\//i.test(normalized)) return false
  const lower = normalized.toLowerCase()
  const titleWords = [
    'a',
    'an',
    'the',
    'survey',
    'review',
    'comprehensive',
    'analysis',
    'learning',
    'deep',
    'neural',
    'network',
    'networks',
    'system',
    'systems',
    'framework',
    'approach',
    'method',
    'model',
    'study',
    'using',
    'based',
    'for',
    'of',
    'on',
    'in',
    'with',
    'via'
  ]
  if (titleWords.some((word) => new RegExp(`\\b${word}\\b`, 'i').test(lower))) return false
  return /^[A-Z][A-Za-z'’.-]{1,40}(?:\s+[A-Z][A-Za-z'’.-]{1,40}){0,2}$/.test(normalized)
}

function parsePdfFileNameAuthors(value: string): string[] {
  const normalized = trimPdfFileNameSeparators(value)
    .replace(/\bet\s+al\.?$/i, '')
    .trim()
  if (!normalized || normalized.length > 140) return []
  const delimiter = /\s+(?:and|&)\s+|[,;，；、]/i
  const parts = normalized
    .split(delimiter)
    .map((item) => trimPdfFileNameSeparators(item))
    .filter(Boolean)

  if (parts.length > 1 && parts.length <= 6 && parts.every(isLikelyPdfFileNameAuthor)) {
    return parts
  }

  if (isLikelyPdfFileNameAuthor(normalized)) {
    return [normalized]
  }

  return []
}

function parsePdfFileNameCandidate(pdfPath: string): CandidateSeed {
  const rawName = normalizePdfFileNameStem(pdfPath)
  const normalizedName = rawName
    .normalize('NFKC')
    .replace(/[_]+/g, ' ')
    .replace(/\s*[–—]\s*/g, ' - ')
    .replace(/\s+-\s+/g, ' - ')
    .replace(/\s+/g, ' ')
    .trim()
  const segments = normalizedName
    .split(/\s+-\s+/)
    .map(cleanupPdfFileNameTitle)
    .filter(Boolean)
  const year = parseYearFromUnknown(normalizedName)
  const yearMatch = year ? normalizedName.match(new RegExp(`\\b${year}\\b`)) : null
  const beforeYear =
    yearMatch?.index !== undefined ? cleanupPdfFileNameTitle(normalizedName.slice(0, yearMatch.index)) : ''
  const afterYear =
    yearMatch?.index !== undefined
      ? cleanupPdfFileNameTitle(normalizedName.slice(yearMatch.index + year.length))
      : cleanupPdfFileNameTitle(normalizedName)
  const yearSegmentIndex = year
    ? segments.findIndex((segment) => segment === year || parseYearFromUnknown(segment) === year)
    : -1
  const authorPrefix =
    yearSegmentIndex > 0 ? segments.slice(0, yearSegmentIndex).join(' ') : beforeYear && afterYear ? beforeYear : ''
  const authors = parsePdfFileNameAuthors(authorPrefix)

  let title = ''
  if (yearSegmentIndex >= 0 && segments.length > 1) {
    const afterYearSegments = segments
      .slice(yearSegmentIndex + 1)
      .filter((segment) => parseYearFromUnknown(segment) !== year)
    const beforeYearSegments = segments
      .slice(0, yearSegmentIndex)
      .filter((segment) => parseYearFromUnknown(segment) !== year)
    if (afterYearSegments.length > 0) {
      title = afterYearSegments.join(' - ')
    } else if (beforeYearSegments.length > 1) {
      title = beforeYearSegments.slice(authors.length > 0 ? 1 : 0).join(' - ')
    } else if (beforeYearSegments.length === 1 && authors.length === 0) {
      title = beforeYearSegments[0]
    }
  }
  if (!title && afterYear && afterYear.length >= 4) {
    title = afterYear
  }
  if (!title && beforeYear && beforeYear.length >= 4 && authors.length === 0) {
    title = beforeYear
  }
  if (!title) {
    title = cleanupPdfFileNameTitle(normalizedName)
  }

  return {
    sourcePath: pdfPath,
    pdfPath,
    title: title || stripExtension(pdfPath),
    authors,
    year,
    venue: '',
    doi: '',
    abstract: '',
    keywords: [],
    sourceUrl: '',
    bibtex: '',
    warnings: authors.length === 0 ? ['PDF 文件名未可靠识别作者，已保留为元数据待补全'] : []
  }
}

export function buildPdfFolderCandidateFromPath(pdfPath: string): CorpusImportCandidate {
  return createCandidate(parsePdfFileNameCandidate(pdfPath), 'pdf_folder')
}

async function parsePdfCandidate(pdfPath: string): Promise<CandidateSeed> {
  const seed = parsePdfFileNameCandidate(pdfPath)
  const metadata = await buildLazyPdfReferenceMetadata(pdfPath).catch(() => null)
  if (!metadata) return seed

  const rawFileTitle = stripExtension(pdfPath)
  const metadataTitle = normalizeSpace(metadata.title)
  const metadataTitleLooksLikeFallback =
    !metadataTitle || normalizeReferenceCorpusTitle(metadataTitle) === normalizeReferenceCorpusTitle(rawFileTitle)
  const authors = metadata.authors?.length ? metadata.authors : seed.authors
  return {
    ...seed,
    title: metadataTitleLooksLikeFallback ? seed.title : metadataTitle,
    authors,
    year: metadata.year || seed.year,
    doi: metadata.doi || seed.doi,
    abstract: metadata.abstract || seed.abstract,
    keywords: metadata.keywords?.length ? metadata.keywords : seed.keywords,
    warnings:
      authors.length > 0
        ? (seed.warnings || []).filter((warning) => !warning.includes('PDF 文件名未可靠识别作者'))
        : seed.warnings
  }
}

async function createPdfCandidateFromPath(
  pdfPath: string,
  requestSourceType: CorpusImportSourceType
): Promise<CorpusImportCandidate> {
  return createCandidate(await parsePdfCandidate(pdfPath), requestSourceType)
}

async function collectFolderCandidates(
  request: CorpusImportPreviewRequest,
  extensions: Set<string>
): Promise<CorpusImportCandidate[]> {
  if (!request.sourcePath) {
    throw new Error('sourcePath is required')
  }

  const tree = (await window.api.file.getDirectoryStructureAll(request.sourcePath)) as NotesTreeNode[]
  const files = flattenTree(tree).filter(
    (node) => node.type === 'file' && extensions.has(getExtension(node.externalPath))
  )
  const candidates: CorpusImportCandidate[] = []

  for (const file of files) {
    const ext = getExtension(file.externalPath)
    try {
      if (ext === '.pdf') {
        candidates.push(await createPdfCandidateFromPath(file.externalPath, request.sourceType))
      } else if (ext === '.md' || ext === '.markdown') {
        const content = await window.api.file.readExternal(file.externalPath, true)
        candidates.push(
          createCandidate(parseMarkdownReferenceCandidate(content, file.externalPath), request.sourceType)
        )
      }
    } catch (error) {
      logger.warn('Failed to parse reference corpus file candidate', {
        filePath: file.externalPath,
        error: error instanceof Error ? error.message : String(error)
      })
      candidates.push(
        createCandidate(
          {
            sourcePath: file.externalPath,
            title: stripExtension(file.externalPath),
            authors: [],
            year: '',
            venue: '',
            doi: '',
            abstract: '',
            keywords: [],
            sourceUrl: '',
            bibtex: '',
            errors: [error instanceof Error ? error.message : '文件解析失败']
          },
          request.sourceType
        )
      )
    }
  }

  return candidates
}

async function collectFileCandidates(request: CorpusImportPreviewRequest): Promise<CorpusImportCandidate[]> {
  const files = uniqueStrings(request.sourcePaths || [request.sourcePath]).filter(Boolean)
  const candidates: CorpusImportCandidate[] = []

  for (const filePath of files) {
    const ext = getExtension(filePath)
    try {
      if (ext === '.json' && request.sourceType === 'zotero_json') {
        const content = await window.api.file.readExternal(filePath, true)
        candidates.push(
          ...parseZoteroJsonCandidates(content, filePath).map((seed) => createCandidate(seed, request.sourceType))
        )
      } else if (ext === '.pdf') {
        candidates.push(await createPdfCandidateFromPath(filePath, request.sourceType))
      } else if ((ext === '.md' || ext === '.markdown') && request.sourceType === 'markdown_folder') {
        const content = await window.api.file.readExternal(filePath, true)
        candidates.push(createCandidate(parseMarkdownReferenceCandidate(content, filePath), request.sourceType))
      } else {
        candidates.push(
          createCandidate(
            {
              sourcePath: filePath,
              title: stripExtension(filePath),
              authors: [],
              year: '',
              venue: '',
              doi: '',
              abstract: '',
              keywords: [],
              sourceUrl: '',
              bibtex: '',
              errors: ['不支持的批量导入文件类型']
            },
            request.sourceType
          )
        )
      }
    } catch (error) {
      logger.warn('Failed to parse reference corpus selected file candidate', {
        filePath,
        error: error instanceof Error ? error.message : String(error)
      })
      candidates.push(
        createCandidate(
          {
            sourcePath: filePath,
            title: stripExtension(filePath),
            authors: [],
            year: '',
            venue: '',
            doi: '',
            abstract: '',
            keywords: [],
            sourceUrl: '',
            bibtex: '',
            errors: [error instanceof Error ? error.message : '文件解析失败']
          },
          request.sourceType
        )
      )
    }
  }

  return candidates
}

function isSingleFileImportRequest(request: CorpusImportPreviewRequest): boolean {
  const ext = getExtension(request.sourcePath || '')
  if (!ext) {
    return false
  }
  if (request.sourceType === 'markdown_folder') {
    return ext === '.md' || ext === '.markdown'
  }
  if (request.sourceType === 'pdf_folder') {
    return ext === '.pdf'
  }
  return ext === '.json'
}

async function collectPreviewCandidates(request: CorpusImportPreviewRequest): Promise<CorpusImportCandidate[]> {
  if (request.sourceType === 'zotero_json' && request.zoteroItems) {
    return request.zoteroItems.map((item, index) =>
      createCandidate(parseZoteroLocalItem(item, index), request.sourceType)
    )
  }

  if (request.sourcePaths?.length || isSingleFileImportRequest(request)) {
    return collectFileCandidates(request)
  }

  if (request.sourceType === 'zotero_json') {
    if (!request.sourcePath) {
      throw new Error('sourcePath is required')
    }

    const content = await window.api.file.readExternal(request.sourcePath, true)
    return parseZoteroJsonCandidates(content, request.sourcePath).map((seed) =>
      createCandidate(seed, request.sourceType)
    )
  }

  if (request.sourceType === 'markdown_folder') {
    return collectFolderCandidates(request, new Set(['.md', '.markdown']))
  }

  return collectFolderCandidates(request, new Set(['.pdf']))
}

async function writeBatchArtifacts(batch: ReferenceCorpusImportBatch): Promise<void> {
  await window.api.file.mkdir(batch.artifactDir)
  await window.api.file.write(batch.manifestPath, JSON.stringify(batch, null, 2))
  await window.api.file.write(batch.passportPath, buildPassportYaml(batch))
  await window.api.file.write(batch.rejectionLogPath, buildRejectionLogYaml(batch))
}

export async function previewReferenceCorpusImport(
  request: CorpusImportPreviewRequest
): Promise<ReferenceCorpusImportBatch> {
  if (!request.projectId) throw new Error('projectId is required')
  if (!request.projectDataPath) throw new Error('projectDataPath is required')
  if (!request.sourcePath && !request.sourcePaths?.length && !request.zoteroItems?.length) {
    throw new Error('sourcePath is required')
  }

  const refs = await db.references.where('projectId').equals(request.projectId).toArray()
  const rawCandidates = await collectPreviewCandidates(request)
  const candidates = applyDuplicateStatus(rawCandidates, refs)
  const now = new Date().toISOString()
  const batchId = `batch_${Date.now()}_${uuidv4().slice(0, 8)}`
  const artifactDir = getBatchArtifactDir(request.projectDataPath, batchId)
  const batch: ReferenceCorpusImportBatch = {
    id: batchId,
    projectId: request.projectId,
    sourceType: request.sourceType,
    sourcePath: request.sourcePath || (request.sourcePaths?.length ? request.sourcePaths.join('; ') : 'zotero:auto'),
    createdAt: now,
    updatedAt: now,
    artifactDir,
    manifestPath: joinPath(artifactDir, 'manifest.json'),
    passportPath: joinPath(artifactDir, 'passport.yaml'),
    rejectionLogPath: joinPath(artifactDir, 'rejection_log.yaml'),
    summary: summarizeCandidates(candidates),
    candidates
  }

  await writeBatchArtifacts(batch)
  logger.info('Reference corpus import preview created', {
    batchId: batch.id,
    sourceType: batch.sourceType,
    total: batch.summary.total,
    importable: batch.summary.importable
  })
  return batch
}

async function readJsonFile<T>(filePath: string): Promise<T> {
  const content = await window.api.file.readExternal(filePath, true)
  return JSON.parse(content) as T
}

async function findLatestBatch(projectDataPath: string): Promise<ReferenceCorpusImportBatch | null> {
  const batchesDir = getImportBatchesDir(projectDataPath)
  const tree = (await window.api.file.getDirectoryStructureAll(batchesDir).catch(() => [])) as NotesTreeNode[]
  const manifestNodes = flattenTree(tree).filter(
    (node) => node.type === 'file' && getBaseFileName(node.externalPath).toLowerCase() === 'manifest.json'
  )
  const batches: ReferenceCorpusImportBatch[] = []
  for (const node of manifestNodes) {
    try {
      batches.push(await readJsonFile<ReferenceCorpusImportBatch>(node.externalPath))
    } catch (error) {
      logger.warn('Failed to read reference corpus import manifest', {
        filePath: node.externalPath,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }
  return (
    batches.sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || '')))[0] || null
  )
}

export async function getReferenceCorpusImportBatch(params: {
  projectDataPath: string
  batchId?: string
}): Promise<ReferenceCorpusImportBatch | null> {
  if (!params.projectDataPath) throw new Error('projectDataPath is required')
  if (!params.batchId) return findLatestBatch(params.projectDataPath)
  const manifestPath = joinPath(getBatchArtifactDir(params.projectDataPath, params.batchId), 'manifest.json')
  return readJsonFile<ReferenceCorpusImportBatch>(manifestPath)
}

function hasReferenceValue(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (Array.isArray(value)) return value.length > 0
  const text = String(value || '').trim()
  if (!text) return false
  if (text === '[]') return false
  return true
}

function buildReferencePatchFromCandidate(
  candidate: CorpusImportCandidate,
  current: Reference,
  overwriteExisting: boolean
): Partial<Reference> {
  const patch: Partial<Reference> = {}
  const setIfAllowed = <K extends keyof Reference>(key: K, value: Reference[K]) => {
    if (!hasReferenceValue(value)) return
    if (!overwriteExisting && hasReferenceValue(current[key])) return
    patch[key] = value
  }

  setIfAllowed('title', candidate.title)
  setIfAllowed('authorsJson', JSON.stringify(candidate.authors))
  setIfAllowed('abstract', candidate.abstract)
  setIfAllowed('year', candidate.year)
  setIfAllowed('venue', candidate.venue)
  setIfAllowed('doi', candidate.doi)
  setIfAllowed('sourceUrl', candidate.sourceUrl)
  setIfAllowed('bibtex', candidate.bibtex)
  if ((overwriteExisting || !hasReferenceValue(current.keywords)) && candidate.keywords.length > 0) {
    patch.keywords = candidate.keywords
  }
  return patch
}

function buildNewReference(candidate: CorpusImportCandidate, projectId: string): Reference {
  return {
    id: uuidv4(),
    projectId,
    title: candidate.title,
    authorsJson: JSON.stringify(candidate.authors),
    abstract: candidate.abstract,
    importance: 5,
    sourceUrl: candidate.sourceUrl,
    bibtex: candidate.bibtex,
    year: candidate.year,
    venue: candidate.venue,
    doi: candidate.doi,
    keywords: candidate.keywords,
    createdAt: new Date().toISOString()
  }
}

function findMatchingReference(
  candidate: CorpusImportCandidate,
  refs: Reference[]
): { ref: Reference; matchedBy: 'doi' | 'title' } | null {
  const doi = normalizeReferenceCorpusDoi(candidate.doi)
  const title = normalizeReferenceCorpusTitle(candidate.title)
  if (doi) {
    const byDoi = refs.find((ref) => normalizeReferenceCorpusDoi(ref.doi) === doi)
    if (byDoi) return { ref: byDoi, matchedBy: 'doi' }
  }
  if (title) {
    const byTitle = refs.find((ref) => normalizeReferenceCorpusTitle(ref.title) === title)
    if (byTitle) return { ref: byTitle, matchedBy: 'title' }
  }
  return null
}

async function importMarkdownToReference(params: {
  referenceId: string
  markdownPath: string
  projectDataPath: string
  overwriteExisting: boolean
}): Promise<{ imported: boolean; markdownPath?: string; warning?: string }> {
  const current = await db.references.get(params.referenceId)
  if (!params.overwriteExisting && (current?.parsedMarkdownPath || current?.parsedTextPath)) {
    return { imported: false, warning: '已有 Markdown 文本产物，未覆盖' }
  }

  const content = await window.api.file.readExternal(params.markdownPath, true)
  const targetDir = joinPath(params.projectDataPath, 'references', 'markdown', params.referenceId)
  const targetPath = joinPath(targetDir, 'document.md')
  const preview = normalizePlainText(content.replace(/^---[\s\S]*?\n---\s*/m, '')).slice(0, 2000)
  await window.api.file.mkdir(targetDir)
  await window.api.file.write(targetPath, content)
  await db.references.update(params.referenceId, {
    parsedText: preview,
    parsedTextPath: targetPath,
    parsedMarkdownPath: targetPath,
    fullTextLength: content.length
  })
  return { imported: true, markdownPath: targetPath }
}

async function attachAndParseCandidatePdf(params: {
  referenceId: string
  candidate: CorpusImportCandidate
  projectDataPath: string
  parsePdf: boolean
  overwriteExisting: boolean
}): Promise<{ attached: boolean; parsed: boolean; warnings: string[]; errors: string[] }> {
  const warnings: string[] = []
  const errors: string[] = []
  if (!params.candidate.pdfPath) {
    return { attached: false, parsed: false, warnings, errors }
  }

  const current = await db.references.get(params.referenceId)
  let storedPdfPath = current?.pdfPath || ''
  let attached = false
  if (params.overwriteExisting || !storedPdfPath) {
    storedPdfPath = await attachPdfToReference({
      referenceId: params.referenceId,
      pdfPath: params.candidate.pdfPath,
      projectDataPath: params.projectDataPath
    })
    attached = true
  } else {
    warnings.push('已有 PDF，未覆盖')
  }

  if (!params.parsePdf || !storedPdfPath) {
    return { attached, parsed: false, warnings, errors }
  }

  const refreshed = await db.references.get(params.referenceId)
  if (!params.overwriteExisting && (refreshed?.parsedMarkdownPath || refreshed?.parsedTextPath)) {
    warnings.push('已有 Markdown 产物，未重复进行 PDF 文档解析')
    return { attached, parsed: false, warnings, errors }
  }

  try {
    await parsePdfAndUpdateReference({
      referenceId: params.referenceId,
      pdfPath: storedPdfPath,
      projectDataPath: params.projectDataPath
    })
    return { attached, parsed: true, warnings, errors }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : 'PDF 文档解析失败')
    logger.warn('Reference corpus import PDF parse failed but metadata was kept', {
      referenceId: params.referenceId,
      pdfPath: storedPdfPath,
      error: error instanceof Error ? error.message : String(error)
    })
    return { attached, parsed: false, warnings, errors }
  }
}

export async function commitReferenceCorpusImport(
  request: CorpusImportCommitRequest
): Promise<CorpusImportCommitResult> {
  const batch = await getReferenceCorpusImportBatch({
    projectDataPath: request.projectDataPath,
    batchId: request.batchId
  })
  if (!batch) throw new Error(`Import batch not found: ${request.batchId}`)
  if (batch.projectId !== request.projectId) throw new Error('Import batch projectId does not match current project')

  const selectedSet = request.selectedCandidateIds?.length ? new Set(request.selectedCandidateIds) : null
  const candidates = batch.candidates.filter(
    (candidate) => candidate.canCommit && (!selectedSet || selectedSet.has(candidate.id))
  )
  const result: CorpusImportCommitResult = {
    batchId: batch.id,
    committedAt: new Date().toISOString(),
    selectedCount: candidates.length,
    created: 0,
    updated: 0,
    skipped: 0,
    failed: 0,
    pdfAttached: 0,
    pdfParsed: 0,
    pdfParseFailed: 0,
    markdownImported: 0,
    records: []
  }

  const refs = await db.references.where('projectId').equals(request.projectId).toArray()

  for (const candidate of candidates) {
    const record: CorpusImportCommitRecord = {
      candidateId: candidate.id,
      title: candidate.title,
      action: 'skipped',
      referenceId: '',
      duplicateMatchedBy: '',
      pdfAttached: false,
      pdfParsed: false,
      markdownImported: false,
      warnings: [...candidate.warnings],
      errors: []
    }

    try {
      const match = findMatchingReference(candidate, refs)
      let reference = match?.ref
      if (reference) {
        const patch = buildReferencePatchFromCandidate(candidate, reference, Boolean(request.overwriteExisting))
        if (Object.keys(patch).length > 0) {
          await db.references.update(reference.id, patch)
          reference = { ...reference, ...patch }
          const refIndex = refs.findIndex((item) => item.id === reference?.id)
          if (refIndex >= 0 && reference) refs[refIndex] = reference
          result.updated += 1
          record.action = 'updated'
        } else {
          result.skipped += 1
          record.action = 'skipped'
          record.warnings.push('已有文献字段已较完整，本次没有可补全字段')
        }
        record.referenceId = reference.id
        record.duplicateMatchedBy = match?.matchedBy || ''
      } else {
        reference = buildNewReference(candidate, request.projectId)
        await db.references.add(reference)
        refs.push(reference)
        result.created += 1
        record.action = 'created'
        record.referenceId = reference.id
      }

      if (candidate.markdownPath) {
        try {
          const markdownResult = await importMarkdownToReference({
            referenceId: reference.id,
            markdownPath: candidate.markdownPath,
            projectDataPath: request.projectDataPath,
            overwriteExisting: Boolean(request.overwriteExisting)
          })
          record.markdownImported = markdownResult.imported
          if (markdownResult.warning) record.warnings.push(markdownResult.warning)
          if (markdownResult.imported) result.markdownImported += 1
        } catch (error) {
          record.errors.push(error instanceof Error ? error.message : 'Markdown 导入失败')
        }
      }

      const pdfResult = await attachAndParseCandidatePdf({
        referenceId: reference.id,
        candidate,
        projectDataPath: request.projectDataPath,
        parsePdf: request.parsePdf === true,
        overwriteExisting: Boolean(request.overwriteExisting)
      })
      record.pdfAttached = pdfResult.attached
      record.pdfParsed = pdfResult.parsed
      record.warnings.push(...pdfResult.warnings)
      record.errors.push(...pdfResult.errors)
      if (pdfResult.attached) result.pdfAttached += 1
      if (pdfResult.parsed) result.pdfParsed += 1
      if (pdfResult.errors.length > 0) result.pdfParseFailed += 1
    } catch (error) {
      result.failed += 1
      record.action = 'failed'
      record.errors.push(error instanceof Error ? error.message : '候选提交失败')
      logger.error('Failed to commit reference corpus import candidate', error as Error, {
        batchId: batch.id,
        candidateId: candidate.id
      })
    }

    record.warnings = uniqueStrings(record.warnings)
    record.errors = uniqueStrings(record.errors)
    result.records.push(record)
  }

  const updatedBatch: ReferenceCorpusImportBatch = {
    ...batch,
    updatedAt: result.committedAt,
    commitResultPath: joinPath(batch.artifactDir, 'commit_result.json'),
    commitResult: result
  }
  await window.api.file.write(updatedBatch.commitResultPath!, JSON.stringify(result, null, 2))
  await window.api.file.write(updatedBatch.manifestPath, JSON.stringify(updatedBatch, null, 2))
  logger.info('Reference corpus import committed', {
    batchId: batch.id,
    created: result.created,
    updated: result.updated,
    skipped: result.skipped,
    failed: result.failed
  })
  return result
}

export async function exportReferenceCorpusRejectionLog(params: {
  projectDataPath: string
  batchId?: string
  outputPath?: string
}): Promise<{ success: boolean; batchId: string; rejectionLogPath: string; exportedPath: string; content: string }> {
  const batch = await getReferenceCorpusImportBatch({
    projectDataPath: params.projectDataPath,
    batchId: params.batchId
  })
  if (!batch) throw new Error('Import batch not found')
  const content = await window.api.file.readExternal(batch.rejectionLogPath, true)
  const exportedPath = normalizeSpace(params.outputPath)
  if (exportedPath) {
    await window.api.file.write(exportedPath, content)
  }
  return {
    success: true,
    batchId: batch.id,
    rejectionLogPath: batch.rejectionLogPath,
    exportedPath: exportedPath || batch.rejectionLogPath,
    content
  }
}
