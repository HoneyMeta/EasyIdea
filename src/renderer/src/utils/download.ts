import { loggerService } from '@logger'
import i18n from '@renderer/i18n'

const log = loggerService.withContext('Utils:download')

/** extension -> MIME type of the downloads we can name. */
const KNOWN_TYPES = {
  jpg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  txt: 'text/plain',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
}
const EXTENSION_BY_MIME: Record<string, string> = Object.fromEntries(
  Object.entries(KNOWN_TYPES).map(([extension, mime]) => [mime, `.${extension}`])
)

/** File extension for a MIME type; `.bin` when unknown. */
const extensionFor = (mime: string | null | undefined) => (mime && EXTENSION_BY_MIME[mime]) || '.bin'

/**
 * URLs an `<a download>` can save directly: local files, object URLs and
 * PNG/JPEG data URLs. Other data: URLs (HTML, SVG, ...) go through fetch,
 * where the page's CSP decides.
 */
const DIRECT_PREFIXES = ['file://', 'blob:', 'data:image/png', 'data:image/jpeg']

/** Clicks a temporary `<a download>`; `beforeRemove` runs right after the click. */
function clickDownloadLink(href: string, filename: string, beforeRemove?: () => void): void {
  const anchor = Object.assign(document.createElement('a'), { href, download: filename })
  document.body.appendChild(anchor)
  anchor.click()
  beforeRemove?.()
  anchor.remove()
}

/** Name for a directly downloadable URL: the file's own name, or a timestamped default. */
function directFilename(url: string): string {
  if (url.startsWith('file://')) {
    const { pathname } = new URL(url)
    return decodeURIComponent(pathname.slice(pathname.lastIndexOf('/') + 1))
  }
  if (url.startsWith('blob:')) return `${Date.now()}_diagram.svg`
  if (url.startsWith('data:')) return `${Date.now()}_download${extensionFor(/^data:([^;,]+)[;,]/.exec(url)?.[1])}`
  return 'download'
}

/**
 * Name for a fetched download: the URL's last segment when it has an
 * extension, else the Content-Disposition name, else "download"; an
 * extension from Content-Type is added when missing, and the result is
 * prefixed with a timestamp.
 */
function fetchedFilename(url: string, headers: Headers): string {
  let name = /filename="?(.+)"?/i.exec(headers.get('Content-Disposition') ?? '')?.[1] ?? 'download'
  const fromUrl = url.split('/').pop()
  if (fromUrl?.includes('.')) name = fromUrl
  if (!name.includes('.')) name += extensionFor(headers.get('Content-Type'))
  return `${Date.now()}_${name}`
}

/**
 * Saves `url` to disk through the browser. Uses `filename` when given;
 * otherwise derives one (see the helpers above). Failures are logged and
 * shown as a toast, never thrown.
 */
export const download = (source: string, filename?: string) => {
  if (DIRECT_PREFIXES.some((prefix) => source.startsWith(prefix))) {
    clickDownloadLink(source, filename || directFilename(source))
    return
  }

  fetch(source)
    .then(async (response) => {
      const name = filename || fetchedFilename(source, response.headers)
      const objectUrl = URL.createObjectURL(new Blob([await response.blob()]))
      clickDownloadLink(objectUrl, name, () => URL.revokeObjectURL(objectUrl))
    })
    .catch((error) => {
      log.error('Download failed:', error)
      const failed = i18n.t('message.download.failed')
      window.toast?.error(error.message ? `${failed}：${error.message}` : failed)
    })
}
