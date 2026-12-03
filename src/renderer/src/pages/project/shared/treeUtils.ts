import type { NotesTreeNode } from '@renderer/types/note'

export interface TreeSelectionOptions {
  isDirectory?: boolean
  source?: 'click' | 'contextmenu' | 'keyboard'
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
}

export interface BreadcrumbSegment {
  label: string
  path: string
  isFile: boolean
}

export function normalizeTreePath(filePath?: string | null): string {
  const normalized = (filePath || '').replace(/\\/g, '/').replace(/\/+/g, '/')
  if (!normalized) {
    return ''
  }
  if (normalized === '/' || /^[A-Za-z]:\/$/.test(normalized)) {
    return normalized
  }
  return normalized.replace(/\/+$/, '')
}

export function getTreePathDepth(filePath: string): number {
  return normalizeTreePath(filePath).split('/').filter(Boolean).length
}

export function getFileNameFromPath(filePath: string): string {
  return normalizeTreePath(filePath).split('/').pop() || filePath
}

export function flattenTreeNodes(nodes: NotesTreeNode[]): NotesTreeNode[] {
  return nodes.flatMap((node) => [node, ...(node.children ? flattenTreeNodes(node.children) : [])])
}

export function flattenVisibleTreeNodes(nodes: NotesTreeNode[], expandedPaths: string[]): NotesTreeNode[] {
  const expandedSet = new Set(expandedPaths.map((entryPath) => normalizeTreePath(entryPath)))

  return nodes.flatMap((node) => {
    const normalizedPath = normalizeTreePath(node.externalPath)
    const visibleChildren =
      node.children && expandedSet.has(normalizedPath) ? flattenVisibleTreeNodes(node.children, expandedPaths) : []
    return [node, ...visibleChildren]
  })
}

export function getRangeSelectionPaths(
  nodes: NotesTreeNode[],
  expandedPaths: string[],
  anchorPath: string,
  targetPath: string
): string[] {
  const visibleNodes = flattenVisibleTreeNodes(nodes, expandedPaths)
  const visibleIndexByPath = new Map(
    visibleNodes.map((node, index) => [normalizeTreePath(node.externalPath), index] as const)
  )
  const anchorIndex = visibleIndexByPath.get(normalizeTreePath(anchorPath))
  const targetIndex = visibleIndexByPath.get(normalizeTreePath(targetPath))

  if (anchorIndex === undefined || targetIndex === undefined) {
    return [targetPath]
  }

  const [startIndex, endIndex] = anchorIndex <= targetIndex ? [anchorIndex, targetIndex] : [targetIndex, anchorIndex]
  return visibleNodes.slice(startIndex, endIndex + 1).map((node) => node.externalPath)
}

export function sortSelectionPaths(paths: string[], nodes: NotesTreeNode[], expandedPaths: string[]): string[] {
  const visibleNodes = flattenVisibleTreeNodes(nodes, expandedPaths)
  const indexByPath = new Map(visibleNodes.map((node, index) => [normalizeTreePath(node.externalPath), index] as const))

  return Array.from(new Set(paths)).sort((left, right) => {
    const leftIndex = indexByPath.get(normalizeTreePath(left)) ?? Number.MAX_SAFE_INTEGER
    const rightIndex = indexByPath.get(normalizeTreePath(right)) ?? Number.MAX_SAFE_INTEGER
    if (leftIndex !== rightIndex) {
      return leftIndex - rightIndex
    }
    return left.localeCompare(right)
  })
}

export function collapseNestedSelectionPaths(paths: string[]): string[] {
  const orderedPaths = Array.from(new Set(paths)).sort(
    (left, right) => getTreePathDepth(left) - getTreePathDepth(right) || left.localeCompare(right)
  )
  const keptPaths: string[] = []

  for (const currentPath of orderedPaths) {
    const normalizedCurrentPath = normalizeTreePath(currentPath)
    const coveredByParent = keptPaths.some((keptPath) => {
      const normalizedKeptPath = normalizeTreePath(keptPath)
      return normalizedCurrentPath === normalizedKeptPath || normalizedCurrentPath.startsWith(`${normalizedKeptPath}/`)
    })

    if (!coveredByParent) {
      keptPaths.push(currentPath)
    }
  }

  return keptPaths
}

export function buildSiblingPath(filePath: string, newName: string): string {
  const separator = filePath.includes('\\') && !filePath.includes('/') ? '\\' : '/'
  const parentPath = filePath.replace(/[\\/][^\\/]+$/, '')
  return parentPath ? `${parentPath}${separator}${newName}` : newName
}

export function replacePathPrefix(pathValue: string, sourcePath: string, targetPath: string): string {
  const normalizedPathValue = normalizeTreePath(pathValue)
  const normalizedSourcePath = normalizeTreePath(sourcePath)

  if (normalizedPathValue === normalizedSourcePath) {
    return targetPath
  }

  if (!normalizedPathValue.startsWith(`${normalizedSourcePath}/`)) {
    return pathValue
  }

  const suffix = normalizedPathValue.slice(normalizedSourcePath.length)
  const targetSeparator = targetPath.includes('\\') && !targetPath.includes('/') ? '\\' : '/'
  const normalizedTargetPath = normalizeTreePath(targetPath)
  const nextPath = `${normalizedTargetPath}${suffix}`
  return targetSeparator === '\\' ? nextPath.replace(/\//g, '\\') : nextPath
}

export function getAncestorPaths(
  targetPath: string,
  options?: {
    workspaceRoot?: string | null
    includeSelf?: boolean
  }
): string[] {
  const normalizedTargetPath = normalizeTreePath(targetPath)
  const normalizedWorkspaceRoot = normalizeTreePath(options?.workspaceRoot)
  if (!normalizedTargetPath) {
    return []
  }

  let pivotPath = normalizedTargetPath
  if (!options?.includeSelf) {
    const parentPath = normalizedTargetPath.replace(/\/[^/]+$/, '')
    pivotPath = parentPath === normalizedTargetPath ? '' : parentPath
  }

  if (!pivotPath) {
    return []
  }

  if (normalizedWorkspaceRoot && pivotPath === normalizedWorkspaceRoot && !options?.includeSelf) {
    return []
  }

  const ancestors: string[] = []
  const shouldUseWorkspaceRoot =
    normalizedWorkspaceRoot &&
    (pivotPath === normalizedWorkspaceRoot || pivotPath.startsWith(`${normalizedWorkspaceRoot}/`))

  if (shouldUseWorkspaceRoot) {
    let currentPath = normalizedWorkspaceRoot
    const relativePath = pivotPath.slice(normalizedWorkspaceRoot.length).replace(/^\//, '')
    if (!relativePath) {
      return options?.includeSelf ? [normalizedWorkspaceRoot] : []
    }
    const parts = relativePath.split('/').filter(Boolean)
    for (const part of parts) {
      currentPath = currentPath === '/' ? `/${part}` : `${currentPath}/${part}`
      ancestors.push(currentPath)
    }
    return ancestors
  }

  const parts = pivotPath.split('/').filter(Boolean)
  let currentPath = pivotPath.startsWith('/') ? '/' : ''

  parts.forEach((part, index) => {
    if (!currentPath) {
      currentPath = part
    } else if (currentPath === '/') {
      currentPath = `/${part}`
    } else {
      currentPath = `${currentPath}/${part}`
    }

    if (index < parts.length) {
      ancestors.push(currentPath)
    }
  })

  return ancestors
}

export function ensureExpandedForPath(
  expandedKeys: string[],
  targetPath?: string | null,
  options?: {
    workspaceRoot?: string | null
    includeSelf?: boolean
  }
): string[] {
  if (!targetPath) {
    return expandedKeys
  }
  const nextExpandedKeys = new Set(expandedKeys.map((entryPath) => normalizeTreePath(entryPath)))
  getAncestorPaths(targetPath, options).forEach((entryPath) => {
    if (entryPath) {
      nextExpandedKeys.add(entryPath)
    }
  })
  return Array.from(nextExpandedKeys)
}

export function findTreeNode(nodes: NotesTreeNode[], path: string): NotesTreeNode | null {
  const normalizedPath = normalizeTreePath(path)
  for (const node of nodes) {
    if (normalizeTreePath(node.externalPath) === normalizedPath) {
      return node
    }
    if (node.children) {
      const found = findTreeNode(node.children, path)
      if (found) {
        return found
      }
    }
  }
  return null
}
