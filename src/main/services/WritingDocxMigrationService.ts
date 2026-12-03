import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { loggerService } from '@logger'
import type { EIPaperAnnotation, EIPaperAnnotationKind } from '@shared/eipaper'
import type {
  WritingDocxMigrationRequest,
  WritingDocxMigrationResult,
  WritingDocxReportImportRequest,
  WritingDocxReportImportResult,
  WritingDocxReviewTarget
} from '@shared/writingDocx'
import AdmZip from 'adm-zip'
import {
  CommentRangeEnd,
  CommentRangeStart,
  CommentReference,
  DeletedTextRun,
  Document,
  HeadingLevel,
  type ICommentOptions,
  ImageRun,
  InsertedTextRun,
  Packer,
  Paragraph,
  type ParagraphChild,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType
} from 'docx'
import { v4 as uuid } from 'uuid'

import { eipaperImportService } from './EIPaperImportService'

const logger = loggerService.withContext('WritingDocxMigrationService')

type SupportedImageType = 'bmp' | 'gif' | 'jpg' | 'png'
type MigrationWarning = {
  detail: string
  kind: string
}
type ParsedEIPaperDocument = {
  annotations: EIPaperAnnotation[]
  bodyText: string
  markdown: string
  meta?: {
    title?: string
  }
}
type ProjectedBlock =
  | {
      kind: 'paragraph' | 'heading'
      level?: number
      markdown: string
      text: string
      textEnd: number
      textStart: number
    }
  | {
      kind: 'table'
      rows: string[][]
      textEnd: number
      textStart: number
    }
  | {
      altText: string
      kind: 'image'
      source: string
      textEnd: number
      textStart: number
    }

const IMAGE_BLOCK_PATTERN = /^!\[([^\]]*)\]\((<[^>\n]+>|[^)\n]+)\)\s*$/
const TABLE_SEPARATOR_PATTERN = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/

type DocxTextRange = {
  end: number
  start: number
}

type DocxNormalizedSearchIndex = {
  offsets: number[]
  sourceText: string
  text: string
}

type DocxSearchNormalizeOptions = {
  ignoreCitations?: boolean
}

type DocxReportFallbackTarget = {
  matchedBy: 'direct' | 'probe'
  range: DocxTextRange
  reportExcerpt: string
  score: number | null
}

const REPORT_EXCERPT_MAX_LENGTH = 1200
const AI_RATE_REPORT_ANCHOR_MAX_LENGTH = 120
const AI_RATE_REPORT_ANCHOR_MIN_LENGTH = 24
const DOCX_REWRITE_SCOPE_VERSION = 'sentence-line-v3'
const DOCX_SENTENCE_PUNCTUATION = new Set(['.', '!', '?', '。', '！', '？'])
const DOCX_REPORT_PAGE_MARKER_PATTERN = /CNKI学位论文检测系统\s*\n\s*-\s*\d+\s*-/g
const DOCX_REPORT_SCORE_PATTERN =
  /((?:AI\s*(?:检测|生成|疑似)?\s*率)|(?:AI(?:GC|CG)\s*(?:(?:检测|生成|疑似)?\s*率|值))|(?:疑似\s*AI\s*率)|重复率|查重率|文字复制比|总文字复制比|相似度)\s*(?:为|是|[:：])?\s*(\d+(?:\.\d+)?)\s*[％%]?/i

function getDocxReportSearchOptions(kind: EIPaperAnnotationKind): DocxSearchNormalizeOptions | undefined {
  return kind === 'ai_rate' ? { ignoreCitations: true } : undefined
}

function assertAbsoluteExistingFile(filePath: string, extension?: string): string {
  const normalized = String(filePath || '').trim()
  if (!normalized || !path.isAbsolute(normalized)) {
    throw new Error('filePath must be an absolute path')
  }
  if (extension && path.extname(normalized).toLowerCase() !== extension) {
    throw new Error(`filePath must be a ${extension} file`)
  }
  const stat = fs.statSync(normalized)
  if (!stat.isFile()) {
    throw new Error(`File does not exist: ${normalized}`)
  }
  return normalized
}

function sanitizeFileSegment(value: string, fallback: string): string {
  const sanitized = String(value || '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .split('')
    .map((char) => (char.charCodeAt(0) < 32 ? '_' : char))
    .join('')
    .trim()
  return sanitized || fallback
}

function normalizeLineEndings(value: string): string {
  return String(value || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split(String.fromCharCode(0))
    .join('')
}

function decodeXmlText(value: string): string {
  return String(value || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
}

function readZipText(zip: AdmZip, entryName: string): string {
  const entry = zip.getEntry(entryName)
  if (!entry) return ''
  return entry.getData().toString('utf-8')
}

function extractDocxParagraphText(paragraphXml: string): string {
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

function readDocxBodyText(filePath: string): string {
  const zip = new AdmZip(filePath)
  const documentXml = readZipText(zip, 'word/document.xml')
  if (!documentXml) return ''
  const paragraphs = documentXml.match(/<w:p\b[\s\S]*?<\/w:p>/g) || []
  return normalizeLineEndings(paragraphs.map(extractDocxParagraphText).filter(Boolean).join('\n\n'))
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

function normalizeSearchTextForMatch(value: string, options?: DocxSearchNormalizeOptions): string {
  return normalizeSearchText(options?.ignoreCitations ? stripCitationMarkers(value) : value)
}

function normalizeSpaces(value: string): string {
  return normalizeLineEndings(value)
    .replace(/[\t\u00a0]+/g, ' ')
    .replace(/[ \u3000]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function compactReportText(value: string): string {
  return normalizeLineEndings(value)
    .replace(/[ \t\u00a0\u3000]+/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function stripAiRateReportReasonText(value: string): string {
  return normalizeLineEndings(value)
    .split('\n')
    .map((line) => line.trim())
    .map((line) => line.replace(/(?:检测原因|备注)[:：][\s\S]*$/u, '').trim())
    .filter((line) => line && !/^检测原因[:：]/.test(line) && !/^备注[:：]/.test(line))
    .join('\n')
}

function isAiRateReportReasonLine(value: string): boolean {
  return /^(?:检测原因|备注)[:：]/.test(String(value || '').trim())
}

function isAiRateReportBoundaryLine(value: string): boolean {
  const normalized = normalizeSearchText(value)
  if (!normalized) return true
  const metricLinePattern = /^(?:ai率|疑似ai率|疑似ai写作率|人写作率|疑似ai写作字数|总字数)[0-9%％]*$/
  return (
    normalized.includes('检测结果报告') ||
    normalized.includes('疑似片段分布图') ||
    normalized.includes('报告编号') ||
    normalized.includes('检测时间') ||
    normalized.includes('检测文献') ||
    normalized.includes('检测类型') ||
    normalized.includes('检测范围') ||
    metricLinePattern.test(normalized) ||
    normalized === '原文内容' ||
    normalized === '疑似ai写作率' ||
    (normalized.includes('原文内容') && normalized.includes('疑似ai'))
  )
}

function cleanAiRateFallbackLine(value: string): string {
  return stripAiRateReportReasonText(value)
    .replace(/^\s*\d+\s*(?=\S)/, '')
    .trim()
}

function buildAiRateFallbackText(parts: string[]): string {
  return compactReportText(stripAiRateReportReasonText(parts.join('\n')))
}

function appendAiRateFallbackFragment(
  fragments: Array<{ score: number | null; text: string }>,
  seen: Set<string>,
  score: number | null,
  parts: string[]
): void {
  const text = buildAiRateFallbackText(parts)
  const normalized = normalizeSearchText(text)
  if (normalized.length < 24 || seen.has(normalized)) return
  seen.add(normalized)
  fragments.push({ score, text })
}

function minimumDirectMatchLength(value: string): number {
  return /[\u4e00-\u9fff]/.test(value) ? 5 : 20
}

function normalizeReportScore(value: number): number | null {
  if (!Number.isFinite(value)) return null
  const normalizedValue = value > 0 && value <= 1 ? value * 100 : value
  return Math.max(0, Math.min(100, Math.round(normalizedValue * 10) / 10))
}

function extractDocxReportScore(value: string): number | null {
  const match = String(value || '').match(DOCX_REPORT_SCORE_PATTERN)
  if (!match?.[2]) return null
  return normalizeReportScore(Number(match[2]))
}

function scoreToRiskLevel(score: number | null | undefined): WritingDocxReviewTarget['riskLevel'] {
  if (typeof score !== 'number' || !Number.isFinite(score)) return 'low'
  if (score >= 70) return 'high'
  if (score >= 35) return 'medium'
  if (score > 0) return 'low'
  return 'safe'
}

function countAiRateAnchorChars(value: string): number {
  return String(value || '').replace(/\s+/g, '').length
}

function buildAiRateReportAnchorText(value: string): string {
  const normalized =
    normalizeLineEndings(value)
      .split(/\n+/)
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter((line) => countAiRateAnchorChars(line) >= AI_RATE_REPORT_ANCHOR_MIN_LENGTH)[0] ||
    String(value || '')
      .replace(/\s+/g, ' ')
      .trim()
  let current = ''
  for (const sentence of normalized.split(/(?<=[。！？!?；;])\s*/)) {
    const trimmed = sentence.trim()
    if (!trimmed) continue
    const next = current ? `${current}${trimmed}` : trimmed
    if (current && countAiRateAnchorChars(next) > AI_RATE_REPORT_ANCHOR_MAX_LENGTH) break
    current = next
  }
  const anchor = current || normalized
  if (countAiRateAnchorChars(anchor) <= AI_RATE_REPORT_ANCHOR_MAX_LENGTH) return anchor
  return anchor.slice(0, AI_RATE_REPORT_ANCHOR_MAX_LENGTH).trim()
}

function trimDocxRangeWhitespace(text: string, range: DocxTextRange): DocxTextRange {
  let start = Math.max(0, Math.min(text.length, Math.floor(range.start)))
  let end = Math.max(start, Math.min(text.length, Math.floor(range.end)))
  while (start < end && /\s/.test(text[start] || '')) start += 1
  while (end > start && /\s/.test(text[end - 1] || '')) end -= 1
  return { start, end }
}

function isDocxSentenceBoundary(text: string, index: number): boolean {
  const char = text[index] || ''
  if (!DOCX_SENTENCE_PUNCTUATION.has(char)) return false
  if (char === '.' && /\d/.test(text[index - 1] || '') && /\d/.test(text[index + 1] || '')) return false
  return true
}

function findDocxLineStart(text: string, index: number): number {
  const previous = text.lastIndexOf('\n', Math.max(0, index - 1))
  return previous < 0 ? 0 : previous + 1
}

function findDocxLineEnd(text: string, index: number): number {
  const next = text.indexOf('\n', Math.max(0, index))
  return next < 0 ? text.length : next
}

function findDocxSentenceStart(text: string, paragraphStart: number, index: number): number {
  for (let cursor = Math.max(paragraphStart, index - 1); cursor >= paragraphStart; cursor -= 1) {
    if (isDocxSentenceBoundary(text, cursor)) return cursor + 1
  }
  return paragraphStart
}

function findDocxSentenceEnd(text: string, paragraphEnd: number, index: number): number {
  for (let cursor = Math.max(0, index); cursor < paragraphEnd; cursor += 1) {
    if (isDocxSentenceBoundary(text, cursor)) return cursor + 1
  }
  return paragraphEnd
}

function expandDocxReportRewriteScope(
  originalText: string,
  range: DocxTextRange
): {
  after: string
  before: string
  detectedRange: DocxTextRange
  detectedText: string
  range: DocxTextRange
  text: string
  unit: 'sentence'
} | null {
  const normalizedText = normalizeLineEndings(originalText)
  if (!normalizedText) return null
  const detectedRange = trimDocxRangeWhitespace(normalizedText, range)
  if (detectedRange.end <= detectedRange.start) return null

  const sentenceRange = trimDocxRangeWhitespace(normalizedText, {
    start: findDocxSentenceStart(
      normalizedText,
      findDocxLineStart(normalizedText, detectedRange.start),
      detectedRange.start
    ),
    end: findDocxSentenceEnd(normalizedText, findDocxLineEnd(normalizedText, detectedRange.end), detectedRange.end)
  })
  const sentenceLength = sentenceRange.end - sentenceRange.start
  const rewriteRange =
    sentenceLength > 0 && sentenceLength <= 1800
      ? sentenceRange
      : trimDocxRangeWhitespace(normalizedText, {
          start: findDocxLineStart(normalizedText, detectedRange.start),
          end: findDocxLineEnd(normalizedText, detectedRange.end)
        })
  if (rewriteRange.end <= rewriteRange.start) return null

  return {
    after: normalizedText.slice(rewriteRange.end, Math.min(normalizedText.length, rewriteRange.end + 900)),
    before: normalizedText.slice(Math.max(0, rewriteRange.start - 900), rewriteRange.start),
    detectedRange,
    detectedText: normalizedText.slice(detectedRange.start, detectedRange.end),
    range: rewriteRange,
    text: normalizedText.slice(rewriteRange.start, rewriteRange.end),
    unit: 'sentence'
  }
}

function rangesOverlap(left: DocxTextRange, right: DocxTextRange): boolean {
  return left.start < right.end && right.start < left.end
}

function getCitationMarkerPrefixLength(value: string, index: number): number {
  const match = value.slice(index).match(CITATION_MARKER_PREFIX_PATTERN)
  return match?.[0]?.length || 0
}

function buildNormalizedSearchIndex(value: string, options?: DocxSearchNormalizeOptions): DocxNormalizedSearchIndex {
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

function expandCitationInsensitiveRange(range: DocxTextRange, searchIndex: DocxNormalizedSearchIndex): DocxTextRange {
  let end = range.end
  while (end < searchIndex.sourceText.length) {
    const match = searchIndex.sourceText.slice(end).match(CITATION_OR_SENTENCE_TAIL_PREFIX_PATTERN)
    const length = match?.[0]?.length || 0
    if (length <= 0) break
    end += length
  }
  return end === range.end ? range : { ...range, end }
}

function normalizedRangeToTextRange(
  searchIndex: DocxNormalizedSearchIndex,
  normalizedStart: number,
  normalizedLength: number
): DocxTextRange | null {
  if (normalizedStart < 0 || normalizedLength <= 0 || !searchIndex.offsets.length) return null
  const normalizedEnd = Math.min(searchIndex.offsets.length - 1, normalizedStart + normalizedLength - 1)
  const start = searchIndex.offsets[normalizedStart]
  const end = (searchIndex.offsets[normalizedEnd] ?? start) + 1
  return typeof start === 'number' && Number.isFinite(start) && end > start ? { start, end } : null
}

function clampRangeToCurrentLine(searchIndex: DocxNormalizedSearchIndex, range: DocxTextRange): DocxTextRange {
  const sourceText = searchIndex.sourceText
  let end = Math.max(range.start, Math.min(range.end, sourceText.length))
  const nextLineBreak = sourceText.indexOf('\n', range.start)
  if (nextLineBreak >= 0 && nextLineBreak < end) {
    end = nextLineBreak
  }
  return trimDocxRangeWhitespace(sourceText, { start: range.start, end })
}

function findDirectTextRange(
  fragmentText: string,
  searchIndex: DocxNormalizedSearchIndex,
  usedRanges: DocxTextRange[],
  options?: DocxSearchNormalizeOptions
): DocxTextRange | null {
  const normalizedFragment = normalizeSearchTextForMatch(fragmentText, options)
  if (normalizedFragment.length < minimumDirectMatchLength(fragmentText) || !searchIndex.text) return null

  let cursor = 0
  while (cursor < searchIndex.text.length) {
    const normalizedStart = searchIndex.text.indexOf(normalizedFragment, cursor)
    if (normalizedStart < 0) break

    const rawRange = normalizedRangeToTextRange(searchIndex, normalizedStart, normalizedFragment.length)
    const range =
      rawRange && options?.ignoreCitations ? expandCitationInsensitiveRange(rawRange, searchIndex) : rawRange
    if (range && !usedRanges.some((usedRange) => rangesOverlap(range, usedRange))) {
      return range
    }
    cursor = normalizedStart + 1
  }

  return null
}

function buildFragmentProbes(fragmentText: string, options?: DocxSearchNormalizeOptions): string[] {
  const normalizedFragment = normalizeSearchTextForMatch(fragmentText, options)
  const probes: string[] = []
  for (const length of [220, 180, 140, 100, 80, 60, 40, 28]) {
    if (normalizedFragment.length < length) continue
    probes.push(normalizedFragment.slice(0, length))
    probes.push(
      normalizedFragment.slice(
        Math.max(0, Math.floor(normalizedFragment.length / 2) - Math.floor(length / 2)),
        Math.floor(normalizedFragment.length / 2) + Math.floor(length / 2)
      )
    )
    probes.push(normalizedFragment.slice(Math.max(0, normalizedFragment.length - length)))
  }
  return Array.from(new Set(probes.filter((probe) => probe.length >= 28)))
}

function findProbeTextRange(
  fragmentText: string,
  searchIndex: DocxNormalizedSearchIndex,
  usedRanges: DocxTextRange[],
  options?: DocxSearchNormalizeOptions
): DocxTextRange | null {
  const normalizedFragment = normalizeSearchTextForMatch(fragmentText, options)
  if (!normalizedFragment || !searchIndex.text) return null

  for (const probe of buildFragmentProbes(fragmentText, options)) {
    let cursor = 0
    while (cursor < searchIndex.text.length) {
      const normalizedStart = searchIndex.text.indexOf(probe, cursor)
      if (normalizedStart < 0) break
      const normalizedLength = normalizedFragment.length
      const rawRange = normalizedRangeToTextRange(searchIndex, normalizedStart, normalizedLength)
      const range = rawRange ? clampRangeToCurrentLine(searchIndex, rawRange) : null
      const expandedRange =
        range && options?.ignoreCitations ? expandCitationInsensitiveRange(range, searchIndex) : range
      if (expandedRange && !usedRanges.some((usedRange) => rangesOverlap(expandedRange, usedRange))) {
        return expandedRange
      }
      cursor = normalizedStart + 1
    }
  }

  return null
}

function extractAiRateFallbackFragments(reportText: string): Array<{ score: number | null; text: string }> {
  const lines = normalizeLineEndings(reportText)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const fragments: Array<{ score: number | null; text: string }> = []
  const seen = new Set<string>()
  const scorePattern = /AI(?:GC|CG)\s*值\s*[:：]?\s*(\d+(?:\.\d+)?)/i

  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(scorePattern)
    if (!match?.[1]) continue
    const score = normalizeReportScore(Number(match[1]))
    const forwardParts: string[] = []
    const currentLineText = compactReportText(cleanAiRateFallbackLine(lines[index].replace(scorePattern, '')))
    const hasCurrentLineText = normalizeSearchText(currentLineText).length >= 12
    if (hasCurrentLineText) {
      forwardParts.push(currentLineText)
    }
    for (
      let cursor = index + 1;
      hasCurrentLineText && cursor < lines.length && forwardParts.join('').length < 1200;
      cursor += 1
    ) {
      const line = lines[cursor]
      if (scorePattern.test(line) || isAiRateReportBoundaryLine(line) || isAiRateReportReasonLine(line)) break
      const continuation = cleanAiRateFallbackLine(line)
      if (normalizeSearchText(continuation).length >= 2) {
        forwardParts.push(continuation)
      }
    }
    appendAiRateFallbackFragment(fragments, seen, score, forwardParts)

    const backwardParts: string[] = []
    for (let cursor = index - 1; cursor >= 0 && backwardParts.join('').length < 1200; cursor -= 1) {
      const line = lines[cursor]
      if (isAiRateReportBoundaryLine(line)) break
      if (scorePattern.test(line)) break
      if (!isAiRateReportReasonLine(line)) {
        backwardParts.unshift(cleanAiRateFallbackLine(line))
      }
    }
    if (!hasCurrentLineText) {
      appendAiRateFallbackFragment(fragments, seen, score, backwardParts)
    } else {
      const backwardText = buildAiRateFallbackText([...backwardParts, currentLineText])
      const backwardLength = normalizeSearchText(backwardText).length
      const forwardLength = normalizeSearchText(buildAiRateFallbackText(forwardParts)).length
      if (backwardLength >= 120 && backwardLength > forwardLength * 1.2) {
        appendAiRateFallbackFragment(fragments, seen, score, [...backwardParts, currentLineText])
      }
    }
  }

  return dedupeReportFallbackFragments([
    ...fragments,
    ...extractScoredLineFallbackFragments(reportText, { stripAiRateReason: true })
  ])
}

function dedupeReportFallbackFragments(
  fragments: Array<{ score: number | null; text: string }>
): Array<{ score: number | null; text: string }> {
  const seen = new Set<string>()
  const deduped: Array<{ score: number | null; text: string }> = []
  for (const fragment of fragments) {
    const normalized = normalizeSearchTextForMatch(fragment.text, { ignoreCitations: true })
    if (normalized.length < 24 || seen.has(normalized)) continue
    seen.add(normalized)
    deduped.push(fragment)
  }
  return deduped
}

function stripDocxReportScoredLine(value: string, options?: { stripAiRateReason?: boolean }): string {
  return compactReportText(
    (options?.stripAiRateReason ? stripAiRateReportReasonText(value) : normalizeLineEndings(value))
      .replace(DOCX_REPORT_SCORE_PATTERN, '')
      .replace(/AI(?:GC|CG)\s*值\s*[:：]?\s*\d+(?:\.\d+)?/gi, '')
      .replace(/^\s*(?:原文内容|检测结果|重复率检测结果|疑似\s*AI\s*写作率|疑似\s*AI\s*率)\s*/i, '')
      .replace(/^\s*\d+\s*(?=[\u4e00-\u9fffA-Za-z])/, '')
      .replace(/\s+\d+\s*$/, '')
  )
}

function splitDocxReportFallbackBlock(value: string, options?: { stripAiRateReason?: boolean }): string[] {
  const lineParts = normalizeLineEndings(value)
    .split('\n')
    .map((line) => stripDocxReportScoredLine(line, options))
    .filter((line) => normalizeSearchText(line).length >= 24)
  if (lineParts.length > 1) return lineParts

  const text = stripDocxReportScoredLine(value, options)
  if (normalizeSearchText(text).length < 24) return []
  return [text]
}

function extractScoredLineFallbackFragments(
  reportText: string,
  options?: { stripAiRateReason?: boolean }
): Array<{ score: number | null; text: string }> {
  return normalizeLineEndings(reportText)
    .replace(DOCX_REPORT_PAGE_MARKER_PATTERN, '\n')
    .split('\n')
    .map((line) => ({ line, score: extractDocxReportScore(line) }))
    .filter((item) => item.score !== null)
    .map((item) => ({
      score: item.score,
      text: stripDocxReportScoredLine(item.line, options)
    }))
    .filter((item) => normalizeSearchText(item.text).length >= 24)
}

function extractPlagiarismFallbackFragments(
  reportText: string,
  unmatchedBlocks: string[] = []
): Array<{ score: number | null; text: string }> {
  const fragments: Array<{ score: number | null; text: string }> = extractScoredLineFallbackFragments(reportText)
  for (const block of unmatchedBlocks) {
    for (const text of splitDocxReportFallbackBlock(block)) {
      fragments.push({ score: null, text })
    }
  }

  const cleaned = normalizeLineEndings(reportText).replace(DOCX_REPORT_PAGE_MARKER_PATTERN, '\n')
  const chunks = cleaned.split(/原文内容/g).slice(1)
  for (const chunk of chunks) {
    const chunkStart = cleaned.indexOf(chunk)
    const beforeOriginal = cleaned.slice(Math.max(0, chunkStart - 500), chunkStart)
    const score = extractDocxReportScore(beforeOriginal) ?? extractDocxReportScore(chunk.slice(0, 500))
    const text = compactReportText(
      chunk
        .split(/(?:相似文献列表|去除本人文献复制比|CNKI学位论文检测系统|报告编号|检测时间)/)[0]
        .replace(/^\s+/, '')
        .trim()
    )
    for (const part of splitDocxReportFallbackBlock(text)) {
      fragments.push({ score, text: part })
    }
  }

  return dedupeReportFallbackFragments(fragments)
}

function buildOriginalParagraphReportFallbackTargets(params: {
  originalText: string
  reportText: string
  usedRanges: DocxTextRange[]
  searchOptions?: DocxSearchNormalizeOptions
}): DocxReportFallbackTarget[] {
  const reportIndex = normalizeSearchTextForMatch(params.reportText, params.searchOptions)
  if (!reportIndex) return []

  const targets: DocxReportFallbackTarget[] = []
  const normalizedText = normalizeLineEndings(params.originalText)
  const paragraphPattern = /[^\n]+/g
  let match: RegExpExecArray | null
  while ((match = paragraphPattern.exec(normalizedText))) {
    const raw = match[0]
    const text = raw.trim()
    const normalized = normalizeSearchTextForMatch(text, params.searchOptions)
    if (normalized.length < 32) continue
    if (/^(?:第[一二三四五六七八九十百千万\d]+[章节]|[一二三四五六七八九十百千万\d.]+[、.]\s*)/.test(text)) {
      continue
    }

    const probeLength = Math.min(90, Math.max(32, Math.floor(normalized.length * 0.45)))
    const probes = Array.from(
      new Set(
        [
          normalized.slice(0, probeLength),
          normalized.slice(
            Math.max(0, Math.floor(normalized.length / 2) - Math.floor(probeLength / 2)),
            Math.floor(normalized.length / 2) + Math.floor(probeLength / 2)
          ),
          normalized.slice(Math.max(0, normalized.length - probeLength))
        ].filter((probe) => probe.length >= 32)
      )
    )
    const hitCount = probes.filter((probe) => reportIndex.includes(probe)).length
    if (!reportIndex.includes(normalized) && hitCount < Math.min(2, probes.length)) continue

    const start = match.index + raw.indexOf(text)
    const range = { start, end: start + text.length }
    if (params.usedRanges.some((usedRange) => rangesOverlap(usedRange, range))) continue
    params.usedRanges.push(range)
    targets.push({
      matchedBy: reportIndex.includes(normalized) ? 'direct' : 'probe',
      range,
      reportExcerpt: text.slice(0, REPORT_EXCERPT_MAX_LENGTH),
      score: null
    })
  }

  return targets
}

function buildFallbackReportTargets(params: {
  kind: EIPaperAnnotationKind
  originalText: string
  reportText?: string
  unmatchedBlocks?: string[]
}): DocxReportFallbackTarget[] {
  if (!params.reportText && !params.unmatchedBlocks?.length) return []
  const searchOptions = getDocxReportSearchOptions(params.kind)
  const searchIndex = buildNormalizedSearchIndex(params.originalText, searchOptions)
  const usedRanges: DocxTextRange[] = []
  const targets: DocxReportFallbackTarget[] = []
  const fragments =
    params.kind === 'ai_rate'
      ? extractAiRateFallbackFragments(params.reportText || '')
      : extractPlagiarismFallbackFragments(params.reportText || '', params.unmatchedBlocks || [])

  for (const fragment of fragments) {
    if (params.kind === 'ai_rate' && typeof fragment.score === 'number' && fragment.score < 30) continue
    const directRange = findDirectTextRange(fragment.text, searchIndex, usedRanges, searchOptions)
    const range = directRange || findProbeTextRange(fragment.text, searchIndex, usedRanges, searchOptions)
    if (!range) continue
    usedRanges.push(range)
    targets.push({
      matchedBy: directRange ? 'direct' : 'probe',
      range,
      reportExcerpt: fragment.text.slice(0, REPORT_EXCERPT_MAX_LENGTH),
      score: fragment.score
    })
  }

  if (params.kind !== 'ai_rate' && targets.length < 2 && params.reportText) {
    targets.push(
      ...buildOriginalParagraphReportFallbackTargets({
        originalText: params.originalText,
        reportText: params.reportText,
        searchOptions,
        usedRanges
      })
    )
  }

  return targets
}

function stripWrappingAngles(value: string): string {
  const trimmed = String(value || '').trim()
  const match = trimmed.match(/^<(.+)>$/)
  return match?.[1]?.trim() || trimmed
}

function decodeHtmlEntities(value: string): string {
  const namedEntities: Record<string, string> = {
    amp: '&',
    apos: "'",
    gt: '>',
    lt: '<',
    quot: '"'
  }

  return String(value || '').replace(/&(#x[0-9a-f]+|#\d+|amp|apos|gt|lt|quot);/gi, (entity, body: string) => {
    const normalized = body.toLowerCase()
    if (normalized.startsWith('#x')) {
      const codePoint = Number.parseInt(normalized.slice(2), 16)
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : entity
    }
    if (normalized.startsWith('#')) {
      const codePoint = Number.parseInt(normalized.slice(1), 10)
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : entity
    }
    return namedEntities[normalized] || entity
  })
}

function stripInlineMarkdown(value: string): string {
  return decodeHtmlEntities(
    String(value || '')
      .replace(/!\[([^\]]*)\]\((<[^>\n]+>|[^)\n]+)\)/g, '$1')
      .replace(/\[([^\]]+)\]\((<[^>\n]+>|[^)\n]+)\)/g, '$1')
      .replace(/<\/?(?:sup|sub|strong|em|b|i)>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/[*_`~]/g, '')
      .replace(/\\([\\`*_{}[\]()#+\-.!|])/g, '$1')
  )
}

function markdownLineToPlainText(line: string): string {
  const trimmed = String(line || '')
  if (TABLE_SEPARATOR_PATTERN.test(trimmed)) return ''
  const heading = trimmed.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/)
  if (heading?.[1]) return stripInlineMarkdown(heading[1])
  return stripInlineMarkdown(
    trimmed
      .replace(/^\s*\|\s*/, '')
      .replace(/\s*\|\s*$/, '')
      .replace(/\s*\|\s*/g, '\t')
  )
}

function markdownToPlainText(markdown: string): string {
  return normalizeLineEndings(markdown)
    .split('\n')
    .map((line) => markdownLineToPlainText(line))
    .join('\n')
}

function parseMarkdownTableRows(lines: string[], startIndex: number): { endIndex: number; rows: string[][] } {
  const rows: string[][] = []
  let index = startIndex
  while (index < lines.length && /^\s*\|.*\|\s*$/.test(lines[index] || '')) {
    const line = lines[index]
    if (!TABLE_SEPARATOR_PATTERN.test(line)) {
      rows.push(
        line
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((cell) => stripInlineMarkdown(cell.trim()))
      )
    }
    index += 1
  }
  return { endIndex: index, rows }
}

function projectMarkdownBlocks(markdown: string): ProjectedBlock[] {
  const normalized = normalizeLineEndings(markdown)
  const lines = normalized.split('\n')
  const blocks: ProjectedBlock[] = []
  let textOffset = 0

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const image = line.trim().match(IMAGE_BLOCK_PATTERN)
    if (image) {
      const altText = stripInlineMarkdown(image[1] || 'image')
      const textStart = textOffset
      textOffset += altText.length + (index < lines.length - 1 ? 1 : 0)
      blocks.push({
        kind: 'image',
        altText,
        source: stripWrappingAngles(image[2] || ''),
        textStart,
        textEnd: textStart + altText.length
      })
      continue
    }

    if (/^\s*\|.*\|\s*$/.test(line || '') && TABLE_SEPARATOR_PATTERN.test(lines[index + 1] || '')) {
      const { endIndex, rows } = parseMarkdownTableRows(lines, index)
      const textStart = textOffset
      const tableText = rows.map((row) => row.join('\t')).join('\n')
      textOffset += tableText.length + (endIndex < lines.length ? 1 : 0)
      blocks.push({ kind: 'table', rows, textStart, textEnd: textStart + tableText.length })
      index = endIndex - 1
      continue
    }

    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/)
    const text = heading?.[2] ? stripInlineMarkdown(heading[2]) : markdownLineToPlainText(line)
    const textStart = textOffset
    textOffset += text.length + (index < lines.length - 1 ? 1 : 0)
    if (text.trim()) {
      blocks.push({
        kind: heading ? 'heading' : 'paragraph',
        level: heading ? heading[1].length : undefined,
        markdown: line,
        text,
        textStart,
        textEnd: textStart + text.length
      })
    }
  }

  return blocks
}

function normalizeEIPaperAnnotation(
  annotation: Partial<EIPaperAnnotation>,
  bodyText: string
): EIPaperAnnotation | null {
  const start = Math.max(0, Math.min(bodyText.length, Number(annotation.start || 0)))
  const end = Math.max(start, Math.min(bodyText.length, Number(annotation.end || start)))
  if (end <= start) return null
  const now = new Date().toISOString()
  const kind: EIPaperAnnotationKind =
    annotation.kind === 'ai_rate' || annotation.kind === 'polish' ? annotation.kind : 'plagiarism'
  return {
    id: String(annotation.id || `legacy-${start}-${end}`),
    kind,
    origin: annotation.origin === 'user' || annotation.origin === 'report' ? annotation.origin : 'report',
    start,
    end,
    sectionId: annotation.sectionId ? String(annotation.sectionId) : null,
    riskLevel:
      annotation.riskLevel === 'safe' ||
      annotation.riskLevel === 'medium' ||
      annotation.riskLevel === 'high' ||
      annotation.riskLevel === 'low'
        ? annotation.riskLevel
        : 'low',
    score: typeof annotation.score === 'number' && Number.isFinite(annotation.score) ? annotation.score : null,
    sourceExcerpt: String(annotation.sourceExcerpt || bodyText.slice(start, end)),
    status:
      annotation.status === 'rewriting' ||
      annotation.status === 'proposal' ||
      annotation.status === 'accepted' ||
      annotation.status === 'reverted' ||
      annotation.status === 'stale'
        ? annotation.status
        : 'pending',
    proposalText: annotation.proposalText ? String(annotation.proposalText) : undefined,
    proposalSummary: annotation.proposalSummary ? String(annotation.proposalSummary) : undefined,
    notes: annotation.notes ? String(annotation.notes) : undefined,
    sourcePath: annotation.sourcePath ? String(annotation.sourcePath) : undefined,
    createdAt: String(annotation.createdAt || now),
    updatedAt: String(annotation.updatedAt || now)
  }
}

function parseEIPaperJson(content: string, sourcePath: string): ParsedEIPaperDocument {
  const parsed = JSON.parse(content) as Partial<ParsedEIPaperDocument> & {
    kind?: string
    version?: number
  }
  if (parsed.kind !== 'easyidea.paper' || parsed.version !== 3) {
    throw new Error('Unsupported EIPaper file: expected kind easyidea.paper and version 3')
  }

  const markdown = normalizeLineEndings(String(parsed.markdown || parsed.bodyText || ''))
  const bodyText = normalizeLineEndings(String(parsed.bodyText || markdownToPlainText(markdown)))
  const annotations = (Array.isArray(parsed.annotations) ? parsed.annotations : [])
    .map((annotation) => normalizeEIPaperAnnotation(annotation, bodyText))
    .filter((annotation): annotation is EIPaperAnnotation => Boolean(annotation))

  return {
    markdown,
    bodyText,
    annotations,
    meta: {
      title: parsed.meta?.title || path.basename(sourcePath, path.extname(sourcePath))
    }
  }
}

async function resolveUniqueDocxPath(request: WritingDocxMigrationRequest, sourcePath: string): Promise<string> {
  const targetDir = path.resolve(request.targetDir || path.dirname(sourcePath))
  await fs.promises.mkdir(targetDir, { recursive: true })
  const sourceBaseName = sanitizeFileSegment(
    request.preferredFileName
      ? path.basename(request.preferredFileName, path.extname(request.preferredFileName))
      : path.basename(sourcePath, path.extname(sourcePath)),
    'paper'
  )
  const initial = path.join(targetDir, `${sourceBaseName}.docx`)
  if (!fs.existsSync(initial)) return initial

  const docxName = path.join(targetDir, `${sourceBaseName}-docx.docx`)
  if (!fs.existsSync(docxName)) return docxName

  let index = 2
  while (true) {
    const candidate = path.join(targetDir, `${sourceBaseName}-docx-${index}.docx`)
    if (!fs.existsSync(candidate)) return candidate
    index += 1
  }
}

function getImageTypeFromMime(mimeType: string): SupportedImageType | null {
  const normalized = mimeType.toLowerCase()
  if (normalized === 'image/png') return 'png'
  if (normalized === 'image/jpeg' || normalized === 'image/jpg') return 'jpg'
  if (normalized === 'image/gif') return 'gif'
  if (normalized === 'image/bmp') return 'bmp'
  return null
}

function getImageTypeFromPath(filePath: string): SupportedImageType | null {
  const extension = path.extname(filePath).toLowerCase()
  if (extension === '.png') return 'png'
  if (extension === '.jpg' || extension === '.jpeg') return 'jpg'
  if (extension === '.gif') return 'gif'
  if (extension === '.bmp') return 'bmp'
  return null
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function decodeFileUri(value: string): string | null {
  try {
    return fileURLToPath(value)
  } catch {
    return safeDecodeURIComponent(value.replace(/^file:\/+/i, '')).replace(/^\/([A-Za-z]:[\\/])/, '$1')
  }
}

function resolveImageSource(params: {
  eipaperPath: string
  source: string
  warnings: MigrationWarning[]
}): { data: Buffer; type: SupportedImageType } | null {
  const source = stripWrappingAngles(params.source)
  const dataUrl = source.match(/^data:(image\/[^;,]+);base64,([\s\S]+)$/i)
  if (dataUrl?.[1] && dataUrl[2]) {
    const type = getImageTypeFromMime(dataUrl[1])
    if (!type) {
      params.warnings.push({ kind: 'image', detail: `Unsupported data URL image type: ${dataUrl[1]}` })
      return null
    }
    return { data: Buffer.from(dataUrl[2], 'base64'), type }
  }

  let filePath = ''
  if (/^eipaper-asset:\/\//i.test(source)) {
    const assetId = source.replace(/^eipaper-asset:\/\//i, '')
    const assetsDir = `${params.eipaperPath}.assets`
    const match = fs.existsSync(assetsDir)
      ? fs.readdirSync(assetsDir).find((entry) => entry.startsWith(`${assetId}-`) || entry === assetId)
      : ''
    filePath = match ? path.join(assetsDir, match) : ''
  } else if (/^file:\/\//i.test(source)) {
    filePath = decodeFileUri(source) || ''
  } else if (path.isAbsolute(source)) {
    filePath = source
  } else {
    filePath = path.resolve(path.dirname(params.eipaperPath), safeDecodeURIComponent(source))
  }

  if (!filePath || !fs.existsSync(filePath)) {
    params.warnings.push({ kind: 'image', detail: `Image not found: ${source}` })
    return null
  }

  const type = getImageTypeFromPath(filePath)
  if (!type) {
    params.warnings.push({ kind: 'image', detail: `Unsupported local image type: ${filePath}` })
    return null
  }

  return { data: fs.readFileSync(filePath), type }
}

function getImageSize(data: Buffer, type: SupportedImageType): { height: number; width: number } {
  if (type === 'png' && data.length >= 24 && data.toString('ascii', 1, 4) === 'PNG') {
    return fitImageSize({ height: data.readUInt32BE(20), width: data.readUInt32BE(16) })
  }
  if (type === 'gif' && data.length >= 10) {
    return fitImageSize({ height: data.readUInt16LE(8), width: data.readUInt16LE(6) })
  }
  if (type === 'bmp' && data.length >= 26) {
    return fitImageSize({ height: Math.abs(data.readInt32LE(22)), width: data.readInt32LE(18) })
  }
  if (type === 'jpg' && data.length > 4) {
    let offset = 2
    while (offset + 9 < data.length) {
      if (data[offset] !== 0xff) {
        offset += 1
        continue
      }
      const marker = data[offset + 1]
      const length = data.readUInt16BE(offset + 2)
      if (length < 2) break
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        return fitImageSize({ height: data.readUInt16BE(offset + 5), width: data.readUInt16BE(offset + 7) })
      }
      offset += length + 2
    }
  }
  return { height: 240, width: 420 }
}

function fitImageSize(size: { height: number; width: number }): { height: number; width: number } {
  const maxWidth = 520
  if (size.width <= maxWidth) return size
  const ratio = maxWidth / size.width
  return {
    height: Math.max(1, Math.round(size.height * ratio)),
    width: maxWidth
  }
}

function createCommentText(annotation: EIPaperAnnotation): string {
  const lines = [
    `Kind: ${annotation.kind}`,
    `Status: ${annotation.status}`,
    typeof annotation.score === 'number' ? `Score: ${annotation.score}` : '',
    annotation.proposalSummary ? `Summary: ${annotation.proposalSummary}` : '',
    annotation.sourceExcerpt ? `Source excerpt: ${annotation.sourceExcerpt}` : '',
    annotation.sourcePath ? `Report/source: ${annotation.sourcePath}` : '',
    annotation.notes ? `Notes: ${annotation.notes}` : ''
  ]
  return lines.filter(Boolean).join('\n')
}

function buildReviewRuns(params: {
  annotations: EIPaperAnnotation[]
  comments: ICommentOptions[]
  mappedIds: Set<string>
  text: string
  textEnd: number
  textStart: number
  warnings: MigrationWarning[]
}): ParagraphChild[] {
  const scoped = params.annotations
    .filter((annotation) => annotation.start >= params.textStart && annotation.end <= params.textEnd)
    .sort((left, right) => left.start - right.start || left.end - right.end)
  const children: ParagraphChild[] = []
  let cursor = 0

  for (const [index, annotation] of scoped.entries()) {
    if (annotation.status === 'accepted' || annotation.status === 'reverted') {
      params.warnings.push({
        kind: 'annotation',
        detail: `Recorded ${annotation.status} annotation ${annotation.id} in migration notes without changing DOCX body`
      })
      continue
    }

    const localStart = annotation.start - params.textStart
    const localEnd = annotation.end - params.textStart
    if (localStart < cursor || localEnd > params.text.length) {
      params.warnings.push({
        kind: 'annotation',
        detail: `Skipped overlapping annotation ${annotation.id}`
      })
      continue
    }
    const previous = params.text.slice(cursor, localStart)
    if (previous) children.push(new TextRun(previous))

    const selectedText = params.text.slice(localStart, localEnd)
    const commentId = params.comments.length + 1
    params.comments.push({
      id: commentId,
      author: 'EasyIdea',
      initials: 'EI',
      date: new Date(annotation.updatedAt || annotation.createdAt || Date.now()),
      children: [new Paragraph({ children: [new TextRun(createCommentText(annotation))] })]
    })

    children.push(new CommentRangeStart(commentId))
    if (annotation.status === 'proposal' && annotation.proposalText) {
      const revisionId = commentId * 2 + index
      children.push(
        new DeletedTextRun({
          id: revisionId,
          author: 'EasyIdea',
          date: annotation.updatedAt || new Date().toISOString(),
          text: selectedText
        }),
        new InsertedTextRun({
          id: revisionId + 10000,
          author: 'EasyIdea',
          date: annotation.updatedAt || new Date().toISOString(),
          text: annotation.proposalText
        })
      )
    } else {
      children.push(new TextRun(selectedText))
    }
    children.push(new CommentRangeEnd(commentId), new CommentReference(commentId))
    params.mappedIds.add(annotation.id)
    cursor = localEnd
  }

  const tail = params.text.slice(cursor)
  if (tail) children.push(new TextRun(tail))
  return children.length ? children : [new TextRun(params.text)]
}

function headingLevel(level?: number) {
  switch (Math.min(6, Math.max(1, Number(level || 1)))) {
    case 1:
      return HeadingLevel.HEADING_1
    case 2:
      return HeadingLevel.HEADING_2
    case 3:
      return HeadingLevel.HEADING_3
    case 4:
      return HeadingLevel.HEADING_4
    case 5:
      return HeadingLevel.HEADING_5
    default:
      return HeadingLevel.HEADING_6
  }
}

function buildDocxBlocks(params: {
  annotations: EIPaperAnnotation[]
  blocks: ProjectedBlock[]
  comments: ICommentOptions[]
  eipaperPath: string
  mappedIds: Set<string>
  warnings: MigrationWarning[]
}): Array<Paragraph | Table> {
  const children: Array<Paragraph | Table> = []

  for (const block of params.blocks) {
    if (block.kind === 'table') {
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: block.rows.map(
            (row) =>
              new TableRow({
                children: row.map(
                  (cell) =>
                    new TableCell({
                      children: [new Paragraph(cell)]
                    })
                )
              })
          )
        })
      )
      continue
    }

    if (block.kind === 'image') {
      const image = resolveImageSource({
        eipaperPath: params.eipaperPath,
        source: block.source,
        warnings: params.warnings
      })
      children.push(
        new Paragraph({
          children: image
            ? [
                new ImageRun({
                  data: image.data,
                  transformation: getImageSize(image.data, image.type),
                  type: image.type,
                  altText: {
                    name: block.altText || 'image',
                    title: block.altText || 'image',
                    description: block.altText || 'image'
                  }
                })
              ]
            : [new TextRun(block.altText || '[image]')]
        })
      )
      continue
    }

    const reviewRuns = buildReviewRuns({
      annotations: params.annotations,
      comments: params.comments,
      mappedIds: params.mappedIds,
      text: block.text,
      textStart: block.textStart,
      textEnd: block.textEnd,
      warnings: params.warnings
    })
    children.push(
      new Paragraph({
        heading: block.kind === 'heading' ? headingLevel(block.level) : undefined,
        children: reviewRuns,
        spacing: block.kind === 'heading' ? { before: 240, after: 120 } : { before: 120, after: 120 }
      })
    )
  }

  return children.length ? children : [new Paragraph('')]
}

async function writeMigrationNotes(params: {
  annotations: EIPaperAnnotation[]
  mappedIds: Set<string>
  notesPath: string
  outputPath: string
  sourcePath: string
  warnings: MigrationWarning[]
}): Promise<string | undefined> {
  const unmapped = params.annotations.filter((annotation) => !params.mappedIds.has(annotation.id))
  if (!unmapped.length && !params.warnings.length) return undefined

  const lines = [
    '# EIPaper Migration Notes',
    '',
    `- Source: ${params.sourcePath}`,
    `- Output: ${params.outputPath}`,
    `- Migrated annotations: ${params.mappedIds.size}`,
    `- Unmapped annotations: ${unmapped.length}`,
    `- Warnings: ${params.warnings.length}`,
    ''
  ]

  if (params.warnings.length) {
    lines.push('## Warnings', '')
    for (const warning of params.warnings) {
      lines.push(`- [${warning.kind}] ${warning.detail}`)
    }
    lines.push('')
  }

  if (unmapped.length) {
    lines.push('## Unmapped Annotations', '')
    for (const annotation of unmapped) {
      lines.push(
        `- ${annotation.id} kind=${annotation.kind} status=${annotation.status} range=${annotation.start}-${annotation.end}`
      )
      if (annotation.sourceExcerpt) lines.push(`  - sourceExcerpt: ${annotation.sourceExcerpt.slice(0, 500)}`)
      if (annotation.proposalText) lines.push(`  - proposalText: ${annotation.proposalText.slice(0, 500)}`)
    }
    lines.push('')
  }

  await fs.promises.writeFile(params.notesPath, `${lines.join('\n')}\n`, 'utf8')
  return params.notesPath
}

function annotationToReviewTarget(
  filePath: string,
  annotation: EIPaperAnnotation,
  originalText?: string
): WritingDocxReviewTarget {
  const detectedRange = {
    start: annotation.start,
    end: annotation.end
  }
  const rewriteScope = expandDocxReportRewriteScope(originalText || '', detectedRange)
  const documentExcerpt = normalizeLineEndings(originalText || '')
    .slice(annotation.start, annotation.end)
    .trim()
  const reportExcerpt = annotation.sourceExcerpt
  const sourceExcerpt = rewriteScope?.detectedText || documentExcerpt || reportExcerpt
  const detectedText = sourceExcerpt
  const anchorText =
    annotation.kind === 'ai_rate' && annotation.origin === 'report'
      ? buildAiRateReportAnchorText(sourceExcerpt)
      : detectedText
  return {
    id: annotation.id,
    filePath,
    kind: annotation.kind,
    status: annotation.status,
    range: rewriteScope?.range || detectedRange,
    text: rewriteScope?.text || sourceExcerpt,
    before: rewriteScope?.before,
    after: rewriteScope?.after,
    comment: createCommentText(annotation),
    score: annotation.score,
    riskLevel: annotation.riskLevel,
    sourcePath: annotation.sourcePath,
    sourceExcerpt,
    revisionState: annotation.status === 'proposal' ? 'pending' : 'none',
    metadata: {
      detectedRange: rewriteScope?.detectedRange || detectedRange,
      detectedText,
      origin: annotation.origin,
      reportExcerpt,
      sourceExcerpt: detectedText,
      reportAnchorText: anchorText,
      rewriteRange: rewriteScope?.range,
      rewriteScopeReady: Boolean(rewriteScope),
      rewriteScopeVersion: rewriteScope ? DOCX_REWRITE_SCOPE_VERSION : undefined,
      rewriteText: rewriteScope?.text,
      rewriteUnit: rewriteScope?.unit
    }
  }
}

function fallbackTargetToReviewTarget(
  filePath: string,
  target: DocxReportFallbackTarget,
  kind: EIPaperAnnotationKind,
  originalText: string,
  reportPath: string
): WritingDocxReviewTarget {
  const now = new Date().toISOString()
  const rewriteScope = expandDocxReportRewriteScope(originalText, target.range)
  const documentExcerpt = normalizeSpaces(originalText.slice(target.range.start, target.range.end))
  const sourceExcerpt = rewriteScope?.detectedText || documentExcerpt || target.reportExcerpt
  const detectedText = sourceExcerpt
  const anchorText = kind === 'ai_rate' ? buildAiRateReportAnchorText(sourceExcerpt) : detectedText
  return {
    id: uuid(),
    filePath,
    kind,
    status: 'pending',
    range: rewriteScope?.range || target.range,
    text: rewriteScope?.text || sourceExcerpt,
    before: rewriteScope?.before,
    after: rewriteScope?.after,
    comment: [
      `Kind: ${kind}`,
      'Status: pending',
      typeof target.score === 'number' ? `Score: ${target.score}` : '',
      target.reportExcerpt ? `Source excerpt: ${target.reportExcerpt}` : '',
      `Report/source: ${reportPath}`
    ]
      .filter(Boolean)
      .join('\n'),
    score: target.score,
    riskLevel: scoreToRiskLevel(target.score),
    sourcePath: reportPath,
    sourceExcerpt,
    revisionState: 'none',
    createdAt: now,
    updatedAt: now,
    metadata: {
      detectedRange: rewriteScope?.detectedRange || target.range,
      detectedText,
      matchedBy: target.matchedBy,
      origin: 'report',
      reportExcerpt: target.reportExcerpt,
      sourceExcerpt: detectedText,
      reportAnchorText: anchorText,
      rewriteRange: rewriteScope?.range,
      rewriteScopeReady: Boolean(rewriteScope),
      rewriteScopeVersion: rewriteScope ? DOCX_REWRITE_SCOPE_VERSION : undefined,
      rewriteText: rewriteScope?.text,
      rewriteUnit: rewriteScope?.unit
    }
  }
}

function shouldUseFallbackTargets(
  targets: WritingDocxReviewTarget[],
  originalText: string,
  kind: EIPaperAnnotationKind = 'plagiarism'
): boolean {
  if (kind === 'ai_rate' && targets.some((target) => typeof target.score === 'number' && target.score < 30)) return true
  if (!targets.length) return true
  if (targets.length < 8) return true
  const originalLength = normalizeLineEndings(originalText).length || 1
  return targets.some((target) => {
    const rangeLength = (target.range?.end ?? 0) - (target.range?.start ?? 0)
    return rangeLength > Math.max(2000, originalLength * 0.2)
  })
}

export class WritingDocxMigrationService {
  async migrateEIPaper(request: WritingDocxMigrationRequest): Promise<WritingDocxMigrationResult> {
    const sourcePath = assertAbsoluteExistingFile(request.sourcePath, '.eipaper')
    const outputPath = await resolveUniqueDocxPath(request, sourcePath)
    const notesPath = path.join(
      path.dirname(outputPath),
      `${path.basename(sourcePath, path.extname(sourcePath))}.eipaper-migration-notes.md`
    )
    const parsed = parseEIPaperJson(await fs.promises.readFile(sourcePath, 'utf8'), sourcePath)
    const warnings: MigrationWarning[] = []
    const comments: ICommentOptions[] = []
    const mappedIds = new Set<string>()
    const blocks = projectMarkdownBlocks(parsed.markdown || parsed.bodyText)
    const children = buildDocxBlocks({
      annotations: parsed.annotations,
      blocks,
      comments,
      eipaperPath: sourcePath,
      mappedIds,
      warnings
    })

    const doc = new Document({
      creator: 'EasyIdea',
      title: parsed.meta?.title || path.basename(outputPath, path.extname(outputPath)),
      comments: {
        children: comments
      },
      features: {
        trackRevisions: true
      },
      sections: [
        {
          children
        }
      ]
    })

    const buffer = await Packer.toBuffer(doc)
    await fs.promises.mkdir(path.dirname(outputPath), { recursive: true })
    await fs.promises.writeFile(outputPath, buffer)
    const writtenNotesPath = await writeMigrationNotes({
      annotations: parsed.annotations,
      mappedIds,
      notesPath,
      outputPath,
      sourcePath,
      warnings
    })

    logger.info('Migrated EIPaper to DOCX', {
      sourcePath,
      outputPath,
      annotationCount: parsed.annotations.length,
      migratedAnnotationCount: mappedIds.size,
      warningCount: warnings.length
    })

    return {
      success: true,
      sourcePath,
      outputPath,
      notesPath: writtenNotesPath,
      migratedAnnotationCount: mappedIds.size,
      unmappedAnnotationCount: parsed.annotations.length - mappedIds.size,
      warningCount: warnings.length,
      warnings: warnings.map((warning) => `[${warning.kind}] ${warning.detail}`)
    }
  }

  async importReport(request: WritingDocxReportImportRequest): Promise<WritingDocxReportImportResult> {
    const filePath = assertAbsoluteExistingFile(request.filePath, '.docx')
    const reportPath = assertAbsoluteExistingFile(request.reportPath)
    const providedOriginalText = normalizeLineEndings(request.originalText || '')
    const originalText = providedOriginalText || readDocxBodyText(filePath)
    const originalTextSource = providedOriginalText ? 'request' : 'docx-xml'
    const kind: EIPaperAnnotationKind = request.kind === 'ai_rate' ? 'ai_rate' : 'plagiarism'
    const result = await eipaperImportService.importReport({
      filePath: reportPath,
      sourcePath: reportPath,
      kind,
      originalText
    })
    let targets = result.annotations
      .map((annotation) => annotationToReviewTarget(filePath, annotation, originalText))
      .filter((target) => kind !== 'ai_rate' || typeof target.score !== 'number' || target.score >= 30)
    let matchedByFallback = false
    const fallbackTargets = buildFallbackReportTargets({
      kind,
      originalText,
      reportText: result.reportText,
      unmatchedBlocks: result.unmatchedBlocks
    })
    const preferAiRateFallback =
      kind === 'ai_rate' && fallbackTargets.length >= Math.max(1, Math.min(targets.length, 8))
    if (fallbackTargets.length && (shouldUseFallbackTargets(targets, originalText, kind) || preferAiRateFallback)) {
      targets = fallbackTargets.map((target) =>
        fallbackTargetToReviewTarget(filePath, target, kind, originalText, reportPath)
      )
      matchedByFallback = true
    }

    logger.info('Imported DOCX detection report targets', {
      filePath,
      reportPath,
      kind,
      originalTextLength: originalText.length,
      originalTextSource,
      fallbackTargetCount: fallbackTargets.length,
      matchedByFallback,
      targetCount: targets.length,
      unmatchedCount: matchedByFallback
        ? Math.max(0, result.unmatchedBlocks.length - fallbackTargets.length)
        : result.unmatchedBlocks.length,
      firstTargets: targets.slice(0, 5).map((target) => ({
        id: target.id,
        range: target.range,
        textLength: target.text.length,
        reportExcerptLength:
          typeof target.metadata?.reportExcerpt === 'string' ? target.metadata.reportExcerpt.length : 0,
        score: target.score,
        riskLevel: target.riskLevel
      }))
    })

    return {
      success: true,
      filePath,
      reportPath,
      reportKind: kind,
      targets,
      unmatchedBlocks: matchedByFallback
        ? result.unmatchedBlocks.slice(Math.min(result.unmatchedBlocks.length, fallbackTargets.length))
        : result.unmatchedBlocks,
      notes: matchedByFallback
        ? [
            `提取报告片段 ${fallbackTargets.length} 个，匹配正文标注 ${targets.length} 个。`,
            result.unmatchedBlocks.length > fallbackTargets.length
              ? `未匹配片段 ${result.unmatchedBlocks.length - fallbackTargets.length} 个。`
              : ''
          ].filter(Boolean)
        : result.notes,
      reportText: result.reportText
    }
  }
}

export const writingDocxMigrationService = new WritingDocxMigrationService()
