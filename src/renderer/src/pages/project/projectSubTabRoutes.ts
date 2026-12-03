export type ProjectSubTabEntry =
  | {
      kind: 'journal-detail'
      tabId: string
      projectId: string
      journalId: string
    }
  | {
      kind: 'reference-viewer'
      tabId: string
      projectId: string
      referenceId: string
    }

function getProjectPathSegments(pathname: string): string[] {
  return pathname.split(/[?#]/, 1)[0].split('/').filter(Boolean)
}

export function isJournalSubmissionPath(pathname: string): boolean {
  const segments = getProjectPathSegments(pathname)
  return segments[0] === 'project' && segments[2] === 'journals' && segments[3] === 'submit' && Boolean(segments[4])
}

export function isDataHubEditorPath(pathname: string): boolean {
  const segments = getProjectPathSegments(pathname)
  return segments[0] === 'project' && segments[2] === 'datahub' && Boolean(segments[3]) && segments[4] === 'editor'
}

export function parseProjectSubTabPath(pathname: string): ProjectSubTabEntry | null {
  const segments = getProjectPathSegments(pathname)

  if (segments[0] !== 'project' || !segments[1]) {
    return null
  }

  const projectId = segments[1]

  if (segments[2] === 'journals' && segments[3] === 'detail' && segments[4]) {
    return {
      kind: 'journal-detail',
      tabId: `project-journal:${projectId}:${segments[4]}`,
      projectId,
      journalId: segments[4]
    }
  }

  if (segments[2] === 'references' && segments[3] === 'view' && segments[4]) {
    return {
      kind: 'reference-viewer',
      tabId: `project-reference-viewer:${projectId}:${segments[4]}`,
      projectId,
      referenceId: segments[4]
    }
  }

  return null
}

export function shouldHideProjectModuleNav(pathname: string): boolean {
  return isJournalSubmissionPath(pathname) || isDataHubEditorPath(pathname) || Boolean(parseProjectSubTabPath(pathname))
}
