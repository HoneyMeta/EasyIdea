import { describe, expect, it } from 'vitest'

import { ommlToLinear } from '../math/linear'
import { mathmlToOmml } from '../math/mathml'
import type { Element } from '../xml'
import { elementChildren, NS, nsAttr, parseXml, walkElements } from '../xml'

function parseOmml(omml: string): Element {
  const doc = parseXml(`<root xmlns:m="${NS.m}" xmlns:w="${NS.w}">${omml}</root>`)
  return elementChildren(doc.documentElement as Element)[0]
}

function names(el: Element): string[] {
  const out: string[] = [el.localName as string]
  walkElements(el, (child) => {
    out.push(child.localName as string)
  })
  return out
}

function find(el: Element, local: string): Element[] {
  const out: Element[] = []
  if (el.localName === local) out.push(el)
  walkElements(el, (child) => {
    if (child.localName === local) out.push(child)
  })
  return out
}

function val(el: Element): string | null {
  return nsAttr(el, NS.m, 'val')
}

function convert(mathml: string): Element {
  return parseOmml(mathmlToOmml(mathml))
}

function linear(mathml: string): string {
  return ommlToLinear(convert(mathml))
}

describe('mathmlToOmml', () => {
  it('converts fractions', () => {
    const el = convert('<math><mfrac><mi>a</mi><mrow><mi>b</mi><mo>+</mo><mn>1</mn></mrow></mfrac></math>')
    expect(el.localName).toBe('oMath')
    expect(names(el)).toEqual(expect.arrayContaining(['f', 'num', 'den', 'r', 't']))
    expect(ommlToLinear(el)).toBe('a/(b+1)')
    const noBar = convert('<math><mfrac linethickness="0"><mi>n</mi><mi>k</mi></mfrac></math>')
    expect(val(find(noBar, 'type')[0])).toBe('noBar')
  })

  it('converts sub/superscripts', () => {
    expect(names(convert('<math><msubsup><mi>x</mi><mi>i</mi><mn>2</mn></msubsup></math>'))).toContain('sSubSup')
    expect(linear('<math><msubsup><mi>x</mi><mi>i</mi><mn>2</mn></msubsup></math>')).toBe('x_i^2')
    expect(linear('<math><msup><mi>e</mi><mrow><mo>-</mo><mi>x</mi></mrow></msup></math>')).toBe('e^(-x)')
    expect(linear('<math><msub><mi>a</mi><mi>n</mi></msub></math>')).toBe('a_n')
  })

  it('converts square roots and n-th roots', () => {
    const sqrt = convert('<math><msqrt><mi>x</mi><mo>+</mo><mn>1</mn></msqrt></math>')
    const rad = find(sqrt, 'rad')[0]
    expect(val(find(rad, 'degHide')[0])).toBe('1')
    expect(find(rad, 'deg')).toHaveLength(1)
    expect(ommlToLinear(sqrt)).toBe('√(x+1)')
    expect(linear('<math><mroot><mi>x</mi><mn>3</mn></mroot></math>')).toBe('∛x')
    expect(linear('<math><mroot><mi>x</mi><mi>n</mi></mroot></math>')).toBe('√(n&x)')
  })

  it('converts sums with limits (msubsup and munderover) into m:nary', () => {
    const sub =
      '<math><mrow><msubsup><mo>∑</mo><mrow><mi>i</mi><mo>=</mo><mn>1</mn></mrow><mi>n</mi></msubsup><msub><mi>a</mi><mi>i</mi></msub><mo>=</mo><mi>S</mi></mrow></math>'
    const el = convert(sub)
    const nary = find(el, 'nary')[0]
    expect(nary).toBeDefined()
    expect(val(find(nary, 'chr')[0])).toBe('∑')
    expect(val(find(nary, 'limLoc')[0])).toBe('subSup')
    const operand = elementChildren(nary).find((child) => child.localName === 'e') as Element
    expect(names(operand)).toContain('sSub')
    // only the sSub subtree; '=' stays outside the n-ary operand
    expect(elementChildren(operand).map((child) => child.localName)).toEqual(['sSub'])
    expect(ommlToLinear(el)).toBe('∑_(i=1)^n a_i=S')

    const under = convert(
      '<math display="block"><munderover><mo>∑</mo><mrow><mi>k</mi><mo>=</mo><mn>0</mn></mrow><mi>N</mi></munderover><msup><mi>x</mi><mi>k</mi></msup></math>'
    )
    expect(under.localName).toBe('oMathPara')
    expect(val(find(under, 'limLoc')[0])).toBe('undOvr')
    expect(ommlToLinear(under)).toBe('∑_(k=0)^N x^k')
  })

  it('converts integrals and groups the integrand', () => {
    const el = convert(
      '<math><msubsup><mo>∫</mo><mn>0</mn><mn>1</mn></msubsup><mi>f</mi><mo stretchy="false">(</mo><mi>x</mi><mo stretchy="false">)</mo><mo>+</mo><mi>g</mi><mi>d</mi><mi>x</mi></math>'
    )
    const nary = find(el, 'nary')[0]
    expect(find(nary, 'chr')).toHaveLength(0) // ∫ is the default character
    const operand = elementChildren(nary).find((child) => child.localName === 'e') as Element
    expect(names(operand)).toContain('d')
    expect(ommlToLinear(el)).toBe('∫_0^1 f(x)+gdx')
  })

  it('converts matrices inside fences', () => {
    const el = convert(
      '<math><mrow><mo fence="true">(</mo><mtable><mtr><mtd><mi>a</mi></mtd><mtd><mi>b</mi></mtd></mtr><mtr><mtd><mi>c</mi></mtd><mtd><mi>d</mi></mtd></mtr></mtable><mo fence="true">)</mo></mrow></math>'
    )
    const d = find(el, 'd')[0]
    expect(d).toBeDefined()
    const m = find(d, 'm')[0]
    expect(find(m, 'mr')).toHaveLength(2)
    expect(find(m, 'mc')).toHaveLength(2)
    expect(ommlToLinear(el)).toBe('(■(a&b@c&d))')
  })

  it('converts cases (left brace only)', () => {
    const el = convert(
      '<math><mi>f</mi><mo>=</mo><mrow><mo fence="true">{</mo><mtable columnalign="left left"><mtr><mtd><mn>1</mn></mtd><mtd><mtext>if x</mtext></mtd></mtr><mtr><mtd><mn>0</mn></mtd><mtd><mtext>else</mtext></mtd></mtr></mtable></mrow></math>'
    )
    const d = find(el, 'd')[0]
    expect(val(find(d, 'begChr')[0])).toBe('{')
    expect(val(find(d, 'endChr')[0])).toBe('')
    expect(val(find(d, 'mcJc')[0])).toBe('left')
    expect(ommlToLinear(el)).toBe('f={■(1&if x@0&else)')
  })

  it('converts accents and bars', () => {
    const hat = convert('<math><mover accent="true"><mi>x</mi><mo>^</mo></mover></math>')
    expect(val(find(hat, 'chr')[0])).toBe('̂')
    expect(ommlToLinear(hat)).toBe('x̂')
    const macron = convert('<math><mover accent="true"><mi>y</mi><mo>ˉ</mo></mover></math>')
    expect(val(find(macron, 'chr')[0])).toBe('̅')
    const overline = convert(
      '<math><mover accent="true"><mrow><mi>a</mi><mi>b</mi></mrow><mo stretchy="true">‾</mo></mover></math>'
    )
    expect(names(overline)).toContain('bar')
    expect(val(find(overline, 'pos')[0])).toBe('top')
    expect(ommlToLinear(overline)).toBe('¯(ab)')
    const brace = convert('<math><munder><mrow><mi>a</mi><mo>+</mo><mi>b</mi></mrow><mo>⏟</mo></munder></math>')
    expect(names(brace)).toContain('groupChr')
  })

  it('converts function application', () => {
    const sin = convert('<math><mi>sin</mi><mo>&#x2061;</mo><mi>x</mi></math>')
    const func = find(sin, 'func')[0]
    expect(func).toBeDefined()
    expect(val(find(find(func, 'fName')[0], 'sty')[0])).toBe('p')
    expect(ommlToLinear(sin)).toBe('sin x')
    expect(linear('<math><mi>cos</mi><mo>(</mo><mi>θ</mi><mo>)</mo></math>')).toBe('cos(θ)')
    const lim = convert(
      '<math><munder><mo>lim</mo><mrow><mi>n</mi><mo>→</mo><mi mathvariant="normal">∞</mi></mrow></munder><mo>&#x2061;</mo><msub><mi>a</mi><mi>n</mi></msub></math>'
    )
    const limFunc = find(lim, 'func')[0]
    expect(names(find(limFunc, 'fName')[0])).toContain('limLow')
    expect(ommlToLinear(lim)).toBe('lim_(n→∞) a_n')
  })

  it('accepts KaTeX HTML output and drops annotations', () => {
    const katex =
      '<span class="katex-display"><span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><semantics><mrow><mfrac><mn>1</mn><mn>2</mn></mfrac><mo>&nbsp;</mo><mi>x</mi></mrow><annotation encoding="application/x-tex">\\frac12 x</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">junk</span></span></span>'
    const omml = mathmlToOmml(katex)
    expect(omml.startsWith('<m:oMathPara>')).toBe(true)
    expect(omml).not.toContain('frac12')
    expect(omml).not.toContain('junk')
    expect(ommlToLinear(parseOmml(omml))).toBe('1/2 x')
    expect(mathmlToOmml(katex, { display: false }).startsWith('<m:oMath>')).toBe(true)
  })

  it('accepts bare fragments and prefixed math elements', () => {
    expect(ommlToLinear(parseOmml(mathmlToOmml('<mi>x</mi><mo>&lt;</mo><mi>y</mi>')))).toBe('x<y')
    const prefixed =
      '<html xmlns:mml="http://www.w3.org/1998/Math/MathML"><body><mml:math><mml:mi>z</mml:mi></mml:math></body></html>'
    expect(ommlToLinear(parseOmml(mathmlToOmml(prefixed)))).toBe('z')
  })

  it('converts nested fences', () => {
    const el = convert(
      '<math><mrow><mo>(</mo><mi>a</mi><mo>+</mo><mrow><mo>[</mo><mi>b</mi><mo>]</mo></mrow><mo>)</mo></mrow></math>'
    )
    expect(find(el, 'd')).toHaveLength(2)
    const outer = find(el, 'd')[0]
    expect(find(outer, 'begChr').map(val)).toEqual(['['])
    expect(ommlToLinear(el)).toBe('(a+[b])')
    expect(linear('<math><mo fence="true">|</mo><mi>x</mi><mo fence="true">|</mo></math>')).toBe('|x|')
    expect(linear('<math><mfenced open="[" close="]"><mi>a</mi><mi>b</mi></mfenced></math>')).toBe('[a,b]')
  })

  it('converts mtext as normal text and multi-letter identifiers as plain', () => {
    const el = convert('<math><mtext>&nbsp;if </mtext><mi>abc</mi><mi mathvariant="double-struck">R</mi></math>')
    expect(find(el, 'nor')).toHaveLength(1)
    const texts = find(el, 't').map((t) => t.textContent)
    expect(texts[0]).toBe(' if')
    expect(find(el, 'sty').map(val)).toEqual(['p', 'p'])
    expect(val(find(el, 'scr')[0])).toBe('double-struck')
  })

  it('converts aligned tables to an equation array', () => {
    const el = convert(
      '<math><mrow><mtable columnalign="right left"><mtr><mtd><mi>a</mi></mtd><mtd><mo>=</mo><mi>b</mi></mtd></mtr><mtr><mtd><mi>c</mi></mtd><mtd><mo>=</mo><mi>d</mi></mtd></mtr></mtable></mrow></math>'
    )
    expect(names(el)).toContain('eqArr')
    expect(ommlToLinear(el)).toBe('█(a=b@c=d)')
  })

  it('escapes text and can declare namespaces', () => {
    const omml = mathmlToOmml('<math><mi>a</mi><mo>&amp;</mo><mi>b</mi></math>', { declareNamespaces: true })
    const doc = parseXml(omml)
    expect(ommlToLinear(doc.documentElement as Element)).toBe('a&b')
  })

  it('throws on invalid input', () => {
    expect(() => mathmlToOmml('<math><mi>x</math>')).toThrow(/Invalid MathML/)
    expect(() => mathmlToOmml('')).toThrow(/Invalid MathML/)
    expect(() => mathmlToOmml('<math><mi>x</mi>')).toThrow(/Invalid MathML/)
  })
})

describe('ommlToLinear', () => {
  const m = (inner: string) => parseOmml(inner)

  it('renders hand-written OMML', () => {
    expect(
      ommlToLinear(
        m(
          '<m:oMathPara><m:oMath><m:r><m:t>E=m</m:t></m:r><m:sSup><m:e><m:r><m:t>c</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup></m:oMath><m:oMath><m:r><m:t>x=1#(3)</m:t></m:r></m:oMath></m:oMathPara>'
        )
      )
    ).toBe('E=mc^2\nx=1#(3)')
    expect(
      ommlToLinear(
        m(
          '<m:oMath><m:d><m:dPr><m:begChr m:val="["/><m:sepChr m:val=","/><m:endChr m:val=")"/></m:dPr><m:e><m:r><m:t>0</m:t></m:r></m:e><m:e><m:r><m:t>1</m:t></m:r></m:e></m:d></m:oMath>'
        )
      )
    ).toBe('[0,1)')
    expect(
      ommlToLinear(
        m(
          '<m:oMath><m:nary><m:naryPr><m:chr m:val="∏"/><m:supHide m:val="1"/></m:naryPr><m:sub><m:r><m:t>i</m:t></m:r></m:sub><m:sup/><m:e><m:r><m:t>x</m:t></m:r></m:e></m:nary></m:oMath>'
        )
      )
    ).toBe('∏_i x')
    expect(
      ommlToLinear(
        m(
          '<m:oMath><m:rad><m:deg><m:r><m:t>5</m:t></m:r></m:deg><m:e><m:r><m:t>y</m:t></m:r></m:e></m:rad><m:f><m:fPr><m:type m:val="noBar"/></m:fPr><m:num><m:r><m:t>n</m:t></m:r></m:num><m:den><m:r><m:t>k</m:t></m:r></m:den></m:f></m:oMath>'
        )
      )
    ).toBe('√(5&y)n¦k')
    expect(
      ommlToLinear(
        m(
          '<m:oMath><m:eqArr><m:e><m:r><m:t>a=1</m:t></m:r></m:e><m:e><m:r><m:t>b=2</m:t></m:r></m:e></m:eqArr></m:oMath>'
        )
      )
    ).toBe('█(a=1@b=2)')
  })

  it('excludes tracked deletions and property elements', () => {
    expect(
      ommlToLinear(
        m(
          '<m:oMath><m:r><m:rPr><m:sty m:val="p"/></m:rPr><w:rPr><w:rFonts w:ascii="Cambria Math"/></w:rPr><m:t>a</m:t></m:r><w:del w:id="1" w:author="x"><m:r><m:t>b</m:t></m:r></w:del><w:ins w:id="2" w:author="x"><m:r><m:t>c</m:t></m:r></w:ins></m:oMath>'
        )
      )
    ).toBe('ac')
  })

  it('renders functions, accents, limits, phantoms and boxes', () => {
    expect(
      ommlToLinear(
        m(
          '<m:oMath><m:func><m:fName><m:r><m:t>ln</m:t></m:r></m:fName><m:e><m:r><m:t>x</m:t></m:r></m:e></m:func><m:acc><m:e><m:r><m:t>v</m:t></m:r></m:e></m:acc><m:limUpp><m:e><m:r><m:t>X</m:t></m:r></m:e><m:lim><m:r><m:t>def</m:t></m:r></m:lim></m:limUpp><m:phant><m:phantPr><m:show m:val="0"/></m:phantPr><m:e><m:r><m:t>hidden</m:t></m:r></m:e></m:phant><m:borderBox><m:e><m:r><m:t>z</m:t></m:r></m:e></m:borderBox></m:oMath>'
        )
      )
    ).toBe('ln xv̂X^(def)▭(z)')
  })
})
