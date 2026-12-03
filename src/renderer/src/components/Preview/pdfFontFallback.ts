import type { FontFallbackConfig } from '@embedpdf/engines'
import { FontCharset } from '@embedpdf/models'
import { loggerService } from '@logger'
import notoSansScRegularUrl from '@renderer/assets/fonts/pdf-fallback/NotoSansHans-Regular.otf?url'
import notoSansTcRegularUrl from '@renderer/assets/fonts/pdf-fallback/NotoSansHant-Regular.otf?url'

const logger = loggerService.withContext('PdfFontFallback')

/**
 * PDFium (wasm) has no access to system fonts, so CJK text whose font is not embedded in the PDF
 * renders as blank glyphs unless we hand it fallback fonts. The fonts are bundled locally
 * (Noto Sans SC/TC Regular, SIL OFL 1.1) instead of EmbedPDF's jsDelivr default, which is
 * unreliable in mainland China. PDFium synthesizes bold from the Regular weight.
 */
export const PDF_FALLBACK_FONT_URLS = [notoSansScRegularUrl, notoSansTcRegularUrl] as const

const fontBytesByUrl = new Map<string, Uint8Array>()
let preloadPromise: Promise<void> | null = null

function loadFontSync(url: string): Uint8Array | null {
  // Synchronous XHR from a document cannot use responseType='arraybuffer', so read raw bytes
  // through the x-user-defined charset instead. Only used if the async preload has not finished.
  try {
    const xhr = new XMLHttpRequest()
    xhr.open('GET', url, false)
    xhr.overrideMimeType('text/plain; charset=x-user-defined')
    xhr.send()
    const text = xhr.responseText
    if ((xhr.status !== 200 && xhr.status !== 0) || !text) {
      return null
    }
    const bytes = new Uint8Array(text.length)
    for (let index = 0; index < text.length; index += 1) {
      bytes[index] = text.charCodeAt(index) & 0xff
    }
    fontBytesByUrl.set(url, bytes)
    return bytes
  } catch (error) {
    logger.warn('Failed to load PDF fallback font synchronously', { url, error: String(error) })
    return null
  }
}

/** Fetches the bundled fallback fonts once per renderer process. Never rejects. */
export function preloadPdfFallbackFonts(): Promise<void> {
  if (!preloadPromise) {
    preloadPromise = Promise.all(
      PDF_FALLBACK_FONT_URLS.map(async (url) => {
        if (fontBytesByUrl.has(url)) {
          return
        }
        try {
          const response = await fetch(url)
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}`)
          }
          fontBytesByUrl.set(url, new Uint8Array(await response.arrayBuffer()))
        } catch (error) {
          logger.warn('Failed to preload PDF fallback font', { url, error: String(error) })
        }
      })
    ).then(() => undefined)
  }
  return preloadPromise
}

export function arePdfFallbackFontsPreloaded(): boolean {
  return PDF_FALLBACK_FONT_URLS.every((url) => fontBytesByUrl.has(url))
}

/** Module-level constant: usePdfiumEngine re-creates the engine whenever this reference changes. */
export const PDF_FONT_FALLBACK: FontFallbackConfig = {
  fonts: {
    [FontCharset.GB2312]: notoSansScRegularUrl,
    [FontCharset.CHINESEBIG5]: notoSansTcRegularUrl,
    // The Simplified Chinese subset also covers kana, so Japanese text gets readable glyphs for free.
    [FontCharset.SHIFTJIS]: notoSansScRegularUrl
  },
  fontLoader: (url) => fontBytesByUrl.get(url) ?? loadFontSync(url)
}
