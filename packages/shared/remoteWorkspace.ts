export type CodingWorkspaceKind = 'local' | 'remote'

export type RemoteLinuxWorkspaceAuthType = 'password' | 'privateKey'

export interface ManagedCodeServerMetadata {
  version: string
  assetFileName: string
  installDir?: string
  executablePath?: string
  sessionSocketPath?: string
  lastStartedAt?: string
}

export interface RemoteLinuxWorkspaceConfig {
  platform: 'linux'
  host: string
  port: number
  username: string
  authType: RemoteLinuxWorkspaceAuthType
  privateKeyPath?: string
  remoteRoot: string
  fingerprint?: string
  arch?: string
  homeDir?: string
  managedCodeServer: ManagedCodeServerMetadata
}

export interface CodingWorkspaceProfile {
  id: string
  projectId: string
  name: string
  kind: 'remote'
  remoteConfig: RemoteLinuxWorkspaceConfig
  createdAt: string
  updatedAt: string
  lastUsedAt?: string
}

export interface CodingWorkspaceSelection {
  id: string
  projectId: string
  activeKind: CodingWorkspaceKind
  activeProfileId?: string
  updatedAt: string
}

export interface RemoteWorkspaceSelectionRequest {
  projectId: string
  activeKind: CodingWorkspaceKind
  activeProfileId?: string
}

export interface ActiveCodingWorkspace {
  kind: CodingWorkspaceKind
  projectId: string
  profileId?: string
  name: string
  rootPath: string
  remoteConfig?: RemoteLinuxWorkspaceConfig
}

export interface RemoteWorkspaceSecretPayload {
  password?: string
  passphrase?: string
}

export interface RemoteWorkspaceConnectionTestRequest {
  profileId?: string
  host: string
  port: number
  username: string
  authType: RemoteLinuxWorkspaceAuthType
  privateKeyPath?: string
  password?: string
  passphrase?: string
  remoteRoot?: string
}

export interface RemoteWorkspaceConnectionTestResult {
  success: boolean
  fingerprint?: string
  platform?: string
  arch?: string
  homeDir?: string
  error?: string
}

export interface RemoteWorkspaceBrowseDirectoryRequest extends RemoteWorkspaceConnectionTestRequest {
  dirPath?: string
}

export interface RemoteWorkspaceBrowseDirectoryEntry {
  name: string
  path: string
  isDirectory: boolean
}

export interface RemoteWorkspaceBrowseDirectoryResult {
  currentPath: string
  parentPath?: string
  entries: RemoteWorkspaceBrowseDirectoryEntry[]
}

export interface RemoteWorkspaceListProfilesRequest {
  projectId?: string
}

export interface RemoteWorkspaceDirectoryRequest {
  profileId: string
  dirPath: string
}

export interface RemoteWorkspaceFileRequest {
  profileId: string
  filePath: string
}

export interface WorkspaceFileStat {
  exists: boolean
  isDirectory?: boolean
  mtimeMs?: number
  size?: number
}

export interface RemoteWorkspaceWriteFileRequest extends RemoteWorkspaceFileRequest {
  content: string
}

export interface RemoteWorkspaceRenameRequest {
  profileId: string
  path: string
  newName: string
}

export interface RemoteWorkspaceDeleteRequest {
  profileId: string
  path: string
}

export interface RemoteWorkspaceCreateDirectoryRequest extends RemoteWorkspaceDirectoryRequest {}

export interface RemoteWorkspaceUploadRequest {
  profileId: string
  sourcePaths: string[]
  targetDir: string
  conflictStrategy?: 'overwrite' | 'autoRename'
  requireEmptyTarget?: boolean
  excludePatterns?: string[]
}

export interface RemoteWorkspaceUploadResult {
  success: boolean
  copiedPaths: string[]
  skippedPaths: string[]
  error?: string
}

export interface RemoteWorkspaceDownloadRequest {
  profileId: string
  sourcePaths: string[]
  targetDir: string
  conflictStrategy?: 'overwrite' | 'autoRename'
}

export interface RemoteWorkspaceDownloadResult {
  success: boolean
  downloadedPaths: string[]
  skippedPaths: string[]
  error?: string
}

export interface RemoteIdeSessionStartRequest {
  profileId: string
}

export interface RemoteIdeSessionStartResult {
  success: boolean
  localUrl?: string
  localPort?: number
  remotePort?: number
  remoteRoot?: string
  sessionSocketPath?: string
  error?: string
}

export interface RemoteIdeOpenFileRequest {
  profileId: string
  filePath: string
}

export interface RemoteTerminalCreateRequest {
  profileId: string
  id: string
  cwd?: string
}

export interface RemoteTerminalSessionInfo {
  id: string
  cwd: string
  shell: string
  pid: number
  createdAt: string
  profileId: string
}

export interface RemoteTerminalExecRequest {
  profileId: string
  id: string
  command: string
  timeoutMs?: number
  background?: boolean
  cwd?: string
}

export interface RemoteTerminalExecResult {
  stdout: string
  stderr: string
  exitCode: number
}

export interface RemoteTerminalReadRequest {
  profileId: string
  id: string
  lastN?: number
}

export interface RemoteTerminalWriteRequest {
  profileId: string
  id: string
  data: string
}

export interface RemoteTerminalResizeRequest {
  profileId: string
  id: string
  cols: number
  rows: number
}

export interface RemoteTerminalKillRequest {
  profileId: string
  id: string
}

export interface RemoteWorkspaceTerminalOutputEvent {
  profileId: string
  id: string
  data: string
}

export interface RemoteWorkspaceTerminalExitEvent {
  profileId: string
  id: string
  code: number
}
