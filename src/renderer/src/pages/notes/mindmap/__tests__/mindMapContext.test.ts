import type { MindMapNodeRecord } from '@renderer/types/mindMap'
import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@renderer/databases', () => ({ db: {} }))

const { MIND_MAP_CONTEXT_CHARS, mindMapContextFrom } = await import('../mindMapContext')

const t = ((key: string) => key) as unknown as TFunction
const row = (id: string, parentId: string, title: string): MindMapNodeRecord => ({
  id,
  mapId: 'm',
  parentId,
  order: 0,
  title,
  kind: 'topic',
  createdAt: 1,
  updatedAt: 1
})

describe('the mind map context of the notes AI panel', () => {
  it('hands over the outline under a heading', () => {
    const text = mindMapContextFrom([row('a', '', 'Writing'), row('b', 'a', 'Introductions')], 'Daily', t)
    expect(text.split('\n')).toEqual([
      '## mindMap.context.heading',
      '- notesPage.context.title: Daily',
      'mindMap.context.intro',
      '',
      '# Daily',
      '',
      '- Writing',
      '  - Introductions'
    ])
  })

  it('caps a big map', () => {
    const rows = Array.from({ length: 3000 }, (_, at) => row(`n${at}`, '', `Topic number ${at} with a longer title`))
    const text = mindMapContextFrom(rows, 'Daily', t)
    expect(text.length).toBeLessThan(MIND_MAP_CONTEXT_CHARS + 200)
    expect(text).toMatch(/more\)$/)
  })
})
