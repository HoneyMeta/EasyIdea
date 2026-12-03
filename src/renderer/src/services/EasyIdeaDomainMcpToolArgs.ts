const PARAMETER_MARKER_PATTERN = /<parameter=([A-Za-z0-9_-]+)>/g

const IDEA_STRUCTURED_ARG_KEYS = new Set(['blocks', 'relatedPapers'])

const KNOWN_PARAMETER_NAMES: Record<string, string> = {
  annotation: 'annotation',
  blocks: 'blocks',
  description: 'description',
  label: 'label',
  mapid: 'mapId',
  nodeid: 'nodeId',
  parentid: 'parentId',
  relatedpapers: 'relatedPapers'
}

function normalizeToolName(toolName: string): string {
  return String(toolName || '')
    .trim()
    .replace(/^easyidea-domain_/, '')
    .replace(/^easyidea_domain_/, '')
}

function normalizeParameterName(name: string): string {
  const key = String(name || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '')
    .replace(/[-_]/g, '')
    .toLowerCase()
  return KNOWN_PARAMETER_NAMES[key] || ''
}

function hasMeaningfulValue(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value === 'string') return value.trim().length > 0
  if (Array.isArray(value)) return value.length > 0
  return true
}

function parseJsonArgument(value: string): unknown {
  const text = String(value || '').trim()
  if (!text.startsWith('[') && !text.startsWith('{')) return value

  try {
    return JSON.parse(text)
  } catch {
    return value
  }
}

function coerceIdeaStructuredArg(key: string, value: unknown): unknown {
  if (!IDEA_STRUCTURED_ARG_KEYS.has(key) || typeof value !== 'string') return value
  return parseJsonArgument(value)
}

function trimInjectedParameterValue(value: string): string {
  return String(value || '')
    .replace(/^\s+/, '')
    .replace(/\s+$/, '')
}

function splitParameterFragments(value: string): { fields: Record<string, string>; head: string } | null {
  const text = String(value || '')
  const matches = Array.from(text.matchAll(PARAMETER_MARKER_PATTERN))
  if (matches.length === 0 || matches[0].index === undefined) return null

  const fields: Record<string, string> = {}
  const head = text.slice(0, matches[0].index).trim()

  matches.forEach((match, index) => {
    if (match.index === undefined) return
    const name = normalizeParameterName(match[1] || '')
    if (!name) return

    const start = match.index + match[0].length
    const nextMatch = matches[index + 1]
    const end = nextMatch?.index ?? text.length
    const fieldValue = trimInjectedParameterValue(text.slice(start, end))
    if (fieldValue) fields[name] = fieldValue
  })

  return { fields, head }
}

export function normalizeEasyIdeaDomainToolArgs(
  toolName: string,
  toolArgs: Record<string, unknown>
): Record<string, unknown> {
  const normalizedToolName = normalizeToolName(toolName)
  if (normalizedToolName !== 'idea_add_node' && normalizedToolName !== 'idea_edit_node') {
    return toolArgs
  }

  const normalizedArgs: Record<string, unknown> = { ...toolArgs }

  for (const [key, value] of Object.entries(toolArgs)) {
    if (typeof value !== 'string') continue

    const fragments = splitParameterFragments(value)
    if (fragments) {
      normalizedArgs[key] = IDEA_STRUCTURED_ARG_KEYS.has(key) ? parseJsonArgument(fragments.head) : fragments.head

      for (const [fieldName, fieldValue] of Object.entries(fragments.fields)) {
        if (hasMeaningfulValue(normalizedArgs[fieldName])) continue
        normalizedArgs[fieldName] = coerceIdeaStructuredArg(fieldName, fieldValue)
      }
      continue
    }

    normalizedArgs[key] = coerceIdeaStructuredArg(key, value)
  }

  return normalizedArgs
}
