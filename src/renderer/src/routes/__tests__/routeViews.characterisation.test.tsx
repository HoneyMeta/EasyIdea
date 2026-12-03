/**
 * The route table of the main window: which page each address shows, where the redirects go, and that
 * the project pages render inside the project layout. Every page is a stub that names itself, so the
 * recording is only about the table, not about the pages.
 */
import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, Outlet, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { page } = vi.hoisted(() => ({
  page: (name: string) => () => ({ default: () => <div data-testid="page">{name}</div> })
}))

vi.mock('@renderer/components/PageLoading', () => ({ default: () => <div data-testid="loading" /> }))
vi.mock('@renderer/components/ErrorBoundary', () => ({
  ErrorBoundary: ({ children }: { children: ReactNode }) => children
}))
vi.mock('@renderer/pages/enterprise/EnterpriseManagementPage', page('enterprise'))
vi.mock('@renderer/pages/growth/GrowthCenterPage', page('growth'))
vi.mock('@renderer/pages/wizard/InitializationWizardPage', page('wizard'))
vi.mock('@renderer/pages/project/authors/AuthorsPage', page('authors'))
vi.mock('@renderer/pages/project/coding/CodingPage', page('coding'))
vi.mock('@renderer/pages/project/datahub/DataHubEditorPage', page('datahub-editor'))
vi.mock('@renderer/pages/project/datahub/DataHubPage', page('datahub'))
vi.mock('@renderer/pages/project/idea/IdeaPage', page('idea'))
vi.mock('@renderer/pages/project/memory/ProjectMemoryPage', page('memory'))
vi.mock('@renderer/pages/notes/NotesPage', page('notes'))
vi.mock('@renderer/pages/project/ProjectLayout', () => ({
  default: () => (
    <section data-testid="project-layout">
      <Outlet />
    </section>
  )
}))
vi.mock('@renderer/pages/project/git/ProjectGitPage', page('project-git'))
vi.mock('@renderer/pages/project/journals/JournalDetailPage', page('journal-detail'))
vi.mock('@renderer/pages/project/journals/JournalsPage', page('journals'))
vi.mock('@renderer/pages/project/journals/JournalSubmissionPage', page('journal-submission'))
vi.mock('@renderer/pages/project/references/ReferencesPage', page('references'))
vi.mock('@renderer/pages/project/references/ReferenceViewerPage', page('reference-viewer'))
vi.mock('@renderer/pages/project/report/ReportPage', page('report'))
vi.mock('@renderer/pages/project/skills', page('skills'))
vi.mock('@renderer/pages/project/writing/WritingPage', page('writing'))
vi.mock('@renderer/pages/projects/ProjectsPage', page('projects'))
vi.mock('@renderer/pages/quick-docx/QuickDocxPage', page('quick-docx'))
vi.mock('@renderer/pages/settings/SettingsPage', page('settings'))
vi.mock('@renderer/pages/topic-plaza/TopicPlazaPage', page('topic-plaza'))

import RouteViews from '../RouteViews'

function Where() {
  const { pathname } = useLocation()
  return <output data-testid="where">{pathname}</output>
}

/** Opens `address` and reports the page it settles on, the final path and whether the project layout wraps it. */
async function visit(address: string, settlesOnPage = true) {
  render(
    <MemoryRouter initialEntries={[address]}>
      <RouteViews />
      <Where />
    </MemoryRouter>
  )
  if (settlesOnPage) await screen.findByTestId('page')
  else await new Promise((resolve) => setTimeout(resolve, 50))
  return {
    page: screen.queryByTestId('page')?.textContent ?? null,
    path: screen.getByTestId('where').textContent,
    inProject: screen.queryByTestId('project-layout') !== null
  }
}

afterEach(cleanup)

describe('RouteViews', () => {
  it.each([
    ['/wizard', 'wizard', '/wizard', false],
    ['/projects', 'projects', '/projects', false],
    ['/topic-plaza', 'topic-plaza', '/topic-plaza', false],
    ['/', 'projects', '/projects', false],
    ['/quick-docx/QzovZG9jcy9hLmRvY3g', 'quick-docx', '/quick-docx/QzovZG9jcy9hLmRvY3g', false],
    ['/growth', 'growth', '/growth', false],
    // My Notes, opened from the projects home
    ['/notes', 'notes', '/notes', false],
    ['/enterprise', 'enterprise', '/enterprise', false],
    ['/settings', 'settings', '/settings', false],
    ['/settings/provider', 'settings', '/settings/provider', false]
  ])('%s shows %s', async (address, shown, path, inProject) => {
    expect(await visit(address)).toEqual({ page: shown, path, inProject })
  })

  it.each([
    ['/project/p1', 'idea', '/project/p1/idea'],
    ['/project/p1/idea', 'idea', '/project/p1/idea'],
    ['/project/p1/coding', 'coding', '/project/p1/coding'],
    ['/project/p1/writing', 'writing', '/project/p1/writing'],
    ['/project/p1/report', 'report', '/project/p1/report'],
    ['/project/p1/datahub', 'datahub', '/project/p1/datahub'],
    ['/project/p1/datahub/c7', 'datahub-editor', '/project/p1/datahub/c7/editor'],
    ['/project/p1/datahub/c7/editor', 'datahub-editor', '/project/p1/datahub/c7/editor'],
    ['/project/p1/references', 'references', '/project/p1/references'],
    ['/project/p1/references/view/r2', 'reference-viewer', '/project/p1/references/view/r2'],
    ['/project/p1/memory', 'memory', '/project/p1/memory'],
    ['/project/p1/authors', 'authors', '/project/p1/authors'],
    ['/project/p1/git', 'project-git', '/project/p1/git'],
    ['/project/p1/journals', 'journals', '/project/p1/journals'],
    ['/project/p1/journals/detail/j3', 'journal-detail', '/project/p1/journals/detail/j3'],
    ['/project/p1/journals/detail/j3/nature', 'journal-detail', '/project/p1/journals/detail/j3/nature'],
    ['/project/p1/journals/submit/s4', 'journal-submission', '/project/p1/journals/submit/s4'],
    ['/project/p1/skills', 'skills', '/project/p1/skills'],
    ['/project/p1/skills/market/tool', 'skills', '/project/p1/skills/market/tool']
  ])('%s shows %s inside the project layout', async (address, shown, path) => {
    expect(await visit(address)).toEqual({ page: shown, path, inProject: true })
  })

  it.each(['/nowhere', '/project', '/quick-docx', '/project/p1/unknown'])('%s matches no page', async (address) => {
    expect((await visit(address, false)).page).toBeNull()
  })

  // these showed a page until nothing linked to them any more; the pages are deleted
  it.each(['/git', '/openclaw', '/launchpad'])('%s matches no page now', async (address) => {
    expect((await visit(address, false)).page).toBeNull()
  })
})
