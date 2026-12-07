import type { MindMapNodeRecord } from '@renderer/types/mindMap'
import { describe, expect, it } from 'vitest'

import { buildPlacementOutline, buildRestructureOutline, relatedness, textTokens } from '../outline'
import { indexMindMap } from '../tree'
import { leaf, node } from './fixtures'

const small = indexMindMap([
  node('a', '', 'Writing'),
  node('a1', 'a', 'Introductions'),
  leaf('q1', 'a1', 'How to open'),
  leaf('q2', 'a1', 'Hook sentences', { order: 1 }),
  node('b', '', 'Statistics', { order: 1, locked: true })
])

/** 30 roots with 10 topics each; topic 7 of root 12 is about regression. */
function big() {
  const rows: MindMapNodeRecord[] = []
  for (let root = 0; root < 30; root += 1) {
    rows.push(node(`r${root}`, '', `Area ${root}`, { order: root }))
    for (let topic = 0; topic < 10; topic += 1) {
      const title = root === 12 && topic === 7 ? 'Linear regression' : `Subject ${root}-${topic}`
      rows.push(node(`r${root}t${topic}`, `r${root}`, title, { order: topic }))
    }
  }
  return indexMindMap(rows)
}

describe('placement outline', () => {
  it('lists every topic with short refs and question counts, never the questions', () => {
    const outline = buildPlacementOutline(small, 'anything')
    expect(outline.text).toBe(['t1 Writing', '  t2 Introductions (2)', 't3 Statistics'].join('\n'))
    expect(outline.refs.refToId.get('t2')).toBe('a1')
    expect(outline.omitted).toBe(0)
  })

  it('stays under the caps on a big map and keeps the roots and the related subtree', () => {
    const outline = buildPlacementOutline(big(), 'How do I read a linear regression table?', {
      maxLines: 60,
      maxChars: 2000
    })
    expect(outline.text.length).toBeLessThanOrEqual(2600)
    expect(outline.text).toContain('Area 0')
    expect(outline.text).toContain('Area 29')
    expect(outline.text).toContain('Linear regression')
    expect(outline.text).toMatch(/… \d+ more/)
    expect(outline.omitted).toBeGreaterThan(0)
    const regression = [...outline.refs.refToId.entries()].find(([, id]) => id === 'r12t7')
    expect(regression?.[0]).toMatch(/^t\d+$/)
  })

  it('scores topics by shared words and Chinese character pairs', () => {
    expect(textTokens('如何写引言 Intro writing')).toEqual(
      new Set(['如何', '何写', '写引', '引言', 'intro', 'writing'])
    )
    const scores = relatedness(small, 'hook for the introductions')
    expect(scores.get('a1')).toBeGreaterThan(0)
    expect(scores.has('b')).toBe(false)
  })
})

describe('restructure outline', () => {
  it('shows counts, the last day, locks and sample questions with refs', () => {
    const outline = buildRestructureOutline(small)
    expect(outline.text.split('\n')).toEqual([
      't1 Writing',
      '  t2 Introductions (2) last 1970-01-01',
      '      q1 · How to open',
      '      q2 · Hook sentences',
      't3 Statistics [locked]'
    ])
    expect(outline.refs.refToId.get('q2')).toBe('q2')
  })

  it('leaves out topics past the cap and gives refs only to what it shows', () => {
    const outline = buildRestructureOutline(big(), { maxChars: 500 })
    expect(outline.text.length).toBeLessThan(600)
    expect(outline.omitted).toBeGreaterThan(0)
    expect(outline.text).toMatch(/… \d+ more topics not shown$/)
    expect(outline.refs.refToId.size).toBe(outline.text.split('\n').length - 1)
  })
})
