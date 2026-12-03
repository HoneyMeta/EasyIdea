import { describe, expect, it } from 'vitest'

import { replaceWithFuzzyMatch } from '../fuzzyEdit'

const source = [
  'function greet(name) {',
  '    const message = `hello ${name}`',
  '    console.log(message)',
  '}',
  ''
].join('\n')

describe('replaceWithFuzzyMatch', () => {
  it('replaces an exact, unique stretch', () => {
    const out = replaceWithFuzzyMatch(source, '    console.log(message)', '    console.info(message)')
    expect(out).toContain('console.info(message)')
    expect(out).not.toContain('console.log')
  })

  it('tolerates different indentation and trailing spaces', () => {
    const typed = 'const message = `hello ${name}`  \nconsole.log(message)'
    const out = replaceWithFuzzyMatch(source, typed, '    const message = `hi ${name}`\n    console.log(message)')
    expect(out).toContain('`hi ${name}`')
  })

  it('finds a block by its first and last line when the middle differs a little', () => {
    const typed = 'function greet(name) {\n  const msg = `hello ${name}`\n  console.log(message)\n}'
    const out = replaceWithFuzzyMatch(source, typed, 'const greet = (name) => name')
    expect(out).toBe('const greet = (name) => name\n')
  })

  it('understands escaped newlines typed literally', () => {
    const out = replaceWithFuzzyMatch(
      'alpha line one\nbeta line two\n',
      'alpha line one\\nbeta line two',
      'merged line'
    )
    expect(out).toBe('merged line\n')
  })

  it('keeps $ patterns in the replacement literal, also with replace_all', () => {
    const text = 'price = computeTotal(cart)\nprice = computeTotal(cart)\n'
    const out = replaceWithFuzzyMatch(text, 'price = computeTotal(cart)', 'price = `$&${cart}`', true)
    expect(out).toBe('price = `$&${cart}`\nprice = `$&${cart}`\n')
  })

  it('refuses identical strings and too-short single lines', () => {
    expect(() => replaceWithFuzzyMatch(source, 'console.log(message)', 'console.log(message)')).toThrow(
      'old_string and new_string must be different'
    )
    expect(() => replaceWithFuzzyMatch(source, 'message', 'text')).toThrow('old_string is too short')
  })

  it('reports ambiguity instead of guessing', () => {
    const twice = 'const value = compute(1)\nconst value = compute(1)\n'
    expect(() => replaceWithFuzzyMatch(twice, 'const value = compute(1)', 'const value = compute(2)')).toThrow(
      'Found multiple matches for old_string'
    )
  })

  it('points at similar lines when nothing matches', () => {
    expect(() => replaceWithFuzzyMatch(source, 'function greet(name) {\n  return nothing at all here', 'x')).toThrow(
      /old_string not found in content\.[\s\S]*Line 1: function greet\(name\) \{/
    )
  })
})
