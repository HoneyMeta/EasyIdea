import { loggerService } from '@logger'
import type { ActiveCodingWorkspace, CodingWorkspaceProfile } from '@renderer/types/easyidea'
import type { NotesTreeNode } from '@renderer/types/note'
import type {
  CodeGraphAnalyzeRequest,
  CodeGraphApplySemanticsRequest,
  CodeGraphGetGraphRequest,
  CodeGraphGetNodeRequest,
  CodeGraphImpactRequest,
  CodeGraphPatchFilesRequest,
  CodeGraphSearchRequest,
  CodeGraphWorkspaceRequest
} from '@shared/codeGraph'
import type {
  RemoteTerminalExecResult,
  RemoteWorkspaceDownloadResult,
  RemoteWorkspaceSecretPayload,
  WorkspaceFileStat
} from '@shared/remoteWorkspace'

import { resolveLocalCodingWorkspacePath } from './codingWorkspacePaths'
import { CodingWorkspaceService, createLocalCodingWorkspace } from './CodingWorkspaceService'
import { type CodingRemoteFileWrittenEvent, EVENT_NAMES, EventEmitter } from './EventService'

const logger = loggerService.withContext('CodingWorkspaceGateway')

export interface CodingTerminalSessionInfo {
  id: string
  cwd: string
  shell: string
  pid: number
  createdAt: string
}

export interface CodingTerminalExecOptions {
  timeoutMs?: number
  background?: boolean
  cwd?: string
}

export interface CodingTextDocumentReadResult {
  content: string
  encoding?: string
  mtimeMs?: number
  size?: number
  version?: number
}

export interface CodingTerminalAdapter {
  create(options: { id: string; cwd?: string; shell?: string }): Promise<CodingTerminalSessionInfo>
  write(id: string, data: string): Promise<unknown>
  resize(id: string, cols: number, rows: number): Promise<unknown>
  kill(id: string): Promise<unknown>
  list(): Promise<CodingTerminalSessionInfo[]>
  execInPty(id: string, command: string, options?: CodingTerminalExecOptions): Promise<RemoteTerminalExecResult>
  readBufferClean(id: string, lastN?: number): Promise<string>
  onOutput(callback: (data: { id: string; data: string }) => void): () => void
  onExit(callback: (data: { id: string; code: number | null; signal: string | null }) => void): () => void
}

async function resolveWorkspace(projectId: string, projectDataPath: string): Promise<ActiveCodingWorkspace> {
  if (!projectId || !projectDataPath) {
    return createLocalCodingWorkspace(projectId, projectDataPath)
  }
  return CodingWorkspaceService.resolveActiveWorkspace(projectId, projectDataPath)
}

async function getRemoteProfile(projectId: string, projectDataPath: string): Promise<CodingWorkspaceProfile> {
  const workspace = await resolveWorkspace(projectId, projectDataPath)
  if (workspace.kind !== 'remote' || !workspace.profileId) {
    throw new Error('Current coding workspace is not remote')
  }

  const profile = await CodingWorkspaceService.getProfile(projectId, workspace.profileId)
  if (!profile) {
    throw new Error(`Remote workspace profile not found: ${workspace.profileId}`)
  }
  return profile
}

async function buildCodeGraphWorkspaceRequest(
  projectId: string,
  projectDataPath: string
): Promise<CodeGraphWorkspaceRequest> {
  const workspace = await resolveWorkspace(projectId, projectDataPath)
  return {
    projectId,
    projectDataPath,
    workspaceRoot: workspace.rootPath,
    workspaceKind: workspace.kind
  }
}

async function listLocalDirectory(path: string): Promise<string[]> {
  return window.api.file.listDirectory(path, {
    recursive: false,
    maxDepth: 1,
    includeHidden: true,
    includeFiles: true,
    includeDirectories: true,
    maxEntries: 10000,
    searchPattern: '.'
  })
}

async function readLocalWorkspaceFile(filePath: string): Promise<string> {
  try {
    const fastContent = await window.api.file.readExternal(filePath, false)
    if (!fastContent.includes('\uFFFD')) {
      return fastContent
    }
  } catch {
    // fall through to encoding detection
  }

  return window.api.file.readExternal(filePath, true)
}

export const CodingWorkspaceGateway = {
  async getActiveWorkspace(projectId: string, projectDataPath: string): Promise<ActiveCodingWorkspace> {
    return resolveWorkspace(projectId, projectDataPath)
  },

  async listProfiles(projectId: string) {
    return CodingWorkspaceService.listProfiles(projectId)
  },

  async getSelection(projectId: string) {
    return CodingWorkspaceService.getSelection(projectId)
  },

  async activateLocal(projectId: string) {
    return CodingWorkspaceService.activateLocal(projectId)
  },

  async activateRemote(projectId: string, profileId: string) {
    return CodingWorkspaceService.activateRemote(projectId, profileId)
  },

  async saveProfile(profile: CodingWorkspaceProfile) {
    return CodingWorkspaceService.saveProfile(profile)
  },

  async createProfile(input: Parameters<typeof CodingWorkspaceService.createProfile>[0]) {
    return CodingWorkspaceService.createProfile(input)
  },

  async deleteProfile(projectId: string, profileId: string) {
    return CodingWorkspaceService.deleteProfile(projectId, profileId)
  },

  async saveSecret(profileId: string, payload: RemoteWorkspaceSecretPayload) {
    return CodingWorkspaceService.saveSecret(profileId, payload)
  },

  async deleteSecret(profileId: string) {
    return CodingWorkspaceService.deleteSecret(profileId)
  },

  async ensureWorkspaceRoot(projectId: string, projectDataPath: string): Promise<string> {
    const workspace = await resolveWorkspace(projectId, projectDataPath)
    if (workspace.kind === 'remote' && workspace.profileId) {
      await window.api.remoteWorkspace.mkdir({
        profileId: workspace.profileId,
        dirPath: workspace.rootPath
      })
    } else {
      await window.api.file.mkdir(workspace.rootPath)
    }
    return workspace.rootPath
  },

  async getDirectoryStructureAll(
    projectId: string,
    projectDataPath: string,
    dirPath?: string
  ): Promise<NotesTreeNode[]> {
    const workspace = await resolveWorkspace(projectId, projectDataPath)
    const targetPath = dirPath || workspace.rootPath
    if (workspace.kind === 'remote' && workspace.profileId) {
      return window.api.remoteWorkspace.getDirectoryStructureAll({
        profileId: workspace.profileId,
        dirPath: targetPath
      })
    }
    return window.api.file.getDirectoryStructureAll(targetPath)
  },

  async listDirectory(projectId: string, projectDataPath: string, dirPath: string): Promise<string[]> {
    const workspace = await resolveWorkspace(projectId, projectDataPath)
    if (workspace.kind === 'remote' && workspace.profileId) {
      return window.api.remoteWorkspace.listDirectory({
        profileId: workspace.profileId,
        dirPath
      })
    }
    return listLocalDirectory(dirPath)
  },

  async isDirectory(projectId: string, projectDataPath: string, targetPath: string): Promise<boolean> {
    const workspace = await resolveWorkspace(projectId, projectDataPath)
    if (workspace.kind === 'remote' && workspace.profileId) {
      try {
        await window.api.remoteWorkspace.listDirectory({ profileId: workspace.profileId, dirPath: targetPath })
        return true
      } catch {
        return false
      }
    }
    return window.api.file.isDirectory(targetPath)
  },

  async readFile(projectId: string, projectDataPath: string, filePath: string): Promise<string> {
    const workspace = await resolveWorkspace(projectId, projectDataPath)
    if (workspace.kind === 'remote' && workspace.profileId) {
      return window.api.remoteWorkspace.readFile({
        profileId: workspace.profileId,
        filePath
      })
    }
    return readLocalWorkspaceFile(filePath)
  },

  async statFile(projectId: string, projectDataPath: string, filePath: string): Promise<WorkspaceFileStat> {
    const workspace = await resolveWorkspace(projectId, projectDataPath)
    if (workspace.kind === 'remote' && workspace.profileId) {
      return window.api.remoteWorkspace.statFile({
        profileId: workspace.profileId,
        filePath
      })
    }
    return window.api.file.statExternal(filePath)
  },

  async readTextDocument(
    projectId: string,
    projectDataPath: string,
    filePath: string
  ): Promise<CodingTextDocumentReadResult> {
    const [content, stat] = await Promise.all([
      CodingWorkspaceGateway.readFile(projectId, projectDataPath, filePath),
      CodingWorkspaceGateway.statFile(projectId, projectDataPath, filePath).catch(
        (): WorkspaceFileStat => ({ exists: false })
      )
    ])
    const mtimeMs = stat.exists && !stat.isDirectory ? stat.mtimeMs : undefined
    const size = stat.exists && !stat.isDirectory ? stat.size : undefined
    return {
      content,
      mtimeMs,
      size,
      version: mtimeMs || Date.now()
    }
  },

  async writeFile(projectId: string, projectDataPath: string, filePath: string, content: string): Promise<void> {
    const workspace = await resolveWorkspace(projectId, projectDataPath)
    if (workspace.kind === 'remote' && workspace.profileId) {
      await window.api.remoteWorkspace.writeFile({
        profileId: workspace.profileId,
        filePath,
        content
      })
      const payload: CodingRemoteFileWrittenEvent = {
        projectId,
        projectDataPath,
        profileId: workspace.profileId,
        filePath
      }
      void EventEmitter.emit(EVENT_NAMES.CODING_REMOTE_FILE_WRITTEN, payload)
      return
    }
    await window.api.file.write(filePath, content)
  },

  async mkdir(projectId: string, projectDataPath: string, dirPath: string): Promise<void> {
    const workspace = await resolveWorkspace(projectId, projectDataPath)
    if (workspace.kind === 'remote' && workspace.profileId) {
      await window.api.remoteWorkspace.mkdir({ profileId: workspace.profileId, dirPath })
      return
    }
    await window.api.file.mkdir(dirPath)
  },

  async rename(projectId: string, projectDataPath: string, targetPath: string, newName: string): Promise<void> {
    const workspace = await resolveWorkspace(projectId, projectDataPath)
    if (workspace.kind === 'remote' && workspace.profileId) {
      await window.api.remoteWorkspace.rename({ profileId: workspace.profileId, path: targetPath, newName })
      return
    }

    const isDirectory = await window.api.file.isDirectory(targetPath)
    if (isDirectory) {
      await window.api.file.renameDir(targetPath, newName)
      return
    }
    await window.api.file.rename(targetPath, newName)
  },

  async deletePath(projectId: string, projectDataPath: string, targetPath: string): Promise<void> {
    const workspace = await resolveWorkspace(projectId, projectDataPath)
    if (workspace.kind === 'remote' && workspace.profileId) {
      await window.api.remoteWorkspace.deletePath({ profileId: workspace.profileId, path: targetPath })
      return
    }

    await window.api.file.trashExternalPath(resolveLocalCodingWorkspacePath(workspace.rootPath, targetPath))
  },

  async showInFolder(projectId: string, projectDataPath: string, targetPath: string): Promise<boolean> {
    const workspace = await resolveWorkspace(projectId, projectDataPath)
    if (workspace.kind === 'remote') {
      return false
    }
    await window.api.file.showInFolder(targetPath)
    return true
  },

  async codeGraphStatus(projectId: string, projectDataPath: string) {
    return window.api.codeGraph.status(await buildCodeGraphWorkspaceRequest(projectId, projectDataPath))
  },

  async codeGraphAnalyze(
    projectId: string,
    projectDataPath: string,
    options?: Omit<CodeGraphAnalyzeRequest, keyof CodeGraphWorkspaceRequest>
  ) {
    return window.api.codeGraph.analyze({
      ...(await buildCodeGraphWorkspaceRequest(projectId, projectDataPath)),
      ...options
    })
  },

  async codeGraphGetGraph(
    projectId: string,
    projectDataPath: string,
    options?: Omit<CodeGraphGetGraphRequest, keyof CodeGraphWorkspaceRequest>
  ) {
    return window.api.codeGraph.getGraph({
      ...(await buildCodeGraphWorkspaceRequest(projectId, projectDataPath)),
      ...options
    })
  },

  async codeGraphSearch(
    projectId: string,
    projectDataPath: string,
    options: Omit<CodeGraphSearchRequest, keyof CodeGraphWorkspaceRequest>
  ) {
    return window.api.codeGraph.search({
      ...(await buildCodeGraphWorkspaceRequest(projectId, projectDataPath)),
      ...options
    })
  },

  async codeGraphGetNode(
    projectId: string,
    projectDataPath: string,
    options: Omit<CodeGraphGetNodeRequest, keyof CodeGraphWorkspaceRequest>
  ) {
    return window.api.codeGraph.getNode({
      ...(await buildCodeGraphWorkspaceRequest(projectId, projectDataPath)),
      ...options
    })
  },

  async codeGraphImpact(
    projectId: string,
    projectDataPath: string,
    options?: Omit<CodeGraphImpactRequest, keyof CodeGraphWorkspaceRequest>
  ) {
    return window.api.codeGraph.impact({
      ...(await buildCodeGraphWorkspaceRequest(projectId, projectDataPath)),
      ...options
    })
  },

  async codeGraphPatchFiles(
    projectId: string,
    projectDataPath: string,
    options: Omit<CodeGraphPatchFilesRequest, keyof CodeGraphWorkspaceRequest>
  ) {
    return window.api.codeGraph.patchFiles({
      ...(await buildCodeGraphWorkspaceRequest(projectId, projectDataPath)),
      ...options
    })
  },

  async codeGraphApplySemantics(
    projectId: string,
    projectDataPath: string,
    options: Omit<CodeGraphApplySemanticsRequest, keyof CodeGraphWorkspaceRequest>
  ) {
    return window.api.codeGraph.applySemantics({
      ...(await buildCodeGraphWorkspaceRequest(projectId, projectDataPath)),
      ...options
    })
  },

  async codeGraphDelete(projectId: string, projectDataPath: string) {
    return window.api.codeGraph.delete(await buildCodeGraphWorkspaceRequest(projectId, projectDataPath))
  },

  async uploadLocalEntries(
    projectId: string,
    projectDataPath: string,
    params: {
      sourcePaths: string[]
      targetDir: string
      requireEmptyTarget?: boolean
      excludePatterns?: string[]
      conflictStrategy?: 'overwrite' | 'autoRename'
    }
  ) {
    const profile = await getRemoteProfile(projectId, projectDataPath)
    return window.api.remoteWorkspace.uploadLocalEntries({
      profileId: profile.id,
      sourcePaths: params.sourcePaths,
      targetDir: params.targetDir,
      requireEmptyTarget: params.requireEmptyTarget,
      excludePatterns: params.excludePatterns,
      conflictStrategy: params.conflictStrategy
    })
  },

  async downloadToLocal(
    projectId: string,
    projectDataPath: string,
    params: {
      sourcePaths: string[]
      targetDir: string
      conflictStrategy?: 'overwrite' | 'autoRename'
    }
  ): Promise<RemoteWorkspaceDownloadResult> {
    const profile = await getRemoteProfile(projectId, projectDataPath)
    return window.api.remoteWorkspace.downloadToLocal({
      profileId: profile.id,
      sourcePaths: params.sourcePaths,
      targetDir: params.targetDir,
      conflictStrategy: params.conflictStrategy
    })
  },

  async startIdeSession(projectId: string, projectDataPath: string) {
    const profile = await getRemoteProfile(projectId, projectDataPath)
    return window.api.remoteWorkspace.startIdeSession({ profileId: profile.id })
  },

  async stopIdeSession(projectId: string, projectDataPath: string): Promise<void> {
    const workspace = await resolveWorkspace(projectId, projectDataPath)
    if (workspace.kind !== 'remote' || !workspace.profileId) {
      return
    }
    await window.api.remoteWorkspace.stopIdeSession(workspace.profileId)
  },

  async openFileInIde(projectId: string, projectDataPath: string, filePath: string): Promise<boolean> {
    const workspace = await resolveWorkspace(projectId, projectDataPath)
    if (workspace.kind !== 'remote' || !workspace.profileId) {
      return false
    }

    try {
      await window.api.remoteWorkspace.openFileInIde({
        profileId: workspace.profileId,
        filePath
      })
      return true
    } catch (error) {
      logger.error('Failed to open file in remote IDE', error as Error, { projectId, filePath })
      return false
    }
  },

  createTerminalAdapter(projectId: string, projectDataPath: string): CodingTerminalAdapter {
    return {
      async create(options) {
        const workspace = await resolveWorkspace(projectId, projectDataPath)
        if (workspace.kind === 'remote' && workspace.profileId) {
          return window.api.remoteWorkspace.createTerminal({
            profileId: workspace.profileId,
            id: options.id,
            cwd: options.cwd || workspace.rootPath
          })
        }
        return window.api.terminal.create(options)
      },
      async write(id, data) {
        const workspace = await resolveWorkspace(projectId, projectDataPath)
        if (workspace.kind === 'remote' && workspace.profileId) {
          return window.api.remoteWorkspace.writeTerminal({ profileId: workspace.profileId, id, data })
        }
        return window.api.terminal.write(id, data)
      },
      async resize(id, cols, rows) {
        const workspace = await resolveWorkspace(projectId, projectDataPath)
        if (workspace.kind === 'remote' && workspace.profileId) {
          return window.api.remoteWorkspace.resizeTerminal({ profileId: workspace.profileId, id, cols, rows })
        }
        return window.api.terminal.resize(id, cols, rows)
      },
      async kill(id) {
        const workspace = await resolveWorkspace(projectId, projectDataPath)
        if (workspace.kind === 'remote' && workspace.profileId) {
          return window.api.remoteWorkspace.killTerminal({ profileId: workspace.profileId, id })
        }
        return window.api.terminal.kill(id)
      },
      async list() {
        const workspace = await resolveWorkspace(projectId, projectDataPath)
        if (workspace.kind === 'remote' && workspace.profileId) {
          return window.api.remoteWorkspace.listTerminals(workspace.profileId)
        }
        return window.api.terminal.list()
      },
      async execInPty(id, command, options) {
        const workspace = await resolveWorkspace(projectId, projectDataPath)
        if (workspace.kind === 'remote' && workspace.profileId) {
          return window.api.remoteWorkspace.execTerminal({
            profileId: workspace.profileId,
            id,
            command,
            timeoutMs: options?.timeoutMs,
            background: options?.background,
            cwd: options?.cwd || workspace.rootPath
          })
        }
        return window.api.terminal.execInPty(id, command, options)
      },
      async readBufferClean(id, lastN) {
        const workspace = await resolveWorkspace(projectId, projectDataPath)
        if (workspace.kind === 'remote' && workspace.profileId) {
          return window.api.remoteWorkspace.readTerminal({ profileId: workspace.profileId, id, lastN })
        }
        return window.api.terminal.readBufferClean(id, lastN)
      },
      onOutput(callback) {
        let disposed = false
        let unsubscribe: (() => void) | undefined

        void resolveWorkspace(projectId, projectDataPath)
          .then((workspace) => {
            if (disposed) {
              return
            }
            if (workspace.kind === 'remote' && workspace.profileId) {
              unsubscribe = window.api.remoteWorkspace.onTerminalOutput((payload) => {
                if (payload.profileId === workspace.profileId) {
                  callback({ id: payload.id, data: payload.data })
                }
              })
              return
            }
            unsubscribe = window.api.terminal.onOutput(callback)
          })
          .catch((error) => {
            logger.error('Failed to subscribe terminal output', error as Error, { projectId })
          })

        return () => {
          disposed = true
          unsubscribe?.()
        }
      },
      onExit(callback) {
        let disposed = false
        let unsubscribe: (() => void) | undefined

        void resolveWorkspace(projectId, projectDataPath)
          .then((workspace) => {
            if (disposed) {
              return
            }
            if (workspace.kind === 'remote' && workspace.profileId) {
              unsubscribe = window.api.remoteWorkspace.onTerminalExit((payload) => {
                if (payload.profileId === workspace.profileId) {
                  callback({ id: payload.id, code: payload.code, signal: null })
                }
              })
              return
            }
            unsubscribe = window.api.terminal.onExit(callback)
          })
          .catch((error) => {
            logger.error('Failed to subscribe terminal exit', error as Error, { projectId })
          })

        return () => {
          disposed = true
          unsubscribe?.()
        }
      }
    }
  }
}

export default CodingWorkspaceGateway
