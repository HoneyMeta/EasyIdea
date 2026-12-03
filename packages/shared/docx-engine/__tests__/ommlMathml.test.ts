/**
 * OMML → MathML must be valid MathML: every script / fraction / root / under-over argument is one
 * element (a run like "k/b" yields several tokens), n-ary limits go under and over, and delimiters
 * keep their begChr / endChr.
 */
import { describe, expect, it } from 'vitest'

import { ommlToMathml } from '../math/omml2mathml'
import type { Element } from '../xml'
import { elementChildren, NS, parseXml, walkElements } from '../xml'

const run = (text: string) => `<m:r><m:t>${text}</m:t></m:r>`

function omml(inner: string, display = false): Element {
  const xml = display ? `<m:oMathPara><m:oMath>${inner}</m:oMath></m:oMathPara>` : `<m:oMath>${inner}</m:oMath>`
  const doc = parseXml(`<root xmlns:m="${NS.m}" xmlns:w="${NS.w}">${xml}</root>`)
  return elementChildren(doc.documentElement as Element)[0]
}

function mathml(inner: string, display = false): Element {
  const out = ommlToMathml(omml(inner, display))
  return parseXml(out).documentElement as Element
}

const ARITY: Record<string, number> = {
  msup: 2,
  msub: 2,
  msubsup: 3,
  mfrac: 2,
  mroot: 2,
  munder: 2,
  mover: 2,
  munderover: 3
}

/** Elements whose child count is wrong (invalid MathML that browsers render as a flat row). */
function invalid(root: Element): string[] {
  const out: string[] = []
  walkElements(root, (el) => {
    const expected = ARITY[el.localName as string]
    if (expected !== undefined && elementChildren(el).length !== expected)
      out.push(`${el.localName}:${elementChildren(el).length}`)
  })
  return out
}

function find(root: Element, local: string): Element[] {
  const out: Element[] = []
  walkElements(root, (el) => {
    if (el.localName === local) out.push(el)
  })
  return out
}

describe('OMML → MathML', () => {
  it('wraps multi-token script arguments in mrow (2^{k/b})', () => {
    const root = mathml(`<m:sSup><m:e>${run('2')}</m:e><m:sup>${run('k/b')}</m:sup></m:sSup>`)
    expect(invalid(root)).toEqual([])
    const sup = find(root, 'msup')[0]
    expect(elementChildren(sup).map((el) => el.localName)).toEqual(['mn', 'mrow'])
    expect(elementChildren(elementChildren(sup)[1]).map((el) => el.localName)).toEqual(['mi', 'mo', 'mi'])
  })

  it('keeps every construct at its arity', () => {
    const root = mathml(
      [
        `<m:sSub><m:e>${run('x')}${run('y')}</m:e><m:sub>${run('i+1')}</m:sub></m:sSub>`,
        `<m:sSubSup><m:e>${run('a')}</m:e><m:sub>${run('n-1')}</m:sub><m:sup>${run('2k')}</m:sup></m:sSubSup>`,
        `<m:f><m:num>${run('a+b')}</m:num><m:den>${run('2c')}</m:den></m:f>`,
        `<m:rad><m:deg>${run('n+1')}</m:deg><m:e>${run('x+y')}</m:e></m:rad>`,
        `<m:limLow><m:e>${run('lim')}</m:e><m:lim>${run('x→0')}</m:lim></m:limLow>`,
        `<m:acc><m:e>${run('ab')}${run('c')}</m:e></m:acc>`
      ].join('')
    )
    expect(invalid(root)).toEqual([])
  })

  it('puts n-ary limits under and over the operator', () => {
    const nary = `<m:nary><m:naryPr><m:chr m:val="∑"/><m:limLoc m:val="undOvr"/></m:naryPr><m:sub>${run('i=1')}</m:sub><m:sup>${run('N')}</m:sup><m:e>${run('x')}<m:sSub><m:e>${run('a')}</m:e><m:sub>${run('i')}</m:sub></m:sSub></m:e></m:nary>`
    for (const display of [false, true]) {
      const root = mathml(nary, display)
      expect(invalid(root)).toEqual([])
      const under = find(root, 'munderover')
      expect(under).toHaveLength(1)
      expect(elementChildren(under[0])[0].textContent).toBe('∑')
    }
    // integrals default to sub/superscripts
    const integral = mathml(
      `<m:nary><m:naryPr><m:chr m:val="∫"/></m:naryPr><m:sub>${run('0')}</m:sub><m:sup>${run('2π')}</m:sup><m:e>${run('f')}</m:e></m:nary>`
    )
    expect(find(integral, 'msubsup')).toHaveLength(1)
    expect(invalid(integral)).toEqual([])
  })

  it('honours begChr / endChr / sepChr and keeps ceilings unstretched around short content', () => {
    const root = mathml(
      `<m:d><m:dPr><m:begChr m:val="⌈"/><m:endChr m:val="⌉"/></m:dPr><m:e>${run('k/b')}</m:e></m:d>` +
        `<m:d><m:dPr><m:begChr m:val="{"/><m:sepChr m:val=","/><m:endChr m:val=""/></m:dPr><m:e>${run('a')}</m:e><m:e>${run('b')}</m:e></m:d>`
    )
    const fences = find(root, 'mo').filter((el) => el.getAttribute('fence') === 'true')
    expect(fences.map((el) => el.textContent)).toEqual(['⌈', '⌉', '{'])
    expect(fences[0].getAttribute('stretchy')).toBe('false')
    expect(fences[2].getAttribute('stretchy')).toBe('true')
    expect(find(root, 'mo').some((el) => el.getAttribute('separator') === 'true' && el.textContent === ',')).toBe(true)
  })
})

describe('plain math runs as Word sets them', () => {
  it('italicises every letter of a word, keeps function names upright and text brackets their size', () => {
    const root = mathml(run('Convlocal(x)') + run('sin'))
    const tokens = Array.from(root.getElementsByTagName('*')).filter(
      (el) => el.localName === 'mi' || el.localName === 'mo'
    )
    // one identifier per letter (Chromium sets single-letter identifiers in math italic)
    expect(tokens.slice(0, 9).map((el) => el.textContent)).toEqual(['C', 'o', 'n', 'v', 'l', 'o', 'c', 'a', 'l'])
    const paren = tokens.find((el) => el.textContent === '(')
    expect(paren?.getAttribute('stretchy')).toBe('false')
    const sin = tokens.find((el) => el.textContent === 'sin')
    expect(sin?.getAttribute('mathvariant')).toBe('normal')
  })
})
