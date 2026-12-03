import { JournalSubmissionPageContent } from '@renderer/pages/project/journals/JournalSubmissionPage'
import { stopSubmissionAutomation } from '@renderer/pages/project/journals/journalSubmissionRuntime'
import { useAppSelector } from '@renderer/store'
import { useEffect, useMemo, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import styled from 'styled-components'

interface SubmissionTabEntry {
  tabId: string

  projectId: string

  sessionId: string
}

function parseSubmissionTabId(tabId: string): SubmissionTabEntry | null {
  if (!tabId.startsWith('project-submit:')) {
    return null
  }

  const parts = tabId.split(':')

  if (parts.length < 3 || !parts[1] || !parts[2]) {
    return null
  }

  return {
    tabId,

    projectId: parts[1],

    sessionId: parts[2]
  }
}

function parseSubmissionPath(pathname: string): SubmissionTabEntry | null {
  const segments = pathname.split('/').filter(Boolean)

  if (segments.length < 5) {
    return null
  }

  if (segments[0] !== 'project' || segments[2] !== 'journals' || segments[3] !== 'submit') {
    return null
  }

  const projectId = segments[1]

  const sessionId = segments[4]

  if (!projectId || !sessionId) {
    return null
  }

  return {
    tabId: `project-submit:${projectId}:${sessionId}`,

    projectId,

    sessionId
  }
}

const JournalSubmissionTabsPool: React.FC = () => {
  const tabs = useAppSelector((state) => state.tabs.tabs)

  const location = useLocation()

  const activeEntry = useMemo(() => parseSubmissionPath(location.pathname), [location.pathname])

  const submissionEntries = useMemo(() => {
    const entryMap = new Map<string, SubmissionTabEntry>()

    tabs.forEach((tab) => {
      const parsed = parseSubmissionTabId(tab.id)

      if (parsed) {
        entryMap.set(parsed.tabId, parsed)
      }
    })

    if (activeEntry) {
      entryMap.set(activeEntry.tabId, activeEntry)
    }

    return Array.from(entryMap.values())
  }, [activeEntry, tabs])

  const previousEntriesRef = useRef<SubmissionTabEntry[]>([])

  useEffect(() => {
    const previousEntries = previousEntriesRef.current

    if (previousEntries.length > 0) {
      const currentIds = new Set(submissionEntries.map((entry) => entry.tabId))

      previousEntries

        .filter((entry) => !currentIds.has(entry.tabId))

        .forEach((entry) => {
          void stopSubmissionAutomation(entry.sessionId)
        })
    }

    previousEntriesRef.current = submissionEntries
  }, [submissionEntries])

  if (submissionEntries.length === 0) {
    return null
  }

  return (
    <PoolContainer
      $active={Boolean(activeEntry)}
      aria-hidden={!activeEntry}
      data-tab-scroll-guard="journal-submission-tabs-pool">
      {submissionEntries.map((entry) => {
        const isActive = activeEntry?.tabId === entry.tabId

        return (
          <SubmissionPageFrame
            key={entry.tabId}
            $active={Boolean(isActive)}
            aria-hidden={!isActive}
            data-testid={`submission-page-frame-${entry.sessionId}`}>
            <JournalSubmissionPageContent
              projectId={entry.projectId}
              sessionId={entry.sessionId}
              active={Boolean(isActive)}
            />
          </SubmissionPageFrame>
        )
      })}
    </PoolContainer>
  )
}

const PoolContainer = styled.div<{ $active: boolean }>`

  position: absolute;

  inset: 0;

  z-index: ${({ $active }) => ($active ? 0 : -1)};

  overflow: hidden;

  overflow-anchor: none;

  pointer-events: ${({ $active }) => ($active ? 'auto' : 'none')};

  visibility: ${({ $active }) => ($active ? 'visible' : 'hidden')};

`

const SubmissionPageFrame = styled.div<{ $active: boolean }>`

  position: absolute;

  inset: 0;

  display: flex;

  min-width: 0;

  min-height: 0;

  opacity: ${({ $active }) => ($active ? 1 : 0)};

  visibility: ${({ $active }) => ($active ? 'visible' : 'hidden')};

  pointer-events: ${({ $active }) => ($active ? 'auto' : 'none')};

`

export default JournalSubmissionTabsPool
