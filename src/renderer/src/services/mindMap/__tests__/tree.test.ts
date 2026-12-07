import { describe, expect, it } from 'vitest'

import {
  ancestorIdsOf,
  countQuestions,
  indexMindMap,
  orderAfter,
  outlineMarkdown,
  pathTitles,
  rootsOf,
  searchNodes,
  subtreeIds,
  walk
} from '../tree'
import { leaf, node } from './fixtures'

const index = indexMindMap([
  node('b', '', 'Statistics', { order: 1 }),
  node('a', '', 'Writing', { order: 0 }),
  node('a2', 'a', 'Introductions', { order: 1 }),
  node('a1', 'a', 'Abstracts', { order: 0 }),
  leaf('q1', 'a2', 'How to open a paper'),
  leaf('q2', 'a2', 'Hook  sentences', { order: 1 })
])

describe('mind map tree', () => {
  it('orders roots and children by their order', () => {
    expect(rootsOf(index).map((row) => row.id)).toEqual(['a', 'b'])
    expect(walk(index).map(({ node: row, depth }) => `${depth}${row.id}`)).toEqual([
      '0a',
      '1a1',
      '1a2',
      '2q1',
      '2q2',
      '0b'
    ])
  })

  it('finds paths, subtrees, question counts and the order between siblings', () => {
    expect(pathTitles(index, 'q2')).toEqual(['Writing', 'Introductions', 'Hook  sentences'])
    expect(subtreeIds(index, 'a2').sort()).toEqual(['a2', 'q1', 'q2'])
    expect(countQuestions(index, 'a')).toBe(2)
    expect(orderAfter(index, 'a1')).toBe(0.5)
    expect(orderAfter(index, 'a2')).toBe(2)
  })

  it('writes the map as a Markdown outline and caps it', () => {
    expect(outlineMarkdown(index, 'Daily')).toBe(
      [
        '# Daily',
        '',
        '- Writing',
        '  - Abstracts',
        '  - Introductions',
        '    - How to open a paper',
        '    - Hook sentences',
        '- Statistics'
      ].join('\n')
    )
    const capped = outlineMarkdown(index, 'Daily', { maxChars: 40 })
    expect(capped.length).toBeLessThan(80)
    expect(capped).toMatch(/\(… \d+ more\)$/)
  })

  it('searches titles ignoring case and spacing, and names the ancestors to open', () => {
    expect(searchNodes(index, 'hook sentences')).toEqual(['q2'])
    expect(searchNodes(index, 'WRIT')).toEqual(['a'])
    expect(searchNodes(index, '  ')).toEqual([])
    expect([...ancestorIdsOf(index, ['q1', 'a1'])].sort()).toEqual(['a', 'a2'])
  })
})
