import { ErrorBoundary } from '@renderer/components/ErrorBoundary'
import PageLoading from '@renderer/components/PageLoading'
import type { FC } from 'react'
import { lazy, Suspense } from 'react'
import { Navigate, type RouteObject, useRoutes } from 'react-router-dom'

const EnterpriseManagementPage = lazy(() => import('@renderer/pages/enterprise/EnterpriseManagementPage'))
const GrowthCenterPage = lazy(() => import('@renderer/pages/growth/GrowthCenterPage'))
const InitializationWizardPage = lazy(() => import('@renderer/pages/wizard/InitializationWizardPage'))
const AuthorsPage = lazy(() => import('@renderer/pages/project/authors/AuthorsPage'))
const CodingPage = lazy(() => import('@renderer/pages/project/coding/CodingPage'))
const DataHubEditorPage = lazy(() => import('@renderer/pages/project/datahub/DataHubEditorPage'))
const DataHubPage = lazy(() => import('@renderer/pages/project/datahub/DataHubPage'))
const IdeaPage = lazy(() => import('@renderer/pages/project/idea/IdeaPage'))
const NotesPage = lazy(() => import('@renderer/pages/notes/NotesPage'))
const ProjectMemoryPage = lazy(() => import('@renderer/pages/project/memory/ProjectMemoryPage'))
const ProjectLayout = lazy(() => import('@renderer/pages/project/ProjectLayout'))
const ProjectGitPage = lazy(() => import('@renderer/pages/project/git/ProjectGitPage'))
const JournalDetailPage = lazy(() => import('@renderer/pages/project/journals/JournalDetailPage'))
const JournalsPage = lazy(() => import('@renderer/pages/project/journals/JournalsPage'))
const JournalSubmissionPage = lazy(() => import('@renderer/pages/project/journals/JournalSubmissionPage'))
const ReferencesPage = lazy(() => import('@renderer/pages/project/references/ReferencesPage'))
const ReferenceViewerPage = lazy(() => import('@renderer/pages/project/references/ReferenceViewerPage'))
const ReportPage = lazy(() => import('@renderer/pages/project/report/ReportPage'))
const SkillsPage = lazy(() => import('@renderer/pages/project/skills'))
const WritingPage = lazy(() => import('@renderer/pages/project/writing/WritingPage'))
const ProjectsPage = lazy(() => import('@renderer/pages/projects/ProjectsPage'))
const QuickDocxPage = lazy(() => import('@renderer/pages/quick-docx/QuickDocxPage'))
const SettingsPage = lazy(() => import('@renderer/pages/settings/SettingsPage'))
const TopicPlazaPage = lazy(() => import('@renderer/pages/topic-plaza/TopicPlazaPage'))

const routeObjects: RouteObject[] = [
  { path: '/wizard', element: <InitializationWizardPage /> },
  { path: '/projects', element: <ProjectsPage /> },
  { path: '/topic-plaza', element: <TopicPlazaPage /> },
  {
    path: '/project/:id',
    element: <ProjectLayout />,
    children: [
      { index: true, element: <Navigate to="idea" replace /> },
      { path: 'idea', element: <IdeaPage /> },
      { path: 'coding', element: <CodingPage /> },
      { path: 'writing', element: <WritingPage /> },
      { path: 'report', element: <ReportPage /> },
      { path: 'datahub', element: <DataHubPage /> },
      { path: 'datahub/:itemId', element: <Navigate to="editor" replace /> },
      { path: 'datahub/:itemId/editor', element: <DataHubEditorPage /> },
      { path: 'references', element: <ReferencesPage /> },
      { path: 'references/view/:referenceId', element: <ReferenceViewerPage /> },
      { path: 'memory', element: <ProjectMemoryPage /> },
      { path: 'authors', element: <AuthorsPage /> },
      { path: 'git', element: <ProjectGitPage /> },
      { path: 'journals', element: <JournalsPage /> },
      { path: 'journals/detail/:journalId/:journalSlug?', element: <JournalDetailPage /> },
      { path: 'journals/submit/:sessionId', element: <JournalSubmissionPage /> },
      { path: 'skills/*', element: <SkillsPage /> }
    ]
  },
  { path: '/', element: <Navigate to="/projects" replace /> },
  // .docx opened from Explorer/Finder outside every project (see services/docxOpen/quickDocxRoute)
  { path: '/quick-docx/:encodedPath', element: <QuickDocxPage /> },
  { path: '/notes', element: <NotesPage /> },
  { path: '/growth', element: <GrowthCenterPage /> },
  { path: '/enterprise', element: <EnterpriseManagementPage /> },
  { path: '/settings/*', element: <SettingsPage /> }
]

export type RouteViewsLocation = Parameters<typeof useRoutes>[1]

const RouteViews: FC<{ location?: RouteViewsLocation }> = ({ location }) => {
  const element = useRoutes(routeObjects, location)

  return (
    <ErrorBoundary>
      <Suspense fallback={<PageLoading />}>{element}</Suspense>
    </ErrorBoundary>
  )
}

export default RouteViews
