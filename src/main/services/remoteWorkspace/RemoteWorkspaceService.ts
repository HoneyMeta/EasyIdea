import { createHash } from 'node:crypto'
import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import path from 'node:path'

import { loggerService } from '@logger'
import { IpcChannel } from '@shared/IpcChannel'
import type {
  CodingWorkspaceProfile,
  CodingWorkspaceSelection,
  RemoteTerminalCreateRequest,
  RemoteTerminalExecRequest,
  RemoteTerminalExecResult,
  RemoteTerminalKillRequest,
  RemoteTerminalReadRequest,
  RemoteTerminalResizeRequest,
  RemoteTerminalSessionInfo,
  RemoteTerminalWriteRequest,
  RemoteWorkspaceBrowseDirectoryRequest,
  RemoteWorkspaceBrowseDirectoryResult,
  RemoteWorkspaceConnectionTestRequest,
  RemoteWorkspaceConnectionTestResult,
  RemoteWorkspaceCreateDirectoryRequest,
  RemoteWorkspaceDeleteRequest,
  RemoteWorkspaceDirectoryRequest,
  RemoteWorkspaceDownloadRequest,
  RemoteWorkspaceDownloadResult,
  RemoteWorkspaceFileRequest,
  RemoteWorkspaceRenameRequest,
  RemoteWorkspaceSecretPayload,
  RemoteWorkspaceSelectionRequest,
  RemoteWorkspaceUploadRequest,
  RemoteWorkspaceUploadResult,
  RemoteWorkspaceWriteFileRequest,
  WorkspaceFileStat
} from '@shared/remoteWorkspace'
import type { BrowserWindow } from 'electron'
import Store from 'electron-store'
import { Client, type ConnectConfig } from 'ssh2'
import SftpClient from 'ssh2-sftp-client'

import { remoteWorkspaceSecretService } from './RemoteWorkspaceSecretService'

const logger = loggerService.withContext('RemoteWorkspaceService')
const PROFILE_STORE_KEY = 'remoteWorkspace.profiles'
const SELECTION_STORE_KEY = 'remoteWorkspace.selections'
const LAST_ACTIVE_PROJECT_ID_KEY = 'remoteWorkspace.lastActiveProjectId'
const DEFAULT_COPY_INIT_EXCLUDES = [
  'node_modules',
  '.venv',
  'venv',
  'dist',
  'build',
  'out',
  'coverage',
  '__pycache__',
  '.pytest_cache'
]
const REMOTE_TERMINAL_OUTPUT_CHANNEL = IpcChannel.RemoteWorkspace_TerminalOutput
const REMOTE_TERMINAL_EXIT_CHANNEL = IpcChannel.RemoteWorkspace_TerminalExit

type NotesTreeNode = {
  id: string
  name: string
  type: 'folder' | 'file' | 'hint'
  treePath: string
  externalPath: string
  children?: NotesTreeNode[]
  isStarred?: boolean
  expanded?: boolean
  createdAt: string
  updatedAt: string
}

type ProfileRecord = Record<string, CodingWorkspaceProfile>
type SelectionRecord = Record<string, CodingWorkspaceSelection>

type RemoteTerminalInstance = {
  profileId: string
  info: RemoteTerminalSessionInfo
  client: Client
  stream: any
  outputBuffer: string
  visibleOutputBuffer: string
  pendingDisplayText: string
}

type ExecCommandOptions = {
  cwd?: string
  timeoutMs?: number
}

type ConnectionDescriptor = {
  config: ConnectConfig
  fingerprintRef: { value?: string }
}

function nowIso(): string {
  return new Date().toISOString()
}

function normalizeRemotePath(inputPath: string): string {
  const normalized = (inputPath || '').replace(/\\/g, '/').trim()
  if (!normalized) {
    return '/'
  }
  return path.posix.normalize(normalized)
}

function buildAutoRenamePath(targetPath: string): string {
  const targetDir = path.dirname(targetPath)
  const extension = path.extname(targetPath)
  const baseName = path.basename(targetPath, extension)
  let counter = 1
  let candidatePath = targetPath

  while (fs.existsSync(candidatePath)) {
    const nextName = extension ? `${baseName} (${counter})${extension}` : `${baseName} (${counter})`
    candidatePath = path.join(targetDir, nextName)
    counter += 1
  }

  return candidatePath
}

async function ensureRemoteDirectory(sftp: SftpClient, dirPath: string): Promise<void> {
  const normalizedPath = normalizeRemotePath(dirPath)

  if (!normalizedPath || normalizedPath === '/' || normalizedPath === '.') {
    return
  }

  const exists = await sftp.exists(normalizedPath)
  if (exists === 'd') {
    return
  }
  if (exists) {
    throw new Error(`Remote path is not a directory: ${normalizedPath}`)
  }

  const parentPath = path.posix.dirname(normalizedPath)
  if (parentPath && parentPath !== normalizedPath) {
    await ensureRemoteDirectory(sftp, parentPath)
  }

  try {
    await sftp.mkdir(normalizedPath, false)
  } catch (error) {
    const existsAfterError = await sftp.exists(normalizedPath)
    if (existsAfterError === 'd') {
      return
    }
    throw error
  }
}

function decodeUtf8(value: Buffer | string | undefined): string {
  if (typeof value === 'string') {
    return value
  }
  if (!value) {
    return ''
  }
  return Buffer.from(value).toString('utf8')
}

function stripAnsi(text: string): string {
  const ESC = String.fromCharCode(0x1b)
  const BEL = String.fromCharCode(0x07)
  const csiRe = new RegExp(ESC + '\\[[0-9;]*[a-zA-Z]', 'g')
  const oscRe = new RegExp(ESC + '\\][^' + BEL + ']*' + BEL, 'g')
  const charsetRe = new RegExp(ESC + '[()][0-9A-B]', 'g')
  return text.replace(csiRe, '').replace(oscRe, '').replace(charsetRe, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

function cleanPtyOutput(raw: string, command: string): string {
  const cleaned = stripAnsi(raw)
  const lines = cleaned.split('\n')
  const commandTrimmed = command.trim()
  let startIndex = 0

  for (let index = 0; index < Math.min(lines.length, 3); index += 1) {
    if (lines[index].trim().endsWith(commandTrimmed) || lines[index].trim() == commandTrimmed) {
      startIndex = index + 1
      break
    }
  }

  let endIndex = lines.length
  for (let index = lines.length - 1; index >= startIndex; index -= 1) {
    const line = lines[index].trim()
    if (!line) {
      endIndex = index
      continue
    }
    if (/^[^\n]*[$>#]\s*$/.test(line) || /^[A-Za-z]:\\.*>$/.test(line)) {
      endIndex = index
      continue
    }
    break
  }

  return lines.slice(startIndex, endIndex).join('\n').trim()
}

const REMOTE_TERMINAL_EXIT_SENTINEL_PREFIX = '__easyidea_exit_'
const REMOTE_TERMINAL_EXIT_SENTINEL_LINE_PATTERN = /^__easyidea_exit_[a-z0-9]+_[a-z0-9]+__:\d+$/

function isRemoteTerminalExitSentinelLine(line: string): boolean {
  return REMOTE_TERMINAL_EXIT_SENTINEL_LINE_PATTERN.test(line.replace(/\r$/, ''))
}

function isPotentialRemoteTerminalExitSentinelLine(line: string): boolean {
  const normalizedLine = line.replace(/\r/g, '')
  if (!normalizedLine) {
    return false
  }

  if (REMOTE_TERMINAL_EXIT_SENTINEL_PREFIX.startsWith(normalizedLine)) {
    return true
  }

  if (!normalizedLine.startsWith(REMOTE_TERMINAL_EXIT_SENTINEL_PREFIX)) {
    return false
  }

  return !isRemoteTerminalExitSentinelLine(normalizedLine)
}

function consumeRemoteTerminalDisplayText(input: string): { visibleText: string; pendingText: string } {
  if (!input) {
    return { visibleText: '', pendingText: '' }
  }

  let visibleText = ''
  let startIndex = 0

  for (let index = 0; index < input.length; index += 1) {
    if (input[index] !== '\n') {
      continue
    }

    const lineWithBreak = input.slice(startIndex, index + 1)
    const line = lineWithBreak.endsWith('\r\n')
      ? lineWithBreak.slice(0, -2)
      : lineWithBreak.slice(0, -1).replace(/\r$/, '')
    if (!isRemoteTerminalExitSentinelLine(line)) {
      visibleText += lineWithBreak
    }
    startIndex = index + 1
  }

  const remainder = input.slice(startIndex)
  if (!remainder) {
    return { visibleText, pendingText: '' }
  }

  if (isPotentialRemoteTerminalExitSentinelLine(remainder)) {
    return { visibleText, pendingText: remainder }
  }

  return { visibleText: visibleText + remainder, pendingText: '' }
}

function quoteForShell(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`
}

function buildRemoteCommand(command: string, cwd?: string): string {
  const parts = ['export LANG=C.UTF-8 LC_ALL=C.UTF-8']
  if (cwd) {
    parts.push(`cd ${quoteForShell(normalizeRemotePath(cwd))}`)
  }
  parts.push(command)
  return `sh -lc ${quoteForShell(parts.join(' && '))}`
}

function shouldExcludeRelativePath(relativePath: string, excludePatterns?: string[]): boolean {
  const parts = relativePath.split(/[\\/]/).filter(Boolean)
  const patterns = new Set([...(excludePatterns || []), ...DEFAULT_COPY_INIT_EXCLUDES])
  return parts.some((part) => patterns.has(part))
}

function toNotesTreeNode(
  basePath: string,
  currentPath: string,
  name: string,
  type: 'file' | 'folder',
  stats: any
): NotesTreeNode {
  const normalizedBase = normalizeRemotePath(basePath)
  const normalizedPath = normalizeRemotePath(currentPath)
  const relativePath = normalizedPath.startsWith(normalizedBase)
    ? normalizedPath.slice(normalizedBase.length).replace(/^\//, '')
    : path.posix.basename(normalizedPath)
  const treePath =
    type === 'folder'
      ? `/${relativePath}`.replace(/\/+/g, '/')
      : `/${relativePath.replace(/\.[^/.]+$/, '')}`.replace(/\/+/g, '/')
  const externalPath = normalizedPath

  return {
    id: createHash('sha1').update(externalPath).digest('hex'),
    name,
    type,
    treePath,
    externalPath,
    createdAt: new Date(stats?.modifyTime || stats?.accessTime || Date.now()).toISOString(),
    updatedAt: new Date(stats?.modifyTime || stats?.accessTime || Date.now()).toISOString(),
    children: type === 'folder' ? [] : undefined
  }
}

export class RemoteWorkspaceService {
  private readonly store = new Store()
  private readonly terminals = new Map<string, RemoteTerminalInstance>()
  private mainWindow: BrowserWindow | null = null

  public setMainWindow(mainWindow: BrowserWindow): void {
    this.mainWindow = mainWindow
  }

  private readProfiles(): ProfileRecord {
    return (this.store.get(PROFILE_STORE_KEY) as ProfileRecord | undefined) || {}
  }

  private writeProfiles(nextProfiles: ProfileRecord): void {
    this.store.set(PROFILE_STORE_KEY, nextProfiles)
  }

  private readSelections(): SelectionRecord {
    return (this.store.get(SELECTION_STORE_KEY) as SelectionRecord | undefined) || {}
  }

  private writeSelections(nextSelections: SelectionRecord): void {
    this.store.set(SELECTION_STORE_KEY, nextSelections)
  }

  public listProfiles(projectId?: string): CodingWorkspaceProfile[] {
    const profiles = Object.values(this.readProfiles())
    return projectId ? profiles.filter((profile) => profile.projectId === projectId) : profiles
  }

  public saveProfile(profile: CodingWorkspaceProfile): CodingWorkspaceProfile {
    const nextProfiles = this.readProfiles()
    nextProfiles[profile.id] = profile
    this.writeProfiles(nextProfiles)
    return profile
  }

  public deleteProfile(profileId: string): void {
    const nextProfiles = this.readProfiles()
    const deletedProfile = nextProfiles[profileId]
    delete nextProfiles[profileId]
    this.writeProfiles(nextProfiles)

    const nextSelections = this.readSelections()
    if (deletedProfile && nextSelections[deletedProfile.projectId]?.activeProfileId === profileId) {
      nextSelections[deletedProfile.projectId] = {
        id: deletedProfile.projectId,
        projectId: deletedProfile.projectId,
        activeKind: 'local',
        updatedAt: nowIso()
      }
      this.writeSelections(nextSelections)
    }

    remoteWorkspaceSecretService.deleteSecret(profileId)
    this.killProfileTerminals(profileId)
  }

  public saveSecret(profileId: string, payload: RemoteWorkspaceSecretPayload): void {
    remoteWorkspaceSecretService.saveSecret(profileId, payload)
  }

  public deleteSecret(profileId: string): void {
    remoteWorkspaceSecretService.deleteSecret(profileId)
  }

  public activateSelection(selection: RemoteWorkspaceSelectionRequest): CodingWorkspaceSelection {
    const nextSelections = this.readSelections()
    const nextSelection: CodingWorkspaceSelection = {
      id: selection.projectId,
      projectId: selection.projectId,
      activeKind: selection.activeKind,
      activeProfileId: selection.activeKind === 'remote' ? selection.activeProfileId : undefined,
      updatedAt: nowIso()
    }
    nextSelections[selection.projectId] = nextSelection
    this.writeSelections(nextSelections)
    this.store.set(LAST_ACTIVE_PROJECT_ID_KEY, selection.projectId)
    return nextSelection
  }

  public getActiveSelection(projectId?: string): CodingWorkspaceSelection | undefined {
    const selections = this.readSelections()
    const resolvedProjectId = projectId || (this.store.get(LAST_ACTIVE_PROJECT_ID_KEY) as string | undefined)
    return resolvedProjectId ? selections[resolvedProjectId] : undefined
  }

  public getProfile(profileId: string): CodingWorkspaceProfile {
    const profile = this.readProfiles()[profileId]
    if (!profile) {
      throw new Error(`Remote workspace profile not found: ${profileId}`)
    }
    return profile
  }

  public getActiveRemoteProfile(projectId?: string): CodingWorkspaceProfile | undefined {
    const selection = this.getActiveSelection(projectId)
    if (!selection || selection.activeKind !== 'remote' || !selection.activeProfileId) {
      return undefined
    }
    return this.readProfiles()[selection.activeProfileId]
  }

  private async buildConnectionDescriptorFromProfile(profile: CodingWorkspaceProfile): Promise<ConnectionDescriptor> {
    const secret = remoteWorkspaceSecretService.getSecret(profile.id)
    const fingerprintRef: { value?: string } = {}

    const config: ConnectConfig = {
      host: profile.remoteConfig.host,
      port: profile.remoteConfig.port,
      username: profile.remoteConfig.username,
      readyTimeout: 20000,
      keepaliveCountMax: 4,
      keepaliveInterval: 10000,
      hostHash: 'sha256',
      hostVerifier: (hashedKey) => {
        fingerprintRef.value = hashedKey
        if (profile.remoteConfig.fingerprint && profile.remoteConfig.fingerprint !== hashedKey) {
          logger.warn('Blocked remote workspace connection because fingerprint changed', {
            profileId: profile.id,
            host: profile.remoteConfig.host,
            expected: profile.remoteConfig.fingerprint,
            actual: hashedKey
          })
          return false
        }
        return true
      }
    }

    if (profile.remoteConfig.authType === 'password') {
      config.password = secret.password || ''
    } else {
      if (!profile.remoteConfig.privateKeyPath) {
        throw new Error('Private key path is required for private-key authentication')
      }
      config.privateKey = await fsPromises.readFile(profile.remoteConfig.privateKeyPath)
      if (secret.passphrase) {
        config.passphrase = secret.passphrase
      }
    }

    return { config, fingerprintRef }
  }

  private buildConnectionDescriptorFromTestRequest(
    request: RemoteWorkspaceConnectionTestRequest
  ): ConnectionDescriptor {
    const fingerprintRef: { value?: string } = {}
    const savedSecret = request.profileId ? remoteWorkspaceSecretService.getSecret(request.profileId) : {}

    const config: ConnectConfig = {
      host: request.host,
      port: request.port,
      username: request.username,
      readyTimeout: 20000,
      keepaliveCountMax: 2,
      keepaliveInterval: 8000,
      hostHash: 'sha256',
      hostVerifier: (hashedKey) => {
        fingerprintRef.value = hashedKey
        return true
      }
    }

    if (request.authType === 'password') {
      config.password = request.password || savedSecret.password || ''
    } else {
      if (!request.privateKeyPath) {
        throw new Error('Private key path is required for private-key authentication')
      }
      config.privateKey = fs.readFileSync(request.privateKeyPath)
      if (request.passphrase || savedSecret.passphrase) {
        config.passphrase = request.passphrase || savedSecret.passphrase
      }
    }

    return { config, fingerprintRef }
  }

  private async withClient<T>(descriptor: ConnectionDescriptor, task: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client()

    return await new Promise<T>((resolve, reject) => {
      let settled = false
      const finish = (handler: () => void) => {
        if (settled) {
          return
        }
        settled = true
        handler()
      }

      client
        .on('ready', async () => {
          try {
            const result = await task(client)
            finish(() => resolve(result))
          } catch (error) {
            finish(() => reject(error))
          } finally {
            client.end()
          }
        })
        .on('error', (error) => {
          finish(() => reject(error))
        })
        .connect(descriptor.config)
    })
  }

  private async withProfileClient<T>(profileId: string, task: (client: Client) => Promise<T>): Promise<T> {
    const profile = this.getProfile(profileId)
    const descriptor = await this.buildConnectionDescriptorFromProfile(profile)
    return this.withClient(descriptor, task)
  }

  public async connectProfileClient(profileId: string): Promise<Client> {
    const profile = this.getProfile(profileId)
    const descriptor = await this.buildConnectionDescriptorFromProfile(profile)
    const client = new Client()

    await new Promise<void>((resolve, reject) => {
      client
        .on('ready', () => resolve())
        .on('error', (error) => reject(error))
        .connect(descriptor.config)
    })

    return client
  }

  private async withDescriptorSftp<T>(
    descriptor: ConnectionDescriptor,
    task: (sftp: SftpClient) => Promise<T>
  ): Promise<T> {
    const sftp = new SftpClient()

    try {
      await sftp.connect(descriptor.config as any)
      return await task(sftp)
    } finally {
      try {
        await sftp.end()
      } catch {
        // ignore
      }
    }
  }

  private async withTestRequestSftp<T>(
    request: RemoteWorkspaceConnectionTestRequest,
    task: (sftp: SftpClient) => Promise<T>
  ): Promise<T> {
    const descriptor = this.buildConnectionDescriptorFromTestRequest(request)
    return this.withDescriptorSftp(descriptor, task)
  }

  private async withProfileSftp<T>(profileId: string, task: (sftp: SftpClient) => Promise<T>): Promise<T> {
    const profile = this.getProfile(profileId)
    const descriptor = await this.buildConnectionDescriptorFromProfile(profile)
    return this.withDescriptorSftp(descriptor, task)
  }

  public async execCommand(
    profileId: string,
    command: string,
    options: ExecCommandOptions = {}
  ): Promise<RemoteTerminalExecResult> {
    return this.withProfileClient(profileId, async (client) => {
      const remoteCommand = buildRemoteCommand(command, options.cwd)
      return new Promise<RemoteTerminalExecResult>((resolve, reject) => {
        let stdout = ''
        let stderr = ''
        let settled = false
        let timeoutHandle: NodeJS.Timeout | undefined

        client.exec(remoteCommand, (error, stream) => {
          if (error) {
            reject(error)
            return
          }

          if (options.timeoutMs) {
            timeoutHandle = setTimeout(() => {
              if (settled) {
                return
              }
              settled = true
              try {
                stream.close()
              } catch {
                // ignore
              }
              resolve({ stdout, stderr: stderr || 'Command timed out', exitCode: 124 })
            }, options.timeoutMs)
          }

          stream.on('data', (chunk: Buffer | string) => {
            stdout += decodeUtf8(chunk)
          })
          stream.stderr.on('data', (chunk: Buffer | string) => {
            stderr += decodeUtf8(chunk)
          })
          stream.on('close', (code: number | undefined) => {
            if (settled) {
              return
            }
            settled = true
            if (timeoutHandle) {
              clearTimeout(timeoutHandle)
            }
            resolve({ stdout, stderr, exitCode: code ?? 0 })
          })
          stream.on('error', (streamError: Error) => {
            if (settled) {
              return
            }
            settled = true
            if (timeoutHandle) {
              clearTimeout(timeoutHandle)
            }
            reject(streamError)
          })
        })
      })
    })
  }

  public async testConnection(
    request: RemoteWorkspaceConnectionTestRequest
  ): Promise<RemoteWorkspaceConnectionTestResult> {
    try {
      const descriptor = this.buildConnectionDescriptorFromTestRequest(request)
      return await this.withClient(descriptor, async (client) => {
        return new Promise<RemoteWorkspaceConnectionTestResult>((resolve, reject) => {
          client.exec(
            buildRemoteCommand('printf "%s\n%s\n%s" "$(uname -s)" "$(uname -m)" "$HOME"'),
            (error, stream) => {
              if (error) {
                reject(error)
                return
              }

              let stdout = ''
              let stderr = ''
              stream.on('data', (chunk: Buffer | string) => {
                stdout += decodeUtf8(chunk)
              })
              stream.stderr.on('data', (chunk: Buffer | string) => {
                stderr += decodeUtf8(chunk)
              })
              stream.on('close', () => {
                const [platformName, archName, homeDir] = stdout.trim().split(/\r?\n/)
                resolve({
                  success: !stderr,
                  fingerprint: descriptor.fingerprintRef.value,
                  platform: platformName?.toLowerCase(),
                  arch: archName,
                  homeDir,
                  error: stderr || undefined
                })
              })
            }
          )
        })
      })
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  }

  public async browseDirectory(
    request: RemoteWorkspaceBrowseDirectoryRequest
  ): Promise<RemoteWorkspaceBrowseDirectoryResult> {
    return this.withTestRequestSftp(request, async (sftp) => {
      const dirPath = normalizeRemotePath(request.dirPath || request.remoteRoot || '/')
      const exists = await sftp.exists(dirPath)
      if (exists !== 'd') {
        throw new Error(`Remote directory does not exist: ${dirPath}`)
      }

      const entries = ((await sftp.list(dirPath)) as any[])
        .filter((entry) => entry.name !== '.' && entry.name !== '..')
        .sort((left, right) => {
          const leftIsDir = String(left.type).toLowerCase() === 'd'
          const rightIsDir = String(right.type).toLowerCase() === 'd'
          if (leftIsDir !== rightIsDir) {
            return leftIsDir ? -1 : 1
          }
          return String(left.name).localeCompare(String(right.name))
        })
        .map((entry) => ({
          name: String(entry.name),
          path: path.posix.join(dirPath, String(entry.name)),
          isDirectory: String(entry.type).toLowerCase() === 'd'
        }))

      return {
        currentPath: dirPath,
        parentPath: dirPath === '/' ? undefined : path.posix.dirname(dirPath) || '/',
        entries
      }
    })
  }

  public async listDirectory(request: RemoteWorkspaceDirectoryRequest): Promise<string[]> {
    return this.withProfileSftp(request.profileId, async (sftp) => {
      const dirPath = normalizeRemotePath(request.dirPath)
      const exists = await sftp.exists(dirPath)
      if (!exists) {
        return []
      }
      const entries = (await sftp.list(dirPath)) as any[]
      return entries.map((entry) => path.posix.join(dirPath, entry.name))
    })
  }

  public async getDirectoryStructureAll(request: RemoteWorkspaceDirectoryRequest): Promise<NotesTreeNode[]> {
    return this.withProfileSftp(request.profileId, async (sftp) => {
      const rootPath = normalizeRemotePath(request.dirPath)
      const exists = await sftp.exists(rootPath)
      if (!exists) {
        return []
      }

      const walk = async (currentPath: string): Promise<NotesTreeNode[]> => {
        const entries = ((await sftp.list(currentPath)) as any[])
          .filter((entry) => entry.name !== '.' && entry.name !== '..')
          .sort((left, right) => {
            const leftIsDir = String(left.type).toLowerCase() === 'd'
            const rightIsDir = String(right.type).toLowerCase() === 'd'
            if (leftIsDir !== rightIsDir) {
              return leftIsDir ? -1 : 1
            }
            return String(left.name).localeCompare(String(right.name))
          })

        const nodes: NotesTreeNode[] = []
        for (const entry of entries) {
          const entryPath = path.posix.join(currentPath, entry.name)
          const isDir = String(entry.type).toLowerCase() === 'd'
          const node = toNotesTreeNode(rootPath, entryPath, entry.name, isDir ? 'folder' : 'file', entry)
          if (isDir) {
            node.children = await walk(entryPath)
          }
          nodes.push(node)
        }
        return nodes
      }

      return walk(rootPath)
    })
  }

  public async readFile(request: RemoteWorkspaceFileRequest): Promise<string> {
    return this.withProfileSftp(request.profileId, async (sftp) => {
      const content = await sftp.get(normalizeRemotePath(request.filePath))
      return decodeUtf8(content as Buffer | string)
    })
  }

  public async statFile(request: RemoteWorkspaceFileRequest): Promise<WorkspaceFileStat> {
    return this.withProfileSftp(request.profileId, async (sftp) => {
      const filePath = normalizeRemotePath(request.filePath)
      try {
        const exists = await sftp.exists(filePath)
        if (!exists) {
          return { exists: false }
        }

        const stats = (await sftp.stat(filePath)) as { modifyTime?: number; size?: number }
        return {
          exists: true,
          isDirectory: exists === 'd',
          mtimeMs: typeof stats.modifyTime === 'number' ? stats.modifyTime : undefined,
          size: typeof stats.size === 'number' ? stats.size : undefined
        }
      } catch {
        return { exists: false }
      }
    })
  }

  public async writeFile(request: RemoteWorkspaceWriteFileRequest): Promise<void> {
    await this.withProfileSftp(request.profileId, async (sftp) => {
      const filePath = normalizeRemotePath(request.filePath)
      await ensureRemoteDirectory(sftp, path.posix.dirname(filePath))
      await sftp.put(Buffer.from(request.content, 'utf8'), filePath)
    })
  }

  public async mkdir(request: RemoteWorkspaceCreateDirectoryRequest): Promise<void> {
    await this.withProfileSftp(request.profileId, async (sftp) => {
      await ensureRemoteDirectory(sftp, normalizeRemotePath(request.dirPath))
    })
  }

  public async rename(request: RemoteWorkspaceRenameRequest): Promise<void> {
    await this.withProfileSftp(request.profileId, async (sftp) => {
      const originalPath = normalizeRemotePath(request.path)
      const nextPath = path.posix.join(path.posix.dirname(originalPath), request.newName)
      await sftp.rename(originalPath, nextPath)
    })
  }

  public async deletePath(request: RemoteWorkspaceDeleteRequest): Promise<void> {
    await this.withProfileSftp(request.profileId, async (sftp) => {
      const targetPath = normalizeRemotePath(request.path)
      const exists = await sftp.exists(targetPath)
      if (!exists) {
        return
      }
      if (exists === 'd') {
        await sftp.rmdir(targetPath, true)
      } else {
        await sftp.delete(targetPath)
      }
    })
  }

  public async uploadLocalEntries(request: RemoteWorkspaceUploadRequest): Promise<RemoteWorkspaceUploadResult> {
    const copiedPaths: string[] = []
    const skippedPaths: string[] = []

    try {
      await this.withProfileSftp(request.profileId, async (sftp) => {
        const targetDir = normalizeRemotePath(request.targetDir)
        const targetExists = await sftp.exists(targetDir)

        if (targetExists && targetExists !== 'd') {
          throw new Error(`Target remote path is not a directory: ${targetDir}`)
        }

        if (request.requireEmptyTarget && targetExists === 'd') {
          const existingEntries = (await sftp.list(targetDir)) as any[]
          if (existingEntries.length > 0) {
            throw new Error('Target remote directory is not empty')
          }
        }

        await ensureRemoteDirectory(sftp, targetDir)

        const uploadEntry = async (sourcePath: string, remoteBaseDir: string, relativePrefix = ''): Promise<void> => {
          const stats = await fsPromises.stat(sourcePath)
          const entryName = path.basename(sourcePath)
          const relativePath = relativePrefix ? `${relativePrefix}/${entryName}` : entryName

          if (shouldExcludeRelativePath(relativePath, request.excludePatterns)) {
            skippedPaths.push(sourcePath)
            return
          }

          const remotePath = path.posix.join(remoteBaseDir, entryName)
          if (stats.isDirectory()) {
            await ensureRemoteDirectory(sftp, remotePath)
            copiedPaths.push(sourcePath)
            const children = await fsPromises.readdir(sourcePath)
            for (const child of children) {
              await uploadEntry(path.join(sourcePath, child), remotePath, relativePath)
            }
            return
          }

          await ensureRemoteDirectory(sftp, path.posix.dirname(remotePath))
          await sftp.put(sourcePath, remotePath)
          copiedPaths.push(sourcePath)
        }

        for (const sourcePath of request.sourcePaths) {
          await uploadEntry(sourcePath, targetDir)
        }
      })

      return {
        success: true,
        copiedPaths,
        skippedPaths
      }
    } catch (error) {
      return {
        success: false,
        copiedPaths,
        skippedPaths,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  }

  public async downloadToLocal(request: RemoteWorkspaceDownloadRequest): Promise<RemoteWorkspaceDownloadResult> {
    const downloadedPaths: string[] = []
    const skippedPaths: string[] = []

    const downloadDirectory = async (sftp: SftpClient, remoteDir: string, localDir: string): Promise<void> => {
      await fsPromises.mkdir(localDir, { recursive: true })
      const entries = ((await sftp.list(remoteDir)) as any[]).filter(
        (entry) => entry.name !== '.' && entry.name !== '..'
      )

      for (const entry of entries) {
        const remoteEntryPath = path.posix.join(remoteDir, entry.name)
        const localEntryPath = path.join(localDir, entry.name)
        const isDirectory = String(entry.type).toLowerCase() === 'd'
        if (isDirectory) {
          await downloadDirectory(sftp, remoteEntryPath, localEntryPath)
          continue
        }
        await fsPromises.mkdir(path.dirname(localEntryPath), { recursive: true })
        await sftp.get(remoteEntryPath, localEntryPath)
      }
    }

    try {
      await this.withProfileSftp(request.profileId, async (sftp) => {
        const resolvedTargetDir = path.resolve(request.targetDir)
        await fsPromises.mkdir(resolvedTargetDir, { recursive: true })

        for (const sourcePath of request.sourcePaths) {
          const normalizedSourcePath = normalizeRemotePath(sourcePath)
          const sourceType = await sftp.exists(normalizedSourcePath)
          if (!sourceType) {
            skippedPaths.push(normalizedSourcePath)
            continue
          }

          const entryName = path.posix.basename(normalizedSourcePath)
          const initialTargetPath = path.join(resolvedTargetDir, entryName)
          const finalTargetPath =
            request.conflictStrategy === 'overwrite' ? initialTargetPath : buildAutoRenamePath(initialTargetPath)

          if (request.conflictStrategy === 'overwrite' && fs.existsSync(finalTargetPath)) {
            await fsPromises.rm(finalTargetPath, { recursive: true, force: true })
          }

          if (sourceType === 'd') {
            await downloadDirectory(sftp, normalizedSourcePath, finalTargetPath)
            downloadedPaths.push(finalTargetPath)
            continue
          }

          await fsPromises.mkdir(path.dirname(finalTargetPath), { recursive: true })
          await sftp.get(normalizedSourcePath, finalTargetPath)
          downloadedPaths.push(finalTargetPath)
        }
      })

      return {
        success: true,
        downloadedPaths,
        skippedPaths
      }
    } catch (error) {
      logger.error('Failed to download remote workspace entries to local', error as Error, {
        profileId: request.profileId,
        sourceCount: request.sourcePaths.length,
        targetDir: request.targetDir
      })
      return {
        success: false,
        downloadedPaths,
        skippedPaths,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  }

  private sendTerminalOutput(profileId: string, id: string, data: string): void {
    this.mainWindow?.webContents.send(REMOTE_TERMINAL_OUTPUT_CHANNEL, { profileId, id, data })
  }

  private sendTerminalExit(profileId: string, id: string, code: number): void {
    this.mainWindow?.webContents.send(REMOTE_TERMINAL_EXIT_CHANNEL, { profileId, id, code })
  }

  private getTerminalKey(profileId: string, id: string): string {
    return `${profileId}:${id}`
  }

  public async createTerminal(request: RemoteTerminalCreateRequest): Promise<RemoteTerminalSessionInfo> {
    const key = this.getTerminalKey(request.profileId, request.id)
    if (this.terminals.has(key)) {
      return this.terminals.get(key)!.info
    }

    const profile = this.getProfile(request.profileId)
    const client = await this.connectProfileClient(request.profileId)

    const info = await new Promise<RemoteTerminalSessionInfo>((resolve, reject) => {
      client.shell({ term: 'xterm-256color', cols: 120, rows: 30 }, (error, stream) => {
        if (error) {
          reject(error)
          return
        }

        const info: RemoteTerminalSessionInfo = {
          id: request.id,
          cwd: normalizeRemotePath(request.cwd || profile.remoteConfig.remoteRoot),
          shell: '/bin/bash',
          pid: 0,
          createdAt: nowIso(),
          profileId: request.profileId
        }

        const terminal: RemoteTerminalInstance = {
          profileId: request.profileId,
          info,
          client,
          stream,
          outputBuffer: '',
          visibleOutputBuffer: '',
          pendingDisplayText: ''
        }

        stream.on('data', (chunk: Buffer | string) => {
          const text = decodeUtf8(chunk)
          terminal.outputBuffer += text
          const { visibleText, pendingText } = consumeRemoteTerminalDisplayText(terminal.pendingDisplayText + text)
          terminal.pendingDisplayText = pendingText
          if (visibleText) {
            terminal.visibleOutputBuffer += visibleText
            this.sendTerminalOutput(request.profileId, request.id, visibleText)
          }
        })
        stream.on('close', () => {
          this.sendTerminalExit(request.profileId, request.id, 0)
          this.terminals.delete(key)
          client.end()
        })
        stream.on('error', (streamError: Error) => {
          logger.error('Remote terminal stream failed', streamError, {
            profileId: request.profileId,
            terminalId: request.id
          })
        })
        client.on('error', (clientError) => {
          logger.error('Remote terminal connection failed', clientError as Error, {
            profileId: request.profileId,
            terminalId: request.id
          })
        })

        this.terminals.set(key, terminal)
        stream.write(`export LANG=C.UTF-8 LC_ALL=C.UTF-8\ncd ${quoteForShell(info.cwd)}\n`)
        resolve(info)
      })
    })

    return info
  }

  public listTerminals(profileId?: string): RemoteTerminalSessionInfo[] {
    return [...this.terminals.values()]
      .filter((terminal) => !profileId || terminal.profileId === profileId)
      .map((terminal) => terminal.info)
  }

  private async execTerminalInPty(
    terminal: RemoteTerminalInstance,
    request: RemoteTerminalExecRequest
  ): Promise<RemoteTerminalExecResult> {
    const timeoutMs = request.timeoutMs || 30000
    const background = request.background || false
    const nextCwd = normalizeRemotePath(request.cwd || terminal.info.cwd)

    if (nextCwd && nextCwd !== terminal.info.cwd) {
      terminal.stream.write(`cd ${quoteForShell(nextCwd)}\n`)
      terminal.info.cwd = nextCwd
      await new Promise((resolve) => setTimeout(resolve, 300))
    }

    const startIndex = terminal.outputBuffer.length

    if (background) {
      terminal.stream.write(`${request.command}\n`)

      return new Promise<RemoteTerminalExecResult>((resolve) => {
        let lastLength = startIndex
        let stableCount = 0
        const checkInterval = 500

        const timer = setInterval(() => {
          const currentLength = terminal.outputBuffer.length
          if (currentLength === lastLength && currentLength > startIndex) {
            stableCount += 1
            if (stableCount >= 1) {
              clearInterval(timer)
              clearTimeout(timeout)
              resolve({
                stdout: cleanPtyOutput(terminal.outputBuffer.slice(startIndex), request.command),
                stderr: '',
                exitCode: -1
              })
            }
          } else {
            stableCount = 0
            lastLength = currentLength
          }
        }, checkInterval)

        const timeout = setTimeout(
          () => {
            clearInterval(timer)
            resolve({
              stdout: cleanPtyOutput(terminal.outputBuffer.slice(startIndex), request.command),
              stderr: '',
              exitCode: -1
            })
          },
          Math.min(timeoutMs, 8000)
        )
      })
    }

    const sentinel = `__easyidea_exit_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}__`
    const sentinelPattern = new RegExp(`${sentinel}:(\\d+)`)
    terminal.stream.write(`${request.command}\nprintf '\\n${sentinel}:%s\\n' $?\n`)

    return new Promise<RemoteTerminalExecResult>((resolve) => {
      const timer = setInterval(() => {
        const rawOutput = terminal.outputBuffer.slice(startIndex)
        const match = sentinelPattern.exec(rawOutput)
        if (!match) {
          return
        }

        clearInterval(timer)
        clearTimeout(timeout)
        const exitCode = Number.parseInt(match[1], 10)
        const withoutSentinel = rawOutput.replace(new RegExp(`\r?\n${sentinel}:\\d+\r?\n?`, 'g'), '\n')
        resolve({
          stdout: cleanPtyOutput(withoutSentinel, request.command),
          stderr: '',
          exitCode: Number.isFinite(exitCode) ? exitCode : 1
        })
      }, 200)

      const timeout = setTimeout(() => {
        clearInterval(timer)
        resolve({
          stdout: cleanPtyOutput(terminal.outputBuffer.slice(startIndex), request.command),
          stderr: '[command timed out]',
          exitCode: 124
        })
      }, timeoutMs)
    })
  }

  public async execTerminal(request: RemoteTerminalExecRequest): Promise<RemoteTerminalExecResult> {
    const key = this.getTerminalKey(request.profileId, request.id)
    let terminal = this.terminals.get(key)
    if (!terminal) {
      await this.createTerminal({ profileId: request.profileId, id: request.id, cwd: request.cwd })
      terminal = this.terminals.get(key)
    }

    if (!terminal) {
      throw new Error(`Remote terminal not found: ${request.id}`)
    }

    return this.execTerminalInPty(terminal, request)
  }

  public readTerminal(request: RemoteTerminalReadRequest): string {
    const terminal = this.terminals.get(this.getTerminalKey(request.profileId, request.id))
    if (!terminal) {
      return ''
    }

    if (!request.lastN || request.lastN <= 0) {
      return terminal.visibleOutputBuffer
    }

    return terminal.visibleOutputBuffer.slice(-request.lastN)
  }

  public writeTerminal(request: RemoteTerminalWriteRequest): boolean {
    const terminal = this.terminals.get(this.getTerminalKey(request.profileId, request.id))
    if (!terminal) {
      return false
    }
    terminal.stream.write(request.data)
    return true
  }

  public resizeTerminal(request: RemoteTerminalResizeRequest): boolean {
    const terminal = this.terminals.get(this.getTerminalKey(request.profileId, request.id))
    if (!terminal) {
      return false
    }
    if (typeof terminal.stream.setWindow === 'function') {
      terminal.stream.setWindow(request.rows, request.cols, request.rows * 18, request.cols * 9)
    }
    return true
  }

  public killTerminal(request: RemoteTerminalKillRequest): boolean {
    const key = this.getTerminalKey(request.profileId, request.id)
    const terminal = this.terminals.get(key)
    if (!terminal) {
      return false
    }

    try {
      terminal.stream.end('exit\n')
      terminal.stream.close()
    } catch {
      // ignore
    }
    try {
      terminal.client.end()
    } catch {
      // ignore
    }

    this.terminals.delete(key)
    this.sendTerminalExit(request.profileId, request.id, 0)
    return true
  }

  public killProfileTerminals(profileId: string): void {
    const terminalIds = [...this.terminals.values()]
      .filter((terminal) => terminal.profileId === profileId)
      .map((terminal) => terminal.info.id)

    for (const terminalId of terminalIds) {
      this.killTerminal({ profileId, id: terminalId })
    }
  }
}

export const remoteWorkspaceService = new RemoteWorkspaceService()
