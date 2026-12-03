import type { ReleaseNoteInfo, UpdateInfo } from 'builder-util-runtime'

const LANG_MARKER_PATTERN = /<!--LANG:[^>]+-->/g
const BULLET_PATTERN = /^\s*(?:[-*?]\s+|\d+\.\s+)/u
const HEADING_PATTERN = /^\s{0,3}#{1,6}\s+/u
const SEPARATOR_PATTERN = /[-??:?]+/gu
const SPACE_PATTERN = /\s+/g

const FEATURE_TITLE_LABELS = new Set([
  "what's new",
  'whats new',
  'new features',
  'release notes',
  '\u66f4\u65b0\u65e5\u5fd7',
  '\u65b0\u7248\u672c\u7279\u6027',
  '\u7248\u672c\u7279\u6027',
  '\u65b0\u529f\u80fd'
])

const GENERIC_TITLE_LABELS = new Set([
  'new release',
  'release',
  'easyidea new release',
  '\u65b0\u7248\u672c\u53d1\u5e03',
  '\u7248\u672c\u66f4\u65b0',
  'easyidea \u65b0\u7248\u672c\u53d1\u5e03'
])

function toReleaseNotesText(releaseNotes: UpdateInfo['releaseNotes'] | null | undefined): string {
  if (typeof releaseNotes === 'string') {
    return releaseNotes
  }

  if (Array.isArray(releaseNotes)) {
    return releaseNotes
      .map((note: ReleaseNoteInfo) => note?.note?.trim() ?? '')
      .filter(Boolean)
      .join('\n\n')
  }

  return ''
}

function cleanLine(line: string): string {
  return line
    .replace(LANG_MARKER_PATTERN, '')
    .replace(HEADING_PATTERN, '')
    .replace(BULLET_PATTERN, '')
    .replace(/^>\s+/, '')
    .replace(/^\*\*(.*?)\*\*:?$/, '$1')
    .replace(/^`(.*?)`$/, '$1')
    .trim()
}

function normalizeForComparison(line: string): string {
  return cleanLine(line)
    .replace(/[??]/g, "'")
    .replace(SEPARATOR_PATTERN, ' ')
    .replace(SPACE_PATTERN, ' ')
    .trim()
    .toLowerCase()
}

function isGenericLine(line: string): boolean {
  const normalized = normalizeForComparison(line)
  if (!normalized) {
    return true
  }

  return FEATURE_TITLE_LABELS.has(normalized) || GENERIC_TITLE_LABELS.has(normalized)
}

export function normalizeReleaseNotesMarkdown(releaseNotes: UpdateInfo['releaseNotes'] | null | undefined): string {
  return toReleaseNotesText(releaseNotes).replace(/\r\n/g, '\n').replace(LANG_MARKER_PATTERN, '').trim()
}

export function extractReleaseFeatures(
  releaseNotes: UpdateInfo['releaseNotes'] | null | undefined,
  limit = 6
): string[] {
  const normalizedText = normalizeReleaseNotesMarkdown(releaseNotes)
  if (!normalizedText) {
    return []
  }

  const lines = normalizedText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  const bulletItems = lines
    .filter((line) => BULLET_PATTERN.test(line))
    .map(cleanLine)
    .filter((line, index, arr) => line && !isGenericLine(line) && arr.indexOf(line) === index)

  const fallbackItems = lines
    .map(cleanLine)
    .filter((line, index, arr) => line && !isGenericLine(line) && arr.indexOf(line) === index)

  const items = bulletItems.length > 0 ? bulletItems : fallbackItems
  return items.slice(0, limit)
}
