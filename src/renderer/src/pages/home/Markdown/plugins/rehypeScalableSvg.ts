/**
 * Lets inline SVGs from raw HTML shrink with the message column.
 *
 * - An SVG with a width never grows past it: `max-width: <width>` is added to its style.
 * - Without a viewBox but with unitless width and height (e.g. "120" and "40"), the viewBox is made
 *   from them and the SVG becomes `width="100%"` without a height, so it scales.
 * - Without a viewBox and with sizes in units ("10pt", "2em", "50%"), the size cannot be known here:
 *   the SVG is marked `data-needs-measurement="true"` and MarkdownSvgRenderer measures it once mounted.
 */
import type { Element, Root } from 'hast'
import { visit } from 'unist-util-visit'

/** True for a string that is exactly a plain number ("12", "7.5"; not "12px", "1e2" or "01"). */
function isPlainNumber(value: string | undefined): value is string {
  const text = typeof value === 'string' ? value.trim() : ''
  return text !== '' && `${parseFloat(text)}` === text
}

function withMaxWidth(style: unknown, width: string): string {
  const current = style ? String(style).trim().replace(/;$/, '') : ''
  return current ? `${current}; max-width: ${width}` : `max-width: ${width}`
}

function prepareSvg(svg: Element) {
  const props = svg.properties
  const width = (props.width as string | undefined)?.trim()
  const height = (props.height as string | undefined)?.trim()
  const hasViewBox = 'viewBox' in props

  if (width) props.style = withMaxWidth(props.style, width)
  if (hasViewBox) return
  if (isPlainNumber(width) && isPlainNumber(height)) {
    props.viewBox = `0 0 ${width} ${height}`
    props.width = '100%'
    delete props.height
  } else if (width && height) {
    props['data-needs-measurement'] = 'true'
  }
}

export default function rehypeScalableSvg() {
  return function prepareSvgs(tree: Root) {
    visit(tree, 'element', (element: Element) => {
      if (element.tagName === 'svg') prepareSvg(element)
    })
  }
}
