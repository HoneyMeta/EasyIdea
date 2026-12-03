/**
 * 从项目文献库条目生成 .bib（确定性）：优先用条目自带的 BibTeX，没有就按元数据拼；保证键唯一。
 * 文献综述只能引用这里导出的键，综述写完后用引用完整性检查核对"每个 \cite 都来自文献库"。
 */
import { parseBibtex } from './latexSource'

export interface LibraryReference {
  id: string
  title?: string
  authorsJson?: string
  authors?: unknown
  year?: string | number
  venue?: string
  doi?: string
  sourceUrl?: string
  bibtex?: string
  abstract?: string
}

export interface LibraryBibEntry {
  refId: string
  key: string
  title: string
  year: string
  /** bibtex = 用了文献库里已有的 BibTeX；generated = 按元数据生成 */
  source: 'bibtex' | 'generated'
  text: string
}

function authorName(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (!value || typeof value !== 'object') return ''
  const record = value as Record<string, unknown>
  if (typeof record.name === 'string') return record.name.trim()
  const family = String(record.family || record.lastName || record.last || '').trim()
  const given = String(record.given || record.firstName || record.first || '').trim()
  if (family && given) return `${family}, ${given}`
  return family || given || String(record.display_name || record.displayName || '').trim()
}

export function parseLibraryAuthors(reference: LibraryReference): string[] {
  let raw: unknown = reference.authors
  if (raw === undefined && reference.authorsJson) {
    try {
      raw = JSON.parse(reference.authorsJson)
    } catch {
      raw = reference.authorsJson.split(/\s*(?:;|\band\b|，|、)\s*/)
    }
  }
  if (typeof raw === 'string') raw = raw.split(/\s*(?:;|\band\b|，|、)\s*/)
  return Array.isArray(raw) ? raw.map(authorName).filter(Boolean) : []
}

function asciiFold(value: string): string {
  return value.normalize('NFKD').replace(/[̀-ͯ]/g, '')
}

function familyNameOf(author: string): string {
  if (author.includes(',')) return author.split(',')[0].trim()
  const parts = author.trim().split(/\s+/)
  // 中文姓名（无空格）取第一个字作姓，键里转不成 ASCII 时后面会回退到 ref
  if (parts.length === 1) return /[一-鿿]/.test(parts[0]) ? parts[0].slice(0, 1) : parts[0]
  return parts[parts.length - 1]
}

const STOP_WORDS = new Set(['a', 'an', 'the', 'on', 'of', 'for', 'in', 'and', 'to', 'with', 'towards', 'toward', 'via'])

export function buildCiteKey(reference: LibraryReference): string {
  const authors = parseLibraryAuthors(reference)
  const family = asciiFold(authors[0] ? familyNameOf(authors[0]) : '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
  const year = String(reference.year || '').match(/\d{4}/)?.[0] || ''
  const word =
    asciiFold(String(reference.title || ''))
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .find((token) => token.length > 2 && !STOP_WORDS.has(token)) || ''
  const key = `${family || 'ref'}${year}${word}`
  return key === 'ref' ? `ref${reference.id.replace(/[^A-Za-z0-9]/g, '').slice(0, 8)}` : key
}

function escapeBibValue(value: string): string {
  return String(value || '')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function replaceBibKey(bibtex: string, key: string): string {
  return bibtex.replace(/^(\s*@[A-Za-z]+\s*[{(]\s*)[^,\s]*/, `$1${key}`)
}

export function buildLibraryBibtex(references: LibraryReference[]): LibraryBibEntry[] {
  const used = new Map<string, number>()
  const uniqueKey = (base: string) => {
    const count = used.get(base) || 0
    used.set(base, count + 1)
    return count === 0 ? base : `${base}${String.fromCharCode(97 + ((count - 1) % 26))}${count > 26 ? count : ''}`
  }

  return references.map((reference) => {
    const existing = String(reference.bibtex || '').trim()
    const parsed = existing ? parseBibtex(existing)[0] : undefined
    const title = escapeBibValue(reference.title || parsed?.fields.title || '')
    const year = String(reference.year || parsed?.fields.year || '').match(/\d{4}/)?.[0] || ''

    if (parsed?.key) {
      const key = uniqueKey(parsed.key.replace(/[^A-Za-z0-9:_\-.]/g, '') || buildCiteKey(reference))
      return {
        refId: reference.id,
        key,
        title,
        year,
        source: 'bibtex' as const,
        text: replaceBibKey(existing, key)
      }
    }

    const key = uniqueKey(buildCiteKey(reference))
    const authors = parseLibraryAuthors(reference)
    const venue = escapeBibValue(reference.venue || '')
    const fields: Array<[string, string]> = [
      ['title', title ? `{${title}}` : ''],
      ['author', authors.map(escapeBibValue).join(' and ')],
      ['journal', venue],
      ['year', year],
      ['doi', escapeBibValue(reference.doi || '')],
      ['url', reference.doi ? '' : escapeBibValue(reference.sourceUrl || '')]
    ]
    const body = fields
      .filter(([, value]) => value)
      .map(([name, value]) => `  ${name} = {${value}}`)
      .join(',\n')
    return {
      refId: reference.id,
      key,
      title,
      year,
      source: 'generated' as const,
      text: `@${venue ? 'article' : 'misc'}{${key},\n${body}\n}`
    }
  })
}
