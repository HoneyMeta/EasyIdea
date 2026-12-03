/**
 * The language table generated from linguist-languages and the text-extension list built on top of it.
 * Languages are written here as `type|extensions|aliases`, the way the table stores its rows.
 */
import { describe, expect, it } from 'vitest'

import type { CodeLanguage } from '../code-languages'
import { codeLanguages } from '../code-languages'
import { LINGUIST_LANGUAGES_VERSION } from '../codeLanguageTable'
import { documentExts, imageExts, textExts } from '../constant'

const asRow = ({ type, extensions, aliases }: CodeLanguage) =>
  [type, extensions?.join(' '), aliases?.join(',')].map((cell) => cell ?? '').join('|')

const names = Object.keys(codeLanguages)

/** What the renderer does to name a file's language: the first language in table order that lists it. */
const languageOfExtension = (extension: string) =>
  names.find((name) => codeLanguages[name].extensions?.includes(extension))

const languageOfAlias = (alias: string) => names.find((name) => codeLanguages[name].aliases?.includes(alias))

describe('the language table', () => {
  it('is linguist-languages 8.1.0, sorted by name', () => {
    expect(LINGUIST_LANGUAGES_VERSION).toBe('8.1.0')
    expect(names.length).toBe(756)
    expect([names[0], names[1], names[2], names[names.length - 1]]).toEqual([
      '1C Enterprise',
      '2-Dimensional Array',
      '4D',
      'Zmodel'
    ])
    const collator = new Intl.Collator('en')
    expect(names.every((name, at) => at === 0 || collator.compare(names[at - 1], name) <= 0)).toBe(true)
  })

  it.each([
    ['TypeScript', 'programming|.ts .cts .mts|ts'],
    ['ActionScript', 'programming|.as|actionscript 3,actionscript3,as3'],
    ['ABNF', 'data|.abnf|']
  ])('stores %s as %s', (name, row) => {
    expect(asRow(codeLanguages[name])).toBe(row)
  })

  it('keeps the kind and the most common extension first', () => {
    expect(codeLanguages.Markdown.type).toBe('prose')
    expect(codeLanguages.Python.extensions?.[0]).toBe('.py')
  })

  it('leaves out empty lists rather than storing []', () => {
    const empty = Object.entries(codeLanguages).filter(
      ([, language]) =>
        (!language.extensions && !language.aliases) ||
        language.extensions?.length === 0 ||
        language.aliases?.length === 0
    )
    expect(empty).toEqual([])
  })

  it.each([
    ['.ts', 'TypeScript'],
    ['.py', 'Python'],
    ['.h', 'C'],
    ['.rs', 'RenderScript'],
    ['.vue', 'Vue'],
    ['.tex', 'TeX'],
    // a shared extension goes to the alphabetically first language, as it did before the table was generated
    ['.md', 'GCC Machine Description']
  ])('names %s files %s', (extension, language) => {
    expect(languageOfExtension(extension)).toBe(language)
  })

  it('finds a language by alias', () => {
    expect([languageOfAlias('as3'), languageOfAlias('js')]).toEqual(['ActionScript', 'JavaScript'])
  })
})

describe('text extensions', () => {
  it('list the formats Linguist lacks first, then the Linguist ones', () => {
    expect(textExts.slice(0, 6).join(' ')).toBe('.R .ets .uniswap .usf .ush .vm')
    for (const extension of ['.log', '.gitattributes', '.spi', '.ts', '.py', '.json', '.yaml']) {
      expect(textExts).toContain(extension)
    }
  })

  it('hold each extension once and no binary formats', () => {
    expect(textExts.length - new Set(textExts).size).toBe(0)
    expect(textExts.filter((extension) => ['.png', '.jpg', '.pdf', '.docx', '.out'].includes(extension))).toEqual([])
    expect(documentExts.includes('.docx') && imageExts.includes('.png')).toBe(true)
  })
})
