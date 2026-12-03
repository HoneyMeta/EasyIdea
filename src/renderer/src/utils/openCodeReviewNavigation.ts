import type { OpenCodeReviewDiff } from './opencodeMessageParts'

function normalizeSearchLine(line: string): string {
  return line.replace(/\s+/g, ' ').trim()
}

function isUsefulCandidateLine(line: string): boolean {
  const normalized = normalizeSearchLine(line)
  return normalized.length >= 3
}

function extractAddedLinesFromPatch(patch?: string): string[] {
  if (!patch) {
    return []
  }

  return patch
    .split('\n')
    .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
    .map((line) => line.slice(1))
    .filter(isUsefulCandidateLine)
}

function getCandidateLines(diff: OpenCodeReviewDiff): string[] {
  const candidates = extractAddedLinesFromPatch(diff.patch)
  if (candidates.length > 0) {
    return candidates
  }

  if (typeof diff.after !== 'string') {
    return []
  }

  return diff.after.split(/\r?\n/).filter(isUsefulCandidateLine)
}

function findCandidateLine(content: string, candidate: string): number | undefined {
  const normalizedCandidate = normalizeSearchLine(candidate)
  if (!normalizedCandidate) {
    return undefined
  }

  const lines = content.split(/\r?\n/)
  const exactIndex = lines.findIndex((line) => normalizeSearchLine(line) === normalizedCandidate)
  if (exactIndex >= 0) {
    return exactIndex + 1
  }

  if (normalizedCandidate.length < 12) {
    return undefined
  }

  const containsIndex = lines.findIndex((line) => normalizeSearchLine(line).includes(normalizedCandidate))
  return containsIndex >= 0 ? containsIndex + 1 : undefined
}

export function getOpenCodeReviewPatchStartLine(diff: OpenCodeReviewDiff): number | undefined {
  if (typeof diff.line === 'number' && Number.isFinite(diff.line) && diff.line > 0) {
    return Math.floor(diff.line)
  }

  const patch = diff.patch || ''
  for (const line of patch.split('\n')) {
    const match = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/.exec(line)
    if (!match) {
      continue
    }

    const oldStart = Number(match[1])
    const newStart = Number(match[2])
    const startLine = diff.status === 'deleted' ? oldStart : newStart || oldStart
    return Number.isFinite(startLine) && startLine > 0 ? startLine : undefined
  }

  return undefined
}

export function resolveOpenCodeReviewTargetLine(
  diff: OpenCodeReviewDiff,
  currentContent?: string,
  fallbackLine?: number
): number | undefined {
  if (currentContent) {
    for (const candidate of getCandidateLines(diff)) {
      const line = findCandidateLine(currentContent, candidate)
      if (line) {
        return line
      }
    }
  }

  if (typeof fallbackLine === 'number' && Number.isFinite(fallbackLine) && fallbackLine > 0) {
    return Math.floor(fallbackLine)
  }

  return getOpenCodeReviewPatchStartLine(diff)
}
