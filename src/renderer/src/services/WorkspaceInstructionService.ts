import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import type { WorkspaceInstruction } from '@renderer/types'

const logger = loggerService.withContext('WorkspaceInstructionService')

function normalizePath(pathValue: string): string {
  const normalized = pathValue.replace(/\\/g, '/').replace(/\/+/g, '/').trim()
  if (/^[A-Za-z]:$/.test(normalized)) {
    return `${normalized}/`
  }
  if (normalized.length > 3 && /^[A-Za-z]:\/$/.test(normalized)) {
    return normalized.replace(/\/+$/, '/')
  }
  return normalized.replace(/\/+$/, '')
}

export function joinWorkspacePath(basePath: string, entry: string): string {
  const normalizedBase = normalizePath(basePath)
  if (!normalizedBase) {
    return entry
  }
  return `${normalizedBase}/${entry}`.replace(/\/+/g, '/').replace(/^([A-Za-z]:)\//, '$1/')
}

function getParentPath(currentPath: string): string | null {
  const normalizedPath = normalizePath(currentPath)
  if (!normalizedPath || normalizedPath === '/') {
    return null
  }
  if (/^[A-Za-z]:\/$/.test(normalizedPath)) {
    return null
  }

  const lastSeparatorIndex = normalizedPath.lastIndexOf('/')
  if (lastSeparatorIndex < 0) {
    return null
  }

  const parent = normalizedPath.slice(0, lastSeparatorIndex)
  if (!parent) {
    return '/'
  }
  if (/^[A-Za-z]:$/.test(parent)) {
    return `${parent}/`
  }
  return parent
}

function buildAncestorPaths(rootPath: string): string[] {
  const paths: string[] = []
  let currentPath = normalizePath(rootPath)

  while (currentPath) {
    paths.push(currentPath)
    const parentPath = getParentPath(currentPath)
    if (!parentPath || parentPath === currentPath) {
      break
    }
    currentPath = parentPath
  }

  return paths
}

async function readTextIfExists(pathValue: string): Promise<string | null> {
  try {
    const content = await window.api.fs.readText(pathValue)
    const trimmed = content.trim()
    return trimmed || null
  } catch {
    return null
  }
}

export async function resolveWorkspaceRoot(options: {
  projectId?: string
  workspaceRoot?: string
}): Promise<string | null> {
  if (options.workspaceRoot?.trim()) {
    try {
      return normalizePath(await window.api.resolvePath(options.workspaceRoot.trim()))
    } catch {
      return normalizePath(options.workspaceRoot.trim())
    }
  }

  if (!options.projectId) {
    return null
  }

  const project = await db.projects.get(options.projectId)
  const projectDataPath = project?.dataPath?.trim()
  if (!projectDataPath) {
    return null
  }

  let resolvedProjectDataPath = projectDataPath
  try {
    resolvedProjectDataPath = await window.api.resolvePath(projectDataPath)
  } catch (error) {
    logger.warn('Failed to resolve project data path, using original path', {
      projectId: options.projectId,
      projectDataPath,
      error: error instanceof Error ? error.message : String(error)
    })
  }

  try {
    const repoInfo = await window.api.git.getRepoInfo(resolvedProjectDataPath)
    if (repoInfo?.isRepo && repoInfo.rootPath) {
      return normalizePath(repoInfo.rootPath)
    }
  } catch (error) {
    logger.warn('Failed to resolve Git workspace root, falling back to project data path', {
      projectId: options.projectId,
      projectDataPath: resolvedProjectDataPath,
      error: error instanceof Error ? error.message : String(error)
    })
  }

  return normalizePath(resolvedProjectDataPath)
}

export const WorkspaceInstructionService = {
  async load(options: { projectId?: string; workspaceRoot?: string }): Promise<{
    workspaceRoot: string | null
    instructions: WorkspaceInstruction[]
  }> {
    const workspaceRoot = await resolveWorkspaceRoot(options)
    if (!workspaceRoot) {
      return {
        workspaceRoot: null,
        instructions: []
      }
    }

    const instructions: WorkspaceInstruction[] = []
    const ancestorPaths = buildAncestorPaths(workspaceRoot)

    for (const ancestorPath of ancestorPaths) {
      const agentsPath = joinWorkspacePath(ancestorPath, 'AGENTS.md')
      const agentsContent = await readTextIfExists(agentsPath)
      if (agentsContent) {
        instructions.push({
          filename: 'AGENTS.md',
          name: 'AGENTS.md',
          description: 'Workspace instructions discovered from AGENTS.md',
          content: agentsContent,
          format: 'agents-md',
          origin: 'workspace-agents',
          originPath: agentsPath
        })
      }
    }

    const claudePath = joinWorkspacePath(workspaceRoot, 'CLAUDE.md')
    const claudeContent = await readTextIfExists(claudePath)
    if (claudeContent) {
      instructions.push({
        filename: 'CLAUDE.md',
        name: 'CLAUDE.md',
        description: 'Workspace instructions discovered from CLAUDE.md',
        content: claudeContent,
        format: 'claude-md',
        origin: 'workspace-claude',
        originPath: claudePath
      })
    }

    return {
      workspaceRoot,
      instructions
    }
  }
}
