import { makeSvgSizeAdaptive } from '@renderer/utils/image'
import DOMPurify from 'dompurify'

const SVG_NS = 'http://www.w3.org/2000/svg'

/**
 * Box of the shadow host. The custom properties default to a white card; the host's own (light DOM) style can
 * override them, as the transparent hosts do, because outer rules win over :host rules.
 */
const HOST_CSS = `
  :host {
    --shadow-host-background-color: white; --shadow-host-border-radius: 8px;
    --shadow-host-border: 0.5px solid var(--color-code-background);
    display: block; position: relative; width: 100%; height: 100%;
    padding: 1em; overflow: hidden; white-space: normal;
    background-color: var(--shadow-host-background-color); border: var(--shadow-host-border);
    border-radius: var(--shadow-host-border-radius);
  }
`

const NO_SVG_ELEMENT = 'Invalid SVG content: The provided string does not contain a valid SVG element.'
const NOT_AN_SVG_DOCUMENT = 'Invalid SVG content: The provided string is not a valid SVG document.'

/** What diagrams use beyond DOMPurify's defaults: animation, foreignObject (with HTML inside) and <use>. */
const EXTRA_TAGS = ['animate', 'foreignObject', 'use']
const EXTRA_ATTRIBUTES = ['from', 'to']

/** Removes scripts and event handlers. */
const clean = (markup: string): string =>
  DOMPurify.sanitize(markup, {
    ADD_TAGS: EXTRA_TAGS,
    ADD_ATTR: EXTRA_ATTRIBUTES,
    HTML_INTEGRATION_POINTS: { foreignobject: true }
  })

/**
 * The <svg> element of the markup. Strict XML parsing first; when that fails or the root is not an SVG
 * element, the forgiving HTML parser gets a try (it also accepts an <svg> without namespace).
 */
function readSvg(markup: string): Element {
  const xml = new DOMParser().parseFromString(markup, 'image/svg+xml')
  const xmlError = xml.querySelector('parsererror')
  if (!xmlError && xml.documentElement.namespaceURI === SVG_NS) return xml.documentElement

  const scratch = document.createElement('div')
  scratch.innerHTML = markup
  const fromHtml = scratch.querySelector('svg')
  if (fromHtml) {
    fromHtml.setAttribute('xmlns', SVG_NS)
    return fromHtml
  }
  throw new Error(xmlError ? `SVG parsing error: ${xmlError.textContent || 'Unknown parsing error'}` : NO_SVG_ELEMENT)
}

/**
 * Draws SVG markup into the shadow root of `host`, so the diagram's styles cannot leak into the page (or the
 * page's into the diagram). Anything drawn before is replaced; blank markup leaves the shadow root with its
 * host style only. Throws with a readable message when the markup holds no usable SVG.
 */
export function mountSvg(markup: string, host: HTMLElement): void {
  if (!host) throw new Error('Host element for SVG rendering is not available.')

  const safe = clean(markup)
  const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
  const hostStyle = document.createElement('style')
  hostStyle.textContent = HOST_CSS
  root.replaceChildren(hostStyle)
  if (!safe.trim()) return

  const svg = readSvg(safe)
  if (!(svg instanceof SVGSVGElement)) throw new Error(NOT_AN_SVG_DOCUMENT)
  makeSvgSizeAdaptive(svg)
  root.appendChild(svg)
}
