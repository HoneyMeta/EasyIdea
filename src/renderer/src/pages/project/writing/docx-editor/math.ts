/**
 * Equation display and input. Existing OMML equations are shown from the engine's MathML (native
 * MathML rendering in Chromium) or, without it, as linear text. New equations are typed as LaTeX,
 * converted to MathML with KaTeX, and the engine turns that MathML into OMML on write-back.
 */
import katex from 'katex'

import type { AtomData } from './engine/types'

const MATHML_NS = 'http://www.w3.org/1998/Math/MathML'

/** Parse MathML as XML and keep only MathML elements without event/link attributes. */
export function sanitizeMathml(mathml: string): Element | null {
  if (typeof DOMParser === 'undefined') return null
  const parsed = new DOMParser().parseFromString(mathml, 'application/xml')
  const root = parsed.documentElement
  if (!root || root.getElementsByTagName('parsererror').length || root.localName !== 'math') return null
  const clean = (el: Element): Element | null => {
    if (el.namespaceURI !== MATHML_NS && el.namespaceURI !== null) return null
    const out = document.createElementNS(MATHML_NS, el.localName)
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      if (name.startsWith('on') || name.includes('href') || name === 'style') continue
      out.setAttribute(attr.name, attr.value)
    }
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === 3) out.appendChild(document.createTextNode(child.textContent ?? ''))
      else if (child.nodeType === 1) {
        const next = clean(child as Element)
        if (next) out.appendChild(next)
      }
    }
    return out
  }
  return clean(root)
}

export function latexToMathml(latex: string, display = false): string {
  const html = katex.renderToString(latex, {
    output: 'mathml',
    displayMode: display,
    throwOnError: false,
    strict: 'ignore'
  })
  const match = /<math[\s\S]*<\/math>/.exec(html)
  return match ? match[0] : `<math xmlns="${MATHML_NS}"><mtext>${latex.replace(/[<&>]/g, '')}</mtext></math>`
}

export function renderMathInto(data: AtomData, el: HTMLElement): void {
  el.textContent = ''
  let mathml = data.mathml
  if (!mathml && data.latex) mathml = latexToMathml(data.latex, data.display)
  if (mathml) {
    const node = sanitizeMathml(mathml)
    if (node) {
      if (data.display) node.setAttribute('display', 'block')
      el.appendChild(node)
      return
    }
  }
  el.classList.add('docx-math-linear')
  el.textContent = data.linear || data.text || '∑'
}
