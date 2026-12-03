import { describe, expect, it } from 'vitest'

import * as fmt from '../formats'

describe('HTML escaping', () => {
  it('escapes &, <, >, " and \'', () => {
    expect(fmt.encodeHTML(`Tom & Jerry's "cat" <dog>`)).toBe('Tom &amp; Jerry&apos;s &quot;cat&quot; &lt;dog&gt;')
    expect([...'&<>"\''].map(fmt.encodeHTML)).toEqual(['&amp;', '&lt;', '&gt;', '&quot;', '&apos;'])
  })

  it('returns other strings unchanged and throws for non-strings', () => {
    expect(fmt.encodeHTML('Hello World!')).toBe('Hello World!')
    expect(fmt.encodeHTML('')).toBe('')
    expect(() => fmt.encodeHTML(null as unknown as string)).toThrow()
    expect(() => fmt.encodeHTML(undefined as unknown as string)).toThrow()
  })
})

describe('markdown to plain words', () => {
  it('reduces markdown to plain words', () => {
    expect(fmt.cleanMarkdownContent('![pic](a.png) See [the docs](https://x.y) at https://x.y/z --- *now*!')).toBe(
      'See the docs at now!'
    )
    expect(fmt.cleanMarkdownContent('')).toBe('')
  })
})

describe('page titles', () => {
  it.each([
    ['<html><head><title>Page Title</title></head><body>Content</body></html>', 'Page Title'],
    ['<html><head><TITLE>Page Title</TITLE></head><body>Content</body></html>', 'Page Title'],
    ['<html><head></head><body>Content</body></html>', ''],
    ['<html><head><title></title></head><body>Content</body></html>', ''],
    ['<title>Partial HTML', 'Partial HTML'],
    ['<title> Unclosed <meta charset="utf-8">', 'Unclosed'],
    ['', '']
  ])('reads %j', (html, expected) => {
    expect(fmt.extractHtmlTitle(html)).toBe(expected)
  })

  it('tolerates undefined', () => {
    expect(fmt.extractHtmlTitle(undefined as unknown as string)).toBe('')
  })
})

describe('file names from titles', () => {
  it.each([
    ['中文标题', '中文标题'],
    ['中文标题 测试', '中文标题-测试'],
    ['Hello123', 'Hello123'],
    ['Hello World 123', 'Hello-World-123'],
    ['File@Name#Test', 'FileNameTest'],
    ['中文 English 123', '中文-English-123'],
    ['', '']
  ])('%j -> %j', (title, expected) => {
    expect(fmt.getFileNameFromHtmlTitle(title)).toBe(expected)
  })
})

describe('blank lines in svg', () => {
  it.each([
    ['<svg>\n\n<circle></circle>\n\n<rect></rect>\n\n</svg>', '<svg>\n<circle></circle>\n<rect></rect>\n</svg>'],
    ['<svg>\n  \n\t\n</svg>', '<svg>\n</svg>'],
    [
      'Text <svg>\n\n<circle></circle>\n\n</svg> More <svg>\n\n<rect></rect>\n\n</svg>',
      'Text <svg>\n<circle></circle>\n</svg> More <svg>\n<rect></rect>\n</svg>'
    ],
    [
      '<svg width="100" height="100"\n\nviewBox="0 0 100 100">\n\n<circle></circle>\n\n</svg>',
      '<svg width="100" height="100"\nviewBox="0 0 100 100">\n<circle></circle>\n</svg>'
    ]
  ])('tidies %j', (input, expected) => {
    expect(fmt.removeSvgEmptyLines(input)).toBe(expected)
  })

  it('leaves text outside svg alone', () => {
    const outside = 'Line 1\n\nLine 2\n\n<svg>\n<circle></circle>\n</svg>\n\nLine 3'
    expect(fmt.removeSvgEmptyLines(outside)).toBe(outside)
    expect(fmt.removeSvgEmptyLines('Text without SVG')).toBe('Text without SVG')
  })
})
