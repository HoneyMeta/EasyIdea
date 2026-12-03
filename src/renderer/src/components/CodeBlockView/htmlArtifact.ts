import { extractHtmlTitle, getFileNameFromHtmlTitle } from '@renderer/utils/formats'

/**
 * CSS put in front of a generated page in the preview: generated pages often overflow narrow frames or let
 * text run into each other. Marked with data-fallback-reset so it can be told apart from the page's own CSS.
 */
const FALLBACK_CSS = `<style data-fallback-reset>
*, *::before, *::after { box-sizing: border-box; }
body { margin: 0; padding: 16px; overflow-wrap: break-word; word-break: break-word; }
p, h1, h2, h3, h4, h5, h6, li, td, th, span, div { overflow-wrap: break-word; word-break: break-word; }
img, svg, canvas { max-width: 100%; height: auto; }
table { border-collapse: collapse; max-width: 100%; }
</style>`

/** The page as the preview frame shows it: the fallback CSS goes before the first </head>, else before the first <body, else first. */
export function withFallbackCss(page: string): string {
  if (!page?.trim()) return page
  for (const anchor of ['</head>', '<body']) {
    if (page.includes(anchor)) return page.replace(anchor, `${FALLBACK_CSS}${anchor}`)
  }
  return FALLBACK_CSS + page
}

/** File-name stem from the page's <title>, or `fallback` when it has none. */
export const pageFileStem = (page: string, fallback = 'html-artifact') =>
  getFileNameFromHtmlTitle(extractHtmlTitle(page)) || fallback
