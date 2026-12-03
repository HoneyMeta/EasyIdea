import type { NotesTreeNode } from '@renderer/types/note'

export interface WorkspaceSearchOptions {
  query: string
  caseSensitive?: boolean
  wholeWord?: boolean
  regexp?: boolean
}

export interface WorkspaceSearchFileEntry {
  path: string
  treePath: string
  name: string
}

export interface WorkspaceSearchRange {
  start: number
  end: number
}

export interface WorkspaceSearchMatch {
  filePath: string
  treePath: string
  fileName: string
  lineNumber: number
  columnNumber: number
  lineText: string
  ranges: WorkspaceSearchRange[]
}

export interface WorkspaceSearchMatcher {
  valid: boolean
  error?: string
  matchLine: (line: string) => WorkspaceSearchRange[]
}

const DEFAULT_EXCLUDED_DIRECTORIES = new Set(['.git', 'node_modules', 'dist', 'build', 'out', '.cache'])

const BINARY_EXTENSIONS = new Set([
  '.7z',
  '.a',
  '.ai',
  '.apk',
  '.avi',
  '.bin',
  '.bmp',
  '.class',
  '.dll',
  '.doc',
  '.docx',
  '.dylib',
  '.eot',
  '.exe',
  '.gif',
  '.gz',
  '.ico',
  '.jar',
  '.jpeg',
  '.jpg',
  '.lockb',
  '.mov',
  '.mp3',
  '.mp4',
  '.o',
  '.otf',
  '.pdf',
  '.png',
  '.ppt',
  '.pptx',
  '.pyc',
  '.rar',
  '.so',
  '.sqlite',
  '.tar',
  '.ttf',
  '.wav',
  '.webm',
  '.webp',
  '.woff',
  '.woff2',
  '.xls',
  '.xlsx',
  '.zip'
])

function getPathSegments(pathValue: string): string[] {
  return pathValue.split(/[\\/]+/).filter(Boolean)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function getFileExtension(pathValue: string): string {
  const baseName = getPathSegments(pathValue).pop() || ''
  const lastDotIndex = baseName.lastIndexOf('.')
  if (lastDotIndex <= 0) {
    return ''
  }
  return baseName.slice(lastDotIndex).toLowerCase()
}

function getBaseName(pathValue: string): string {
  return getPathSegments(pathValue).pop() || pathValue
}

function shouldSkipNode(node: NotesTreeNode): boolean {
  const pathSegments = getPathSegments(node.treePath || node.externalPath)
  return pathSegments.some((segment) => DEFAULT_EXCLUDED_DIRECTORIES.has(segment))
}

export function flattenWorkspaceFiles(nodes: NotesTreeNode[]): WorkspaceSearchFileEntry[] {
  const result: WorkspaceSearchFileEntry[] = []

  const walk = (entries: NotesTreeNode[]) => {
    for (const entry of entries) {
      if (shouldSkipNode(entry)) {
        continue
      }

      if (entry.type === 'folder') {
        walk(entry.children || [])
        continue
      }

      if (entry.type !== 'file') {
        continue
      }

      result.push({
        path: entry.externalPath,
        treePath: entry.treePath || entry.externalPath,
        name: getBaseName(entry.externalPath)
      })
    }
  }

  walk(nodes)
  return result
}

export function isProbablyTextFile(pathValue: string): boolean {
  const extension = getFileExtension(pathValue)
  if (!extension) {
    return true
  }
  return !BINARY_EXTENSIONS.has(extension)
}

export function createWorkspaceSearchMatcher(options: WorkspaceSearchOptions): WorkspaceSearchMatcher {
  const query = options.query.trim()
  if (!query) {
    return {
      valid: false,
      error: 'empty-query',
      matchLine: () => []
    }
  }

  let expression: RegExp
  try {
    const pattern = options.regexp ? query : escapeRegExp(query)
    const wrappedPattern = options.wholeWord ? `\\b(?:${pattern})\\b` : pattern
    expression = new RegExp(wrappedPattern, options.caseSensitive ? 'g' : 'gi')
  } catch {
    return {
      valid: false,
      error: 'invalid-regexp',
      matchLine: () => []
    }
  }

  return {
    valid: true,
    matchLine: (line: string) => {
      const ranges: WorkspaceSearchRange[] = []
      const matcher = new RegExp(expression.source, expression.flags)
      let match: RegExpExecArray | null = null

      while ((match = matcher.exec(line))) {
        const matchText = match[0] ?? ''
        if (!matchText) {
          matcher.lastIndex += 1
          continue
        }

        ranges.push({
          start: match.index,
          end: match.index + matchText.length
        })
      }

      return ranges
    }
  }
}

export function searchFileContent(
  content: string,
  file: WorkspaceSearchFileEntry,
  matcher: WorkspaceSearchMatcher,
  limits?: { maxMatchesPerFile?: number; maxMatches?: number }
): WorkspaceSearchMatch[] {
  if (!matcher.valid) {
    return []
  }

  const maxMatchesPerFile = Math.max(1, limits?.maxMatchesPerFile ?? 50)
  const maxMatches = Math.max(1, limits?.maxMatches ?? Number.MAX_SAFE_INTEGER)
  const lines = content.split(/\r?\n/)
  const matches: WorkspaceSearchMatch[] = []

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    if (matches.length >= maxMatchesPerFile || matches.length >= maxMatches) {
      break
    }

    const lineText = lines[lineIndex]
    const ranges = matcher.matchLine(lineText)
    if (ranges.length === 0) {
      continue
    }

    matches.push({
      filePath: file.path,
      treePath: file.treePath,
      fileName: file.name,
      lineNumber: lineIndex + 1,
      columnNumber: ranges[0].start + 1,
      lineText,
      ranges
    })
  }

  return matches
}
