/**
 * Where the user "stays" in the main window, as told to ResearchClaw: the label and the prompt context for
 * each live route (projects list, the project modules and sub pages, settings, other pages), and how an
 * entity on the page is added to it.
 */
import i18n from '@renderer/i18n'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const rows = vi.hoisted(() => ({
  projects: new Map<string, { name?: string }>(),
  datahub_items: new Map<string, { name?: string; type?: string }>(),
  journal_submission_sessions: new Map<string, { journalName?: string }>(),
  references: new Map<string, { title?: string }>()
}))

vi.mock('@renderer/databases', () => {
  const table = (name: keyof typeof rows) => ({ get: async (id: string) => rows[name].get(id) })
  return {
    default: {
      projects: table('projects'),
      datahub_items: table('datahub_items'),
      journal_submission_sessions: table('journal_submission_sessions'),
      references: table('references')
    }
  }
})

import { applyStayContextEntity, resolveResearchClawStayContext } from '../ResearchClawStayContextService'

let previousLanguage: string
beforeAll(async () => {
  previousLanguage = i18n.language
  await i18n.changeLanguage('zh-CN')
})
afterAll(async () => {
  await i18n.changeLanguage(previousLanguage)
})

beforeEach(() => {
  for (const table of Object.values(rows)) table.clear()
  rows.projects.set('p1', { name: '  铸件缺陷检测  ' })
  rows.datahub_items.set('d1', { name: '混淆矩阵', type: 'figure' })
  rows.datahub_items.set('d2', { name: ' ', type: 'table' })
  rows.journal_submission_sessions.set('s1', { journalName: 'IEEE TII' })
  rows.references.set('r1', { title: 'A paper' })
})

const LIVE_ROUTES = [
  '',
  '/',
  '/projects',
  '/project/p1',
  '/project/p1/idea',
  '/project/p1/coding',
  '/project/p1/writing',
  '/project/p1/report',
  '/project/p1/datahub',
  '/project/p1/references',
  '/project/p1/memory',
  '/project/p1/authors',
  '/project/p1/git',
  '/project/p1/journals',
  '/project/p1/skills/list',
  '/project/p9/idea',
  '/project/p1/datahub/d1/editor',
  '/project/p1/datahub/d2/editor',
  '/project/p1/datahub/d9/editor',
  '/project/p1/journals/submit/s1',
  '/project/p1/journals/submit/s9',
  '/project/p1/journals/detail/j1/Nature%20Communications',
  '/project/p1/journals/detail/j1',
  '/project/p1/references/view/r1',
  '/project/p1/references/view/r9',
  '/project/p1/%E6%A8%A1%E5%9D%97',
  '/settings',
  '/settings/general',
  '/settings/provider',
  '/settings/mcp/servers',
  '/settings/research-claw',
  '/settings/%E5%85%B3%E4%BA%8E',
  '/growth',
  '/enterprise',
  '/topic-plaza',
  '/wizard',
  '/quick-docx/C%3A%2Fdocs%2Fa.docx',
  '/settings/%E0%A4%A'
]

describe('resolveResearchClawStayContext', () => {
  it.each(LIVE_ROUTES)('%s', async (route) => {
    const context = await resolveResearchClawStayContext(route)
    expect(context).toMatchSnapshot()
  })
})

describe('in the English interface', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en-US')
  })
  afterAll(async () => {
    await i18n.changeLanguage('zh-CN')
  })

  it('names the places in English', async () => {
    rows.projects.set('p1', { name: 'Casting defects & <more>' })
    rows.datahub_items.set('d1', { name: 'Confusion matrix', type: 'figure' })
    const label = async (route: string) => (await resolveResearchClawStayContext(route)).label
    expect(await label('/projects')).toBe('Projects')
    expect(await label('/notes')).toBe('My Notes')
    expect(await label('/settings/provider')).toBe('Settings / Models')
    expect(await label('/project/p1/writing')).toBe('Project “Casting defects & <more>” / Writing')
    expect(await label('/project/p1/datahub/d1/editor')).toBe(
      'Project “Casting defects & <more>” / Figure “Confusion matrix” editor'
    )
    for (const route of LIVE_ROUTES.filter((route) => !route.includes('%') && !route.includes('/s1'))) {
      expect(await label(route)).not.toMatch(/\p{Script=Han}/u)
    }
  })
})

describe('applyStayContextEntity', () => {
  it('appends the entity to the label and rebuilds the prompt', async () => {
    const page = await resolveResearchClawStayContext('/project/p1/writing')
    const withEntity = applyStayContextEntity(page, { entityType: 'file', entityId: 'f1', entityLabel: '  main.tex ' })
    expect(withEntity).toMatchSnapshot()
  })

  it('clears the entity when given none, keeping the label', async () => {
    const page = await resolveResearchClawStayContext('/project/p1/idea')
    expect(applyStayContextEntity(page, null)).toEqual({
      ...page,
      entityType: null,
      entityId: null,
      entityLabel: null
    })
    expect(applyStayContextEntity(page, { entityLabel: '   ' }).label).toBe(page.label)
  })

  it('a context without a label stays without a prompt', () => {
    const bare = {
      route: null,
      moduleKey: null,
      projectId: null,
      projectLabel: null,
      entityType: null,
      entityId: null,
      entityLabel: null,
      label: null,
      promptContext: null
    }
    expect(applyStayContextEntity(bare, { entityLabel: 'x' })).toEqual({ ...bare, entityLabel: 'x' })
  })
})
