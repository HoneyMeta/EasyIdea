import { describe, expect, it } from 'vitest'

import * as md from '../markdown'

/** Builds a fake React element: `el({ 'data-citation': 'x' })` or `el({}, child1, child2)`. */
const el = (props: Record<string, unknown>, ...kids: unknown[]) => ({
  props: kids.length ? { ...props, children: kids.length === 1 ? kids[0] : kids } : props
})

describe('citation lookup in React children', () => {
  it('returns an empty string for missing children or when nothing carries a citation', () => {
    expect(md.findCitationInChildren(null)).toBe('')
    expect(md.findCitationInChildren(undefined)).toBe('')
    expect(md.findCitationInChildren([el({ foo: 'bar' }), el({}, [el({ baz: 'qux' })])])).toBe('')
  })

  it('finds the citation on a direct child, a single child or deep inside', () => {
    expect(md.findCitationInChildren([el({ 'data-citation': 'direct' })])).toBe('direct')
    expect(md.findCitationInChildren(el({ 'data-citation': 'single' }))).toBe('single')
    expect(md.findCitationInChildren([el({}, [el({ 'data-citation': 'nested' })])])).toBe('nested')
    const deep = [el({}, [el({}, [el({}, el({ 'data-citation': 'deep' }))])])]
    expect(md.findCitationInChildren(deep)).toBe('deep')
  })

  it('skips strings and numbers among the children', () => {
    expect(md.findCitationInChildren(['text node', 123, el({ 'data-citation': 'mixed' })])).toBe('mixed')
  })
})

describe('LaTeX bracket conversion', () => {
  const cases = (pairs: [string, string][]) =>
    pairs.forEach(([input, output]) => expect(md.processLatexBrackets(input)).toBe(output))

  it('turns \\[...\\] into $$...$$ and \\(...\\) into $...$', () => {
    cases([
      ['The formula is \\[a+b=c\\]', 'The formula is $$a+b=c$$'],
      ['The formula is \\(a+b=c\\)', 'The formula is $a+b=c$'],
      ['\nThe formula is\n\n\\[\na+b=c\n\\]\n', '\nThe formula is\n\n$$\na+b=c\n$$\n']
    ])
  })

  it('handles a real exam question with escapes inside the formula', () => {
    const question = [
      '设 \\(A\\) 为 \\(n\\times n\\) 的实可逆矩阵，',
      "\\[\nB=\\begin{pmatrix} O & A \\\\[2pt] A' & O \\end{pmatrix}\\;(2n\\times 2n,\\;B=B'),\n\\]",
      '求 \\(B\\) 的正惯性指数 \\(p(B)\\) 和负惯性指数 \\(q(B)\\)。'
    ].join('\n')
    const answer = [
      '设 $A$ 为 $n\\times n$ 的实可逆矩阵，',
      "$$\nB=\\begin{pmatrix} O & A \\\\[2pt] A' & O \\end{pmatrix}\\;(2n\\times 2n,\\;B=B'),\n$$",
      '求 $B$ 的正惯性指数 $p(B)$ 和负惯性指数 $q(B)$。'
    ].join('\n')
    expect(md.processLatexBrackets(question)).toBe(answer)
  })

  it('leaves code spans and fenced code alone', () => {
    const untouched = [
      'Text ```const arr = \\[1, 2, 3\\]\\nconst func = \\(x\\) => x``` more text',
      'This is text with `const x = \\[1, 2, 3\\]` inline code',
      ['```javascript', 'const latex = "\\\\[formula\\\\]"', '```'].join('\\n'),
      '`\\[escaped brackets\\]`',
      ['```', 'array = \\[', '  \\(item1\\),', '  \\(item2\\)', '\\]', '```'].join('\\n')
    ]
    cases(untouched.map((text) => [text, text]))
    cases([
      [
        'Math: \\[x + y\\] and code: `arr = \\[1, 2\\]` and more math: \\(z\\)',
        'Math: $$x + y$$ and code: `arr = \\[1, 2\\]` and more math: $z$'
      ]
    ])
  })

  it('leaves link text and link targets alone', () => {
    const untouched = [
      '[\\[pdf\\] Document](https://example.com/doc.pdf)',
      '[Click here](https://example.com/path\\[with\\]brackets)',
      '[Title with \\(math\\)](https://example.com)',
      '[Link](https://example.com/\\[path\\]/file)'
    ]
    cases(untouched.map((text) => [text, text]))
    cases([
      ['See [\\[pdf\\] file](url) for formula \\[x + y = z\\]', 'See [\\[pdf\\] file](url) for formula $$x + y = z$$'],
      ['[\\[Section 1\\] Overview](url) and \\[math formula\\]', '[\\[Section 1\\] Overview](url) and $$math formula$$']
    ])
  })

  it('restores a code span that sits inside a protected link', () => {
    expect(md.processLatexBrackets('[`code`](url) and \\(x\\)')).toBe('[`code`](url) and $x$')
  })

  it('returns text without LaTeX delimiters unchanged', () => {
    for (const text of ['', 'Regular text without math', 'Text with [regular] brackets', 'Text with (parentheses)']) {
      expect(md.processLatexBrackets(text)).toBe(text)
    }
  })

  it('ignores unpaired delimiters and converts empty pairs', () => {
    const unpaired = ['\\[', '\\]', '\\(', '\\)'].map((delimiter) => `${delimiter} without a partner`)
    cases(unpaired.map((text) => [text, text]))
    cases([
      ['\\[\\]', '$$$$'],
      ['\\(\\)', '$$']
    ])
  })

  it('matches nested pairs by balance and keeps the inner ones', () => {
    const inner = (open: string, close: string) => `x ${open}y${close} z`
    cases([
      [`\\[${inner('\\[', '\\]')}\\]`, `$$${inner('\\[', '\\]')}$$`],
      [`\\(${inner('\\(', '\\)')}\\)`, `$${inner('\\(', '\\)')}$`]
    ])
  })

  it('ignores a delimiter preceded by an escaping backslash', () => {
    expect(md.processLatexBrackets('\\\\[not math\\\\] but \\(x\\)')).toBe('\\\\[not math\\\\] but $x$')
  })

  it('converts a long mixed document', () => {
    const doc = (block: (tex: string) => string, inline: (tex: string) => string) =>
      [
        '',
        '# Mathematical Document',
        '',
        `Here's a simple formula ${inline('E = mc^2')} in text.`,
        '',
        `The quadratic formula is ${block('x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}')}.`,
        '',
        `- Item 1: See formula ${inline('\\alpha + \\beta = \\gamma')} in this list`,
        '- Item 2: Check [\\[PDF\\] Complex Analysis](https://example.com/math.pdf)',
        `  - Subitem 2.2: The Cauchy-Riemann equations ${block('\\frac{\\partial u}{\\partial x} = \\frac{\\partial v}{\\partial y}')}`,
        `  ${block('\n  \\oint_C (P dx + Q dy) = \\iint_D \\left(\\frac{\\partial Q}{\\partial x}\\right) dx dy\n  ')}`,
        '',
        '```javascript',
        'const matrix = \\[',
        '  \\[1, 2\\]',
        '\\];',
        'const func = \\(x\\) => x * 2;',
        '```',
        '',
        'Read more in [Section \\[3.2\\]: Advanced Topics](url) and see inline code `\\[array\\]`.',
        '',
        block('\\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}'),
        ''
      ].join('\n')
    const source = doc(
      (tex) => `\\[${tex}\\]`,
      (tex) => `\\(${tex}\\)`
    )
    const expected = doc(
      (tex) => `$$${tex}$$`,
      (tex) => `$${tex}$`
    )
    expect(md.processLatexBrackets(source)).toBe(expected)
  })
})

describe('open fence detection', () => {
  const at = (start: number, end: number) => ({
    start: { line: 1, column: 1, offset: start },
    end: { line: 1, column: 1, offset: end }
  })

  it('is open while the node spans no more than code + info + 5 characters', () => {
    // "```js\nabc" => 9 characters, code 3, info 2
    expect(md.isOpenFenceBlock(3, 2, at(0, 9))).toBe(true)
    // "```js\nabc\n```" => 13 characters
    expect(md.isOpenFenceBlock(3, 2, at(0, 13))).toBe(false)
  })

  it('treats missing values as zero', () => {
    expect(md.isOpenFenceBlock()).toBe(true)
    expect(md.isOpenFenceBlock(undefined, undefined, at(10, 30))).toBe(false)
  })
})

describe('base64 image stripping', () => {
  it('replaces base64 image data with a placeholder url, keeping the alt text', () => {
    expect(md.purifyMarkdownImages('![cat](data:image/png;base64,iVBORw0KGgo)')).toBe('![cat](image_url)')
    expect(md.purifyMarkdownImages('![User Avatar](data:image/png;base64,xxx)')).toBe('![User Avatar](image_url)')
    expect(md.purifyMarkdownImages('![test](DATA:IMAGE/PNG;BASE64,ABC)')).toBe('![test](image_url)')
    expect(md.purifyMarkdownImages('![logo](  data:image/svg+xml;base64,CONTENT  )')).toBe('![logo](image_url)')
  })

  it('handles several images and leaves other text and remote images untouched', () => {
    const lines = (dog: string, icon: string) =>
      [
        'Regular: ![cat](https://example.com/cat.png)',
        `Base64: ![dog](${dog})`,
        'Another: ![bird](https://example.com/bird.gif)',
        `Inline: ![icon](${icon})`
      ].join('\n')
    expect(
      md.purifyMarkdownImages(lines('data:image/jpeg;base64,BASE64DATA', '  data:image/x-icon;base64,ICONDATA  '))
    ).toBe(lines('image_url', 'image_url'))
    for (const text of ['![cat](https://example.com/cat.png)', 'This is a data:image/png;base64,iVBORw line of text']) {
      expect(md.purifyMarkdownImages(text)).toBe(text)
    }
  })
})
