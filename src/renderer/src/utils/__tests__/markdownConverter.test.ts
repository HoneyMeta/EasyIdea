import { MARKDOWN_SOURCE_LINE_ATTR } from '@renderer/components/RichEditor/constants'
import { describe, expect, it } from 'vitest'

import { htmlToMarkdown, markdownToHtml } from '../markdownConverter'

const sourceLineAttr = new RegExp(`\\s*${MARKDOWN_SOURCE_LINE_ATTR}="\\d+"`, 'g')

/** markdown -> HTML with the source-line attributes removed, for comparing structure. */
const toHtml = (markdown: string) => markdownToHtml(markdown).replace(sourceLineAttr, '')
const roundTripMd = (markdown: string) => htmlToMarkdown(markdownToHtml(markdown))
const roundTripHtml = (html: string) => toHtml(htmlToMarkdown(html))

// A Maxwell-equations array: backslashes, `&` and blank lines inside one $$ block.
const MAXWELL_TEX = [
  '\\begin{array}{c}',
  '\\nabla \\times \\vec{\\mathbf{B}} -\\, \\frac1c\\, \\frac{\\partial\\vec{\\mathbf{E}}}{\\partial t} &',
  '= \\frac{4\\pi}{c}\\vec{\\mathbf{j}}    \\nabla \\cdot \\vec{\\mathbf{E}} & = 4 \\pi \\rho \\\\',
  '',
  '\\nabla \\times \\vec{\\mathbf{E}}\\, +\\, \\frac1c\\, \\frac{\\partial\\vec{\\mathbf{B}}}{\\partial t} & = \\vec{\\mathbf{0}} \\\\',
  '',
  '\\nabla \\cdot \\vec{\\mathbf{B}} & = 0',
  '',
  '\\end{array}'
].join('\n')
const MAXWELL_ATTR = MAXWELL_TEX.replace(/&/g, '&amp;')

// Task-list markup as TipTap writes it.
const TASK_UL = '<ul data-type="taskList" class="task-list">'
const taskLi = (checked: boolean, body: string) =>
  `<li data-type="taskItem" class="task-list-item" data-checked="${checked}">${body}</li>`
const checkbox = (checked: boolean, extra = ' disabled') =>
  `<input type="checkbox"${checked ? ' checked' : ''}${extra}>`
const editorItem = (text: string) => `<label>${checkbox(false)}</label><div><p>${text}</p></div>`

/** A table row of `<tag ><p>text</p></tag>` cells, the shape the editor produces. */
const editorRow = (tag: 'th' | 'td', ...texts: string[]) =>
  `<tr>${texts.map((text) => `<${tag} ><p>${text}</p></${tag}>`).join('')}</tr>`

describe('HTML to markdown', () => {
  it.each([
    ['heading', '<h1>Hello World</h1>', '# Hello World'],
    [
      'br kept literally',
      '<p>Text with<br>\nindentation<br>\nand without indentation</p>',
      'Text with<br>indentation<br>and without indentation'
    ],
    [
      'heading + image',
      '<h1>Hello</h1>\n<p><img src="https://example.com/image.png" alt="alt text" /></p>\n',
      '# Hello\n\n![alt text](https://example.com/image.png)'
    ],
    ['heading + paragraph', '<h1>Hello</h1>\n<p>Hello</p>\n', '# Hello\n\nHello'],
    ['code block', '<pre><code>console.log("Hello, world!");</code></pre>', '```\nconsole.log("Hello, world!");\n```'],
    [
      'code block with language',
      '<pre><code class="language-javascript">console.log("Hello, world!");</code></pre>',
      '```javascript\nconsole.log("Hello, world!");\n```'
    ],
    [
      'local image with spaces',
      '<img src="file:///path/to/my image with spaces.png" alt="My Image" />',
      '![My Image](file:///path/to/my image with spaces.png)'
    ]
  ])('converts %s', (_name, html, expected) => {
    expect(htmlToMarkdown(html)).toBe(expected)
  })

  it('returns an empty string for empty or missing input', () => {
    expect(htmlToMarkdown('')).toBe('')
    expect(htmlToMarkdown(null)).toBe('')
    expect(htmlToMarkdown(undefined)).toBe('')
  })

  it('reads task items with bare and labelled checkboxes', () => {
    const bare = `${TASK_UL}${taskLi(false, `${checkbox(false)} abcd`)}${taskLi(true, `${checkbox(true)} efgh`)}</ul>`
    const bareMd = htmlToMarkdown(bare)
    expect(bareMd).toContain('- [ ] abcd')
    expect(bareMd).toContain('- [x] efgh')

    const labelled = `${TASK_UL}${taskLi(false, `<label>${checkbox(false, '')} abcd</label>`)}${taskLi(true, `<label>${checkbox(true, '')} efgh</label>`)}</ul>`
    expect(htmlToMarkdown(labelled)).toBe('- [ ] abcd\n\n- [x] efgh')
  })

  it.each([
    [
      'text on both sides',
      '<p>Inline <span data-latex="E=mc^2" data-type="inline-math"></span> here.</p>',
      'Inline $E=mc^2$ here.'
    ],
    ['at the start of a line', '<p><span data-latex="x" data-type="inline-math"></span> is x</p>', '$x$ is x'],
    ['at the end of a line', '<p>so x <span data-latex="x" data-type="inline-math"></span></p>', 'so x $x$'],
    [
      'two formulas',
      '<p><span data-latex="a" data-type="inline-math"></span> and <span data-latex="b" data-type="inline-math"></span> too</p>',
      '$a$ and $b$ too'
    ],
    ['punctuation after it', '<p>so <span data-latex="x" data-type="inline-math"></span>, then</p>', 'so $x$, then'],
    ['attributes in the other order', '<p>a <span data-type="inline-math" data-latex="b"></span> c</p>', 'a $b$ c'],
    [
      'a list item',
      '<ul><li><p>is <span data-latex="n^2" data-type="inline-math"></span> big</p></li></ul>',
      '-   is $n^2$ big'
    ],
    ['a ">" in the formula', '<p>if <span data-latex="a>b" data-type="inline-math"></span> then</p>', 'if $a>b$ then']
  ])('keeps the spaces around inline math: %s', (_name, html, markdown) => {
    expect(htmlToMarkdown(html)).toBe(markdown)
  })

  it('writes math containers back as dollar syntax', () => {
    expect(htmlToMarkdown('<div data-latex="a+b+c" data-type="block-math"></div>')).toBe('$$a+b+c$$')
    expect(htmlToMarkdown('<span data-latex="a+b+c" data-type="inline-math"></span>')).toBe('$a+b+c$')
    const blockThenInline = [
      '<div data-latex="a+b+c" data-type="block-math"></div>',
      '<p><span data-latex="d+e+f" data-type="inline-math"></span></p>'
    ]
    expect(htmlToMarkdown(blockThenInline.join(''))).toBe('$$a+b+c$$\n\n$d+e+f$')
    expect(htmlToMarkdown(`<div data-latex="${MAXWELL_ATTR}" data-type="block-math"></div>`)).toBe(`$$${MAXWELL_TEX}$$`)
    expect(htmlToMarkdown('<span data-latex="\\int_{-\\infty}^{\\infty}" data-type="inline-math"></span>')).toBe(
      '$\\int_{-\\infty}^{\\infty}$'
    )
  })

  it('pads table cells and adds a divider when the table has no header section', () => {
    const rows = [editorRow('th', 'f', '', ''), editorRow('td', '', 'f', ''), editorRow('td', '', '', 'f')]
    const html = `<table><tbody>${rows.join('')}</tbody></table><p></p>`
    expect(htmlToMarkdown(html)).toBe(
      '| f   |     |     |\n| --- | --- | --- |\n|     | f   |     |\n|     |     | f   |'
    )
  })

  it('keeps formulas inside table cells', () => {
    const formula =
      '<span data-latex="\\int_{-\\infty}^{\\infty} e^{-x&sup2;} dx = \\sqrt{\\pi}" data-type="inline-math"></span>'
    const head = '<thead><tr><th>Formula</th><th>Description</th></tr></thead>'
    const html = `<table>${head}<tbody><tr><td>${formula}</td><td>Gaussian integral</td></tr></tbody></table>`
    expect(htmlToMarkdown(html)).toContain('$\\int_{-\\infty}^{\\infty} e^{-x²} dx = \\sqrt{\\pi}$')
  })

  it('escapes pipes in cells and adds empty cells for colspan', () => {
    const html =
      '<table><thead><tr><th colspan="2">a|b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>'
    expect(htmlToMarkdown(html)).toBe('| a\\|b |   |\n| --- |\n| 1   | 2   |')
  })

  it('keeps strikethrough and underline', () => {
    expect(htmlToMarkdown('<p><del>gone</del> and <u>under</u></p>')).toBe('~~gone~~ and <u>under</u>')
  })
})

describe('markdown to HTML', () => {
  it('returns an empty string for empty or missing input', () => {
    expect(markdownToHtml('')).toBe('')
    expect(markdownToHtml(null)).toBe('')
    expect(markdownToHtml(undefined)).toBe('')
  })

  it.each([
    [
      'inline <br>',
      'Text with<br>\nindentation<br>\nand without indentation',
      '<p>Text with<br>\nindentation<br>\nand without indentation</p>\n'
    ],
    [
      'indented poetry',
      'Roses are red\n    Violets are blue\n        Sugar is sweet\n            And so are you',
      '<p>Roses are red\nViolets are blue\nSugar is sweet\nAnd so are you</p>\n'
    ],
    [
      'indented code between paragraphs',
      'First paragraph\n\n    with indentation\n\n    Second paragraph\n\nwith different indentation',
      '<p>First paragraph</p>\n<pre><code>with indentation\n\nSecond paragraph\n</code></pre><p>with different indentation</p>\n'
    ],
    ['two paragraphs', 'Hello\n\nWorld', '<p>Hello</p>\n<p>World</p>\n'],
    [
      'paragraph, list and quote with indentation',
      'Normal text\n  Indented continuation\n\n- List item\n    List continuation\n\n> Quote\n>   Indented quote',
      '<p>Normal text\nIndented continuation</p>\n<ul>\n<li>List item\nList continuation</li>\n</ul>\n<blockquote>\n<p>Quote\nIndented quote</p>\n</blockquote>\n'
    ],
    [
      'heading + image',
      '# 🌠 Screenshot\n\n![](https://example.com/image.png)',
      '<h1>🌠 Screenshot</h1>\n<p><img src="https://example.com/image.png" alt="" /></p>\n'
    ],
    ['heading + paragraph', '# Hello\n\nHello', '<h1>Hello</h1>\n<p>Hello</p>\n'],
    [
      'fenced code',
      '```\nconsole.log("Hello, world!");\n```',
      '<pre><code>console.log(&#x22;Hello, world!&#x22;);\n</code></pre>'
    ],
    [
      'fenced code with language',
      '```javascript\nconsole.log("Hello, world!");\n```',
      '<pre><code class="language-javascript">console.log(&#x22;Hello, world!&#x22;);\n</code></pre>'
    ],
    [
      'JSX inside fenced code',
      '```jsx\nconst component = <><div>content</div></>\n```',
      '<pre><code class="language-jsx">const component = &#x3C;&#x3E;&#x3C;div&#x3E;content&#x3C;/div&#x3E;&#x3C;/&#x3E;\n</code></pre>'
    ],
    ['tags inside inline code', 'Use `<>` for fragments', '<p>Use <code>&#x3C;&#x3E;</code> for fragments</p>\n'],
    ['custom tag pair in a paragraph', '<abc></abc>', '<p>&lt;abc&gt;&lt;/abc&gt;</p>\n'],
    ['relative image', '![foo](train.jpg)', '<p><img src="train.jpg" alt="foo" /></p>\n'],
    [
      'backslash hard breaks',
      'Text with \\\n    indentation \\\nand without indentation',
      '<p>Text with <br />\nindentation <br />\nand without indentation</p>\n'
    ],
    [
      'GFM table',
      '| f   |     |     |\n| --- | --- | --- |\n|     | f   |     |\n|     |     | f   |',
      '<table>\n<thead>\n<tr>\n<th>f</th>\n<th></th>\n<th></th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td></td>\n<td>f</td>\n<td></td>\n</tr>\n<tr>\n<td></td>\n<td></td>\n<td>f</td>\n</tr>\n</tbody>\n</table>\n'
    ]
  ])('renders %s', (_name, markdown, expected) => {
    expect(toHtml(markdown)).toBe(expected)
  })

  it('renders quotes, nested lists and headings', () => {
    const quote = toHtml('> Quote line 1\n>   Quote line 2 with indentation')
    expect(quote).toContain('Quote line 1')
    expect(quote).toContain('Quote line 2 with indentation')
    const nested = toHtml('- Item 1\n  - Nested item\n    - Double nested\n      with continued line')
    expect(nested).toContain('<ul>')
    expect(nested).toContain('<li>')
    expect(toHtml('# Hello World')).toContain('<h1>Hello World</h1>')
  })

  it('renders math as TipTap containers', () => {
    expect(toHtml('$$a+b+c$$')).toContain('<div data-latex="a+b+c" data-type="block-math"></div>')
    expect(toHtml('$a+b+c$')).toContain('<span data-latex="a+b+c" data-type="inline-math"></span>')
    expect(toHtml(`$$${MAXWELL_TEX}$$`)).toContain(`<div data-latex="${MAXWELL_ATTR}" data-type="block-math"></div>`)
  })

  it('reads a $$ block whose closing fence is on a later line', () => {
    expect(toHtml('$$\nx^2\n$$')).toBe('<div data-latex="x^2" data-type="block-math"></div>')
    expect(toHtml('$$\nnever closed')).not.toContain('block-math')
  })

  it('emits local file:// images as raw <img> and leaves remote ones to markdown-it', () => {
    const local =
      '![pasted_image_45285c9c-a7cd-4c3d-a9b6-6854c3bbe479.png](file:///Users/xxxx/Library/Application Support/EasyIdeaDev/Data/Files/45285c9c-a7cd-4c3d-a9b6-6854c3bbe479.png)'
    expect(markdownToHtml(local)).toContain(
      '<img src="file:///Users/xxxx/Library/Application Support/EasyIdeaDev/Data/Files/45285c9c-a7cd-4c3d-a9b6-6854c3bbe479.png" alt="pasted_image_45285c9c-a7cd-4c3d-a9b6-6854c3bbe479.png" />'
    )
    const localPart = 'Local: ![Local image](file:///path/to/local.png)'
    const mixed = markdownToHtml(`${localPart}\\n\\nRemote: ![Remote image](https://example.com/remote.png)`)
    expect(mixed).toContain('<img src="file:///path/to/local.png" alt="Local image" />')
    expect(mixed).toContain('<img src="https://example.com/remote.png" alt="Remote image" />')
    expect(markdownToHtml('![t](file:///a.png "Title")')).toContain('<img src="file:///a.png" alt="t" title="Title" />')
  })

  it('annotates blocks with their 1-based source line', () => {
    const paragraphs = markdownToHtml('First paragraph\n\nSecond paragraph\n\nThird paragraph')
    expect(paragraphs).toContain(`<p ${MARKDOWN_SOURCE_LINE_ATTR}="1">First paragraph</p>`)
    expect(paragraphs).toContain(`<p ${MARKDOWN_SOURCE_LINE_ATTR}="3">Second paragraph</p>`)
    expect(paragraphs).toContain(`<p ${MARKDOWN_SOURCE_LINE_ATTR}="5">Third paragraph</p>`)

    const mixed = markdownToHtml('Text\n\n- List\n\n> Quote')
    expect(mixed).toContain(`<p ${MARKDOWN_SOURCE_LINE_ATTR}="1">Text</p>`)
    expect(mixed).toContain(`<ul ${MARKDOWN_SOURCE_LINE_ATTR}="3">`)
    expect(mixed).toContain(`<li ${MARKDOWN_SOURCE_LINE_ATTR}="3">List</li>`)
    expect(mixed).toContain(`<blockquote ${MARKDOWN_SOURCE_LINE_ATTR}="5">`)
    expect(mixed).toContain(`<p ${MARKDOWN_SOURCE_LINE_ATTR}="5">Quote</p>`)
  })
})

describe('task lists', () => {
  it('turns checkbox items into a TipTap task list with labelled checkboxes', () => {
    const item = (checked: boolean, text: string) =>
      taskLi(checked, `\n<p><label>${checkbox(checked)} ${text}</label></p>\n`)
    expect(toHtml('- [ ] abcd\n\n- [x] efgh')).toBe(
      `${TASK_UL}\n${item(false, 'abcd')}\n${item(true, 'efgh')}\n</ul>\n`
    )
  })

  it('counts checked and unchecked items', () => {
    const html = toHtml('- [ ] First task\n\n- [x] Second task\n\n- [ ] Third task')
    expect(html).toContain('data-type="taskList"')
    expect(html).toContain('<input type="checkbox" disabled>')
    expect(html).toContain('<input type="checkbox" checked disabled>')
    expect(html.match(/data-checked="false"/g)).toHaveLength(2)
    expect(html.match(/data-checked="true"/g)).toHaveLength(1)
    expect(toHtml('- [ ] abcd\n\n- [x] efgh\n\n')).toContain('data-type="taskItem"')
  })

  it('treats a list as a task list when any item has a checkbox', () => {
    const html = toHtml('- Regular item\n\n- [ ] Task item\n\n- Another regular item')
    expect(html).toContain('data-type="taskList"')
    for (const text of ['Regular item', 'Task item', 'Another regular item']) expect(html).toContain(text)
  })

  it('leaves a checkbox outside a list alone', () => {
    const html = toHtml('[x] abcd')
    expect(html).toContain('<p>[x] abcd</p>')
    expect(html).not.toContain('data-type="taskList"')
  })

  it.each([
    '- [ ] abcd\n\n- [x] efgh',
    '- [ ] First unchecked task\n\n- [x] First checked task\n\n- [ ] Second unchecked task\n\n- [x] Second checked task'
  ])('survives markdown -> HTML -> markdown: %j', (markdown) => {
    expect(roundTripMd(markdown)).toBe(markdown)
  })

  it('restores the editor div layout for a single empty item', () => {
    const single = taskLi(false, editorItem(''))
    expect(roundTripHtml(`${TASK_UL}${single}</ul>`)).toBe(`${TASK_UL}\n${single}\n</ul>\n`)
  })

  it('restores the editor div layout for several items', () => {
    const items = ['123', ''].map((text) => taskLi(false, `\n${editorItem(text)}\n`))
    const editorHtml = `${TASK_UL}\n${items.join('\n')}\n</ul>\n`
    expect(roundTripHtml(editorHtml)).toBe(editorHtml)
  })
})

describe('round trips', () => {
  it('keeps formulas in table cells without doubling backslashes', () => {
    const gaussian = [
      '| Formula | Description |',
      '| --- | --- |',
      '| $\\int_{-\\infty}^{\\infty} e^{-x²} dx = \\sqrt{\\pi}$ | Gaussian integral |'
    ].join('\n')
    const back = roundTripMd(gaussian)
    expect(back).toContain('$\\int_{-\\infty}^{\\infty} e^{-x²} dx = \\sqrt{\\pi}$')
    expect(back).not.toContain('$\\\\int_{-\\\\infty}^{\\\\infty} e^{-x²} dx = \\\\sqrt{\\\\pi}$')

    const sums = [
      '| Math | Result |',
      '| --- | --- |',
      '| $E = mc^2$ | Energy-mass equivalence |',
      '| $\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}$ | Sum formula |'
    ].join('\n')
    const back2 = roundTripMd(sums)
    expect(back2).toContain('$E = mc^2$')
    expect(back2).toContain('$\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}$')
    expect(back2).not.toContain('$\\\\sum_{i=1}^{n} i = \\\\frac{n(n+1)}{2}$')
  })

  it('keeps a local image path with spaces', () => {
    const withSpaces = '![My Image](file:///path/to/my image with spaces.png)'
    expect(roundTripMd(withSpaces)).toBe(withSpaces)
  })

  it('keeps custom tags as literal text', () => {
    const inline = 'Some text with <custom-tag>content</custom-tag> and more text'
    expect(toHtml(inline)).toBe('<p>Some text with &lt;custom-tag&gt;content&lt;/custom-tag&gt; and more text</p>\n')
    expect(roundTripMd(inline)).toBe(inline)

    expect(markdownToHtml('<abc>')).toBe('<p>&lt;abc&gt;</p>')
    expect(roundTripMd('<abc>')).toBe('<abc>')
    // HTML that still holds the tag (saved before the tags were escaped) writes it back as well
    expect(htmlToMarkdown('<p><abc></p>')).toBe('<abc>')
    expect(markdownToHtml(htmlToMarkdown('<p><abc></p>'))).toBe('<p>&lt;abc&gt;</p>')
  })

  it('keeps custom tags next to regular markdown', () => {
    const widget = '<custom-widget id="widget1">Widget content</custom-widget>'
    const html = toHtml(['# Heading', widget, '**Bold text**'].join('\n\n'))
    for (const part of ['<h1>Heading</h1>', '&lt;custom-widget id="widget1"&gt;', '<strong>Bold text</strong>']) {
      expect(html).toContain(part)
    }
    const back = htmlToMarkdown(html)
    for (const part of ['# Heading', widget, '**Bold text**']) expect(back).toContain(part)
  })

  it('leaves standard HTML in markdown as HTML', () => {
    expect(toHtml('a <u>b</u> c<br>d')).toBe('<p>a <u>b</u> c<br>d</p>\n')
    const centred = toHtml('<div align="center">\n\n**x**\n\n</div>')
    expect(centred).toContain('<div align="center">')
    expect(centred).toContain('<strong>x</strong>')
    expect(toHtml('<details><summary>More</summary>hidden <kbd>Ctrl</kbd></details>')).toContain(
      '<details><summary>More</summary>hidden <kbd>Ctrl</kbd></details>'
    )
  })

  it('escapes a custom tag whose quoted attribute holds a ">"', () => {
    expect(toHtml('x <my-chip label="a > b">y</my-chip> z')).toBe(
      '<p>x &lt;my-chip label="a &gt; b"&gt;y&lt;/my-chip&gt; z</p>\n'
    )
  })

  it.each(['Hello world', 'This is a simple paragraph being typed'])(
    'does not add line breaks to a typed paragraph: %s',
    (text) => {
      expect(htmlToMarkdown(`<p>${text}</p>`)).toBe(text)
      expect(roundTripHtml(`<p>${text}</p>`)).toBe(`<p>${text}</p>\n`)
    }
  )

  it('keeps YAML front matter byte for byte', () => {
    const markdown =
      '---\ntags:\n  - 你好\naliases:\n  - "1111"\n  - "222"\n  - "333"\n  - "3333"\ncssclasses:\n  - fffff\n  - ssss\n  - s12\n---'
    expect(roundTripMd(markdown)).toBe(markdown)
  })

  it.each(['[[foo]]', '[foo]'])('keeps square brackets: %s', (markdown) => {
    expect(roundTripMd(markdown)).toBe(markdown)
  })
})

/** What the rich editor keeps of HTML: unknown elements go, their text stays (ProseMirror's parser does that). */
function throughEditor(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  for (const element of Array.from(doc.body.querySelectorAll('*'))) {
    if (element instanceof HTMLUnknownElement || element.tagName.includes('-'))
      element.replaceWith(...element.childNodes)
  }
  return doc.body.innerHTML
}

describe('markdown -> editor -> markdown', () => {
  it.each([
    'Inline $E=mc^2$ here.',
    '$x$ starts and ends with $y$',
    'Keep <custom-tag>text</custom-tag> and [[wiki link]] and [plain] here.',
    '<abc>',
    'A <custom-widget id="w1">widget</custom-widget> with **bold** and $a+b$ next to it.'
  ])('keeps %j', (markdown) => {
    expect(htmlToMarkdown(throughEditor(markdownToHtml(markdown)))).toBe(markdown)
  })
})

describe('the inline-math filler', () => {
  it('never reaches the markdown, not even through rules that write plain text', () => {
    const taskItem =
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><label><input type="checkbox"></label>' +
      '<div><p>check <span data-latex="x" data-type="inline-math"></span> now</p></div></li></ul>'
    expect(htmlToMarkdown(taskItem)).not.toContain('\uE000')
  })
})
