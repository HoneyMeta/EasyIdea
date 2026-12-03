/**
 * Legacy report HTML parser.
 *
 * This file intentionally does not provide report template styles or old
 * save-to-template helpers. HTML deck rendering must use each slide document as
 * the source of truth.
 */

export interface SlideData {
  html: string
  title?: string
}

export interface ParsedTemplate {
  slides: SlideData[]
}

function extractSlideElements(doc: Document): NodeListOf<Element> {
  let slideElements = doc.querySelectorAll('.slide')
  if (slideElements.length === 0) {
    slideElements = doc.querySelectorAll('[class*="slide"]')
  }
  if (slideElements.length === 0) {
    slideElements = doc.querySelectorAll('section.slide, section[data-slide], .presentation > section')
  }
  return slideElements
}

export function parseGeneratedHtml(html: string): ParsedTemplate {
  const parser = new DOMParser()
  const doc = parser.parseFromString(html, 'text/html')
  const slideElements = extractSlideElements(doc)

  const slides: SlideData[] = Array.from(slideElements).map((el, index) => {
    const slideEl = el as HTMLElement
    if (!slideEl.classList.contains('slide')) slideEl.classList.add('slide')
    if (!slideEl.getAttribute('data-slide-id')) slideEl.setAttribute('data-slide-id', `slide-${index}`)
    if (!slideEl.getAttribute('data-slide-type')) slideEl.setAttribute('data-slide-type', 'content')
    return {
      html: slideEl.outerHTML,
      title: slideEl.querySelector('.slide-heading, .slide-title, h1, h2')?.textContent || undefined
    }
  })

  return { slides }
}
