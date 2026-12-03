/**
 * Tab titles: project, journal, chart and reference names come from the database (live), fixed
 * pages use their title label.
 */
import { db } from '@renderer/databases'
import { getTitleLabel } from '@renderer/i18n/label'
import { parseDataHubTabId } from '@renderer/pages/project/datahub/datahubTabs'
import { getFileBaseName, isQuickDocxTabId, parseQuickDocxTabId } from '@renderer/services/docxOpen/quickDocxRoute'
import type { Tab } from '@renderer/store/tabs'
import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { pathnameOf, recordsOfTabs } from './tabIdentity'

type Names = Record<string, string>

/** id → name for the given ids, as `load` reads them; kept up to date with the database. */
function useNames(
  ids: string[],
  load: (ids: string[]) => Promise<Array<[string, string]>>,
  extra?: unknown
): Names | undefined {
  return useLiveQuery(
    async () => (ids.length ? Object.fromEntries(await load(ids)) : {}),
    // `load` is a new function every render; what it reads is decided by the ids (and the language)
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [ids, extra]
  )
}

export function useTabTitles(tabs: Tab[]) {
  const { t } = useTranslation()
  const records = useMemo(() => recordsOfTabs(tabs), [tabs])
  const projects = useNames(records.projects, async (ids) =>
    (await db.projects.where('id').anyOf(ids).toArray()).map((row): [string, string] => [row.id, row.name])
  )
  const journals = useNames(records.sessions, async (ids) =>
    (await db.journal_submission_sessions.where('id').anyOf(ids).toArray()).map((row): [string, string] => [
      row.id,
      row.journalName
    ])
  )
  const untitledChart = t('tabContainer.untitledChart')
  const charts = useNames(
    records.charts,
    async (ids) =>
      (await db.datahub_items.where('id').anyOf(ids).toArray()).map((row): [string, string] => [
        row.id,
        row.name?.trim() || untitledChart
      ]),
    untitledChart
  )
  const viewerTitle = t('tabContainer.referenceViewer')
  const references = useNames(
    records.references,
    async (ids) =>
      (await db.references.where('id').anyOf(ids).toArray()).map((row): [string, string] => [
        row.id,
        row.title?.trim() || viewerTitle
      ]),
    viewerTitle
  )

  return (tabId: string): string => {
    const [kind, first, second] = tabId.split(':')
    switch (kind) {
      case 'project-journal': {
        // the journal's name is the last path segment, as a slug
        const path = tabs.find((tab) => tab.id === tabId)?.path || ''
        const slug = pathnameOf(path).split('/').pop() || ''
        const journal = decodeURIComponent(slug).replace(/-/g, ' ').trim() || t('tabContainer.journalDetail')
        const project = projects?.[first]
        return project ? `${journal} | ${project}` : journal
      }
      case 'project-submit': {
        const name = journals?.[second]
        return name ? t('tabContainer.aiSubmissionWith', { name }) : t('tabContainer.aiSubmission')
      }
      case 'project-reference-viewer':
        return references?.[second] || viewerTitle
      case 'project':
        return projects?.[tabId.slice('project:'.length)] || t('projects.title')
      case 'enterprise':
        return t('tabContainer.enterpriseManagement')
    }
    if (isQuickDocxTabId(tabId)) {
      const file = parseQuickDocxTabId(tabId)
      return (file && getFileBaseName(file)) || t('quickDocx.badge')
    }
    const chart = parseDataHubTabId(tabId)
    if (chart) return charts?.[chart.itemId] || untitledChart
    return getTitleLabel(tabId)
  }
}
