/**
 * Image helpers: reading files as data URLs, snapshotting HTML artifacts,
 * exporting SVG diagrams and fitting inline SVG to its container.
 */
import { loggerService } from '@logger'
import * as htmlToImage from 'html-to-image'

const log = loggerService.withContext('Utils:image')

/** Reads a file as a `data:` URL (FileReader result). */
const readAsDataUrl = (
  source: Blob,
  onFail: (event: ProgressEvent) => void,
  done: (url: FileReader['result']) => void
) => {
  const fileReader = new FileReader()
  fileReader.onloadend = () => done(fileReader.result)
  fileReader.onerror = onFail
  fileReader.readAsDataURL(source)
}

export const convertToBase64 = (file: File): Promise<string | ArrayBuffer | null> =>
  new Promise((done, fail) => readAsDataUrl(file, fail, done))

/** Like {@link convertToBase64} for a blob, resolving to `fallback` instead of failing. */
const blobToDataUrlOr = (blob: Blob, fallback: string): Promise<string> =>
  new Promise((done) =>
    readAsDataUrl(
      blob,
      () => done(fallback),
      (url) => done(url as string)
    )
  )

const FONT_FACE = /@font-face[\s\S]*?\}/g
const CSS_URL = /url\((['"]?)([^)"']+)\1\)/g
const FONT_FILE = /\.(woff2?|ttf|otf)(\?|#|$)/i

const fetchCors = (url: string) => fetch(url, { mode: 'cors', credentials: 'omit' })

/** A font file as a data URL; the original URL when it cannot be fetched. */
async function fontAsDataUrl(url: string): Promise<string> {
  try {
    const response = await fetchCors(url)
    return response.ok ? await blobToDataUrlOr(await response.blob(), url) : url
  } catch {
    return url
  }
}

/** Every `@font-face` rule of `css`, with its font-file URLs (resolved against `baseUrl`) inlined. */
async function inlinedFontFaces(css: string, baseUrl: string): Promise<string[]> {
  const rules: string[] = []
  for (const [rule] of css.matchAll(FONT_FACE)) {
    const sources: Array<{ token: string; href: string }> = []
    for (const [token, , url] of rule.matchAll(CSS_URL)) {
      if (url.startsWith('data:') || !FONT_FILE.test(url)) continue
      try {
        sources.push({ token, href: new URL(url, baseUrl).href })
      } catch {
        // unresolvable URL: leave it as written
      }
    }
    const inlined = await Promise.all(
      sources.map(async ({ token, href }) => ({ token, css: `url(${await fontAsDataUrl(href)})` }))
    )
    rules.push(inlined.reduce((text, { token, css: replacement }) => text.replace(token, replacement), rule))
  }
  return rules
}

/** Collects the @font-face rules of a document's linked and inline stylesheets with fonts inlined. */
async function collectFontCss(doc: Document): Promise<string> {
  const rules: string[] = []
  const links = Array.from(doc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'))
  await Promise.all(
    links.map(async (link) => {
      const sheetUrl = link.href
      if (!sheetUrl) return
      try {
        const response = await fetchCors(sheetUrl)
        if (response.ok) rules.push(...(await inlinedFontFaces(await response.text(), sheetUrl)))
      } catch {
        // stylesheet not reachable (CORS, offline): skip its fonts
      }
    })
  )
  await Promise.all(
    Array.from(doc.querySelectorAll('style')).map(async (style) => {
      rules.push(...(await inlinedFontFaces(style.textContent || '', doc.baseURI)))
    })
  )
  return rules.join('\n')
}

const INLINE_FONTS_ATTR = 'data-cs-inline-fonts'

/** Adds `css` to the document's inline-font style element, creating it on first use. */
function appendFontStyle(doc: Document, css: string): void {
  const existing = doc.head.querySelector<HTMLStyleElement>(`style[${INLINE_FONTS_ATTR}="true"]`)
  if (existing) {
    if (css.trim()) existing.textContent = `${existing.textContent || ''}\n${css}`
    return
  }
  const fontStyle = Object.assign(doc.createElement('style'), { textContent: css })
  fontStyle.setAttribute(INLINE_FONTS_ATTR, 'true')
  doc.head.append(fontStyle)
}

/** Canvas size limit in browsers; larger pages are scaled down to fit. */
const MAX_CANVAS_SIDE = 32767

/**
 * Renders the whole scrollable content of a same-origin iframe (an HTML
 * artifact) to a canvas: animations are frozen, lazy images loaded, fonts
 * inlined so html-to-image can draw them. Resolves undefined on failure.
 */
type IframeRef = React.RefObject<HTMLIFrameElement | null>

export async function captureScrollableIframe(frameRef: IframeRef): Promise<HTMLCanvasElement | undefined> {
  const frame = frameRef.current
  const doc = frame?.contentDocument
  if (!doc?.defaultView) return undefined
  const view = frame!.contentWindow!

  const freeze = doc.createElement('style')
  freeze.textContent = '*, *::before, *::after { animation: none !important; transition: none !important; }'
  doc.head.appendChild(freeze)

  try {
    await new Promise((settle) => view.requestAnimationFrame(() => view.requestAnimationFrame(() => settle(null))))
    for (const lazy of doc.querySelectorAll('img[loading="lazy"]')) lazy.setAttribute('loading', 'eager')

    const fontEmbedCSS = await collectFontCss(doc)
    if (fontEmbedCSS.trim()) appendFontStyle(doc, fontEmbedCSS)
    // Wait for fonts, but never more than a second.
    await Promise.race([
      (doc as any).fonts?.ready ?? Promise.resolve(),
      new Promise((settle) => setTimeout(settle, 1000))
    ])

    const root = doc.documentElement
    const body = doc.body
    const width = Math.max(body.scrollWidth, root.scrollWidth, body.clientWidth, root.clientWidth)
    const height = Math.max(body.scrollHeight, root.scrollHeight, body.clientHeight, root.clientHeight)
    log.verbose('Capturing iframe:', { totalWidth: width, totalHeight: height })

    const fit = Math.min(1, MAX_CANVAS_SIDE / Math.max(width, height))
    const bodyStyle = view.getComputedStyle(body)
    const backgroundColor = bodyStyle.backgroundColor || '#ffffff'
    return await htmlToImage.toCanvas(root, {
      fontEmbedCSS,
      backgroundColor,
      cacheBust: true,
      pixelRatio: (view.devicePixelRatio || 1) * fit,
      skipAutoScale: true,
      width: Math.floor(width),
      height: Math.floor(height),
      style: {
        backgroundColor,
        color: bodyStyle.color || '#000000',
        width: `${width}px`,
        height: `${height}px`,
        overflow: 'visible',
        display: 'block'
      }
    })
  } catch (error) {
    log.error('Error capturing iframe:', error as Error)
    return undefined
  } finally {
    freeze.remove()
  }
}

export const captureScrollableIframeAsDataURL = async (frameRef: IframeRef) =>
  (await captureScrollableIframe(frameRef))?.toDataURL('image/png')

export const captureScrollableIframeAsBlob = async (frameRef: IframeRef, func: BlobCallback) => {
  const snapshot = await captureScrollableIframe(frameRef)
  snapshot?.toBlob(func, 'image/png')
}

/** SVG markup as a base64 data URL, UTF-8 safe. */
function svgDataUrl(markup: string): string {
  try {
    const bytes = new TextEncoder().encode(markup)
    return `data:image/svg+xml;base64,${btoa(Array.from(bytes, (byte) => String.fromCodePoint(byte)).join(''))}`
  } catch (error) {
    log.warn('TextEncoder method failed, falling back to legacy method', error as Error)
    return `data:image/svg+xml;base64,${btoa(decodeURIComponent(encodeURIComponent(markup)))}`
  }
}

/**
 * Draws an SVG element on a canvas at `scale` times its size (taken from
 * the viewBox, else its rendered size), optionally over a background colour.
 */
export function svgToCanvas(
  svgElement: SVGElement,
  scale = 3,
  options?: { backgroundColor?: string }
): Promise<HTMLCanvasElement> {
  const box = svgElement.getAttribute('viewBox')?.split(' ').map(Number) || []
  const rendered = svgElement.getBoundingClientRect()
  const width = box[2] || svgElement.clientWidth || rendered.width
  const height = box[3] || svgElement.clientHeight || rendered.height
  const source = svgDataUrl(new XMLSerializer().serializeToString(svgElement))

  const surface = Object.assign(document.createElement('canvas'), { width: width * scale, height: height * scale })
  const pen = surface.getContext('2d')
  if (!pen) return Promise.reject(new Error('Failed to get canvas context'))

  return new Promise<HTMLCanvasElement>((resolve, reject) => {
    const picture = new Image()
    picture.crossOrigin = 'anonymous'
    picture.onload = () => {
      try {
        if (options?.backgroundColor) {
          pen.fillStyle = options.backgroundColor
          pen.fillRect(0, 0, surface.width, surface.height)
        }
        pen.setTransform(scale, 0, 0, scale, 0, 0)
        pen.drawImage(picture, 0, 0, width, height)
        resolve(surface)
      } catch (drawError) {
        reject(new Error(`Failed to draw image on canvas: ${drawError}`))
      }
    }
    picture.onerror = () => reject(new Error('Failed to load SVG image'))
    picture.src = source
  })
}

/** PNG export of an SVG element (see {@link svgToCanvas}). */
export async function svgToPngBlob(
  svgElement: SVGElement,
  scale = 3,
  options?: { backgroundColor?: string }
): Promise<Blob> {
  const canvas = await svgToCanvas(svgElement, scale, options)
  return new Promise((resolve, reject) =>
    canvas.toBlob((png) => (png ? resolve(png) : reject(new Error('Failed to create blob from canvas'))), 'image/png')
  )
}

export const svgToSvgBlob = (svgElement: SVGElement): Blob =>
  new Blob([new XMLSerializer().serializeToString(svgElement)], { type: 'image/svg+xml' })

/** Natural size of an element, measured on an off-screen clone without inline size styles. */
function naturalSize(element: Element): { width: number; height: number } {
  const copy = element.cloneNode(true) as Element
  if ('style' in copy && copy.style instanceof CSSStyleDeclaration) {
    for (const prop of ['width', 'height', 'position', 'visibility'] as const) copy.style[prop] = ''
  }
  const stage = document.createElement('div')
  Object.assign(stage.style, { position: 'absolute', top: '-9999px', left: '-9999px', visibility: 'hidden' })
  stage.appendChild(copy)
  document.body.appendChild(stage)
  const { width, height } = copy.getBoundingClientRect()
  document.body.removeChild(stage)
  return { width, height }
}

/**
 * Makes an inline SVG scale with its container: width 100% without a fixed
 * height, capped at its natural width. A missing viewBox is derived from the
 * measured size so the drawing keeps its aspect ratio. Other elements are
 * returned untouched.
 */
export const makeSvgSizeAdaptive = (node: Element): Element => {
  if (!(node instanceof SVGElement)) return node

  const declaredWidth = node.getAttribute('width')
  let naturalWidth: number | null = null
  if (!node.hasAttribute('viewBox')) {
    const size = naturalSize(node)
    if (size.width > 0 && size.height > 0) {
      naturalWidth = size.width
      node.setAttribute('viewBox', `0 0 ${size.width} ${size.height}`)
    }
  }

  if (!node.style.maxWidth) {
    const cap = naturalWidth !== null ? `${naturalWidth}px` : declaredWidth
    if (cap) node.style.maxWidth = cap
  }
  node.setAttribute('width', '100%')
  for (const attr of ['height', 'preserveAspectRatio']) node.removeAttribute(attr)
  return node
}

/** Re-encodes any browser-decodable image as PNG; PNGs are returned as they are. */
export const convertImageToPng = async (source: Blob): Promise<Blob> => {
  if (source.type === 'image/png') return source
  const objectUrl = URL.createObjectURL(source)
  try {
    const picture = await new Promise<HTMLImageElement>((resolve, reject) => {
      const loading = new Image()
      loading.onload = () => resolve(loading)
      loading.onerror = () => reject(new Error('Failed to load image for conversion'))
      loading.src = objectUrl
    })
    const surface = Object.assign(document.createElement('canvas'), { width: picture.width, height: picture.height })
    const pen = surface.getContext('2d')
    if (!pen) throw new Error('Failed to get canvas context')
    pen.drawImage(picture, 0, 0)
    return await new Promise<Blob>((resolve, reject) =>
      surface.toBlob((png) => (png ? resolve(png) : reject(new Error('Failed to convert image to png'))), 'image/png')
    )
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}
