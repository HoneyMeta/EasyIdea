import { db } from '@renderer/databases'
import { buildPaddlePreviewText, parsePdfWithOfficialPaddleOcr } from '@renderer/services/PaddleOcrOfficialService'
import type { Reference } from '@renderer/types/easyidea'
import { PDFDocument } from 'pdf-lib'
import { v4 as uuid } from 'uuid'

export type ProgressCallback = (progress: number, stage: string) => void

export interface ExtractedPdfMetadata {
  title?: string
  abstract?: string
  authors?: string[]
  year?: string
  doi?: string
  keywords?: string[]
}

export interface ParsedPdfAssets {
  fullText: string
  plainText?: string
  parsedText: string
  parsedTextPath?: string
  parsedMarkdownPath?: string
  fullTextLength: number
  imagesDir?: string
  imageCount?: number
  imagePathsJson?: string
}

function getPathSeparator(filePath: string): string {
  return filePath.includes('\\') ? '\\' : '/'
}

function getBaseFileName(filePath: string): string {
  return filePath.split(/[\\/]/).pop() || filePath
}

function getPdfFallbackTitle(filePath: string): string {
  return getBaseFileName(filePath).replace(/\.pdf$/i, '') || 'Untitled'
}

const PDF_METADATA_READ_LIMIT_BYTES = 80 * 1024 * 1024

function normalizePdfMetadataText(value: unknown): string {
  return String(value ?? '')
    .replaceAll('\u0000', '')
    .replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function uniqueMetadataStrings(values: unknown[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of values) {
    const normalized = normalizePdfMetadataText(value)
    if (!normalized) continue
    const key = normalized.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(normalized)
  }
  return result
}

function parseMetadataYear(value: unknown): string {
  if (value instanceof Date && Number.isFinite(value.getFullYear())) {
    const year = value.getFullYear()
    return year >= 1500 && year <= 2600 ? String(year) : ''
  }
  if (value === undefined || value === null) return ''
  const text = normalizePdfMetadataText(value)
  const pdfDateMatch = text.match(/D:?([12]\d{3})/)
  if (pdfDateMatch) return pdfDateMatch[1]
  const genericMatch = text.match(
    /\b(15\d{2}|16\d{2}|17\d{2}|18\d{2}|19\d{2}|20\d{2}|21\d{2}|22\d{2}|23\d{2}|24\d{2}|25\d{2}|26\d{2})\b/
  )
  return genericMatch?.[1] || ''
}

function splitMetadataAuthors(value: unknown): string[] {
  const text = normalizePdfMetadataText(value)
  if (!text) return []
  return uniqueMetadataStrings(
    text
      .replace(/\bet\s+al\.?$/i, '')
      .split(/\s+(?:and|&)\s+|[,;，；、]/i)
      .map((item) => item.trim())
      .filter((item) => item.length >= 2 && item.length <= 96)
  )
}

function splitMetadataKeywords(value: unknown): string[] {
  const text = normalizePdfMetadataText(value)
  if (!text) return []
  return uniqueMetadataStrings(text.split(/[;,，；、\n]+/).map((item) => item.trim()))
}

function findDoiInText(value: unknown): string {
  const text = normalizePdfMetadataText(value)
  const match = text.match(/\b10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i)
  return match?.[0]?.replace(/[.,;)\]}]+$/g, '').toLowerCase() || ''
}

function isUsefulPdfMetadataTitle(title: unknown, fallbackTitle: string): boolean {
  const normalized = normalizePdfMetadataText(title)
  if (normalized.length < 4 || normalized.length > 300) return false
  const lower = normalized.toLowerCase()
  if (['untitled', 'unknown', 'document', 'pdf', 'fulltext'].includes(lower)) return false
  if (/^(microsoft word|powerpoint presentation|latex|pdflatex|untitled document)\b/i.test(normalized)) return false
  if (/^[a-z]:[\\/]/i.test(normalized) || normalized.split(/[\\/]/).length > 2) return false
  return Boolean(fallbackTitle) || Boolean(normalized)
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const normalized = String(base64 || '')
    .replace(/^data:.*?;base64,/, '')
    .replace(/\s+/g, '')
  if (!normalized || typeof globalThis.atob !== 'function') return new Uint8Array()
  const binary = globalThis.atob(normalized)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

function bytesToLatin1(bytes: Uint8Array): string {
  const chunks: string[] = []
  const chunkSize = 0x8000
  for (let index = 0; index < bytes.length; index += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(index, index + chunkSize)))
  }
  return chunks.join('')
}

function buildPdfMetadataProbe(bytes: Uint8Array): string {
  const probeBytes = 2 * 1024 * 1024
  if (bytes.length <= probeBytes * 2) {
    return bytesToLatin1(bytes)
  }
  return `${bytesToLatin1(bytes.subarray(0, probeBytes))}\n${bytesToLatin1(bytes.subarray(bytes.length - probeBytes))}`
}

function decodePdfHexString(value: string): string {
  const hex = value.replace(/[<>\s]/g, '')
  if (!hex || hex.length < 2) return ''
  const bytes: number[] = []
  for (let index = 0; index + 1 < hex.length; index += 2) {
    const byte = Number.parseInt(hex.slice(index, index + 2), 16)
    if (Number.isFinite(byte)) bytes.push(byte)
  }

  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    let decoded = ''
    for (let index = 2; index + 1 < bytes.length; index += 2) {
      decoded += String.fromCharCode((bytes[index] << 8) | bytes[index + 1])
    }
    return decoded
  }

  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    let decoded = ''
    for (let index = 2; index + 1 < bytes.length; index += 2) {
      decoded += String.fromCharCode(bytes[index] | (bytes[index + 1] << 8))
    }
    return decoded
  }

  try {
    return new TextDecoder('utf-8').decode(new Uint8Array(bytes))
  } catch {
    return String.fromCharCode(...bytes)
  }
}

function decodePdfLiteralString(value: string): string {
  const literal = value.replace(/^\(|\)$/g, '')
  return literal.replace(/\\([nrtbf()\\]|[0-7]{1,3}|.)/g, (_match, escaped: string) => {
    if (escaped === 'n') return '\n'
    if (escaped === 'r') return '\r'
    if (escaped === 't') return '\t'
    if (escaped === 'b') return '\b'
    if (escaped === 'f') return '\f'
    if (escaped === '(') return '('
    if (escaped === ')') return ')'
    if (escaped === '\\') return '\\'
    if (/^[0-7]{1,3}$/.test(escaped)) return String.fromCharCode(Number.parseInt(escaped, 8))
    return escaped
  })
}

function extractPdfInfoString(rawText: string, key: string): string {
  const pattern = new RegExp(`/${key}\\s*(\\((?:\\\\.|[^\\\\)]){0,2000}\\)|<[0-9a-fA-F\\s]{2,6000}>)`, 'i')
  const match = rawText.match(pattern)
  if (!match?.[1]) return ''
  const token = match[1]
  const decoded = token.startsWith('<') ? decodePdfHexString(token) : decodePdfLiteralString(token)
  return normalizePdfMetadataText(decoded)
}

function decodeXmlEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (_match, entity: string) => {
    const lower = entity.toLowerCase()
    if (lower === 'amp') return '&'
    if (lower === 'lt') return '<'
    if (lower === 'gt') return '>'
    if (lower === 'quot') return '"'
    if (lower === 'apos') return "'"
    if (lower.startsWith('#x')) return String.fromCharCode(Number.parseInt(lower.slice(2), 16))
    if (lower.startsWith('#')) return String.fromCharCode(Number.parseInt(lower.slice(1), 10))
    return ''
  })
}

function stripXmlTags(value: string): string {
  return normalizePdfMetadataText(decodeXmlEntities(value.replace(/<[^>]+>/g, ' ')))
}

function extractXmpBlock(rawText: string, tagName: string): string {
  const pattern = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]{0,12000}?)</${tagName}>`, 'i')
  return rawText.match(pattern)?.[1] || ''
}

function extractXmpText(rawText: string, tagName: string): string {
  const block = extractXmpBlock(rawText, tagName)
  if (!block) return ''
  const listItem = block.match(/<rdf:li\b[^>]*>([\s\S]{0,4000}?)<\/rdf:li>/i)?.[1]
  return stripXmlTags(listItem || block)
}

function extractXmpList(rawText: string, tagName: string): string[] {
  const block = extractXmpBlock(rawText, tagName)
  if (!block) return []
  const items = Array.from(block.matchAll(/<rdf:li\b[^>]*>([\s\S]{0,4000}?)<\/rdf:li>/gi)).map((match) =>
    stripXmlTags(match[1])
  )
  return uniqueMetadataStrings(items.length ? items : [stripXmlTags(block)])
}

async function readPdfMetadataBytes(pdfPath: string): Promise<Uint8Array | null> {
  if (typeof window === 'undefined' || !window.api?.fs?.read) return null
  const stat = window.api.file.statExternal ? await window.api.file.statExternal(pdfPath).catch(() => null) : null
  if (stat?.exists && !stat.isDirectory && stat.size && stat.size > PDF_METADATA_READ_LIMIT_BYTES) {
    return null
  }

  const base64 = await window.api.fs.read(pdfPath, 'base64')
  return typeof base64 === 'string' ? decodeBase64ToBytes(base64) : new Uint8Array(base64)
}

async function extractPdfLibMetadata(bytes: Uint8Array): Promise<ExtractedPdfMetadata & { subject?: string }> {
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true })
  const title = normalizePdfMetadataText(pdfDoc.getTitle())
  const author = normalizePdfMetadataText(pdfDoc.getAuthor())
  const subject = normalizePdfMetadataText(pdfDoc.getSubject())
  const keywords = splitMetadataKeywords(pdfDoc.getKeywords())
  const creationDate = pdfDoc.getCreationDate()
  const modificationDate = pdfDoc.getModificationDate()
  return {
    title,
    authors: splitMetadataAuthors(author),
    abstract: subject.length > 60 ? subject : undefined,
    subject,
    year: parseMetadataYear(creationDate) || parseMetadataYear(modificationDate),
    doi: findDoiInText([title, author, subject, keywords.join('; ')].join(' ')),
    keywords
  }
}

function extractRawPdfMetadata(bytes: Uint8Array): ExtractedPdfMetadata & { subject?: string } {
  const rawText = buildPdfMetadataProbe(bytes)
  const title = extractXmpText(rawText, 'dc:title') || extractPdfInfoString(rawText, 'Title')
  const infoAuthor = extractPdfInfoString(rawText, 'Author')
  const xmpAuthors = extractXmpList(rawText, 'dc:creator')
  const subject = extractXmpText(rawText, 'dc:description') || extractPdfInfoString(rawText, 'Subject')
  const keywords = uniqueMetadataStrings([
    ...splitMetadataKeywords(extractXmpText(rawText, 'pdf:Keywords')),
    ...splitMetadataKeywords(extractPdfInfoString(rawText, 'Keywords'))
  ])
  const date =
    extractXmpText(rawText, 'xmp:CreateDate') ||
    extractXmpText(rawText, 'xmp:ModifyDate') ||
    extractXmpText(rawText, 'dc:date') ||
    extractPdfInfoString(rawText, 'CreationDate') ||
    extractPdfInfoString(rawText, 'ModDate')
  const doi = findDoiInText([title, infoAuthor, xmpAuthors.join('; '), subject, keywords.join('; ')].join(' '))

  return {
    title,
    authors: xmpAuthors.length ? xmpAuthors : splitMetadataAuthors(infoAuthor),
    abstract: subject.length > 60 ? subject : undefined,
    subject,
    year: parseMetadataYear(date),
    doi,
    keywords
  }
}

function getReferencesDir(projectDataPath?: string): string | null {
  if (!projectDataPath) return null
  const sep = getPathSeparator(projectDataPath)
  return `${projectDataPath}${sep}references`
}

function getReferencePdfStorageDir(projectDataPath?: string, referenceId?: string): string | null {
  const referencesDir = getReferencesDir(projectDataPath)
  if (!referencesDir || !referenceId) return null
  const sep = getPathSeparator(referencesDir)
  return `${referencesDir}${sep}pdfs${sep}${referenceId}`
}

function getLegacyReferenceMarkdownPath(projectDataPath?: string, referenceId?: string): string | null {
  const referencesDir = getReferencesDir(projectDataPath)
  if (!referencesDir || !referenceId) return null
  const sep = getPathSeparator(referencesDir)
  return `${referencesDir}${sep}${referenceId}_parsed.md`
}

function getLegacyReferenceImagesDir(projectDataPath?: string, referenceId?: string): string | null {
  const referencesDir = getReferencesDir(projectDataPath)
  if (!referencesDir || !referenceId) return null
  const sep = getPathSeparator(referencesDir)
  return `${referencesDir}${sep}${referenceId}_images`
}

function getOfficialReferenceOutputDir(projectDataPath?: string, referenceId?: string): string | null {
  const referencesDir = getReferencesDir(projectDataPath)
  if (!referencesDir || !referenceId) return null
  const sep = getPathSeparator(referencesDir)
  return `${referencesDir}${sep}${referenceId}_paddleocr`
}

function getLegacyLocalTextOutputDir(projectDataPath?: string, referenceId?: string): string | null {
  const referencesDir = getReferencesDir(projectDataPath)
  if (!referencesDir || !referenceId) return null
  const sep = getPathSeparator(referencesDir)
  return `${referencesDir}${sep}${referenceId}_pdf_text`
}

function normalizeComparablePath(filePath: string | undefined): string {
  return String(filePath || '')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .toLowerCase()
}

function isPathInside(parentPath: string | undefined, childPath: string | undefined): boolean {
  const normalizedParent = normalizeComparablePath(parentPath)
  const normalizedChild = normalizeComparablePath(childPath)
  if (!normalizedParent || !normalizedChild) {
    return false
  }

  return normalizedChild === normalizedParent || normalizedChild.startsWith(`${normalizedParent}/`)
}

async function cleanupGeneratedAssets(parsedTextPath?: string, imagesDir?: string): Promise<void> {
  if (parsedTextPath) {
    await window.api.file.deleteExternalFile(parsedTextPath).catch(() => undefined)
  }
  if (imagesDir) {
    await window.api.file.deleteExternalDir(imagesDir).catch(() => undefined)
  }
}

export async function persistReferencePdf(params: {
  referenceId: string
  pdfPath: string
  projectDataPath?: string
}): Promise<string> {
  const { referenceId, pdfPath, projectDataPath } = params
  const storageDir = getReferencePdfStorageDir(projectDataPath, referenceId)
  if (!storageDir) {
    return pdfPath
  }

  const sourceFileName = getBaseFileName(pdfPath)
  const sep = getPathSeparator(storageDir)
  const managedPdfPath = `${storageDir}${sep}${sourceFileName}`
  if (normalizeComparablePath(pdfPath) === normalizeComparablePath(managedPdfPath)) {
    return managedPdfPath
  }

  await window.api.file.deleteExternalDir(storageDir).catch(() => undefined)
  await window.api.file.mkdir(storageDir)
  const copiedPaths = await window.api.file.copyExternalEntries([pdfPath], storageDir, 'overwrite')
  return copiedPaths[0] || managedPdfPath
}

export async function attachPdfToReference(params: {
  referenceId: string
  pdfPath: string
  projectDataPath?: string
  clearParsedAssets?: boolean
}): Promise<string> {
  const storedPdfPath = await persistReferencePdf(params)
  if (params.clearParsedAssets) {
    await clearReferenceParsedAssets({
      referenceId: params.referenceId,
      projectDataPath: params.projectDataPath
    })
  }

  await db.references.update(params.referenceId, { pdfPath: storedPdfPath })
  return storedPdfPath
}

export async function clearReferenceParsedAssets(params: {
  referenceId: string
  projectDataPath?: string
}): Promise<void> {
  const existingReference = await db.references.get(params.referenceId)
  if (!existingReference) return

  const officialOutputDir = getOfficialReferenceOutputDir(params.projectDataPath, params.referenceId)
  const legacyLocalTextOutputDir = getLegacyLocalTextOutputDir(params.projectDataPath, params.referenceId)
  const legacyMarkdownPath = getLegacyReferenceMarkdownPath(params.projectDataPath, params.referenceId)
  const legacyImagesDir = getLegacyReferenceImagesDir(params.projectDataPath, params.referenceId)
  const existingParsedPath = existingReference.parsedMarkdownPath || existingReference.parsedTextPath

  const shouldCleanupParsedText =
    isPathInside(officialOutputDir || undefined, existingParsedPath) ||
    isPathInside(legacyLocalTextOutputDir || undefined, existingParsedPath) ||
    normalizeComparablePath(existingParsedPath) === normalizeComparablePath(legacyMarkdownPath || undefined)

  const shouldCleanupImagesDir =
    normalizeComparablePath(existingReference.imagesDir) === normalizeComparablePath(officialOutputDir || undefined) ||
    normalizeComparablePath(existingReference.imagesDir) ===
      normalizeComparablePath(legacyLocalTextOutputDir || undefined) ||
    normalizeComparablePath(existingReference.imagesDir) === normalizeComparablePath(legacyImagesDir || undefined)

  if (shouldCleanupParsedText || shouldCleanupImagesDir) {
    await cleanupGeneratedAssets(
      shouldCleanupParsedText ? existingParsedPath : undefined,
      shouldCleanupImagesDir ? existingReference.imagesDir : undefined
    )
  }

  await db.references.update(params.referenceId, {
    parsedText: '',
    parsedTextPath: '',
    parsedMarkdownPath: '',
    fullTextLength: 0,
    imagesDir: '',
    imageCount: 0,
    imagePathsJson: '',
    importStatus: undefined,
    importStage: undefined,
    importProgress: 0,
    importError: '',
    importStartedAt: undefined,
    importCompletedAt: undefined,
    readerState: 'idle',
    readerArtifactsPath: '',
    readerGeneratedAt: '',
    readerSourceHash: '',
    readerError: '',
    readerJobState: 'idle',
    readerJobStage: 'idle',
    readerProgress: 0,
    readerJobId: ''
  })
}
function normalizeMetadataLine(line: string): string {
  return String(line || '')
    .replace(/\s+/g, ' ')
    .trim()
}

function stripAffiliationLatexNoise(line: string): string {
  return normalizeMetadataLine(line)
    .replace(/\$\s*\^\{[^}]{1,16}\}\s*\$/g, ' ')
    .replace(/\^\{[^}]{1,16}\}/g, ' ')
    .replace(/\^[a-z0-9]{1,3}\b/gi, ' ')
    .replace(/[†‡§*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function isLikelyAffiliationLine(line: string): boolean {
  const normalized = stripAffiliationLatexNoise(line).toLowerCase()
  if (!normalized) {
    return false
  }

  const keywords = [
    'university',
    'department',
    'institute',
    'laboratory',
    'school',
    'college',
    'faculty',
    'academy',
    'hospital',
    'center',
    'centre',
    'road',
    'street',
    'city',
    'province',
    'china',
    'email',
    'correspond',
    'postal',
    'state key'
  ]

  return (
    keywords.some((keyword) => normalized.includes(keyword)) ||
    /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/i.test(normalized) ||
    /\b\d{5,6}\b/.test(normalized)
  )
}

function isLikelyAuthorLine(line: string): boolean {
  const normalized = stripAffiliationLatexNoise(line)
  if (!normalized) {
    return false
  }
  if (/@/.test(normalized)) {
    return true
  }

  const commaSeparatedNames = normalized
    .split(/,\s*/)
    .map((item) => item.trim())
    .filter((item) => /^[A-Z][A-Za-z'’.-]+(?:\s+[A-Z][A-Za-z'’.-]+){0,3}$/.test(item))

  if (commaSeparatedNames.length >= 2) {
    return true
  }

  const andSeparatedNames = normalized
    .split(/\s+(?:and|&)\s+/i)
    .map((item) => item.trim())
    .filter((item) => /^[A-Z][A-Za-z'’.-]+(?:\s+[A-Z][A-Za-z'’.-]+){0,3}$/.test(item))

  return andSeparatedNames.length >= 2
}

function sanitizeExtractedTitleCandidate(line: string): string {
  return stripAffiliationLatexNoise(line)
    .replace(/^[,;:·•]+/, '')
    .replace(/[,;:·•]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function scoreTitleCandidate(line: string): number {
  const cleaned = sanitizeExtractedTitleCandidate(line)
  if (!cleaned) {
    return Number.NEGATIVE_INFINITY
  }
  if (cleaned.length < 20 || cleaned.length > 240) {
    return Number.NEGATIVE_INFINITY
  }
  if (/\b(?:abstract|keywords?|introduction)\b/i.test(cleaned)) {
    return Number.NEGATIVE_INFINITY
  }
  if (isLikelyAffiliationLine(line) || isLikelyAuthorLine(line)) {
    return Number.NEGATIVE_INFINITY
  }

  const words = cleaned.split(/\s+/).filter(Boolean)
  let score = 0
  score += cleaned.length >= 40 ? 3 : 1
  score += words.length >= 6 ? 3 : 0
  score += words.length <= 24 ? 1 : 0
  score += /[A-Za-z]/.test(cleaned) ? 1 : 0
  score += !/[.!?;,]$/.test(cleaned) ? 1 : 0
  score -= (cleaned.match(/\d/g) || []).length > 8 ? 2 : 0
  score -= /[_@]/.test(cleaned) ? 4 : 0
  score -= /^signal processing$/i.test(cleaned) ? 4 : 0
  return score
}

export function extractTitleAndAbstractFromParsedText(parsedText: string): ExtractedPdfMetadata {
  const lines = parsedText.split(/\r?\n/).map(normalizeMetadataLine).filter(Boolean)
  let title = ''
  let abstract = ''
  const authors: string[] = []

  const titleCandidateLines: string[] = []
  for (const line of lines.slice(0, 16)) {
    if (/\b(?:abstract|keywords?)\b/i.test(line)) {
      break
    }
    titleCandidateLines.push(line)
  }

  let bestTitleScore = Number.NEGATIVE_INFINITY
  titleCandidateLines.forEach((line) => {
    if (!authors.length && isLikelyAuthorLine(line)) {
      authors.push(
        ...stripAffiliationLatexNoise(line)
          .split(/,\s*/)
          .map((item) => item.trim())
          .filter((item) => /^[A-Z][A-Za-z'’.-]+(?:\s+[A-Z][A-Za-z'’.-]+){0,3}$/.test(item))
      )
    }

    const score = scoreTitleCandidate(line)
    if (score > bestTitleScore) {
      bestTitleScore = score
      title = sanitizeExtractedTitleCandidate(line)
    }
  })

  if (bestTitleScore < 4) {
    title = ''
  }

  const abstractIndex = parsedText.toLowerCase().indexOf('abstract')
  if (abstractIndex !== -1) {
    const afterAbstract = parsedText.substring(abstractIndex + 8, abstractIndex + 5000)
    const cleaned = afterAbstract.replace(/^[:\s\n]+/, '')
    const endMatch = cleaned.match(
      /\n\s*(?:keywords|key\s*words|introduction|1\s*\.\s+[A-Z]|1\s+introduction|I\.\s+|CCS\s+Concepts|Categories|Index\s+Terms|©|\d{4}\s+IEEE)/i
    )

    if (endMatch && endMatch.index !== undefined) {
      abstract = cleaned.substring(0, endMatch.index).trim().replace(/\s+/g, ' ')
    } else {
      const doubleNewline = cleaned.indexOf('\n\n\n')
      if (doubleNewline > 50) {
        abstract = cleaned.substring(0, doubleNewline).trim().replace(/\s+/g, ' ')
      } else {
        abstract = cleaned.substring(0, 2000).trim().replace(/\s+/g, ' ')
      }
    }
  }

  return {
    title: title || undefined,
    abstract: abstract || undefined,
    authors
  }
}
export async function previewPdfMetadata(pdfPath: string): Promise<ExtractedPdfMetadata & { fullText: string }> {
  const fallbackTitle = getPdfFallbackTitle(pdfPath)
  const fallbackMetadata: ExtractedPdfMetadata & { fullText: string } = {
    fullText: '',
    title: fallbackTitle
  }

  try {
    const bytes = await readPdfMetadataBytes(pdfPath)
    if (!bytes?.length) return fallbackMetadata

    const pdfLibMetadata = await extractPdfLibMetadata(bytes).catch((): ExtractedPdfMetadata => ({}))
    const rawMetadata = extractRawPdfMetadata(bytes)
    const metadata: ExtractedPdfMetadata = {
      title: pdfLibMetadata.title || rawMetadata.title,
      abstract: pdfLibMetadata.abstract || rawMetadata.abstract,
      authors: pdfLibMetadata.authors?.length ? pdfLibMetadata.authors : rawMetadata.authors,
      year: pdfLibMetadata.year || rawMetadata.year,
      doi: pdfLibMetadata.doi || rawMetadata.doi,
      keywords: pdfLibMetadata.keywords?.length ? pdfLibMetadata.keywords : rawMetadata.keywords
    }
    const title = isUsefulPdfMetadataTitle(metadata.title, fallbackTitle)
      ? normalizePdfMetadataText(metadata.title)
      : fallbackTitle
    return {
      fullText: '',
      title,
      abstract: metadata.abstract,
      authors: metadata.authors?.length ? metadata.authors : undefined,
      year: metadata.year,
      doi: metadata.doi,
      keywords: metadata.keywords?.length ? metadata.keywords : undefined
    }
  } catch {
    return fallbackMetadata
  }
}

export async function buildLazyPdfReferenceMetadata(pdfPath: string): Promise<ExtractedPdfMetadata> {
  const metadata = await previewPdfMetadata(pdfPath)
  return {
    title: metadata.title || getPdfFallbackTitle(pdfPath),
    abstract: metadata.abstract,
    authors: metadata.authors,
    year: metadata.year,
    doi: metadata.doi,
    keywords: metadata.keywords
  }
}

export async function parsePdfAndUpdateReference(params: {
  referenceId: string
  pdfPath: string
  projectDataPath?: string
  onProgress?: ProgressCallback
}): Promise<ParsedPdfAssets> {
  const { referenceId, pdfPath, projectDataPath, onProgress } = params

  onProgress?.(3, 'preparing_parse')
  const existingReference = await db.references.get(referenceId)
  const officialOutputDir = getOfficialReferenceOutputDir(projectDataPath, referenceId)
  const legacyLocalTextOutputDir = getLegacyLocalTextOutputDir(projectDataPath, referenceId)
  const legacyMarkdownPath = getLegacyReferenceMarkdownPath(projectDataPath, referenceId)
  const legacyImagesDir = getLegacyReferenceImagesDir(projectDataPath, referenceId)
  const existingParsedPath = existingReference?.parsedMarkdownPath || existingReference?.parsedTextPath

  const shouldCleanupParsedText =
    isPathInside(officialOutputDir || undefined, existingParsedPath) ||
    isPathInside(legacyLocalTextOutputDir || undefined, existingParsedPath) ||
    normalizeComparablePath(existingParsedPath) === normalizeComparablePath(legacyMarkdownPath || undefined)

  const shouldCleanupImagesDir =
    normalizeComparablePath(existingReference?.imagesDir) === normalizeComparablePath(officialOutputDir || undefined) ||
    normalizeComparablePath(existingReference?.imagesDir) ===
      normalizeComparablePath(legacyLocalTextOutputDir || undefined) ||
    normalizeComparablePath(existingReference?.imagesDir) === normalizeComparablePath(legacyImagesDir || undefined)

  if (shouldCleanupParsedText || shouldCleanupImagesDir) {
    await cleanupGeneratedAssets(
      shouldCleanupParsedText ? existingParsedPath : undefined,
      shouldCleanupImagesDir ? existingReference?.imagesDir : undefined
    )
  }

  const result = await parsePdfWithOfficialPaddleOcr({
    referenceId,
    pdfPath,
    projectDataPath,
    onProgress
  })

  const previewText = buildPaddlePreviewText(result.combinedMarkdown)
  const assets: ParsedPdfAssets = {
    fullText: result.combinedMarkdown,
    plainText: result.plainText,
    parsedText: previewText,
    parsedTextPath: result.markdownPath,
    parsedMarkdownPath: result.markdownPath,
    fullTextLength: result.combinedMarkdown.length,
    imagesDir: result.outputDir,
    imageCount: result.imagePaths.length,
    imagePathsJson: result.imagePaths.length > 0 ? JSON.stringify(result.imagePaths) : undefined
  }

  await db.references.update(referenceId, {
    parsedText: assets.parsedText,
    parsedTextPath: assets.parsedTextPath,
    parsedMarkdownPath: assets.parsedMarkdownPath,
    fullTextLength: assets.fullTextLength,
    imagesDir: assets.imagesDir,
    imageCount: assets.imageCount,
    imagePathsJson: assets.imagePathsJson
  })

  onProgress?.(100, 'completed')
  return assets
}

export async function smartImportPdfReference(params: {
  projectId: string
  pdfPath: string
  projectDataPath?: string
  importance?: number
  title?: string
  onProgress?: ProgressCallback
}): Promise<{ reference: Reference; metadata: ExtractedPdfMetadata; fullText: string }> {
  const { projectId, pdfPath, projectDataPath, importance = 5, title, onProgress } = params
  const now = new Date().toISOString()
  const referenceId = uuid()
  const storedPdfPath = await persistReferencePdf({
    referenceId,
    pdfPath,
    projectDataPath
  })

  const reference: Reference = {
    id: referenceId,
    projectId,
    title: title || getPdfFallbackTitle(pdfPath),
    authorsJson: '[]',
    abstract: '',
    importance,
    pdfPath: storedPdfPath,
    createdAt: now
  }

  await db.references.add(reference)

  let parsedTextPath: string | undefined
  let imagesDir: string | undefined

  try {
    const parsedAssets = await parsePdfAndUpdateReference({
      referenceId,
      pdfPath: storedPdfPath,
      projectDataPath,
      onProgress: onProgress
        ? (progress, stage) => {
            onProgress(Math.round(progress * 0.95), stage)
          }
        : undefined
    })
    parsedTextPath = parsedAssets.parsedTextPath
    imagesDir = parsedAssets.imagesDir

    onProgress?.(97, 'extracting_metadata')
    const metadata = extractTitleAndAbstractFromParsedText(parsedAssets.plainText || parsedAssets.parsedText)
    const updates: Partial<Reference> = {}
    if (metadata.title) updates.title = metadata.title
    if (metadata.abstract) updates.abstract = metadata.abstract
    if (metadata.authors && metadata.authors.length > 0) {
      updates.authorsJson = JSON.stringify(metadata.authors)
    }
    if (Object.keys(updates).length > 0) {
      await db.references.update(referenceId, updates)
    }

    const finalReference = (await db.references.get(referenceId)) || { ...reference, ...updates }
    onProgress?.(100, 'completed')
    return {
      reference: finalReference,
      metadata,
      fullText: parsedAssets.fullText
    }
  } catch (error) {
    await db.references.delete(referenceId).catch(() => undefined)
    await cleanupGeneratedAssets(parsedTextPath, imagesDir)
    throw error
  }
}

export async function lazyImportPdfReference(params: {
  projectId: string
  pdfPath: string
  projectDataPath?: string
  importance?: number
  title?: string
  onProgress?: ProgressCallback
}): Promise<{ reference: Reference; metadata: ExtractedPdfMetadata; fullText: string; storedPdfPath: string }> {
  const { projectId, pdfPath, projectDataPath, importance = 5, title, onProgress } = params
  const now = new Date().toISOString()
  const referenceId = uuid()

  onProgress?.(8, 'preparing_reference')
  const storedPdfPath = await persistReferencePdf({
    referenceId,
    pdfPath,
    projectDataPath
  })

  const metadata: ExtractedPdfMetadata = await buildLazyPdfReferenceMetadata(pdfPath)
  if (title) {
    metadata.title = title
  }
  const reference: Reference = {
    id: referenceId,
    projectId,
    title: metadata.title,
    authorsJson: metadata.authors?.length ? JSON.stringify(metadata.authors) : '[]',
    abstract: metadata.abstract || '',
    importance,
    pdfPath: storedPdfPath,
    year: metadata.year,
    doi: metadata.doi,
    keywords: metadata.keywords,
    createdAt: now
  }

  await db.references.add(reference)
  onProgress?.(100, 'completed')

  return {
    reference,
    metadata,
    fullText: '',
    storedPdfPath
  }
}
