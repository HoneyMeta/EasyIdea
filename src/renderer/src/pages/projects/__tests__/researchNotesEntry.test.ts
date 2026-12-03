/**
 * The projects home is where My Notes is opened from: a "研究笔记 / Research Notes" button in the
 * hero action row, between "精读文献" and "降重降AI", that goes to /notes. The page is too large to
 * render here, so this reads its source.
 */
import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

const source = fs.readFileSync(path.join(__dirname, '..', 'ProjectsPage.tsx'), 'utf8')

/** The JSX of the hero action row. */
function heroActionRow(): string {
  const start = source.indexOf('<HeroActionRow')
  const end = source.indexOf('</HeroActionRow>', start)
  expect(start).toBeGreaterThan(-1)
  return source.slice(start, end)
}

describe('projects home: research notes entry', () => {
  it('has a Research Notes button that opens /notes', () => {
    const row = heroActionRow()
    const at = row.indexOf("t('projects.home.actions.researchNotes')")
    expect(at).toBeGreaterThan(-1)
    const button = row.slice(row.lastIndexOf('<Tooltip', at), row.indexOf('</Tooltip>', at))
    expect(button).toContain('title={projectActionTips.researchNotes}')
    expect(button).toContain("onClick={() => navigate('/notes')}")
    expect(button).toContain('icon={<NotePencil size={18} />}')
    expect(source).toContain("researchNotes: t('projects.home.actionTips.researchNotes')")
  })

  it('sits between Read Literature and Reduce Dup/AI', () => {
    const row = heroActionRow()
    const order = ['interpretLiterature', 'researchNotes', 'paperReduce'].map((name) =>
      row.indexOf(`t('projects.home.actions.${name}')`)
    )
    expect(order.every((at) => at > -1)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })
})
