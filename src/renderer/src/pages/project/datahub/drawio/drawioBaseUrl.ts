export const REMOTE_DRAWIO_BASE_URL = 'https://embed.diagrams.net'

export interface DrawioBaseUrlOptions {
  override?: string | null
  origin?: string | null
  /** The page URL; a packaged build loads the renderer from file://, whose origin cannot be joined. */
  href?: string | null
  isElectron?: boolean
}

export function buildDrawioBaseUrl(options: DrawioBaseUrlOptions = {}): string {
  const override = String(options.override || '').trim()
  if (override) {
    return override
  }

  // file:// pages (the installed app) have the origin "file://"; the draw.io assets sit next to index.html.
  // Messages from a file:// frame arrive with the origin "null", and react-drawio drops every message whose
  // origin does not occur in the base URL, so the URL carries that origin (draw.io ignores the parameter);
  // without it the editor never got past "图表编辑器加载中".
  const href = String(options.href || '')
  if (options.isElectron && href.startsWith('file:')) {
    const url = new URL('drawio/index.html', href)
    url.searchParams.set('easyidea-frame-origin', 'null')
    return url.toString()
  }

  if (options.isElectron && options.origin) {
    const normalizedOrigin = String(options.origin).replace(/\/$/, '')
    return `${normalizedOrigin}/drawio/index.html`
  }

  return REMOTE_DRAWIO_BASE_URL
}

export function resolveDrawioBaseUrl(): string {
  const hasWindow = typeof window !== 'undefined'
  return buildDrawioBaseUrl({
    override: import.meta.env.VITE_DRAWIO_BASE_URL,
    origin: hasWindow ? window.location.origin : undefined,
    href: hasWindow ? window.location.href : undefined,
    isElectron: hasWindow && typeof window.api !== 'undefined'
  })
}

/** 把应用语言（如 zh-CN / en-US）映射为 drawio 的 lang URL 参数（资源文件见 public/drawio/resources/dia_*.txt）。 */
export function resolveDrawioLanguage(appLanguage: string | undefined): string {
  const normalized = String(appLanguage || '')
    .trim()
    .toLowerCase()
  if (!normalized) return 'en'
  if (normalized.startsWith('zh')) {
    return normalized.includes('tw') || normalized.includes('hk') || normalized.includes('hant') ? 'zh-tw' : 'zh'
  }
  return normalized.split('-')[0] || 'en'
}
