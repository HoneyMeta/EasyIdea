import { toFileRenderUri } from '@renderer/services/AssetReferenceService'
import type {
  EIPaperAnnotation,
  EIPaperAnnotationKind,
  EIPaperAnnotationOrigin,
  EIPaperAnnotationStatus,
  EIPaperDocxAsset,
  EIPaperReportImportProgress,
  EIPaperReportImportResult,
  EIPaperRiskLevel,
  EIPaperSectionRange
} from '@shared/eipaper'
import { v4 as uuid } from 'uuid'

export const EIPAPER_EXTENSION = '.eipaper'
export const EIPAPER_PROPOSAL_EVENT = 'easyidea:eipaper-proposal-saved'

export type {
  EIPaperAnnotation,
  EIPaperAnnotationKind,
  EIPaperAnnotationOrigin,
  EIPaperAnnotationStatus,
  EIPaperReportImportProgress,
  EIPaperReportImportResult,
  EIPaperRiskLevel,
  EIPaperSectionRange
}

export type EIPaperReduceMode = 'light' | 'medium' | 'deep'

export interface EIPaperMarkdownProjectionSegment {
  markdownEnd: number
  markdownStart: number
  textEnd: number
  textStart: number
}

export interface EIPaperMarkdownProjection {
  lineOffsets: number[]
  segments: EIPaperMarkdownProjectionSegment[]
  text: string
}

export interface EIPaperPolishableParagraphRange {
  end: number
  markdownEnd: number
  markdownStart: number
  selectedText: string
  start: number
}

export type EIPaperTextBlockKind = 'heading' | 'paragraph'

export interface EIPaperTextBlockRange {
  end: number
  index: number
  kind: EIPaperTextBlockKind
  level?: number
  lineEnd: number
  lineStart: number
  markdownEnd: number
  markdownStart: number
  selectedText: string
  start: number
}

export interface EIPaperProposalTextBlockSplit {
  end: number
  replacementText: string
  sourceText: string
  start: number
}

export interface EIPaperDocument {
  kind: 'easyidea.paper'
  version: 3
  meta: {
    title: string
    sourcePath?: string
    importedAt?: string
    lastSavedAt: string
  }
  markdown: string
  bodyText: string
  sections: EIPaperSectionRange[]
  annotations: EIPaperAnnotation[]
  uiState: {
    activeAnnotationId: string | null
    activeSectionId: string | null
  }
}

export type EIPaperProposalSavedEventDetail = {
  document: EIPaperDocument
  filePath: string
  targetId: string
}

const HEADING_MARKDOWN_PATTERN = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/
const TABLE_SEPARATOR_PATTERN = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/
const IMAGE_BLOCK_PATTERN = /^!\[([^\]]*)\]\(([^)\n]+)\)$/
const HTML_IMAGE_BLOCK_PATTERN = /^<img\b[^>]*>/i
const POLISHABLE_PARAGRAPH_MIN_LENGTH = 12

function normalizeText(value: string): string {
  return String(value || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u0000/g, '')
}

function isTableStartLine(lines: string[], index: number): boolean {
  return /^\s*\|.*\|\s*$/.test(lines[index] || '') && TABLE_SEPARATOR_PATTERN.test(lines[index + 1] || '')
}

function isPolishableStandaloneBlockLine(line: string): boolean {
  const trimmed = line.trim()
  return (
    !trimmed ||
    HEADING_MARKDOWN_PATTERN.test(trimmed) ||
    trimmed.startsWith('$$') ||
    isMarkdownImageLine(trimmed) ||
    HTML_IMAGE_BLOCK_PATTERN.test(trimmed)
  )
}

function isMarkdownImageLine(value: string): boolean {
  return IMAGE_BLOCK_PATTERN.test(String(value || '').trim())
}

function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function sanitizeFileSegment(value: string, fallback: string): string {
  const sanitized = String(value || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .trim()
  return sanitized || fallback
}

function basename(filePath: string): string {
  return (
    String(filePath || '')
      .split(/[\\/]/)
      .pop() || ''
  )
}

function normalizeImageBlockSpacing(markdown: string): string {
  return String(markdown || '').replace(/(!\[[^\]\n]+\]\([^)\n]+\))\s*(?=!\[[^\]\n]+\]\([^)\n]+\))/g, '$1\n\n')
}

function stableSectionId(level: number, title: string, occurrence: number): string {
  const normalizedTitle = normalizeComparableBlockText(title).replace(/\s+/g, '-').slice(0, 72)
  return `section:${level}:${encodeURIComponent(normalizedTitle || 'untitled')}:${occurrence}`
}

function joinPath(basePath: string, segment: string): string {
  const separator = basePath.includes('\\') ? '\\' : '/'
  return `${basePath.replace(/[\\/]+$/, '')}${separator}${segment.replace(/^[/\\]+/, '')}`
}

function getParentPath(filePath: string): string {
  const normalized = String(filePath || '')
  const separatorIndex = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
  return separatorIndex >= 0 ? normalized.slice(0, separatorIndex) : ''
}

function getPathExtension(filePath: string): string {
  const name =
    String(filePath || '')
      .split(/[\\/]/)
      .pop() || ''
  const match = name.match(/(\.[A-Za-z0-9]+)(?:[?#].*)?$/)
  return match?.[1]?.toLowerCase() || ''
}

function stripWrappingAngles(value: string): string {
  const trimmed = String(value || '').trim()
  const match = trimmed.match(/^<(.+)>$/)
  return match?.[1]?.trim() || trimmed
}

function decodeFileUriToPath(source: string): string {
  const trimmed = stripWrappingAngles(source)
  try {
    const url = new URL(trimmed)
    if (url.protocol === 'file:') {
      const decodedPath = decodeURIComponent(url.pathname)
      return decodedPath.replace(/^\/([A-Za-z]:\/)/, '$1')
    }
  } catch {
    // Fall back to a conservative string decoder below.
  }

  const withoutScheme = trimmed.replace(/^file:\/+/i, '')
  const windowsPath = withoutScheme.replace(/^\/([A-Za-z]:\/)/, '$1')
  try {
    return decodeURIComponent(windowsPath)
  } catch {
    return windowsPath
  }
}

function imageExtensionFromMime(mime?: string | null): string {
  const normalizedMime = String(mime || '').toLowerCase()
  if (normalizedMime.includes('jpeg') || normalizedMime.includes('jpg')) return '.jpg'
  if (normalizedMime.includes('gif')) return '.gif'
  if (normalizedMime.includes('webp')) return '.webp'
  if (normalizedMime.includes('svg')) return '.svg'
  if (normalizedMime.includes('bmp')) return '.bmp'
  return '.png'
}

function escapeLatexText(value: string): string {
  return String(value || '')
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/&/g, '\\&')
    .replace(/%/g, '\\%')
    .replace(/\$/g, '\\$')
    .replace(/#/g, '\\#')
    .replace(/_/g, '\\_')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\^/g, '\\textasciicircum{}')
    .replace(/~/g, '\\textasciitilde{}')
}

function escapeLatexRequiredArgument(value: string): string {
  return escapeLatexText(value)
}

function latexDetokenizedPath(filePath: string): string {
  return `\\detokenize{${String(filePath || '').replace(/\\/g, '/')}}`
}

function latexImageBlock(imagePath: string, altText?: string): string {
  const caption = String(altText || '').trim()
  return [
    '\\begin{figure}[htbp]',
    '\\centering',
    `\\includegraphics[width=0.92\\linewidth]{${latexDetokenizedPath(imagePath)}}`,
    caption ? `\\caption{${escapeLatexRequiredArgument(caption)}}` : '',
    '\\end{figure}'
  ]
    .filter(Boolean)
    .join('\n')
}

function latexInlineImage(imagePath: string): string {
  return `\\includegraphics[height=1.4em]{${latexDetokenizedPath(imagePath)}}`
}

function hashPathSegment(value: string): string {
  let hash = 0
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0
  }
  return hash.toString(36)
}

function sanitizeLatexAssetDirectoryBaseName(value: string, fallbackSeed: string): string {
  const sanitized = sanitizeFileSegment(value, 'paper')
    .replace(/[{}]/g, '_')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return sanitized || `eipaper-${hashPathSegment(fallbackSeed)}`
}

function shouldResolveLocalImageSource(source: string): boolean {
  const trimmed = String(source || '').trim()
  return Boolean(
    trimmed &&
      !/^(data:|https?:\/\/|file:\/\/\/?|eipaper-asset:\/\/)/i.test(trimmed) &&
      !/^[A-Za-z]:[\\/]/.test(trimmed) &&
      !trimmed.startsWith('/') &&
      !trimmed.startsWith('\\')
  )
}

function resolveEIPaperExportImageSource(source: string, filePath: string): string {
  const trimmed = String(source || '').trim()
  const angleWrapped = trimmed.match(/^<(.+)>$/)
  const sourceValue = angleWrapped?.[1] || trimmed
  if (!shouldResolveLocalImageSource(sourceValue)) return source
  const parentPath = getParentPath(filePath)
  if (!parentPath) return source
  const resolvedSource = toFileRenderUri(joinPath(parentPath, sourceValue))
  return angleWrapped ? `<${resolvedSource}>` : resolvedSource
}

function prepareEIPaperExportMarkdown(markdown: string, filePath: string): string {
  return String(markdown || '')
    .replace(/!\[([^\]\n]*)\]\(([^)\n]+)\)/g, (match, altText: string, source: string) => {
      const resolvedSource = resolveEIPaperExportImageSource(source, filePath)
      return resolvedSource === source ? match : `![${altText}](${resolvedSource})`
    })
    .replace(/(<img\b[^>]*\bsrc\s*=\s*)(["'])(.*?)\2/gi, (match, prefix: string, quote: string, source: string) => {
      const resolvedSource = resolveEIPaperExportImageSource(source, filePath)
      return resolvedSource === source ? match : `${prefix}${quote}${resolvedSource}${quote}`
    })
}

function decodeDataUrl(dataUrl: string): Uint8Array {
  const base64 = String(dataUrl || '').split(',')[1] || ''
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

type EIPaperLatexAssetContext = {
  assetDirName: string
  assetDirPath: string
  assetIndex: number
  eipaperFilePath: string
  initialized: boolean
}

function createLatexAssetContext(filePath: string): EIPaperLatexAssetContext {
  const parentPath = getParentPath(filePath)
  const baseName = sanitizeLatexAssetDirectoryBaseName(getEIPaperBaseName(filePath), filePath)
  const assetDirName = `${baseName}-latex-assets`
  return {
    assetDirName,
    assetDirPath: joinPath(parentPath || '.', assetDirName),
    assetIndex: 0,
    eipaperFilePath: filePath,
    initialized: false
  }
}

async function ensureLatexAssetDir(context: EIPaperLatexAssetContext) {
  if (context.initialized) return
  await window.api.file.mkdir(context.assetDirPath).catch(() => {})
  context.initialized = true
}

function nextLatexAssetName(context: EIPaperLatexAssetContext, extension: string): string {
  context.assetIndex += 1
  const normalizedExtension = extension.startsWith('.') ? extension : `.${extension || 'png'}`
  return `image-${context.assetIndex}${normalizedExtension || '.png'}`
}

function resolveLatexLocalImagePath(source: string, eipaperFilePath: string): string | null {
  const sourceValue = stripWrappingAngles(source)
  if (!sourceValue || /^eipaper-asset:\/\//i.test(sourceValue) || /^https?:\/\//i.test(sourceValue)) {
    return null
  }
  if (/^file:\/\//i.test(sourceValue)) {
    return decodeFileUriToPath(sourceValue)
  }
  if (/^[A-Za-z]:[\\/]/.test(sourceValue) || sourceValue.startsWith('/') || sourceValue.startsWith('\\')) {
    return sourceValue
  }
  const parentPath = getParentPath(eipaperFilePath)
  return parentPath ? joinPath(parentPath, sourceValue) : sourceValue
}

async function materializeLatexImageSource(source: string, context: EIPaperLatexAssetContext): Promise<string | null> {
  const sourceValue = stripWrappingAngles(source)
  if (!sourceValue) {
    return null
  }

  const dataUrlMatch = sourceValue.match(/^data:(image\/[^;,]+)[^,]*,/i)
  if (dataUrlMatch) {
    await ensureLatexAssetDir(context)
    const assetName = nextLatexAssetName(context, imageExtensionFromMime(dataUrlMatch[1]))
    const assetPath = joinPath(context.assetDirPath, assetName)
    await window.api.file.write(assetPath, decodeDataUrl(sourceValue))
    return `${context.assetDirName}/${assetName}`
  }

  const localImagePath = resolveLatexLocalImagePath(sourceValue, context.eipaperFilePath)
  if (!localImagePath) {
    return null
  }

  const exists = await window.api.file.exists(localImagePath).catch(() => false)
  if (!exists) {
    return null
  }

  const imageData = await window.api.file.base64ExternalImage(localImagePath).catch(() => null)
  if (!imageData?.data) {
    return null
  }

  await ensureLatexAssetDir(context)
  const assetName = nextLatexAssetName(
    context,
    getPathExtension(localImagePath) || imageExtensionFromMime(imageData.mime)
  )
  const assetPath = joinPath(context.assetDirPath, assetName)
  await window.api.file.write(assetPath, decodeDataUrl(imageData.data))
  return `${context.assetDirName}/${assetName}`
}

async function materializeDocxAssets(params: {
  assets: EIPaperDocxAsset[]
  filePath: string
  markdown: string
}): Promise<string> {
  if (!params.assets.length) return params.markdown

  const assetsDir = `${params.filePath}.assets`
  await window.api.file.mkdir(assetsDir).catch(() => {})
  let markdown = params.markdown
  const usedNames = new Set<string>()

  for (const asset of params.assets) {
    const baseName = sanitizeFileSegment(asset.fileName, `${asset.id}.png`)
    const extension = baseName.includes('.') ? '' : asset.mimeType === 'image/jpeg' ? '.jpg' : '.png'
    let fileName = `${sanitizeFileSegment(asset.id, 'asset')}-${baseName}${extension}`
    let counter = 2
    while (usedNames.has(fileName.toLowerCase())) {
      fileName = `${sanitizeFileSegment(asset.id, 'asset')}-${counter}-${baseName}${extension}`
      counter += 1
    }
    usedNames.add(fileName.toLowerCase())

    const assetPath = joinPath(assetsDir, fileName)
    await window.api.file.write(assetPath, decodeDataUrl(asset.dataUrl))
    markdown = markdown.replaceAll(`eipaper-asset://${asset.id}`, toFileRenderUri(assetPath))
  }

  return markdown
}

function addProjectionSegment(
  segments: EIPaperMarkdownProjectionSegment[],
  markdownStart: number,
  markdownEnd: number,
  textStart: number,
  textEnd: number
) {
  if (markdownEnd <= markdownStart || textEnd <= textStart) return
  const previous = segments[segments.length - 1]
  if (previous && previous.markdownEnd === markdownStart && previous.textEnd === textStart) {
    previous.markdownEnd = markdownEnd
    previous.textEnd = textEnd
    return
  }
  segments.push({ markdownStart, markdownEnd, textStart, textEnd })
}

function findClosingParen(value: string, start: number): number {
  let escaped = false
  for (let index = start; index < value.length; index += 1) {
    const char = value[index]
    if (escaped) {
      escaped = false
      continue
    }
    if (char === '\\') {
      escaped = true
      continue
    }
    if (char === ')') return index
  }
  return -1
}

function projectInlineMarkdown(params: {
  appendText: (value: string, markdownStart?: number, markdownEnd?: number) => void
  line: string
  lineOffset: number
  start: number
  end: number
  tableRow: boolean
}) {
  const { appendText, line, lineOffset, tableRow } = params
  let index = params.start

  while (index < params.end) {
    const char = line[index]

    if (line.startsWith('<sup>', index)) {
      index += 5
      continue
    }
    if (line.startsWith('</sup>', index)) {
      index += 6
      continue
    }
    if (line.startsWith('<sub>', index)) {
      index += 5
      continue
    }
    if (line.startsWith('</sub>', index)) {
      index += 6
      continue
    }
    if (/^<br\s*\/?>/i.test(line.slice(index, index + 6))) {
      const match = line.slice(index).match(/^<br\s*\/?>/i)
      appendText('\n', lineOffset + index, lineOffset + index + (match?.[0].length || 4))
      index += match?.[0].length || 4
      continue
    }

    const imageOrLink = line.startsWith('![', index) ? 'image' : line.startsWith('[', index) ? 'link' : null
    if (imageOrLink) {
      const altStart = index + (imageOrLink === 'image' ? 2 : 1)
      const altEnd = line.indexOf(']', altStart)
      if (altEnd >= 0 && line[altEnd + 1] === '(') {
        const urlEnd = findClosingParen(line, altEnd + 2)
        if (urlEnd >= 0) {
          const altText = line.slice(altStart, altEnd)
          if (altText) {
            appendText(altText, lineOffset + altStart, lineOffset + altEnd)
          }
          index = urlEnd + 1
          continue
        }
      }
    }

    if (tableRow && char === '|') {
      const isOuterPipe = index === params.start || index === params.end - 1
      if (!isOuterPipe) {
        appendText('\t', lineOffset + index, lineOffset + index + 1)
      }
      index += 1
      continue
    }

    if (char === '\\' && index + 1 < params.end) {
      appendText(line[index + 1], lineOffset + index + 1, lineOffset + index + 2)
      index += 2
      continue
    }

    if (char === '*' || char === '_' || char === '`' || char === '~') {
      index += 1
      continue
    }

    appendText(char, lineOffset + index, lineOffset + index + 1)
    index += 1
  }
}

export function projectMarkdownToPlainText(markdown: string): EIPaperMarkdownProjection {
  const normalized = normalizeText(markdown)
  const lines = normalized.split('\n')
  const lineOffsets: number[] = []
  const segments: EIPaperMarkdownProjectionSegment[] = []
  const textParts: string[] = []
  let markdownOffset = 0
  let textOffset = 0

  const appendText = (value: string, markdownStart?: number, markdownEnd?: number) => {
    if (!value) return
    const start = textOffset
    textParts.push(value)
    textOffset += value.length
    if (typeof markdownStart === 'number' && typeof markdownEnd === 'number') {
      addProjectionSegment(segments, markdownStart, markdownEnd, start, textOffset)
    }
  }

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    lineOffsets.push(markdownOffset)
    const line = lines[lineIndex]
    const headingMatch = line.match(HEADING_MARKDOWN_PATTERN)
    const tableSeparator = TABLE_SEPARATOR_PATTERN.test(line)

    if (!tableSeparator) {
      const tableRow = /^\s*\|.*\|\s*$/.test(line)
      const contentStart = headingMatch ? line.indexOf(headingMatch[2]) : 0
      const contentEnd = headingMatch ? contentStart + headingMatch[2].length : line.length
      projectInlineMarkdown({
        appendText,
        end: contentEnd,
        line,
        lineOffset: markdownOffset,
        start: contentStart,
        tableRow
      })
    }

    if (lineIndex < lines.length - 1) {
      appendText('\n')
    }
    markdownOffset += line.length + (lineIndex < lines.length - 1 ? 1 : 0)
  }

  return {
    lineOffsets,
    segments,
    text: textParts.join('')
  }
}

function isPolishableParagraphBoundary(lines: string[], index: number): boolean {
  return isPolishableStandaloneBlockLine(lines[index] || '') || isTableStartLine(lines, index)
}

function trimProjectedRange(
  text: string,
  start: number,
  end: number,
  minLength = POLISHABLE_PARAGRAPH_MIN_LENGTH
): { end: number; selectedText: string; start: number } | null {
  const boundedStart = Math.max(0, Math.min(text.length, start))
  const boundedEnd = Math.max(boundedStart, Math.min(text.length, end))
  const sourceText = text.slice(boundedStart, boundedEnd)
  const leading = sourceText.match(/^\s*/)?.[0].length || 0
  const trailing = sourceText.match(/\s*$/)?.[0].length || 0
  const nextStart = boundedStart + leading
  const nextEnd = Math.max(nextStart, boundedEnd - trailing)
  const selectedText = text.slice(nextStart, nextEnd)
  if (selectedText.trim().length < minLength) return null
  return { end: nextEnd, selectedText, start: nextStart }
}

export function buildEIPaperTextBlockRanges(markdown: string): EIPaperTextBlockRange[] {
  const normalized = normalizeText(markdown)
  const projection = projectMarkdownToPlainText(normalized)
  const lines = normalized.split('\n')
  const ranges: EIPaperTextBlockRange[] = []
  let index = 0

  const pushBlock = (kind: EIPaperTextBlockKind, lineStartIndex: number, lineEndIndex: number, level?: number) => {
    const markdownStart = projection.lineOffsets[lineStartIndex] || 0
    const lineEndOffset = projection.lineOffsets[lineEndIndex] || markdownStart
    const markdownEnd = lineEndOffset + (lines[lineEndIndex] || '').length
    const plainStart = markdownOffsetToPlainOffset(projection, markdownStart)
    const plainEnd = markdownOffsetToPlainOffset(projection, markdownEnd)
    const trimmedRange = trimProjectedRange(projection.text, plainStart, plainEnd, 1)
    if (!trimmedRange) return

    ranges.push({
      end: trimmedRange.end,
      index: ranges.length,
      kind,
      level,
      lineEnd: lineEndIndex + 1,
      lineStart: lineStartIndex + 1,
      markdownEnd,
      markdownStart,
      selectedText: trimmedRange.selectedText,
      start: trimmedRange.start
    })
  }

  while (index < lines.length) {
    const line = lines[index] || ''
    const trimmed = line.trim()

    if (!trimmed) {
      index += 1
      continue
    }

    const heading = line.match(HEADING_MARKDOWN_PATTERN)
    if (heading?.[1]) {
      pushBlock('heading', index, index, Math.max(1, Math.min(6, heading[1].length)))
      index += 1
      continue
    }

    if (line.trimStart().startsWith('$$')) {
      index += 1
      while (index < lines.length && !lines[index].trimEnd().endsWith('$$')) {
        index += 1
      }
      index += 1
      continue
    }

    if (isTableStartLine(lines, index)) {
      index += 2
      while (
        index < lines.length &&
        (/^\s*\|.*\|\s*$/.test(lines[index] || '') || TABLE_SEPARATOR_PATTERN.test(lines[index] || ''))
      ) {
        index += 1
      }
      continue
    }

    if (isMarkdownImageLine(trimmed) || HTML_IMAGE_BLOCK_PATTERN.test(trimmed)) {
      index += 1
      continue
    }

    const lineStartIndex = index
    index += 1
    while (index < lines.length && !isPolishableParagraphBoundary(lines, index)) {
      index += 1
    }
    pushBlock('paragraph', lineStartIndex, index - 1)
  }

  return ranges
}

function splitProposalTextBlocks(value: string): string[] {
  return normalizeText(value)
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean)
}

function normalizeComparableBlockText(value: string): string {
  return normalizeText(value).replace(/\s+/g, ' ').trim()
}

export function splitEIPaperProposalTextByBlocks(params: {
  markdown: string
  rangeEnd: number
  rangeStart: number
  replacementText: string
}): EIPaperProposalTextBlockSplit[] | null {
  const rangeStart = Math.max(0, params.rangeStart)
  const rangeEnd = Math.max(rangeStart, params.rangeEnd)
  const sourceBlocks = buildEIPaperTextBlockRanges(params.markdown)
    .map((block) => {
      const start = Math.max(block.start, rangeStart)
      const end = Math.min(block.end, rangeEnd)
      return {
        ...block,
        end,
        selectedText: block.selectedText.slice(
          Math.max(0, start - block.start),
          block.selectedText.length - Math.max(0, block.end - end)
        ),
        start
      }
    })
    .filter((block) => block.start < block.end && block.selectedText.trim())

  if (sourceBlocks.length <= 1) return null

  const replacementBlocks = splitProposalTextBlocks(params.replacementText)
  if (replacementBlocks.length <= 1) return null

  const candidateSourceBlocks =
    replacementBlocks.length === sourceBlocks.length
      ? sourceBlocks
      : replacementBlocks.length === sourceBlocks.filter((block) => block.kind !== 'heading').length
        ? sourceBlocks.filter((block) => block.kind !== 'heading')
        : null

  if (!candidateSourceBlocks) return null

  const splits = candidateSourceBlocks
    .map((block, index) => ({
      end: block.end,
      replacementText: replacementBlocks[index],
      sourceText: block.selectedText,
      start: block.start
    }))
    .filter(
      (split) => normalizeComparableBlockText(split.replacementText) !== normalizeComparableBlockText(split.sourceText)
    )

  return splits.length > 0 ? splits : null
}

export function plainOffsetToMarkdownOffset(
  projection: EIPaperMarkdownProjection,
  offset: number,
  affinity: 'forward' | 'backward' = 'forward'
): number {
  const normalizedOffset = Math.max(0, Math.min(offset, projection.text.length))
  for (const segment of projection.segments) {
    if (normalizedOffset < segment.textStart) return segment.markdownStart
    if (normalizedOffset >= segment.textStart && normalizedOffset <= segment.textEnd) {
      if (normalizedOffset === segment.textEnd && affinity === 'forward') continue
      return segment.markdownStart + Math.max(0, normalizedOffset - segment.textStart)
    }
  }
  return projection.segments[projection.segments.length - 1]?.markdownEnd || 0
}

export function markdownOffsetToPlainOffset(projection: EIPaperMarkdownProjection, offset: number): number {
  const normalizedOffset = Math.max(0, offset)
  for (const segment of projection.segments) {
    if (normalizedOffset < segment.markdownStart) return segment.textStart
    if (normalizedOffset >= segment.markdownStart && normalizedOffset <= segment.markdownEnd) {
      return segment.textStart + Math.max(0, normalizedOffset - segment.markdownStart)
    }
  }
  return projection.text.length
}

function projectMarkdownLine(line: string): string {
  return projectMarkdownToPlainText(line).text
}

function findClosingToken(value: string, token: string, start: number): number {
  let escaped = false
  for (let index = start; index <= value.length - token.length; index += 1) {
    if (escaped) {
      escaped = false
      continue
    }
    if (value[index] === '\\') {
      escaped = true
      continue
    }
    if (value.startsWith(token, index)) {
      return index
    }
  }
  return -1
}

function getHtmlAttribute(tag: string, name: string): string {
  const pattern = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')
  const match = tag.match(pattern)
  return match?.[1] || match?.[2] || match?.[3] || ''
}

type ParsedMarkdownImage = {
  altText: string
  end: number
  source: string
  start: number
}

function parseMarkdownImage(value: string, start: number): ParsedMarkdownImage | null {
  if (!value.startsWith('![', start)) return null
  const altStart = start + 2
  const altEnd = value.indexOf(']', altStart)
  if (altEnd < 0 || value[altEnd + 1] !== '(') return null
  const sourceEnd = findClosingParen(value, altEnd + 2)
  if (sourceEnd < 0) return null
  return {
    altText: value.slice(altStart, altEnd),
    end: sourceEnd + 1,
    source: value.slice(altEnd + 2, sourceEnd),
    start
  }
}

function parseHtmlImage(value: string, start: number): ParsedMarkdownImage | null {
  const match = value.slice(start).match(/^<img\b[^>]*>/i)
  if (!match?.[0]) return null
  const tag = match[0]
  const source = getHtmlAttribute(tag, 'src')
  if (!source) return null
  return {
    altText: getHtmlAttribute(tag, 'alt'),
    end: start + tag.length,
    source,
    start
  }
}

function parseStandaloneImage(value: string): ParsedMarkdownImage | null {
  const trimmed = value.trim()
  const leadingWhitespace = value.indexOf(trimmed)
  const markdownImage = parseMarkdownImage(trimmed, 0)
  if (markdownImage && markdownImage.end === trimmed.length) {
    return { ...markdownImage, start: leadingWhitespace, end: leadingWhitespace + trimmed.length }
  }
  const htmlImage = parseHtmlImage(trimmed, 0)
  if (htmlImage && htmlImage.end === trimmed.length) {
    return { ...htmlImage, start: leadingWhitespace, end: leadingWhitespace + trimmed.length }
  }
  return null
}

async function convertMarkdownInlineToLatex(value: string, context: EIPaperLatexAssetContext): Promise<string> {
  const line = String(value || '')
  let index = 0
  let output = ''

  while (index < line.length) {
    const markdownImage = parseMarkdownImage(line, index) || parseHtmlImage(line, index)
    if (markdownImage) {
      const imagePath = await materializeLatexImageSource(markdownImage.source, context)
      output += imagePath ? latexInlineImage(imagePath) : escapeLatexText(markdownImage.altText || markdownImage.source)
      index = markdownImage.end
      continue
    }

    const breakMatch = line.slice(index).match(/^<br\s*\/?>/i)
    if (breakMatch?.[0]) {
      output += '\\\\'
      index += breakMatch[0].length
      continue
    }

    if (line.startsWith('<sup>', index)) {
      const end = line.indexOf('</sup>', index + 5)
      if (end >= 0) {
        output += `\\textsuperscript{${await convertMarkdownInlineToLatex(line.slice(index + 5, end), context)}}`
        index = end + 6
        continue
      }
    }

    if (line.startsWith('<sub>', index)) {
      const end = line.indexOf('</sub>', index + 5)
      if (end >= 0) {
        output += `\\textsubscript{${await convertMarkdownInlineToLatex(line.slice(index + 5, end), context)}}`
        index = end + 6
        continue
      }
    }

    if (line.startsWith('$$', index)) {
      const end = findClosingToken(line, '$$', index + 2)
      if (end >= 0) {
        output += line.slice(index, end + 2)
        index = end + 2
        continue
      }
    }

    if (line[index] === '$') {
      const end = findClosingToken(line, '$', index + 1)
      if (end >= 0) {
        output += line.slice(index, end + 1)
        index = end + 1
        continue
      }
    }

    if (line.startsWith('\\(', index) || line.startsWith('\\[', index)) {
      const closeToken = line.startsWith('\\(', index) ? '\\)' : '\\]'
      const end = line.indexOf(closeToken, index + 2)
      if (end >= 0) {
        output += line.slice(index, end + 2)
        index = end + 2
        continue
      }
    }

    if (line[index] === '[') {
      const labelEnd = line.indexOf(']', index + 1)
      if (labelEnd >= 0 && line[labelEnd + 1] === '(') {
        const sourceEnd = findClosingParen(line, labelEnd + 2)
        if (sourceEnd >= 0) {
          output += await convertMarkdownInlineToLatex(line.slice(index + 1, labelEnd), context)
          index = sourceEnd + 1
          continue
        }
      }
    }

    if (line.startsWith('**', index) || line.startsWith('__', index)) {
      const marker = line.slice(index, index + 2)
      const end = line.indexOf(marker, index + 2)
      if (end >= 0) {
        output += `\\textbf{${await convertMarkdownInlineToLatex(line.slice(index + 2, end), context)}}`
        index = end + 2
        continue
      }
    }

    if (line[index] === '*' || line[index] === '_') {
      const marker = line[index]
      const end = line.indexOf(marker, index + 1)
      if (end > index + 1) {
        output += `\\emph{${await convertMarkdownInlineToLatex(line.slice(index + 1, end), context)}}`
        index = end + 1
        continue
      }
    }

    if (line[index] === '`') {
      const end = line.indexOf('`', index + 1)
      if (end > index + 1) {
        output += `\\texttt{${escapeLatexRequiredArgument(line.slice(index + 1, end))}}`
        index = end + 1
        continue
      }
    }

    const htmlTag = line.slice(index).match(/^<\/?[A-Za-z][^>]*>/)
    if (htmlTag?.[0]) {
      index += htmlTag[0].length
      continue
    }

    output += line[index] === '$' ? '\\$' : escapeLatexText(line[index])
    index += 1
  }

  return output
}

export function buildSectionsFromMarkdown(markdown: string): EIPaperSectionRange[] {
  const normalized = normalizeText(markdown)
  const projection = projectMarkdownToPlainText(normalized)
  const lines = normalized.split('\n')
  const sections: EIPaperSectionRange[] = []
  const stack: Array<{ id: string; level: number }> = []
  const sectionIdCounts = new Map<string, number>()

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex]
    const match = line.match(HEADING_MARKDOWN_PATTERN)
    if (!match?.[1]) continue

    const title = projectMarkdownLine(line).replace(/\s+/g, ' ').trim()
    if (!title) continue

    const level = Math.max(1, Math.min(6, match[1].length))
    const sectionKey = `${level}:${normalizeComparableBlockText(title)}`
    const occurrence = (sectionIdCounts.get(sectionKey) || 0) + 1
    sectionIdCounts.set(sectionKey, occurrence)
    const lineOffset = projection.lineOffsets[lineIndex] || 0
    const markdownStart = lineOffset + line.indexOf(match[2])
    const markdownEnd = lineOffset + line.length
    const plainStart = markdownOffsetToPlainOffset(projection, markdownStart)

    while (stack.length > 0 && stack[stack.length - 1].level >= level) {
      stack.pop()
    }

    const section: EIPaperSectionRange = {
      id: stableSectionId(level, title, occurrence),
      title,
      level,
      parentId: stack[stack.length - 1]?.id || null,
      order: sections.length,
      start: plainStart,
      end: projection.text.length,
      markdownStart,
      markdownEnd,
      lineStart: lineIndex + 1,
      lineEnd: lines.length
    }
    sections.push(section)
    stack.push({ id: section.id, level })
  }

  if (!sections.length && projection.text.trim()) {
    sections.push({
      id: stableSectionId(1, '正文', 1),
      title: '正文',
      level: 1,
      parentId: null,
      order: 0,
      start: 0,
      end: projection.text.length,
      markdownStart: 0,
      markdownEnd: normalized.length,
      lineStart: 1,
      lineEnd: lines.length
    })
  }

  for (let index = 0; index < sections.length; index += 1) {
    const current = sections[index]
    const nextSameOrHigher = sections
      .slice(index + 1)
      .find((candidate) => candidate.level <= current.level && candidate.start > current.start)
    current.end = nextSameOrHigher ? Math.max(current.start, nextSameOrHigher.start - 1) : projection.text.length
    current.lineEnd = nextSameOrHigher?.lineStart
      ? Math.max(current.lineStart || 1, nextSameOrHigher.lineStart - 1)
      : lines.length
  }

  return sections.map((section, index) => ({ ...section, order: index }))
}

function findSectionIdForRange(sections: EIPaperSectionRange[], start: number): string | null {
  const containing = sections
    .filter((section) => start >= section.start && start <= section.end)
    .sort((left, right) => right.level - left.level || right.start - left.start)
  return containing[0]?.id || null
}

export function attachAnnotationSections(
  annotations: EIPaperAnnotation[],
  sections: EIPaperSectionRange[]
): EIPaperAnnotation[] {
  return annotations.map((annotation) => ({
    ...annotation,
    sectionId: findSectionIdForRange(sections, annotation.start)
  }))
}

function extractHeadingKey(value: string): string | null {
  const normalized = normalizeComparableBlockText(value)
  const chapterMatch = normalized.match(/^(第\s*[\d一二三四五六七八九十百千万]+\s*章)/)
  if (chapterMatch?.[1]) {
    return chapterMatch[1].replace(/\s+/g, '')
  }

  const numberedMatch = normalized.match(/^(\d+(?:\.\d+)+)/)
  return numberedMatch?.[1] || null
}

function findHeadingBlockByKey(textBlocks: EIPaperTextBlockRange[], key: string): EIPaperTextBlockRange | null {
  return textBlocks.find((block) => block.kind === 'heading' && extractHeadingKey(block.selectedText) === key) || null
}

function repairAnnotationRange(params: {
  annotation: Partial<EIPaperAnnotation>
  bodyText: string
  end: number
  start: number
  textBlocks: EIPaperTextBlockRange[]
}): { end: number; sourceExcerpt: string; start: number } {
  let { start, end } = params
  const sourceExcerpt = String(params.annotation.sourceExcerpt || '')
  const proposalText = String(params.annotation.proposalText || '')
  const currentText = params.bodyText.slice(start, end)
  const fallbackSourceExcerpt = sourceExcerpt || currentText
  const proposalHeadingKey = extractHeadingKey(proposalText)

  if (proposalHeadingKey && extractHeadingKey(currentText) !== proposalHeadingKey) {
    const headingBlock = findHeadingBlockByKey(params.textBlocks, proposalHeadingKey)
    if (headingBlock) {
      start = headingBlock.start
      end = headingBlock.end
      return {
        end,
        sourceExcerpt: params.bodyText.slice(start, end),
        start
      }
    }
  }

  if (
    sourceExcerpt.trim() &&
    normalizeComparableBlockText(sourceExcerpt) !== normalizeComparableBlockText(currentText)
  ) {
    const sourceStart = params.bodyText.indexOf(sourceExcerpt)
    if (sourceStart >= 0) {
      start = sourceStart
      end = sourceStart + sourceExcerpt.length
    }
  }

  return {
    end,
    sourceExcerpt: fallbackSourceExcerpt,
    start
  }
}

function normalizeAnnotations(
  annotations: Array<Partial<EIPaperAnnotation>>,
  sections: EIPaperSectionRange[],
  bodyText: string,
  textBlocks: EIPaperTextBlockRange[]
): EIPaperAnnotation[] {
  const now = new Date().toISOString()
  return annotations
    .map((annotation) => {
      const initialStart = Math.max(0, Math.min(bodyText.length, Number(annotation.start || 0)))
      const initialEnd = Math.max(initialStart, Math.min(bodyText.length, Number(annotation.end || initialStart)))
      const { end, sourceExcerpt, start } = repairAnnotationRange({
        annotation,
        bodyText,
        end: initialEnd,
        start: initialStart,
        textBlocks
      })
      const kind: EIPaperAnnotationKind =
        annotation.kind === 'ai_rate' || annotation.kind === 'polish' ? annotation.kind : 'plagiarism'
      const origin: EIPaperAnnotationOrigin =
        annotation.origin === 'user' || annotation.origin === 'report'
          ? annotation.origin
          : annotation.sourcePath || typeof annotation.score === 'number'
            ? 'report'
            : 'user'
      const status: EIPaperAnnotationStatus =
        annotation.status === 'rewriting' ||
        annotation.status === 'proposal' ||
        annotation.status === 'accepted' ||
        annotation.status === 'reverted' ||
        annotation.status === 'stale'
          ? annotation.status
          : 'pending'
      const riskLevel: EIPaperRiskLevel =
        annotation.riskLevel === 'safe' ||
        annotation.riskLevel === 'medium' ||
        annotation.riskLevel === 'high' ||
        annotation.riskLevel === 'low'
          ? annotation.riskLevel
          : 'low'

      return {
        id: String(annotation.id || uuid()),
        kind,
        origin,
        start,
        end,
        sectionId: annotation.sectionId ? String(annotation.sectionId) : findSectionIdForRange(sections, start),
        riskLevel,
        score: typeof annotation.score === 'number' && Number.isFinite(annotation.score) ? annotation.score : null,
        sourceExcerpt,
        status,
        proposalText: annotation.proposalText ? String(annotation.proposalText) : undefined,
        proposalSummary: annotation.proposalSummary ? String(annotation.proposalSummary) : undefined,
        notes: annotation.notes ? String(annotation.notes) : undefined,
        sourcePath: annotation.sourcePath ? String(annotation.sourcePath) : undefined,
        createdAt: String(annotation.createdAt || now),
        updatedAt: String(annotation.updatedAt || now)
      }
    })
    .filter((annotation) => annotation.end > annotation.start)
}

function syncMarkdownDocument(
  document: Omit<EIPaperDocument, 'bodyText' | 'sections'> & Partial<Pick<EIPaperDocument, 'bodyText' | 'sections'>>
): EIPaperDocument {
  const markdown = normalizeImageBlockSpacing(normalizeText(document.markdown || ''))
  const projection = projectMarkdownToPlainText(markdown)
  const sections = buildSectionsFromMarkdown(markdown)
  const textBlocks = buildEIPaperTextBlockRanges(markdown)
  const annotations = normalizeAnnotations(document.annotations || [], sections, projection.text, textBlocks)
  const activeSectionId =
    document.uiState.activeSectionId && sections.some((section) => section.id === document.uiState.activeSectionId)
      ? document.uiState.activeSectionId
      : sections[0]?.id || null
  const activeAnnotationId =
    document.uiState.activeAnnotationId &&
    annotations.some((annotation) => annotation.id === document.uiState.activeAnnotationId)
      ? document.uiState.activeAnnotationId
      : null

  return {
    ...document,
    version: 3,
    markdown,
    bodyText: projection.text,
    sections,
    annotations,
    uiState: {
      activeAnnotationId,
      activeSectionId
    }
  }
}

export function isEIPaperPath(filePath?: string | null): boolean {
  return String(filePath || '')
    .toLowerCase()
    .endsWith(EIPAPER_EXTENSION)
}

export function getEIPaperBaseName(filePath: string): string {
  return basename(filePath).replace(/\.eipaper$/i, '')
}

export function createEmptyEIPaperDocument(title: string = 'Untitled Paper'): EIPaperDocument {
  const now = new Date().toISOString()
  return syncMarkdownDocument({
    kind: 'easyidea.paper',
    version: 3,
    meta: {
      title,
      lastSavedAt: now
    },
    markdown: '',
    annotations: [],
    uiState: {
      activeAnnotationId: null,
      activeSectionId: null
    }
  })
}

export function parseEIPaperDocument(content: string, filePath?: string): EIPaperDocument {
  let parsed: Partial<EIPaperDocument>
  try {
    parsed = JSON.parse(content) as Partial<EIPaperDocument>
  } catch {
    return createEmptyEIPaperDocument(getEIPaperBaseName(filePath || '') || 'Untitled Paper')
  }

  if (parsed.kind !== 'easyidea.paper' || parsed.version !== 3 || typeof parsed.markdown !== 'string') {
    return createEmptyEIPaperDocument(getEIPaperBaseName(filePath || '') || 'Untitled Paper')
  }

  return syncMarkdownDocument({
    kind: 'easyidea.paper',
    version: 3,
    meta: {
      title: String(parsed.meta?.title || getEIPaperBaseName(filePath || '') || 'Untitled Paper'),
      sourcePath: parsed.meta?.sourcePath ? String(parsed.meta.sourcePath) : undefined,
      importedAt: parsed.meta?.importedAt ? String(parsed.meta.importedAt) : undefined,
      lastSavedAt: String(parsed.meta?.lastSavedAt || new Date().toISOString())
    },
    markdown: parsed.markdown,
    annotations: Array.isArray(parsed.annotations) ? parsed.annotations : [],
    uiState: {
      activeAnnotationId: parsed.uiState?.activeAnnotationId || null,
      activeSectionId: parsed.uiState?.activeSectionId || null
    }
  })
}

export function serializeEIPaperDocument(document: EIPaperDocument): string {
  const synced = syncMarkdownDocument({
    ...document,
    meta: {
      ...document.meta,
      lastSavedAt: new Date().toISOString()
    }
  })
  return `${JSON.stringify(
    {
      ...synced,
      sections: synced.sections.map((section, index) => ({ ...section, order: index })),
      annotations: attachAnnotationSections(synced.annotations, synced.sections)
    },
    null,
    2
  )}\n`
}

export async function resolveUniquePath(targetDir: string, desiredFileName: string): Promise<string> {
  const normalizedDir = String(targetDir || '').trim()
  const targetName = sanitizeFileSegment(desiredFileName, `paper${EIPAPER_EXTENSION}`)
  let candidate = joinPath(normalizedDir, targetName)
  let index = 2

  while (await window.api.file.get(candidate)) {
    const baseName = targetName.replace(/(\.[^.]+)?$/, '')
    candidate = joinPath(normalizedDir, `${baseName} ${index}${EIPAPER_EXTENSION}`)
    index += 1
  }

  return candidate
}

export async function createEmptyEIPaperFile(params: {
  targetDir: string
  title?: string
  preferredFileName?: string
}): Promise<{ document: EIPaperDocument; filePath: string }> {
  const fileName =
    params.preferredFileName || `${sanitizeFileSegment(params.title || 'Untitled Paper', 'paper')}${EIPAPER_EXTENSION}`
  const filePath = await resolveUniquePath(params.targetDir, fileName)
  const document = createEmptyEIPaperDocument(params.title || getEIPaperBaseName(filePath) || 'Untitled Paper')
  await window.api.file.write(filePath, serializeEIPaperDocument(document))
  return { document, filePath }
}

export async function importWordAsEIPaper(params: {
  sourcePath: string
  targetDir: string
}): Promise<{ document: EIPaperDocument; filePath: string }> {
  const imported = await window.api.eipaper.importDocx({
    sourcePath: params.sourcePath,
    targetDir: params.targetDir
  })
  if (imported.filePath) {
    const content = await window.api.file.readExternal(imported.filePath)
    return {
      document: parseEIPaperDocument(String(content || ''), imported.filePath),
      filePath: imported.filePath
    }
  }
  const now = new Date().toISOString()
  const targetTitle = imported.title || getEIPaperBaseName(params.sourcePath) || 'Imported Paper'
  const filePath = await resolveUniquePath(
    params.targetDir,
    `${sanitizeFileSegment(targetTitle, 'paper')}${EIPAPER_EXTENSION}`
  )
  const markdown = await materializeDocxAssets({
    assets: imported.assets || [],
    filePath,
    markdown: imported.markdown || imported.bodyText
  })
  const document = syncMarkdownDocument({
    kind: 'easyidea.paper',
    version: 3,
    meta: {
      title: targetTitle,
      sourcePath: params.sourcePath,
      importedAt: now,
      lastSavedAt: now
    },
    markdown,
    annotations: [],
    uiState: {
      activeAnnotationId: null,
      activeSectionId: null
    }
  })

  await window.api.file.write(filePath, serializeEIPaperDocument(document))
  return { document, filePath }
}

export function updateDocumentMarkdown(document: EIPaperDocument, markdown: string): EIPaperDocument {
  const normalizedMarkdown = normalizeText(markdown)
  const projection = projectMarkdownToPlainText(normalizedMarkdown)
  const sections = buildSectionsFromMarkdown(normalizedMarkdown)
  const now = new Date().toISOString()
  const annotations = document.annotations.map((annotation) => {
    const isClosed = annotation.status === 'accepted' || annotation.status === 'reverted'
    const stillValid =
      annotation.end <= projection.text.length && annotation.start >= 0 && annotation.end > annotation.start
    return {
      ...annotation,
      sectionId: findSectionIdForRange(sections, annotation.start),
      status: isClosed || stillValid ? annotation.status : 'stale',
      updatedAt: now
    }
  })

  return {
    ...document,
    markdown: normalizedMarkdown,
    bodyText: projection.text,
    sections,
    annotations,
    uiState: {
      ...document.uiState,
      activeSectionId:
        document.uiState.activeSectionId && sections.some((section) => section.id === document.uiState.activeSectionId)
          ? document.uiState.activeSectionId
          : sections[0]?.id || null
    }
  }
}

export function updateDocumentBodyText(document: EIPaperDocument, bodyText: string): EIPaperDocument {
  return updateDocumentMarkdown(document, bodyText)
}

function replacePlainTextRangeInMarkdown(document: EIPaperDocument, start: number, end: number, replacement: string) {
  const projection = projectMarkdownToPlainText(document.markdown)
  const markdownStart = plainOffsetToMarkdownOffset(projection, start, 'forward')
  const markdownEnd = plainOffsetToMarkdownOffset(projection, end, 'backward')
  const nextMarkdown = `${document.markdown.slice(0, markdownStart)}${replacement}${document.markdown.slice(markdownEnd)}`
  const replacementPlainText = projectMarkdownToPlainText(replacement).text || replacement
  return {
    delta: replacementPlainText.length - (end - start),
    markdown: nextMarkdown,
    replacementPlainText
  }
}

export function acceptAnnotationProposal(document: EIPaperDocument, annotationId: string): EIPaperDocument {
  const annotation = document.annotations.find((item) => item.id === annotationId)
  if (!annotation?.proposalText || annotation.status !== 'proposal') {
    return document
  }

  const replacement = replacePlainTextRangeInMarkdown(
    document,
    annotation.start,
    annotation.end,
    annotation.proposalText
  )
  const now = new Date().toISOString()
  const updatedAnnotations = document.annotations.map((item) => {
    if (item.id === annotationId) {
      return {
        ...item,
        end: item.start + replacement.replacementPlainText.length,
        status: 'accepted' as const,
        updatedAt: now
      }
    }
    if (item.start >= annotation.end) {
      return {
        ...item,
        start: item.start + replacement.delta,
        end: item.end + replacement.delta,
        updatedAt: now
      }
    }
    return item
  })

  const nextDocument = updateDocumentMarkdown(
    {
      ...document,
      annotations: updatedAnnotations
    },
    replacement.markdown
  )
  return {
    ...nextDocument,
    annotations: attachAnnotationSections(updatedAnnotations, nextDocument.sections)
  }
}

export function clearAnnotationProposal(document: EIPaperDocument, annotationId: string): EIPaperDocument {
  const now = new Date().toISOString()
  return {
    ...document,
    annotations: document.annotations.map((annotation) =>
      annotation.id === annotationId
        ? {
            ...annotation,
            proposalText: undefined,
            proposalSummary: undefined,
            status: 'reverted',
            updatedAt: now
          }
        : annotation
    )
  }
}

export function buildEIPaperMarkdown(document: EIPaperDocument): string {
  return document.markdown.trim()
}

export function buildEIPaperPlainText(document: EIPaperDocument): string {
  return [document.meta.title, '', document.bodyText].join('\n').trim()
}

export async function buildEIPaperLatex(document: EIPaperDocument, filePath: string): Promise<string> {
  const headingCommands = ['section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph']
  const assetContext = createLatexAssetContext(filePath)
  const lines = [
    '\\documentclass{article}',
    '\\usepackage[UTF8]{ctex}',
    '\\usepackage{amsmath,amssymb}',
    '\\usepackage{graphicx}',
    '\\usepackage{textcomp}',
    '\\usepackage{hyperref}',
    '\\begin{document}',
    `\\title{${escapeLatexRequiredArgument(document.meta.title)}}`,
    '\\maketitle'
  ]

  for (const line of document.markdown.split('\n')) {
    const standaloneImage = parseStandaloneImage(line)
    if (standaloneImage) {
      const imagePath = await materializeLatexImageSource(standaloneImage.source, assetContext)
      lines.push(
        imagePath
          ? latexImageBlock(imagePath, standaloneImage.altText)
          : escapeLatexText(standaloneImage.altText || standaloneImage.source)
      )
      continue
    }

    const heading = line.match(HEADING_MARKDOWN_PATTERN)
    if (heading?.[1]) {
      const level = Math.max(1, Math.min(5, heading[1].length))
      const command = headingCommands[level - 1]
      lines.push(`\\${command}{${await convertMarkdownInlineToLatex(heading[2], assetContext)}}`)
      continue
    }
    if (line.trim()) {
      lines.push(await convertMarkdownInlineToLatex(line, assetContext))
    }
  }

  lines.push('\\end{document}')
  return lines.join('\n\n')
}

export function buildEIPaperExportHtml(document: EIPaperDocument): string {
  const body = document.markdown
    .split(/\n{2,}/)
    .map((block) => {
      const heading = block.match(HEADING_MARKDOWN_PATTERN)
      if (heading?.[1]) {
        const level = Math.max(1, Math.min(6, heading[1].length))
        return `<h${level}>${escapeHtml(projectMarkdownLine(block))}</h${level}>`
      }
      return `<p>${escapeHtml(projectMarkdownToPlainText(block).text).replace(/\n/g, '<br />')}</p>`
    })
    .join('\n')

  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <title>${escapeHtml(document.meta.title)}</title>
    <style>
      @page { size: A4; margin: 18mm 16mm; }
      body { font-family: "Microsoft YaHei", "PingFang SC", sans-serif; color: #1f2328; line-height: 1.75; }
      main { max-width: 760px; margin: 0 auto; }
      h1 { font-size: 28px; margin: 0 0 24px; }
      h2, h3, h4, h5, h6 { margin: 28px 0 12px; }
      p { margin: 0 0 12px; white-space: pre-wrap; }
      img { max-width: 100%; height: auto; }
      table { border-collapse: collapse; width: 100%; margin: 12px 0; }
      td, th { border: 1px solid #d0d7de; padding: 6px 8px; }
    </style>
  </head>
  <body>
    <main>
      <h1>${escapeHtml(document.meta.title)}</h1>
      ${body}
    </main>
  </body>
</html>`
}

export async function writeTextExport(filePath: string, content: string): Promise<string> {
  await window.api.file.write(filePath, content)
  return filePath
}

export function replaceExtension(filePath: string, extension: string): string {
  const normalizedExtension = extension.startsWith('.') ? extension : `.${extension}`
  return filePath.replace(/\.[^.]+$/, normalizedExtension)
}

export type EIPaperExportFormat = 'docx' | 'latex' | 'txt'

export async function exportEIPaperDocument(params: {
  document: EIPaperDocument
  filePath: string
  format: EIPaperExportFormat
}): Promise<string | null> {
  if (params.format === 'docx') {
    return (
      (await window.api.export.toWord(
        prepareEIPaperExportMarkdown(buildEIPaperMarkdown(params.document), params.filePath),
        params.document.meta.title,
        replaceExtension(params.filePath, '.docx')
      )) || null
    )
  }

  if (params.format === 'latex') {
    return writeTextExport(
      replaceExtension(params.filePath, '.tex'),
      await buildEIPaperLatex(params.document, params.filePath)
    )
  }

  return writeTextExport(replaceExtension(params.filePath, '.txt'), buildEIPaperPlainText(params.document))
}

export async function exportEIPaperFile(params: {
  filePath: string
  format: EIPaperExportFormat
}): Promise<string | null> {
  const content = await window.api.file.readExternal(params.filePath)
  const document = parseEIPaperDocument(String(content || ''), params.filePath)
  return exportEIPaperDocument({
    document,
    filePath: params.filePath,
    format: params.format
  })
}
