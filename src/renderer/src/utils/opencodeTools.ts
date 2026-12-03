export type ApplyPatchOperation = {
  action: 'add' | 'update' | 'delete'
  path: string
  moveTo?: string
}

function normalizeNewlines(value: string): string {
  return value.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

function cleanPatchPath(value: string): string {
  return value.trim().replace(/^(["'`])(.*)\1$/u, '$2')
}

function toSnakeCase(key: string): string {
  if (key.startsWith('-')) {
    return key
  }

  return key
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
}

export function extractApplyPatchOperations(patchText: string): ApplyPatchOperation[] {
  if (!patchText.trim()) {
    return []
  }

  const operations: ApplyPatchOperation[] = []
  let current: ApplyPatchOperation | null = null

  for (const rawLine of normalizeNewlines(patchText).split('\n')) {
    const line = rawLine.trim()
    if (!line) {
      continue
    }

    const header = line.match(/^\*\*\*\s+(Add|Delete|Update)\s+File:\s+(.+)$/u)
    if (header) {
      current = {
        action: header[1].toLowerCase() as ApplyPatchOperation['action'],
        path: cleanPatchPath(header[2])
      }
      operations.push(current)
      continue
    }

    const moveTo = line.match(/^\*\*\*\s+Move to:\s+(.+)$/u)
    if (moveTo && current) {
      current.moveTo = cleanPatchPath(moveTo[1])
    }
  }

  return operations
}

export function extractApplyPatchPaths(patchText: string): string[] {
  const results = new Set<string>()

  for (const operation of extractApplyPatchOperations(patchText)) {
    if (operation.path) {
      results.add(operation.path)
    }
    if (operation.moveTo) {
      results.add(operation.moveTo)
    }
  }

  return Array.from(results)
}

export function normalizeToolInputForRenderer(input: unknown): unknown {
  if (Array.isArray(input)) {
    return input.map((item) => normalizeToolInputForRenderer(item))
  }

  if (!input || typeof input !== 'object') {
    return input
  }

  const normalized: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    normalized[toSnakeCase(key)] = normalizeToolInputForRenderer(value)
  }

  return normalized
}
