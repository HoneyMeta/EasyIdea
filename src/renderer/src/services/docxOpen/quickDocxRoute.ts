/**
 * Route + top-tab id of the standalone "快速打开" Word view for a `.docx` outside every project.
 *
 * The absolute path is carried as base64url(UTF-8) in the pathname, not in the query: top tabs are
 * keyed by pathname, so each file gets its own tab (kept alive by TopTabRoutesPool), and base64url
 * avoids any ambiguity in how the router decodes `%5C` / `%3A` in Windows paths.
 */
export const QUICK_DOCX_ROUTE_SEGMENT = 'quick-docx'
export const QUICK_DOCX_TAB_PREFIX = `${QUICK_DOCX_ROUTE_SEGMENT}:`

export function encodeQuickDocxPath(filePath: string): string {
  const bytes = new TextEncoder().encode(filePath)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function decodeQuickDocxPath(segment: string | null | undefined): string | null {
  const value = String(segment || '').trim()
  if (!value || !/^[A-Za-z0-9_-]+$/.test(value)) return null
  try {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    const binary = atob(padded)
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return decoded.trim() ? decoded : null
  } catch {
    return null
  }
}

export function buildQuickDocxRoute(filePath: string): string {
  return `/${QUICK_DOCX_ROUTE_SEGMENT}/${encodeQuickDocxPath(filePath)}`
}

/** `/quick-docx/<b64>` (optionally with ?query / #hash) -> file path. */
export function parseQuickDocxRoute(routePath: string | null | undefined): string | null {
  const pathname = String(routePath || '').split(/[?#]/, 1)[0]
  const segments = pathname.split('/')
  if (segments[1] !== QUICK_DOCX_ROUTE_SEGMENT || segments.length !== 3) return null
  return decodeQuickDocxPath(segments[2])
}

export function getQuickDocxTabId(encodedSegment: string): string {
  return `${QUICK_DOCX_TAB_PREFIX}${encodedSegment}`
}

export function isQuickDocxTabId(tabId: string | null | undefined): boolean {
  return String(tabId || '').startsWith(QUICK_DOCX_TAB_PREFIX)
}

/** `quick-docx:<b64>` -> file path. */
export function parseQuickDocxTabId(tabId: string | null | undefined): string | null {
  if (!isQuickDocxTabId(tabId)) return null
  return decodeQuickDocxPath(String(tabId).slice(QUICK_DOCX_TAB_PREFIX.length))
}

export function getFileBaseName(filePath: string): string {
  return (
    String(filePath || '')
      .split(/[\\/]/)
      .filter(Boolean)
      .pop() || ''
  )
}
