/**
 * Which top tab a route belongs to, and the icon of each kind of tab.
 *
 * Tab ids: 'home' (projects list), 'project:<id>' (a project, whatever module it shows),
 * 'project-journal:<project>:<journal>', 'project-submit:<project>:<session>',
 * 'project-reference-viewer:<project>:<reference>', the datahub and quick-docx ids, and for any
 * other page its first path segment ('settings', 'growth', ...).
 */
import {
  Database,
  FileDoc,
  FileMagnifyingGlass,
  FileText,
  Gear,
  House,
  Kanban,
  Monitor,
  Notepad,
  OfficeChair,
  Trophy
} from '@phosphor-icons/react'
import { getDataHubTabIdFromPath, parseDataHubTabId } from '@renderer/pages/project/datahub/datahubTabs'
import {
  getQuickDocxTabId,
  isQuickDocxTabId,
  QUICK_DOCX_ROUTE_SEGMENT
} from '@renderer/services/docxOpen/quickDocxRoute'
import type { Tab } from '@renderer/store/tabs'
import type { ReactNode } from 'react'

/** Path without its query and hash. */
export const pathnameOf = (path: string) => path.split(/[?#]/, 1)[0] || path

/** The projects list is the home tab. */
export const isHomePathname = (pathname: string) => pathname === '/' || pathname === '/projects'

/** Project pages that get a tab of their own: /project/:id/<area>/<kind>/:recordId → `<prefix>:id:recordId`. */
const PROJECT_SUB_PAGES: Array<{ area: string; kind: string; prefix: string }> = [
  { area: 'references', kind: 'view', prefix: 'project-reference-viewer' },
  { area: 'journals', kind: 'submit', prefix: 'project-submit' },
  { area: 'journals', kind: 'detail', prefix: 'project-journal' }
]

export function tabIdForPath(path: string): string {
  const pathname = pathnameOf(path)
  if (isHomePathname(pathname)) return 'home'
  const [, first, second, third, fourth, fifth] = pathname.split('/')
  const datahub = getDataHubTabIdFromPath(pathname)
  if (datahub) return datahub
  if (first === QUICK_DOCX_ROUTE_SEGMENT && second) return getQuickDocxTabId(second)
  if (first === 'project' && second) {
    const page = PROJECT_SUB_PAGES.find(({ area, kind }) => third === area && fourth === kind)
    return page && fifth ? `${page.prefix}:${second}:${fifth}` : `project:${second}`
  }
  return first
}

/** The record ids the tabs refer to, so their titles can be looked up. */
export function recordsOfTabs(tabs: Tab[]) {
  const sets = {
    projects: new Set<string>(),
    sessions: new Set<string>(),
    charts: new Set<string>(),
    references: new Set<string>()
  }
  for (const { id } of tabs) {
    const [kind, first, second] = id.split(':')
    if (kind === 'project' && id.length > 'project:'.length) sets.projects.add(id.slice('project:'.length))
    if (['project-submit', 'project-journal', 'project-reference-viewer'].includes(kind) && first)
      sets.projects.add(first)
    if (kind === 'project-submit' && second) sets.sessions.add(second)
    if (kind === 'project-reference-viewer' && second) sets.references.add(second)
    const chart = parseDataHubTabId(id)?.itemId
    if (chart) sets.charts.add(chart)
  }
  return {
    projects: [...sets.projects],
    sessions: [...sets.sessions],
    charts: [...sets.charts],
    references: [...sets.references]
  }
}

const icon14 = { size: 14 }

/** Icons of the tabs of fixed pages. */
const PAGE_ICONS: Record<string, ReactNode> = {
  home: <House {...icon14} />,
  settings: <Gear {...icon14} />,
  notes: <Notepad {...icon14} />,
  growth: <Trophy {...icon14} />,
  enterprise: <OfficeChair {...icon14} />
}

export function iconForTab(tabId: string): ReactNode {
  if (tabId.startsWith('project-journal:')) return <FileMagnifyingGlass {...icon14} />
  if (tabId.startsWith('project-reference-viewer:')) return <FileText {...icon14} />
  if (parseDataHubTabId(tabId)) return <Database {...icon14} />
  if (tabId.startsWith('project-submit:')) return <Monitor {...icon14} />
  if (isQuickDocxTabId(tabId)) return <FileDoc {...icon14} />
  if (tabId.startsWith('project:')) return <Kanban {...icon14} />
  return PAGE_ICONS[tabId] ?? null
}
