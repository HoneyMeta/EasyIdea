const TEXT_ELEMENT_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'P', 'LI', 'TD', 'TH'])
const INLINE_TEXT_TAGS = new Set([
  'A',
  'B',
  'BR',
  'CODE',
  'EM',
  'I',
  'KBD',
  'MARK',
  'SMALL',
  'SPAN',
  'STRONG',
  'SUB',
  'SUP',
  'S',
  'U'
])
const NON_TEXT_SELECTOR =
  'img,svg,table,math,canvas,video,iframe,object,[data-easyidea-latex],[data-latex],[data-formula],.katex'

function escapeCssIdentifier(value: string): string {
  const cssEscape = globalThis.CSS?.escape
  if (cssEscape) return cssEscape(value)
  return value.replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`)
}

function escapeCssAttributeValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

function getFirstClassName(element: Element): string {
  return getReportElementClassName(element).split(/\s+/).find(Boolean) || ''
}

function isUniqueSelector(doc: Document, selector: string, target: Element): boolean {
  try {
    const matches = Array.from(doc.querySelectorAll(selector))
    return matches.length === 1 && matches[0] === target
  } catch {
    return false
  }
}

function getElementTextLabel(element: Element): string {
  return String(element.textContent || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24)
}

function getNthOfTypeSegment(element: Element): string {
  const tag = element.tagName.toLowerCase()
  const parent = element.parentElement
  if (!parent) return tag
  const siblings = Array.from(parent.children).filter((sibling) => sibling.tagName === element.tagName)
  const index = siblings.indexOf(element)
  return index >= 0 ? `${tag}:nth-of-type(${index + 1})` : tag
}

export function buildUniqueReportElementSelector(target: Element): string {
  const doc = target.ownerDocument
  const body = doc.body
  const segments: string[] = []
  let current: Element | null = target

  while (current && current !== body && current !== doc.documentElement) {
    segments.unshift(getNthOfTypeSegment(current))
    current = current.parentElement
  }

  const selector = segments.length ? `body > ${segments.join(' > ')}` : getNthOfTypeSegment(target)
  return isUniqueSelector(doc, selector, target) ? selector : segments.join(' > ') || target.tagName.toLowerCase()
}

export type ReportElementSelectionDescriptor = {
  selector: string
  path: string
  isTextElement: boolean
}

export function getReportElementClassName(element: Element | null | undefined): string {
  return String(element?.getAttribute('class') || '').trim()
}

export function isPureReportTextElement(element: Element | null | undefined): boolean {
  if (!element || element.matches(NON_TEXT_SELECTOR)) return false
  if (!String(element.textContent || '').trim()) return false
  if (element.querySelector(NON_TEXT_SELECTOR)) return false
  if (TEXT_ELEMENT_TAGS.has(element.tagName)) return true

  return Array.from(element.children).every((child) => INLINE_TEXT_TAGS.has(child.tagName))
}

export function resolveReportSelectableElement(target: EventTarget | null, doc: Document): Element | null {
  const node = target as Node | null
  if (!node || node.nodeType !== Node.ELEMENT_NODE) return null
  const element = target as Element
  if (element === doc.body || element === doc.documentElement) return null
  if (element.closest('.annotation-marker')) return null

  const svg = element.closest('svg')
  if (svg) return svg

  return element
}

export function buildReportElementSelection(target: Element): ReportElementSelectionDescriptor {
  const doc = target.ownerDocument
  const dataEl = target.getAttribute('data-el')
  if (dataEl) {
    const selector = `[data-el="${escapeCssAttributeValue(dataEl)}"]`
    if (isUniqueSelector(doc, selector, target)) {
      return {
        selector,
        path: dataEl,
        isTextElement: isPureReportTextElement(target)
      }
    }
  }

  const id = target.getAttribute('id')
  if (id) {
    const selector = `#${escapeCssIdentifier(id)}`
    if (isUniqueSelector(doc, selector, target)) {
      return {
        selector,
        path: id,
        isTextElement: isPureReportTextElement(target)
      }
    }
  }

  const className = getFirstClassName(target)
  const textLabel = getElementTextLabel(target)
  const tag = target.tagName.toLowerCase()
  const selector = buildUniqueReportElementSelector(target)

  if (target.tagName === 'LI') {
    const listItems = target.parentElement?.querySelectorAll('li')
    const index = listItems ? Array.from(listItems).indexOf(target as HTMLLIElement) : 0
    return {
      selector,
      path: `列表项 ${index + 1}`,
      isTextElement: isPureReportTextElement(target)
    }
  }

  return {
    selector,
    path: className || textLabel || tag,
    isTextElement: isPureReportTextElement(target)
  }
}
