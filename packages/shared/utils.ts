/** Small helpers shared by the main and renderer processes. */

/** Attribution headers sent with model and MCP requests (OpenRouter-style `HTTP-Referer` / `X-Title`). */
export const defaultAppHeaders = () => ({
  'HTTP-Referer': 'https://officialsite.honeymeta.com',
  'X-Title': 'EasyIdea'
})

// ---------------------------------------------------------------------------------------------
// API version suffixes such as /v1, /v2beta or /v1alpha at the end of a base URL

const VERSION_AT_END = /\/(v\d+(?:alpha|beta)?)\/?$/i

/**
 * The version segment a URL ends with, without slashes: `https://x/v1beta/` gives `v1beta`. A version
 * in the middle of the path does not count (`https://x/v1/chat` gives undefined).
 */
export function getTrailingApiVersion(url: string) {
  return VERSION_AT_END.exec(url)?.[1]
}

/** The URL without its trailing version segment (and that segment's slashes); other URLs come back as is. */
export function withoutTrailingApiVersion(url: string) {
  return url.replace(VERSION_AT_END, '')
}

// ---------------------------------------------------------------------------------------------
// data: URLs

/** The parts of a data: URL. */
interface DataUrlParts {
  /** The media type before the first `;`, e.g. `image/png`; undefined when the URL names none. */
  mediaType?: string
  /** True when the header carries `;base64`. */
  isBase64: boolean
  /** Everything after the first comma, still encoded. */
  data: string
}

/**
 * Splits `data:[<media type>][;params][;base64],<data>` into its parts, or returns null for anything that
 * is not a data URL with a comma. Only the short header is inspected, so multi-megabyte image URLs are cheap.
 */
export function parseDataUrl(url: string) {
  const prefix = 'data:'
  if (!url.startsWith(prefix)) return null
  const comma = url.indexOf(',')
  if (comma < 0) return null

  const header = url.slice(prefix.length, comma)
  const [mediaType] = header.split(';', 1)
  const parts: DataUrlParts = {
    mediaType: mediaType.trim() || undefined,
    isBase64: header.includes(';base64'),
    data: url.slice(comma + 1)
  }
  return parts
}
