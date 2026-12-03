const DEFAULT_PROJECTS_FOLDER_NAME = 'EasyIdeaProjects'
const FALLBACK_PROJECTS_FOLDER_NAME = 'research-projects'
const WINDOWS_NON_SYSTEM_DRIVES = 'DEFGHIJKLMNOPQRSTUVWXYZ'.split('')

export function extractWindowsDriveLetter(filePath: string): string | null {
  const match = filePath.match(/^([A-Za-z]):[\\/]/)
  return match ? match[1].toUpperCase() : null
}

export function getWritableProbePath(candidatePath: string): string {
  const normalized = candidatePath.replace(/[\\/]+$/, '')
  const match = normalized.match(/^(.*[\\/])[^\\/]+$/)

  if (!match) {
    return normalized
  }

  const parentPath = match[1]

  if (/^[A-Za-z]:[\\/]$/.test(parentPath) || parentPath === '/') {
    return parentPath
  }

  return parentPath.replace(/[\\/]+$/, '')
}

function joinPathSegment(basePath: string, segment: string): string {
  const separator = basePath.includes('\\') ? '\\' : '/'
  return `${basePath.replace(/[\\/]+$/, '')}${separator}${segment}`
}

function buildWindowsProjectsRoot(driveLetter: string): string {
  return `${driveLetter}:\\${DEFAULT_PROJECTS_FOLDER_NAME}`
}

export function buildDefaultProjectPathCandidates(filesPath: string): string[] {
  const driveLetter = extractWindowsDriveLetter(filesPath)
  const candidates: string[] = []

  if (driveLetter) {
    if (driveLetter !== 'C') {
      candidates.push(buildWindowsProjectsRoot(driveLetter))
    }

    for (const candidateDrive of WINDOWS_NON_SYSTEM_DRIVES) {
      if (candidateDrive !== driveLetter) {
        candidates.push(buildWindowsProjectsRoot(candidateDrive))
      }
    }
  }

  candidates.push(joinPathSegment(filesPath, FALLBACK_PROJECTS_FOLDER_NAME))

  return [...new Set(candidates)]
}

/**
 * First writable default projects folder (same rule as the projects page's "新建项目" dialog): a
 * non-system drive's EasyIdeaProjects, else <filesPath>/research-projects.
 */
export async function resolveDefaultProjectBasePath(
  filesPath: string,
  hasWritePermission: (probePath: string) => Promise<boolean>
): Promise<string> {
  if (!filesPath) return ''
  const candidates = buildDefaultProjectPathCandidates(filesPath)
  for (const candidate of candidates) {
    try {
      if (await hasWritePermission(getWritableProbePath(candidate))) return candidate
    } catch {
      // try the next candidate
    }
  }
  return candidates[candidates.length - 1] || ''
}
