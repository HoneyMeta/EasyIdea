import { createHighlighter, type HighlighterCore, type ThemedToken } from 'shiki'
import { beforeAll, describe, expect, it } from 'vitest'

import { highlightPiece, splitAtLastNewline, StreamTokenizer } from '../ShikiStreamTokenizer'

const THEME = 'one-light'

const SAMPLES: Record<string, string> = {
  typescript: [
    '/* a comment',
    '   over two lines */',
    'const greet = (name: string) => `hello ${name}',
    'and goodbye`',
    'class A { #x = 1; static y = /re+/g }',
    ''
  ].join('\n'),
  python: ['def f(x):', '    """doc', '    string"""', '    return f"{x!r}"  # done', ''].join('\n')
}

let highlighter: HighlighterCore

beforeAll(async () => {
  highlighter = await createHighlighter({ langs: Object.keys(SAMPLES), themes: [THEME] })
})

const tokenizerFor = (lang: string) => new StreamTokenizer({ highlighter, lang, theme: THEME })

/** What is drawn for each token; offsets are relative to the piece that produced them. */
const look = (lines: ThemedToken[][]) =>
  lines.map((line) => line.map(({ content, color, fontStyle }) => ({ content, color, fontStyle })))

/** Applies results the way a code block does: drop `recall` lines, append the new ones. */
async function stream(tokenizer: StreamTokenizer, pieces: string[]): Promise<ThemedToken[][]> {
  let shown: ThemedToken[][] = []
  for (const piece of pieces) {
    const { recall, stable, unstable } = await tokenizer.enqueue(piece)
    shown = [...shown.slice(0, shown.length - recall), ...stable, ...unstable]
  }
  return shown
}

function pieces(code: string, size: number): string[] {
  const out: string[] = []
  for (let at = 0; at < code.length; at += size) out.push(code.slice(at, at + size))
  return out
}

describe('splitAtLastNewline', () => {
  it.each([
    ['abc', { open: 'abc' }],
    ['a\nb', { complete: 'a', open: 'b' }],
    ['a\nb\nc', { complete: 'a\nb', open: 'c' }],
    ['a\n', { complete: 'a', open: '' }],
    ['\nx', { complete: '', open: 'x' }],
    ['', { open: '' }]
  ])('%j', (text, parts) => {
    expect(splitAtLastNewline(text)).toEqual(parts)
  })
})

describe('ShikiStreamTokenizer', () => {
  describe.each(Object.keys(SAMPLES))('%s', (lang) => {
    const code = SAMPLES[lang]
    const oneShot = () => highlighter.codeToTokens(code, { lang, theme: THEME }).tokens

    it.each([1, 3, 8, 21, 1000])('gives the one-shot tokens when fed %i characters at a time', async (size) => {
      expect(look(await stream(tokenizerFor(lang), pieces(code, size)))).toEqual(look(oneShot()))
    })

    it('gives the one-shot tokens when fed line by line', async () => {
      const lines = code.split('\n').map((line, i, all) => (i < all.length - 1 ? `${line}\n` : line))
      expect(look(await stream(tokenizerFor(lang), lines))).toEqual(look(oneShot()))
    })
  })

  it('reports the open line as the single provisional line and recalls it on the next call', async () => {
    const tokenizer = tokenizerFor('typescript')
    const first = await tokenizer.enqueue('const a')
    expect(first).toMatchObject({ recall: 0, stable: [] })
    expect(first.unstable).toHaveLength(1)

    const second = await tokenizer.enqueue(' = 1\nconst b')
    expect(second.recall).toBe(1)
    expect(second.stable).toHaveLength(1)
    expect(second.stable[0].map((token) => token.content).join('')).toBe('const a = 1')
    expect(second.unstable[0].map((token) => token.content).join('')).toBe('const b')
  })

  it('reports an empty provisional line for empty input', async () => {
    expect(await tokenizerFor('typescript').enqueue('')).toEqual({ recall: 0, stable: [], unstable: [[]] })
  })

  it('reports an empty finished line when the text starts with a newline', async () => {
    const result = await tokenizerFor('typescript').enqueue('\nx')
    expect(result.stable).toEqual([[]])
  })

  it('starts over after clear', async () => {
    const tokenizer = tokenizerFor('typescript')
    await tokenizer.enqueue('/* still open')
    tokenizer.clear()
    const after = await tokenizer.enqueue('x\ny')
    expect(after.recall).toBe(0)
    // without the comment state the identifier is not coloured as a comment
    expect(after.stable).toEqual(highlighter.codeToTokens('x', { lang: 'typescript', theme: THEME }).tokens)
  })
})

describe('highlightPiece', () => {
  it('flattens finished and provisional lines', async () => {
    const tokenizer = tokenizerFor('python')
    const result = await highlightPiece(
      async () => tokenizer,
      'x = 1\ny',
      () => {}
    )
    expect(result.recall).toBe(0)
    expect(result.lines.map((line) => line.map((token) => token.content).join(''))).toEqual(['x = 1', 'y'])
  })

  it('returns the piece uncoloured and reports the error when tokenizing fails', async () => {
    const errors: Error[] = []
    const result = await highlightPiece(
      async () => {
        throw new Error('no grammar')
      },
      'raw',
      (error) => errors.push(error)
    )
    expect(result).toEqual({ lines: [[{ content: 'raw', color: '#000000', offset: 0 }]], recall: 0 })
    expect(errors.map((error) => error.message)).toEqual(['no grammar'])
  })
})
