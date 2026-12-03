/**
 * 参考文献作者字段的统一解析。
 *
 * authorsJson 约定是字符串数组的 JSON，但 AI 工具和外部检索结果常写入作者对象
 * （如 { name } / { given, family } / { display_name }），或直接传数组、逗号分隔文本。
 * 直接 join 对象会显示成 "[object Object]"，所以读写两端都走这里。
 */

const NAME_KEYS = ['name', 'fullName', 'full_name', 'displayName', 'display_name', 'author', 'raw'] as const

function authorToName(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (!value || typeof value !== 'object') return ''
  const record = value as Record<string, unknown>
  for (const key of NAME_KEYS) {
    const candidate = record[key]
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim()
    if (candidate && typeof candidate === 'object') {
      const nested = authorToName(candidate)
      if (nested) return nested
    }
  }
  const given = record.given ?? record.firstName ?? record.first_name ?? record.forename
  const family = record.family ?? record.lastName ?? record.last_name ?? record.surname
  return [given, family]
    .filter((part): part is string => typeof part === 'string' && part.trim() !== '')
    .map((part) => part.trim())
    .join(' ')
}

/** 把任意形式的作者数据解析成作者名数组 */
export function parseReferenceAuthors(raw: unknown): string[] {
  if (raw === undefined || raw === null) return []
  let value: unknown = raw
  if (typeof raw === 'string') {
    const text = raw.trim()
    if (!text) return []
    try {
      value = JSON.parse(text)
    } catch {
      return text
        .split(/[;；]|,(?=\s*\S)/)
        .map((part) => part.trim())
        .filter(Boolean)
    }
  }
  if (!Array.isArray(value)) {
    const single = authorToName(value)
    return single ? [single] : []
  }
  return value.map(authorToName).filter(Boolean)
}

/** 写入数据库前统一成字符串数组的 JSON */
export function normalizeAuthorsJson(raw: unknown): string {
  return JSON.stringify(parseReferenceAuthors(raw))
}
