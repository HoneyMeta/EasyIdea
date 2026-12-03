import type { GroundingSupport } from '@google/genai'
import type { Citation } from '@renderer/types'
import { WebSearchSource } from '@renderer/types'
import { describe, expect, it, vi } from 'vitest'

import * as cit from '../citation'

// Deterministic stand-ins: strip emphasis characters, escape the usual five.
vi.mock('@renderer/utils/formats', () => {
  const escapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }
  return {
    cleanMarkdownContent: vi.fn((text: string) => text.replace(/[*_~`]/g, '')),
    encodeHTML: vi.fn((text: string) => text.replace(/[&<>"']/g, (c) => escapes[c]))
  }
})

const cite = (number: number, extra: Partial<Citation> = {}): Citation => ({
  number,
  url: `https://example${number}.com`,
  title: `Example ${number}`,
  ...extra
})
const mapOf = (...citations: Citation[]) => new Map(citations.map((c) => [c.number, c]))
const ONE_TWO_THREE = mapOf(cite(1), cite(2), cite(3))

/** Reads the JSON stored in a rendered tag's data-citation attribute. */
const cardOf = (tag: string) => JSON.parse(/data-citation='([^']+)'/.exec(tag)![1].replace(/&quot;/g, '"'))

describe('source of a block', () => {
  it('returns the first reference that names a source', () => {
    expect(cit.determineCitationSource([{ citationBlockId: 'b1', citationBlockSource: WebSearchSource.OPENAI }])).toBe(
      WebSearchSource.OPENAI
    )
    expect(
      cit.determineCitationSource([
        { citationBlockId: 'b1' },
        { citationBlockId: 'b2', citationBlockSource: WebSearchSource.GEMINI },
        { citationBlockId: 'b3', citationBlockSource: WebSearchSource.OPENAI }
      ])
    ).toBe(WebSearchSource.GEMINI)
  })

  it('returns undefined without any source', () => {
    expect(cit.determineCitationSource([{ citationBlockId: 'b1' }, { citationBlockId: 'b2' }])).toBeUndefined()
    expect(cit.determineCitationSource([])).toBeUndefined()
    expect(cit.determineCitationSource(undefined)).toBeUndefined()
  })
})

describe('marker normalisation', () => {
  describe('plain [N] markers (default)', () => {
    it.each([
      ['Text with [1][2] and [3] citations', ONE_TWO_THREE, 'Text with [cite:1][cite:2] and [cite:3] citations'],
      ['Text with [1] and [3] citations', mapOf(cite(1)), 'Text with [cite:1] and [3] citations'],
      [
        'Text with [[1]] and [cite:[2]] patterns',
        mapOf(cite(1), cite(2)),
        'Text with [[cite:1]] and [cite:[cite:2]] patterns'
      ]
    ])('%j', (input, citations, expected) => {
      expect(cit.normalizeCitationMarks(input, citations)).toBe(expected)
    })

    it('skips inline code and fenced blocks but not indented code', () => {
      expect(
        cit.normalizeCitationMarks('Here is `code with [1] citation` and normal [2] citation', ONE_TWO_THREE)
      ).toBe('Here is `code with [1] citation` and normal [cite:2] citation')
      const doc = [
        'Text with citation [1]',
        '',
        '```python',
        '# Python code with [2] reference',
        '  data = [3, 4, 5]  # Array with [1] element reference',
        '```',
        '',
        '```bash',
        'echo "Command with [2] parameter"',
        '```',
        '',
        '    echo "Indented code block [3]"',
        '',
        'Normal text with [3] citation'
      ].join('\n')
      const out = cit.normalizeCitationMarks(doc, ONE_TWO_THREE)
      for (const kept of [
        '# Python code with [2] reference',
        'data = [3, 4, 5]  # Array with [1] element reference',
        'echo "Command with [2] parameter"'
      ]) {
        expect(out).toContain(kept)
      }
      for (const changed of [
        'Text with citation [cite:1]',
        'Indented code block [cite:3]',
        'Normal text with [cite:3]'
      ]) {
        expect(out).toContain(changed)
      }
    })

    it('treats an unclosed fence as ordinary text', () => {
      const out = cit.normalizeCitationMarks(
        'Text with [1]\n\n```unclosed\nWith [2] citation\n\nNormal text with [3]',
        ONE_TWO_THREE
      )
      for (const n of [1, 2, 3]) expect(out).toContain(`[cite:${n}]`)
    })

    it('finds markers in quotes, emphasis, headings and lists', () => {
      const doc = [
        '> quote [2]',
        '**bold [1] again**',
        '# Heading [3]',
        '## Sub [2]',
        '- item [1]',
        '1. numbered [2]'
      ].join('\n')
      expect(cit.normalizeCitationMarks(doc, ONE_TWO_THREE)).toBe(
        [
          '> quote [cite:2]',
          '**bold [cite:1] again**',
          '# Heading [cite:3]',
          '## Sub [cite:2]',
          '- item [cite:1]',
          '1. numbered [cite:2]'
        ].join('\n')
      )
    })
  })

  describe('superscript links (OpenAI, OpenAI Responses, Perplexity)', () => {
    it.each([WebSearchSource.OPENAI, WebSearchSource.OPENAI_RESPONSE, WebSearchSource.PERPLEXITY])(
      'normalises known numbers for %s',
      (source) => {
        const known = mapOf(cite(1))
        expect(
          cit.normalizeCitationMarks('Text with [<sup>1</sup>](https://example.com) citation', known, source)
        ).toBe('Text with [cite:1] citation')
        expect(
          cit.normalizeCitationMarks('Text with [<sup>3</sup>](https://missing.com) citation', known, source)
        ).toBe('Text with [<sup>3</sup>](https://missing.com) citation')
      }
    )

    it('leaves plain [N] alone for these sources', () => {
      expect(
        cit.normalizeCitationMarks(
          'Text with [1] and [<sup>2</sup>](url) and other [3] formats',
          mapOf(cite(1), cite(2)),
          WebSearchSource.OPENAI
        )
      ).toBe('Text with [1] and [cite:2] and other [3] formats')
    })
  })

  describe('Gemini grounding metadata', () => {
    it('appends markers after each grounded segment', () => {
      const metadata: GroundingSupport[] = [{ segment: { text: 'test content' }, groundingChunkIndices: [0, 1] }]
      const citations = mapOf(cite(1, { metadata }), cite(2))
      expect(cit.normalizeCitationMarks('This is test content from Gemini', citations, WebSearchSource.GEMINI)).toBe(
        'This is test content[cite:1][cite:2] from Gemini'
      )
    })

    it('changes nothing without metadata or for chunks without a citation', () => {
      expect(cit.normalizeCitationMarks('Content without metadata', mapOf(cite(1)), WebSearchSource.GEMINI)).toBe(
        'Content without metadata'
      )
      const metadata: GroundingSupport[] = [{ segment: { text: 'Content' }, groundingChunkIndices: [5] }]
      expect(cit.normalizeCitationMarks('Content here', mapOf(cite(1, { metadata })), WebSearchSource.GEMINI)).toBe(
        'Content here'
      )
    })
  })
})

describe('[cite:N] rendering', () => {
  it('renders known [cite:N] marks in place', () => {
    const out = cit.mapCitationMarksToTags('Text with [cite:1][cite:2] and [cite:3] citations', ONE_TWO_THREE)
    expect(out).toContain('with [<sup data-citation=')
    expect(out).toContain('1</sup>](https://example1.com)[<sup data-citation=')
    expect(out).toContain('2</sup>](https://example2.com) and')
    expect(out).toContain('3</sup>](https://example3.com) citations')
  })

  it('keeps unknown, nested-outer and malformed marks as they are', () => {
    const partial = cit.mapCitationMarksToTags('Text with [cite:1] and [cite:3] citations', mapOf(cite(1)))
    expect(partial).toContain('1</sup>](https://example1.com)')
    expect(partial).toContain('[cite:3]')

    const nested = cit.mapCitationMarksToTags(
      'Text with [cite:[cite:1]] and [cite:2] citations',
      mapOf(cite(1), cite(2))
    )
    expect(nested).toContain('[cite:[<sup data-citation=')
    expect(nested).toContain('1</sup>](https://example1.com)]')
    expect(nested).toContain('2</sup>](https://example2.com)')

    expect(cit.mapCitationMarksToTags('Text without citations', new Map())).toBe('Text without citations')
    expect(cit.mapCitationMarksToTags('Text with [cite:abc] and [cite:] marks', new Map())).toBe(
      'Text with [cite:abc] and [cite:] marks'
    )
  })
})

describe('one rendered tag', () => {
  it('links http urls and stores the hover card as escaped JSON', () => {
    const tag = cit.generateCitationTag(
      cite(1, { url: 'https://example.com', title: 'Example Title', content: 'Some content here' })
    )
    expect(tag.startsWith("[<sup data-citation='")).toBe(true)
    expect(tag.endsWith('>1</sup>](https://example.com)')).toBe(true)
    expect(cardOf(tag)).toEqual({
      id: 1,
      url: 'https://example.com',
      title: 'Example Title',
      content: 'Some content here'
    })
  })

  it('uses an empty target for missing or non-http urls', () => {
    expect(cit.generateCitationTag(cite(2, { url: 'invalid-url' }))).toContain('2</sup>]()')
    expect(cit.generateCitationTag(cite(3, { url: '' }))).toContain('3</sup>]()')
    expect(cit.generateCitationTag({ number: 6, url: '', title: '', hostname: '', content: '' })).toContain(
      '6</sup>]()'
    )
  })

  it('falls back to the hostname for the title and cuts content at 200 characters', () => {
    expect(
      cardOf(cit.generateCitationTag({ number: 4, url: 'https://example.com', hostname: 'example.com' })).title
    ).toBe('example.com')
    const long = 'a'.repeat(300)
    expect(cardOf(cit.generateCitationTag(cite(1, { content: long }))).content).toBe(long.slice(0, 200))
  })
})

describe('whole pipeline', () => {
  it('returns the content untouched without citations', () => {
    expect(cit.withCitationTags('This is test content [1]', [])).toBe('This is test content [1]')
    expect(cit.withCitationTags('', [cite(1)])).toBe('')
  })

  it('renders plain, superscript and Gemini markers', () => {
    const plain = cit.withCitationTags('Test content [1] with citation', [cite(1, { url: 'https://example.com' })])
    expect(plain).toContain('[<sup data-citation=')
    expect(plain).toContain('1</sup>](https://example.com)')

    const openai = cit.withCitationTags(
      'Test [<sup>1</sup>](https://example.com)',
      [cite(1, { url: 'https://example.com' })],
      WebSearchSource.OPENAI
    )
    expect(openai).toContain('1</sup>](https://example.com)')

    const metadata: GroundingSupport[] = [{ segment: { text: 'Test content' }, groundingChunkIndices: [0] }]
    const gemini = cit.withCitationTags(
      'Test content from Gemini',
      [cite(1, { url: 'https://example.com', metadata })],
      WebSearchSource.GEMINI
    )
    expect(gemini).toContain('Test content[<sup data-citation=')
    expect(gemini).toContain('1</sup>](https://example.com)')
  })

  it('cleans markdown out of the hover-card content', () => {
    const out = cit.withCitationTags('See [1]', [cite(1, { content: 'Some **bold** text' })])
    expect(cardOf(out).content).toBe('Some bold text')
  })

  it('stays fast on long content and many citations', () => {
    const many = Array.from({ length: 100 }, (_, i) => cite(i + 1))
    const started = performance.now()
    expect(cit.withCitationTags('Test content '.repeat(10000) + '[1]', [cite(1)])).toContain('[<sup data-citation=')
    expect(cit.withCitationTags(many.map((c) => `[${c.number}]`).join(' '), many)).toContain('[<sup data-citation=')
    expect(performance.now() - started).toBeLessThan(200)
  })
})
