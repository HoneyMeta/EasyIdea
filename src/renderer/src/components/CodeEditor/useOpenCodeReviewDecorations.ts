import { Facet, RangeSetBuilder } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import type { OpenCodeReviewDiff } from '@renderer/utils/opencodeMessageParts'
import type { Extension } from '@uiw/react-codemirror'
import { structuredPatch } from 'diff'
import { useMemo } from 'react'

type RemovedRange = {
  anchorLine: number
  lines: string[]
}

type PatchLineMarker = '+' | '-' | ' '

type PatchHunkLine = {
  content: string
  marker: PatchLineMarker
}

type PatchHunk = {
  lines: PatchHunkLine[]
  newLines: number
  newStart: number
  oldLines: number
  oldStart: number
}

type OpenCodeReviewDecorationOptions = {
  documentText?: string
}

export type OpenCodeReviewDecorationState = {
  addedLines: Set<number>
  changedLines: Set<number>
  filePath?: string
  removedRanges: RemovedRange[]
  showFileBanner: boolean
  status?: OpenCodeReviewDiff['status']
}

const EMPTY_OPEN_CODE_REVIEW_DECORATION_STATE: OpenCodeReviewDecorationState = {
  addedLines: new Set(),
  changedLines: new Set(),
  removedRanges: [],
  showFileBanner: false
}

const openCodeReviewDiffFacet = Facet.define<OpenCodeReviewDiff | null, OpenCodeReviewDiff | null>({
  combine(values) {
    return values.at(-1) ?? null
  }
})

class RemovedLinesWidget extends WidgetType {
  constructor(readonly lines: string[]) {
    super()
  }

  toDOM(): HTMLElement {
    const container = document.createElement('div')
    container.className = 'cm-open-code-review-removed-block'

    for (const line of this.lines) {
      const row = document.createElement('div')
      row.className = 'cm-open-code-review-removed-line'

      const prefix = document.createElement('span')
      prefix.className = 'cm-open-code-review-line-prefix'
      prefix.textContent = '-'

      const content = document.createElement('span')
      content.className = 'cm-open-code-review-line-content'
      content.textContent = line || ' '

      row.appendChild(prefix)
      row.appendChild(content)
      container.appendChild(row)
    }

    return container
  }

  eq(other: RemovedLinesWidget): boolean {
    return this.lines.length === other.lines.length && this.lines.every((line, index) => line === other.lines[index])
  }
}

class FileChangedBannerWidget extends WidgetType {
  constructor(
    readonly filePath?: string,
    readonly status?: OpenCodeReviewDiff['status']
  ) {
    super()
  }

  toDOM(): HTMLElement {
    const container = document.createElement('div')
    container.className = 'cm-open-code-review-file-banner'
    container.textContent = getFileBannerText(this.status)
    if (this.filePath) {
      container.title = this.filePath
    }
    return container
  }

  eq(other: FileChangedBannerWidget): boolean {
    return this.filePath === other.filePath && this.status === other.status
  }
}

function getFileBannerText(status?: OpenCodeReviewDiff['status']) {
  if (status === 'added') {
    return 'AI 新增了此文件'
  }
  if (status === 'deleted') {
    return 'AI 删除了此文件'
  }
  return 'AI 修改了此文件，暂无行级差异'
}

const addedLineDecoration = Decoration.line({
  class: 'cm-open-code-review-added-line'
})

const changedLineDecoration = Decoration.line({
  class: 'cm-open-code-review-changed-line'
})

const openCodeReviewDecorationTheme = EditorView.theme({
  '& .cm-open-code-review-added-line': {
    background: 'rgba(82, 196, 26, 0.12)',
    borderLeft: '3px solid rgba(82, 196, 26, 0.72)',
    paddingLeft: '3px'
  },
  '& .cm-open-code-review-changed-line': {
    background: 'rgba(250, 173, 20, 0.12)',
    borderLeft: '3px solid rgba(250, 173, 20, 0.72)',
    paddingLeft: '3px'
  },
  '& .cm-open-code-review-file-banner': {
    background: 'color-mix(in srgb, var(--color-primary) 8%, var(--color-background))',
    borderBottom: '1px solid color-mix(in srgb, var(--color-primary) 22%, var(--color-border))',
    borderLeft: '3px solid color-mix(in srgb, var(--color-primary) 60%, var(--color-border))',
    color: 'var(--color-text-2)',
    fontFamily: 'var(--font-family)',
    fontSize: '12px',
    lineHeight: '20px',
    padding: '5px 10px',
    pointerEvents: 'none'
  },
  '& .cm-open-code-review-removed-block': {
    background: 'rgba(255, 77, 79, 0.1)',
    borderLeft: '3px solid rgba(255, 77, 79, 0.72)',
    color: 'var(--color-text-2)',
    fontFamily: 'var(--font-family-mono, monospace)',
    fontSize: 'inherit',
    lineHeight: 'inherit',
    overflow: 'hidden',
    pointerEvents: 'none'
  },
  '& .cm-open-code-review-removed-line': {
    display: 'flex',
    minWidth: 'max-content',
    opacity: '0.78',
    whiteSpace: 'pre'
  },
  '& .cm-open-code-review-line-content': {
    textDecoration: 'line-through'
  },
  '& .cm-open-code-review-line-prefix': {
    color: '#cb2431',
    display: 'inline-block',
    flex: '0 0 auto',
    paddingLeft: '4px',
    paddingRight: '6px'
  }
})

const openCodeReviewDecorations = EditorView.decorations.compute([openCodeReviewDiffFacet, 'doc'], (state) => {
  const activeDiff = state.facet(openCodeReviewDiffFacet)
  const diffState = activeDiff
    ? buildOpenCodeReviewDecorationState(activeDiff, {
        documentText: state.doc.toString()
      })
    : EMPTY_OPEN_CODE_REVIEW_DECORATION_STATE
  const builder = new RangeSetBuilder<Decoration>()
  const decorations: Array<{ decoration: Decoration; from: number; rank: number }> = []

  if (diffState.showFileBanner) {
    decorations.push({
      decoration: Decoration.widget({
        block: true,
        side: -1,
        widget: new FileChangedBannerWidget(diffState.filePath, diffState.status)
      }),
      from: 0,
      rank: 0
    })
  }

  const totalLines = state.doc.lines
  for (const range of diffState.removedRanges) {
    const anchorIsAfterEnd = range.anchorLine > totalLines
    const line = state.doc.line(Math.min(Math.max(range.anchorLine, 1), totalLines))
    decorations.push({
      decoration: Decoration.widget({
        block: true,
        side: anchorIsAfterEnd ? 1 : -1,
        widget: new RemovedLinesWidget(range.lines)
      }),
      from: anchorIsAfterEnd ? line.to : line.from,
      rank: 1
    })
  }

  for (const lineNumber of diffState.changedLines) {
    if (diffState.addedLines.has(lineNumber) || lineNumber < 1 || lineNumber > totalLines) {
      continue
    }
    const line = state.doc.line(lineNumber)
    decorations.push({ decoration: changedLineDecoration, from: line.from, rank: 2 })
  }

  for (const lineNumber of diffState.addedLines) {
    if (lineNumber < 1 || lineNumber > totalLines) {
      continue
    }
    const line = state.doc.line(lineNumber)
    decorations.push({ decoration: addedLineDecoration, from: line.from, rank: 3 })
  }

  decorations.sort((left, right) => left.from - right.from || left.rank - right.rank)

  for (const entry of decorations) {
    builder.add(entry.from, entry.from, entry.decoration)
  }

  return builder.finish()
})

function normalizeLineEndings(value: string) {
  return value.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

function buildUnifiedPatch(filePath: string, before: string, after: string) {
  const patch = structuredPatch(filePath, filePath, before, after, '', '', { context: 3 })
  const header = [`--- ${filePath}`, `+++ ${filePath}`]
  const hunks = patch.hunks.flatMap((hunk) => [
    `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
    ...hunk.lines
  ])
  return [...header, ...hunks].join('\n')
}

function getPatchText(diff: OpenCodeReviewDiff) {
  if (diff.patch?.trim()) {
    return diff.patch
  }

  if (typeof diff.before === 'string' || typeof diff.after === 'string') {
    return buildUnifiedPatch(diff.file, diff.before || '', diff.after || '')
  }

  return ''
}

function parsePositiveInt(value: string | undefined, fallback: number) {
  const parsed = Number.parseInt(value || '', 10)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

function splitComparableLines(value: string): string[] {
  const lines = normalizeLineEndings(value).split('\n')
  if (lines.length > 1 && lines.at(-1) === '') {
    return lines.slice(0, -1)
  }
  return lines
}

function parsePatchHunks(patchText: string): PatchHunk[] {
  const hunks: PatchHunk[] = []
  const hunkHeaderPattern = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/
  let currentHunk: PatchHunk | null = null
  let consumedOldLines = 0
  let consumedNewLines = 0

  const flushHunk = () => {
    if (!currentHunk) {
      return
    }

    hunks.push(currentHunk)
    currentHunk = null
    consumedOldLines = 0
    consumedNewLines = 0
  }

  for (const rawLine of patchText.split('\n')) {
    const hunkMatch = hunkHeaderPattern.exec(rawLine)
    if (hunkMatch) {
      flushHunk()
      currentHunk = {
        lines: [],
        newLines: parsePositiveInt(hunkMatch[4], 1),
        newStart: parsePositiveInt(hunkMatch[3], 1),
        oldLines: parsePositiveInt(hunkMatch[2], 1),
        oldStart: parsePositiveInt(hunkMatch[1], 1)
      }
      continue
    }

    if (!currentHunk || rawLine.startsWith('\\')) {
      continue
    }

    const rawMarker = rawLine[0]
    const marker: PatchLineMarker = rawMarker === '+' || rawMarker === '-' || rawMarker === ' ' ? rawMarker : ' '
    const content = marker === rawMarker ? rawLine.slice(1) : rawLine
    currentHunk.lines.push({ content, marker })

    if (marker === ' ' || marker === '-') {
      consumedOldLines += 1
    }
    if (marker === ' ' || marker === '+') {
      consumedNewLines += 1
    }

    if (consumedOldLines >= currentHunk.oldLines && consumedNewLines >= currentHunk.newLines) {
      flushHunk()
    }
  }

  flushHunk()
  return hunks
}

function getHunkNewSideLines(hunk: PatchHunk): string[] {
  return hunk.lines.filter((line) => line.marker !== '-').map((line) => line.content)
}

function hasUsefulMatchLine(lines: string[]): boolean {
  return lines.some((line) => line.trim().length > 0)
}

function chooseNearestLine(lines: number[], preferredLine?: number): number | undefined {
  if (lines.length === 0) {
    return undefined
  }

  if (typeof preferredLine === 'number' && Number.isFinite(preferredLine) && preferredLine > 0) {
    return lines.reduce((nearest, candidate) =>
      Math.abs(candidate - preferredLine) < Math.abs(nearest - preferredLine) ? candidate : nearest
    )
  }

  return lines[0]
}

function findLineSequence(
  documentLines: string[],
  needleLines: string[],
  preferredLine: number | undefined,
  equalsLine: (documentLine: string, needleLine: string) => boolean
): number | undefined {
  if (needleLines.length === 0 || needleLines.length > documentLines.length || !hasUsefulMatchLine(needleLines)) {
    return undefined
  }

  const matches: number[] = []
  const maxStart = documentLines.length - needleLines.length
  for (let index = 0; index <= maxStart; index += 1) {
    let matched = true
    for (let offset = 0; offset < needleLines.length; offset += 1) {
      if (!equalsLine(documentLines[index + offset], needleLines[offset])) {
        matched = false
        break
      }
    }

    if (matched) {
      matches.push(index + 1)
    }
  }

  return chooseNearestLine(matches, preferredLine)
}

function trimBlankEdges(lines: string[]): { leading: number; lines: string[] } {
  let start = 0
  let end = lines.length
  while (start < end && lines[start].trim().length === 0) {
    start += 1
  }
  while (end > start && lines[end - 1].trim().length === 0) {
    end -= 1
  }

  return {
    leading: start,
    lines: lines.slice(start, end)
  }
}

function findBestLineSequenceStart(
  documentLines: string[],
  needleLines: string[],
  preferredLine?: number
): number | undefined {
  const exactStart = findLineSequence(documentLines, needleLines, preferredLine, (documentLine, needleLine) => {
    return documentLine === needleLine
  })
  if (exactStart) {
    return exactStart
  }

  const trimmed = trimBlankEdges(needleLines)
  if (trimmed.lines.length !== needleLines.length) {
    const trimmedStart = findLineSequence(documentLines, trimmed.lines, preferredLine, (documentLine, needleLine) => {
      return documentLine === needleLine
    })
    if (trimmedStart) {
      return Math.max(1, trimmedStart - trimmed.leading)
    }
  }

  const normalizedStart = findLineSequence(documentLines, needleLines, preferredLine, (documentLine, needleLine) => {
    return documentLine.trim() === needleLine.trim()
  })
  if (normalizedStart) {
    return normalizedStart
  }

  if (trimmed.lines.length !== needleLines.length) {
    const trimmedNormalizedStart = findLineSequence(
      documentLines,
      trimmed.lines,
      preferredLine,
      (documentLine, needleLine) => documentLine.trim() === needleLine.trim()
    )
    if (trimmedNormalizedStart) {
      return Math.max(1, trimmedNormalizedStart - trimmed.leading)
    }
  }

  return undefined
}

function getPreferredHunkLine(diff: OpenCodeReviewDiff, hunk: PatchHunk): number | undefined {
  if (typeof diff.line === 'number' && Number.isFinite(diff.line) && diff.line > 0) {
    return Math.floor(diff.line)
  }

  return hunk.newStart > 0 ? hunk.newStart : undefined
}

function resolveHunkStartLine(diff: OpenCodeReviewDiff, hunk: PatchHunk, documentLines?: string[]): number | undefined {
  if (!documentLines || documentLines.length === 0) {
    return hunk.newStart
  }

  const preferredLine = getPreferredHunkLine(diff, hunk)
  const hunkNewSideStart = findBestLineSequenceStart(documentLines, getHunkNewSideLines(hunk), preferredLine)
  if (hunkNewSideStart) {
    return hunkNewSideStart
  }

  if (typeof diff.after === 'string') {
    const afterLines = splitComparableLines(diff.after)
    const afterStart = findBestLineSequenceStart(documentLines, afterLines, preferredLine)
    if (afterStart) {
      return afterStart + Math.max(0, hunk.newStart - 1)
    }
  }

  if (
    typeof diff.line !== 'number' &&
    hunk.oldStart <= 1 &&
    hunk.newStart <= 1 &&
    (hunk.oldLines > 0 || hunk.newLines > 0)
  ) {
    return undefined
  }

  return preferredLine ?? hunk.newStart
}

function applyHunkDecorations(
  hunk: PatchHunk,
  startLine: number,
  addedLines: Set<number>,
  removedRanges: RemovedRange[]
) {
  let newLine = startLine
  let pendingRemovedLines: string[] = []

  const flushRemovedLines = (anchorLine: number) => {
    if (pendingRemovedLines.length === 0) {
      return
    }

    removedRanges.push({
      anchorLine: Math.max(1, anchorLine),
      lines: pendingRemovedLines
    })
    pendingRemovedLines = []
  }

  for (const { content, marker } of hunk.lines) {
    if (marker === '+') {
      flushRemovedLines(newLine)
      addedLines.add(newLine)
      newLine += 1
      continue
    }

    if (marker === '-') {
      pendingRemovedLines.push(content)
      continue
    }

    flushRemovedLines(newLine)
    newLine += 1
  }

  flushRemovedLines(newLine || startLine || 1)
}

export function buildOpenCodeReviewDecorationState(
  diff?: OpenCodeReviewDiff | null,
  options?: OpenCodeReviewDecorationOptions
): OpenCodeReviewDecorationState {
  if (!diff) {
    return EMPTY_OPEN_CODE_REVIEW_DECORATION_STATE
  }

  const addedLines = new Set<number>()
  const changedLines = new Set<number>()
  const removedRanges: RemovedRange[] = []
  const patchText = normalizeLineEndings(getPatchText(diff))
  const hunks = parsePatchHunks(patchText)
  const documentLines = options?.documentText ? splitComparableLines(options.documentText) : undefined

  for (const hunk of hunks) {
    const startLine = resolveHunkStartLine(diff, hunk, documentLines)
    if (startLine !== undefined) {
      applyHunkDecorations(hunk, startLine, addedLines, removedRanges)
    }
  }

  if (
    addedLines.size === 0 &&
    removedRanges.length === 0 &&
    typeof diff.line === 'number' &&
    Number.isFinite(diff.line) &&
    diff.line > 0
  ) {
    changedLines.add(Math.floor(diff.line))
  }

  return {
    addedLines,
    changedLines,
    filePath: diff.file,
    removedRanges,
    showFileBanner: addedLines.size === 0 && changedLines.size === 0 && removedRanges.length === 0,
    status: diff.status
  }
}

export function createOpenCodeReviewDecorationExtensions(diff?: OpenCodeReviewDiff | null): Extension[] {
  return [openCodeReviewDecorationTheme, openCodeReviewDiffFacet.of(diff || null), openCodeReviewDecorations]
}

export function useOpenCodeReviewDecorations(diff?: OpenCodeReviewDiff | null): Extension[] {
  return useMemo(() => createOpenCodeReviewDecorationExtensions(diff), [diff])
}
