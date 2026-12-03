type StringRecord = Record<string, unknown>

export interface ReportDeckSlideToolInput {
  id?: string
  title?: string
  html: string
  htmlFilePath?: string
  speakerNotes?: string
}

export interface ReportDeckAssetToolInput {
  path: string
  source?: 'datahub' | 'reference' | 'file' | 'generated'
}

function isRecord(value: unknown): value is StringRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function asText(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed ? trimmed : undefined
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return undefined
}

function firstText(record: StringRecord, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = asText(record[key])
    if (value) return value
  }
  return undefined
}

function extractJsonPayload(value: string): string {
  const trimmed = String(value || '').trim()
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const normalized = (fencedMatch?.[1] || trimmed).trim()
  if (!normalized) return ''
  if (
    (normalized.startsWith('{') && normalized.endsWith('}')) ||
    (normalized.startsWith('[') && normalized.endsWith(']'))
  ) {
    return normalized
  }

  const firstBracketIndex = normalized.indexOf('[')
  const lastBracketIndex = normalized.lastIndexOf(']')
  const firstBraceIndex = normalized.indexOf('{')
  if (
    firstBracketIndex >= 0 &&
    lastBracketIndex > firstBracketIndex &&
    (firstBraceIndex < 0 || firstBracketIndex < firstBraceIndex)
  ) {
    return normalized.slice(firstBracketIndex, lastBracketIndex + 1)
  }

  const lastBraceIndex = normalized.lastIndexOf('}')
  if (firstBraceIndex >= 0 && lastBraceIndex > firstBraceIndex) {
    return normalized.slice(firstBraceIndex, lastBraceIndex + 1)
  }
  return normalized
}

function parseJsonLike(value: string): unknown | null {
  const payload = extractJsonPayload(value)
  if (!payload) return null

  const attempts = [payload, payload.replace(/[“”]/g, '"').replace(/[‘’]/g, "'"), payload.replace(/,\s*([}\]])/g, '$1')]
  if (payload.includes("'") && !payload.includes('"')) attempts.push(payload.replace(/'/g, '"'))

  const visited = new Set<string>()
  for (const attempt of attempts) {
    const normalizedAttempt = attempt.trim()
    if (!normalizedAttempt || visited.has(normalizedAttempt)) continue
    visited.add(normalizedAttempt)
    try {
      return JSON.parse(normalizedAttempt)
    } catch {
      // Continue with the next tolerance pass.
    }
  }

  return null
}

function normalizeCollection(value: unknown, collectionKey: string): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return []
    const parsed = parseJsonLike(text)
    if (parsed !== null) return normalizeCollection(parsed, collectionKey)
    return [text]
  }
  if (isRecord(value)) {
    const nested = value[collectionKey]
    if (nested !== undefined) return normalizeCollection(nested, collectionKey)
    return [value]
  }
  return []
}

function normalizeSlideValue(value: unknown, index: number): ReportDeckSlideToolInput[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, offset) => normalizeSlideValue(item, index + offset))
  }

  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return []
    const parsed = parseJsonLike(text)
    if (parsed !== null) return normalizeSlideValue(parsed, index)
    return [{ id: `slide-${index + 1}`, html: text }]
  }

  if (!isRecord(value)) return []

  if (value.slides !== undefined) {
    return normalizeCollection(value.slides, 'slides').flatMap((item, offset) =>
      normalizeSlideValue(item, index + offset)
    )
  }

  return [
    {
      id: firstText(value, ['id', 'slideId']),
      title: firstText(value, ['title', 'name']),
      html: firstText(value, ['html', 'slideHtml', 'bodyHtml', 'content', 'markup']) || '',
      htmlFilePath: firstText(value, ['htmlFilePath', 'filePath', 'path', 'sourcePath']),
      speakerNotes: firstText(value, ['speakerNotes', 'speaker_notes', 'presenterNotes', 'notes'])
    }
  ]
}

function normalizeAssetValue(value: unknown): ReportDeckAssetToolInput[] {
  if (Array.isArray(value)) return value.flatMap(normalizeAssetValue)

  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return []
    const parsed = parseJsonLike(text)
    if (parsed !== null) return normalizeAssetValue(parsed)
    return [{ path: text }]
  }

  if (!isRecord(value)) return []
  if (value.assets !== undefined) return normalizeCollection(value.assets, 'assets').flatMap(normalizeAssetValue)

  const path = firstText(value, ['path', 'filePath', 'src'])
  if (!path) return []

  const source = firstText(value, ['source'])
  const normalizedSource =
    source === 'datahub' || source === 'reference' || source === 'file' || source === 'generated' ? source : undefined
  return [{ path, source: normalizedSource }]
}

export function normalizeReportDeckSlidesArg(value: unknown): ReportDeckSlideToolInput[] {
  return normalizeCollection(value, 'slides').flatMap((item, index) => normalizeSlideValue(item, index))
}

export function normalizeReportDeckAssetsArg(value: unknown): ReportDeckAssetToolInput[] {
  return normalizeCollection(value, 'assets').flatMap(normalizeAssetValue)
}
