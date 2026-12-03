function normalizeWorkspacePathSeparators(value: string): string {
  const normalized = value.replace(/\\/g, '/')
  return normalized.startsWith('//') ? `//${normalized.slice(2).replace(/\/+/g, '/')}` : normalized.replace(/\/+/g, '/')
}

function decodeFileUrlPath(value: string): string {
  if (!/^file:\/\//i.test(value)) {
    return value
  }

  try {
    const url = new URL(value)
    const pathname = decodeURIComponent(url.pathname)
    const normalizedPathname = /^\/[A-Za-z]:\//.test(pathname) ? pathname.slice(1) : pathname
    if (url.hostname && url.hostname !== 'localhost') {
      return `//${url.hostname}${normalizedPathname.startsWith('/') ? normalizedPathname : `/${normalizedPathname}`}`
    }
    return normalizedPathname
  } catch {
    return value
  }
}

function isWindowsDriveAbsolutePath(value: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(value)
}

function isUncPath(value: string): boolean {
  return /^[/\\]{2}[^/\\]/.test(value)
}

function isAbsoluteLocalPath(value: string): boolean {
  return isWindowsDriveAbsolutePath(value) || isUncPath(value) || value.startsWith('/')
}

function joinWorkspacePath(rootPath: string, relativePath: string): string {
  const separator = rootPath.includes('\\') && !rootPath.includes('/') ? '\\' : '/'
  return `${rootPath.replace(/[\\/]+$/, '')}${separator}${relativePath.replace(/^[\\/]+/, '')}`
}

export function resolveLocalCodingWorkspacePath(workspaceRoot: string, targetPath: string): string {
  const rawWorkspaceRoot = String(workspaceRoot || '').trim()
  const rawTargetPath = decodeFileUrlPath(String(targetPath || '').trim())

  if (!rawTargetPath) {
    return rawWorkspaceRoot
  }

  const normalizedWorkspaceRoot = normalizeWorkspacePathSeparators(rawWorkspaceRoot).replace(/\/+$/, '')
  const normalizedTargetPath = normalizeWorkspacePathSeparators(rawTargetPath)

  if (isWindowsDriveAbsolutePath(normalizedWorkspaceRoot) && /^\/[A-Za-z]:\//.test(normalizedTargetPath)) {
    return normalizedTargetPath.slice(1)
  }

  if (
    (isWindowsDriveAbsolutePath(normalizedWorkspaceRoot) || isUncPath(normalizedWorkspaceRoot)) &&
    normalizedTargetPath.startsWith('/') &&
    !normalizedTargetPath.startsWith('//')
  ) {
    return joinWorkspacePath(rawWorkspaceRoot, normalizedTargetPath)
  }

  if (isAbsoluteLocalPath(rawTargetPath)) {
    return rawTargetPath
  }

  return joinWorkspacePath(rawWorkspaceRoot, rawTargetPath)
}
