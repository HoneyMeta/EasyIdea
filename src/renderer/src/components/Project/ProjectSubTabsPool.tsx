import { JournalDetailPageContent } from '@renderer/pages/project/journals/JournalDetailPage'
import { parseProjectSubTabPath, type ProjectSubTabEntry } from '@renderer/pages/project/projectSubTabRoutes'
import { ReferenceViewerPageContent } from '@renderer/pages/project/references/ReferenceViewerPage'
import { useAppSelector } from '@renderer/store'
import { useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import styled from 'styled-components'

const ProjectSubTabsPool: React.FC = () => {
  const tabs = useAppSelector((state) => state.tabs.tabs)
  const location = useLocation()

  const activeEntry = useMemo(() => parseProjectSubTabPath(location.pathname), [location.pathname])

  const entries = useMemo(() => {
    const entryMap = new Map<string, ProjectSubTabEntry>()

    tabs.forEach((tab) => {
      const parsed = parseProjectSubTabPath(tab.path)

      if (parsed) {
        entryMap.set(parsed.tabId, parsed)
      }
    })

    if (activeEntry) {
      entryMap.set(activeEntry.tabId, activeEntry)
    }

    return Array.from(entryMap.values())
  }, [activeEntry, tabs])

  if (entries.length === 0) {
    return null
  }

  return (
    <PoolContainer
      $active={Boolean(activeEntry)}
      aria-hidden={!activeEntry}
      data-tab-scroll-guard="project-sub-tabs-pool">
      {entries.map((entry) => {
        const isActive = activeEntry?.tabId === entry.tabId

        return (
          <ProjectSubTabFrame key={entry.tabId} $active={Boolean(isActive)} aria-hidden={!isActive}>
            {entry.kind === 'journal-detail' ? (
              <JournalDetailPageContent projectId={entry.projectId} journalId={entry.journalId} />
            ) : (
              <ReferenceViewerPageContent projectId={entry.projectId} referenceId={entry.referenceId} />
            )}
          </ProjectSubTabFrame>
        )
      })}
    </PoolContainer>
  )
}

const PoolContainer = styled.div<{ $active: boolean }>`
  position: absolute; inset: 0; z-index: ${({ $active }) => ($active ? 0 : -1)}; overflow: hidden;
  overflow-anchor: none; pointer-events: ${({ $active }) => ($active ? 'auto' : 'none')};
  visibility: ${({ $active }) => ($active ? 'visible' : 'hidden')};
`

const ProjectSubTabFrame = styled.div<{ $active: boolean }>`
  position: absolute; inset: 0; display: flex; flex-direction: column; width: 100%;
  height: 100%; min-width: 0; min-height: 0; opacity: ${({ $active }) => ($active ? 1 : 0)};
  pointer-events: ${({ $active }) => ($active ? 'auto' : 'none')};
  visibility: ${({ $active }) => ($active ? 'visible' : 'hidden')};

  > * { flex: 1; width: 100%; min-width: 0; min-height: 0; }
`

export default ProjectSubTabsPool
