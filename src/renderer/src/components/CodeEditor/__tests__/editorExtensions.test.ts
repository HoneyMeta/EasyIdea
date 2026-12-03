import { describe, expect, it } from 'vitest'

import { changesBetween, fileExtensionFor, flattenExtensions } from '../editorExtensions'

/** Applies changes given in positions of the original text, as one CodeMirror transaction does. */
function apply(text: string, changes: { from: number; to: number; insert: string }[]) {
  let result = ''
  let at = 0
  for (const change of changes) {
    result += text.slice(at, change.from) + change.insert
    at = change.to
  }
  return result + text.slice(at)
}

describe('fileExtensionFor', () => {
  it.each([
    ['svg', 'xml'],
    ['SVG', 'xml'],
    ['vab', 'vb'],
    ['graphviz', 'dot'],
    ['python', 'py'],
    ['JavaScript', 'js'],
    ['c#', 'cs'],
    ['latex', 'tex'],
    ['mermaid', 'mmd'],
    ['made-up', 'made-up']
  ])('%s -> %s', (language, extension) => {
    expect(fileExtensionFor(language)).toBe(extension)
  })
})

describe('changesBetween', () => {
  it.each([
    ['an append', 'def f():', 'def f():\n  return 1'],
    ['an edit in the middle', 'const a = 1\nconst b = 2', 'const a = 10\nconst b = 2'],
    ['a deletion', 'one two three', 'one three'],
    ['a replacement', 'abc', 'xyz'],
    ['from empty', '', 'print(1)'],
    ['to empty', 'gone', '']
  ])('turns the old text into the new one: %s', (_name, from, to) => {
    expect(apply(from, changesBetween(from, to))).toBe(to)
  })

  it('has nothing to change for equal texts', () => {
    expect(changesBetween('same', 'same')).toEqual([])
  })

  it('a streamed append is one insertion at the end', () => {
    expect(changesBetween('abc', 'abcdef')).toEqual([{ from: 3, to: 3, insert: 'def' }])
  })
})

describe('flattenExtensions', () => {
  it('flattens nested lists and drops empty parts in order', () => {
    const [a, b, c] = [{ a: 1 }, { b: 2 }, { c: 3 }]
    expect(flattenExtensions([a, [b]], null, undefined, [], c)).toEqual([a, b, c])
  })
})
