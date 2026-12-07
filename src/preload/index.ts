/**
 * The preload bridge: everything the renderer may ask of the main process, exposed as `window.api`
 * (and the toolkit's `window.electron`). Nearly every entry forwards its arguments over one IPC channel;
 * the table below says which channel, how many arguments and the answer's type. Channel names, argument
 * order and answer shapes are the contract with src/main/ipc, so change them only on both sides.
 */
import { electronAPI } from '@electron-toolkit/preload'
import type {
  CodeGraphAnalyzeRequest,
  CodeGraphAnalyzeResult,
  CodeGraphApplySemanticsRequest,
  CodeGraphApplySemanticsResult,
  CodeGraphDeleteRequest,
  CodeGraphGetGraphRequest,
  CodeGraphGetNodeRequest,
  CodeGraphImpactRequest,
  CodeGraphImpactResult,
  CodeGraphNodeDetail,
  CodeGraphPatchFilesRequest,
  CodeGraphPatchResult,
  CodeGraphSearchRequest,
  CodeGraphSearchResult,
  CodeGraphStatus,
  CodeGraphStatusRequest,
  CodeGraphViewModel
} from '@shared/codeGraph'
import type { GitBashPathInfo, GitPathInfo, UpgradeChannel } from '@shared/config/constant'
import type { StartupLanguagePreference } from '@shared/config/languages'
import type { LogLevel, LogSourceWithContext } from '@shared/config/logger'
import type { FileChangeEvent, MCPServerLogEntry, WebviewKeyEvent } from '@shared/config/types'
import type {
  DocxWorkbenchEvent,
  DocxWorkbenchLiveTransactionRecord,
  DocxWorkbenchNativeActionRequest,
  DocxWorkbenchNativeActionResult,
  DocxWorkbenchNativeCapabilitiesRequest,
  DocxWorkbenchNativeCapabilitiesResult,
  DocxWorkbenchOpenResult,
  DocxWorkbenchSaveRequest,
  DocxWorkbenchSaveResult,
  DocxWorkbenchStatResult
} from '@shared/docxWorkbench'
import { DOCX_WORKBENCH_IPC_CHANNELS } from '@shared/docxWorkbench'
import type {
  EasyIdeaAuthSyncPayload,
  EasyIdeaAuthUpdatedPayload,
  EasyIdeaReauthRequiredPayload
} from '@shared/easyideaAuth'
import type {
  EIPaperDocxImportRequest,
  EIPaperDocxImportResult,
  EIPaperReportImportRequest,
  EIPaperReportImportResult
} from '@shared/eipaper'
import { IpcChannel } from '@shared/IpcChannel'
import type {
  OfficeDocxCreateRequest,
  OfficeDocxReadRequest,
  OfficeDocxReplaceTextRequest,
  OfficePdfReadRequest,
  OfficePdfTransformRequest,
  OfficePptxCreateRequest,
  OfficePptxReadRequest,
  OfficeToolResult,
  OfficeXlsxReadRequest,
  OfficeXlsxValidateRequest,
  OfficeXlsxWriteRequest
} from '@shared/officeTools'
import type { OpenCodeAgentInfo, OpenCodeAgentSaveInput } from '@shared/openCodeAgents'
import type {
  OpenCodeMemoryGlobalConfig,
  OpenCodeMemoryHealth,
  OpenCodeMemoryListRequest,
  OpenCodeMemoryMutationRequest,
  OpenCodeMemoryPaginatedResponse,
  OpenCodeMemoryProjectConfig,
  OpenCodeMemoryResult,
  OpenCodeMemoryStats
} from '@shared/openCodeMemory'
import type {
  PaperFetchRequest,
  PaperFetchResult,
  PaperLandingPageOpenRequest,
  PaperLandingPageOpenResult,
  PaperWebFetchRequest,
  PaperWebFetchResult
} from '@shared/paperFetch'
import type {
  PrivacyLockSetPasswordPayload,
  PrivacyLockStateChangedPayload,
  PrivacyLockStatus,
  PrivacyLockVerifyResult
} from '@shared/privacyLock'
import type { PythonRuntimeInfo } from '@shared/pythonRuntime'
import type {
  CodingWorkspaceProfile,
  RemoteIdeOpenFileRequest,
  RemoteIdeSessionStartRequest,
  RemoteIdeSessionStartResult,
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
  RemoteWorkspaceTerminalExitEvent,
  RemoteWorkspaceTerminalOutputEvent,
  RemoteWorkspaceUploadRequest,
  RemoteWorkspaceUploadResult,
  RemoteWorkspaceWriteFileRequest,
  WorkspaceFileStat
} from '@shared/remoteWorkspace'
import type {
  ResearchClawChannelConfigPayload,
  ResearchClawChannelDisplayConfig,
  ResearchClawChannelKey,
  ResearchClawLocalTaskPayload,
  ResearchClawRemoteCommandPayload
} from '@shared/researchClaw'
import type {
  ScreenshotAttachPayload,
  ScreenshotOverlayInit,
  ScreenshotOverlayResult,
  ScreenshotShortcutSetting,
  ScreenshotShortcutStatus,
  ScreenshotStartRequest,
  ScreenshotStartResult,
  ScreenshotVisiblePanelQuery,
  ScreenshotVisiblePanelReply
} from '@shared/screenshot'
import type {
  FileExternalBinaryReadResult,
  WritingDocxMigrationRequest,
  WritingDocxMigrationResult,
  WritingDocxReportImportRequest,
  WritingDocxReportImportResult
} from '@shared/writingDocx'
import type { PdfAnnotationApplyContext } from '@shared/writingPdfPreview'
import type { ZoteroReadLocalLibraryResult } from '@shared/zotero'
import type {
  FileListResponse,
  FileMetadata,
  FileUploadResponse,
  GetApiServerStatusResult,
  MCPServer,
  Notification,
  Provider,
  RestartApiServerStatusResult,
  ScopedInstalledSkill,
  ScopedSkillCreateOptions,
  ScopedSkillInstallOptions,
  ScopedSkillReadOptions,
  ScopedSkillResult,
  ScopedSkillUninstallOptions,
  StartApiServerStatusResult,
  StopApiServerStatusResult,
  ThemeMode
} from '@types'
import type { IpcRendererEvent, OpenDialogOptions, SaveDialogOptions } from 'electron'
import { contextBridge, ipcRenderer, shell, webUtils } from 'electron'

import type { PluginMetadata } from '../renderer/src/types/plugin'
import { createStartupLanguagePreferenceCache } from './languagePreferenceCache'

// ---------------------------------------------------------------------------------------------
// How entries talk to the main process
// ---------------------------------------------------------------------------------------------

/** Value factories for arguments left undefined, by position (they mirror the old default parameters). */
type Fallbacks = Record<number, () => unknown>

/**
 * Exactly `arity` arguments, as the declared parameters would see them: missing ones are undefined
 * (or their fallback), extra ones are dropped. A React handler passed in directly must not leak its
 * event object into the IPC message.
 */
function argumentsFor(given: readonly unknown[], arity: number, fallbacks: Fallbacks): unknown[] {
  return Array.from({ length: arity }, (_, index) =>
    given[index] === undefined && fallbacks[index] ? fallbacks[index]() : given[index]
  )
}

/** An entry that asks the main process over `channel` (ipcMain.handle) and resolves with its answer. */
function ask<P extends unknown[] = [], Answer = any>(channel: string, arity: number, fallbacks: Fallbacks = {}) {
  return (...given: P): Promise<Answer> => ipcRenderer.invoke(channel, ...argumentsFor(given, arity, fallbacks))
}

/** An entry that only notifies the main process over `channel` (ipcMain.on); nothing comes back. */
function tell<P extends unknown[] = []>(channel: string, arity: number) {
  return (...given: P): void => ipcRenderer.send(channel, ...argumentsFor(given, arity, {}))
}

type Callback = (...payload: any[]) => void

/**
 * An entry that subscribes a callback to events the main process sends on `channel` and returns the
 * function that unsubscribes it. `deliver` decides what the callback receives; by default the payload.
 */
function listen<C extends Callback>(
  channel: string,
  deliver: (callback: C, payload: any) => void = (callback, payload) => callback(payload)
) {
  return (callback: C): (() => void) => {
    const listener = (_event: IpcRendererEvent, payload: unknown) => deliver(callback, payload)
    ipcRenderer.on(channel, listener)
    return () => {
      ipcRenderer.removeListener(channel, listener)
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Shapes used by several entries
// ---------------------------------------------------------------------------------------------

type TokenUsageData = { provider: string; model: string; input_tokens: number; output_tokens: number }

type DirectoryListOptions = Partial<{
  recursive: boolean
  maxDepth: number
  includeHidden: boolean
  includeFiles: boolean
  includeDirectories: boolean
  maxEntries: number
  searchPattern: string
}>

type DesktopPetConfig = { skin: string; size: number }
type DesktopPetActivity = { state: string; caption: { kind: string; text?: string } | null }

/** Memory scope of an OpenCode conversation. */
type ConversationMemory = Partial<{
  globalConfig: Partial<OpenCodeMemoryGlobalConfig>
  projectConfig: Partial<OpenCodeMemoryProjectConfig>
  projectId: string
  projectName: string
}>

/** The EasyIdea surface a turn comes from, and which domain tools it hides. */
type ConversationDomainContext = Partial<{
  hiddenToolNames: string[]
  moduleKey: string
  projectId: string
  surface: string
  surfaceSessionKey: string
}>

/** One message of a turn: plain text, or text, image and file parts. */
type ConversationMessage = {
  role: 'user' | 'assistant'
  content:
    | string
    | Array<
        | { type: 'text'; text: string }
        | { type: 'image'; image: string }
        | { type: 'file'; url: string; filename?: string; mime: string; metadata?: Record<string, unknown> }
      >
}

/** A progress event of a running turn, keyed by the request that started it. */
type OpenCodeConversationEvent = {
  requestId: string
  type: 'started' | 'text-delta' | 'chunk' | 'todo' | 'permission' | 'question' | 'complete' | 'cancelled' | 'error'
  chunk?: Record<string, unknown>
  conversationKey?: string
  delta?: string
  error?: string
  permission?: Record<string, unknown>
  question?: Record<string, unknown>
  sessionId?: string
  text?: string
  todos?: Array<{ activeForm?: string; content?: string; status?: string }>
}

/**
 * The start-up language, read once with a synchronous IPC call. Picking a language updates the
 * cached value at once, and restores it if the main process refuses.
 */
const startupLanguage = createStartupLanguagePreferenceCache(
  () => ipcRenderer.sendSync(IpcChannel.App_GetStartupLanguageSync) as StartupLanguagePreference
)

// ---------------------------------------------------------------------------------------------
// window.api
// ---------------------------------------------------------------------------------------------

const api = {
  getStartupLanguagePreference: (): StartupLanguagePreference => startupLanguage.get(),
  getAppInfo: ask(IpcChannel.App_Info, 0),
  reportStartupDiagnostics: ask<
    [
      payload: {
        hasAccessToken: boolean
        hasRefreshToken: boolean
        hasUser: boolean
        hasPersistedRoot: boolean
        projectCount: number | null
        projectCountError?: string | null
        referenceCount: number | null
        referenceCountError?: string | null
        pageHref?: string | null
      }
    ]
  >(IpcChannel.App_ReportStartupDiagnostics, 1),
  getDiskInfo: ask<[directoryPath: string], { free: number; size: number } | null>(IpcChannel.App_GetDiskInfo, 1),
  reload: ask(IpcChannel.App_Reload, 0),
  quit: ask(IpcChannel.App_Quit, 0),
  setProxy: ask<[proxy: string | undefined, bypassRules?: string]>(IpcChannel.App_Proxy, 2),
  checkForUpdate: ask(IpcChannel.App_CheckForUpdate, 0),
  downloadUpdate: ask(IpcChannel.App_DownloadUpdate, 0),
  quitAndInstall: ask<[payload?: { version?: string }]>(IpcChannel.App_QuitAndInstall, 1),
  getDownloadedInstallerInfo: ask<[], { installerPath: string; version: string } | null>(
    IpcChannel.App_GetDownloadedInstallerInfo,
    0
  ),
  consumeFailedUpdateInstall: ask<
    [],
    {
      attemptedAt: number
      installerPath: string
      sourceVersion: string
      targetVersion: string
    } | null
  >(IpcChannel.App_ConsumeFailedUpdateInstall, 0),
  setLanguage: (lang: string) =>
    startupLanguage.setLanguage(lang, (language) => ipcRenderer.invoke(IpcChannel.App_SetLanguage, language)),
  setEnableSpellCheck: ask<[isEnable: boolean]>(IpcChannel.App_SetEnableSpellCheck, 1),
  setSpellCheckLanguages: ask<[languages: string[]]>(IpcChannel.App_SetSpellCheckLanguages, 1),
  setLaunchOnBoot: ask<[isActive: boolean]>(IpcChannel.App_SetLaunchOnBoot, 1),
  setLaunchToTray: ask<[isActive: boolean]>(IpcChannel.App_SetLaunchToTray, 1),
  setTray: ask<[isActive: boolean]>(IpcChannel.App_SetTray, 1),
  setTrayOnClose: ask<[isActive: boolean]>(IpcChannel.App_SetTrayOnClose, 1),
  setTestPlan: ask<[isActive: boolean]>(IpcChannel.App_SetTestPlan, 1),
  setTestChannel: ask<[channel: UpgradeChannel]>(IpcChannel.App_SetTestChannel, 1),
  setTheme: ask<[theme: ThemeMode]>(IpcChannel.App_SetTheme, 1),
  setAutoUpdate: ask<[isActive: boolean]>(IpcChannel.App_SetAutoUpdate, 1),
  select: ask<[options: Electron.OpenDialogOptions]>(IpcChannel.App_Select, 1),
  hasWritePermission: ask<[path: string]>(IpcChannel.App_HasWritePermission, 1),
  resolvePath: ask<[path: string]>(IpcChannel.App_ResolvePath, 1),
  isPathInside: ask<[childPath: string, parentPath: string]>(IpcChannel.App_IsPathInside, 2),
  copy: ask<[oldPath: string, newPath: string, occupiedDirs?: string[]]>(IpcChannel.App_Copy, 3, { 2: () => [] }),
  relaunchApp: ask<[options?: Electron.RelaunchOptions]>(IpcChannel.App_RelaunchApp, 1),
  openWebsite: ask<[url: string]>(IpcChannel.Open_Website, 1),
  logToMain: ask<[source: LogSourceWithContext, level: LogLevel, message: string, data: any[]]>(
    IpcChannel.App_LogToMain,
    4
  ),
  setFullScreen: ask<[value: boolean], void>(IpcChannel.App_SetFullScreen, 1),
  isFullScreen: ask<[], boolean>(IpcChannel.App_IsFullScreen, 0),
  notification: {
    send: ask<[notification: Notification]>(IpcChannel.Notification_Send, 1)
  },
  system: {
    getDeviceType: ask(IpcChannel.System_GetDeviceType, 0),
    getHostname: ask(IpcChannel.System_GetHostname, 0),
    getCpuName: ask(IpcChannel.System_GetCpuName, 0),
    checkGitBash: ask<[], boolean>(IpcChannel.System_CheckGitBash, 0),
    getGitBashPath: ask<[], string | null>(IpcChannel.System_GetGitBashPath, 0),
    getGitBashPathInfo: ask<[], GitBashPathInfo>(IpcChannel.System_GetGitBashPathInfo, 0),
    setGitBashPath: ask<[newPath: string | null], boolean>(IpcChannel.System_SetGitBashPath, 1),
    getGitPath: ask<[], string | null>(IpcChannel.System_GetGitPath, 0),
    getGitPathInfo: ask<[], GitPathInfo>(IpcChannel.System_GetGitPathInfo, 0),
    setGitPath: ask<[newPath: string | null], boolean>(IpcChannel.System_SetGitPath, 1)
  },
  devTools: {
    toggle: ask(IpcChannel.System_ToggleDevTools, 0)
  },
  zip: {
    compress: ask<[text: string]>(IpcChannel.Zip_Compress, 1),
    decompress: ask<[text: Buffer]>(IpcChannel.Zip_Decompress, 1)
  },
  file: {
    select: ask<[options?: OpenDialogOptions], FileMetadata[] | null>(IpcChannel.File_Select, 1),
    upload: ask<[file: FileMetadata]>(IpcChannel.File_Upload, 1),
    delete: ask<[fileId: string]>(IpcChannel.File_Delete, 1),
    deleteExternalFile: ask<[filePath: string]>(IpcChannel.File_DeleteExternalFile, 1),
    deleteExternalDir: ask<[dirPath: string]>(IpcChannel.File_DeleteExternalDir, 1),
    trashExternalPath: ask<[targetPath: string]>(IpcChannel.File_TrashExternalPath, 1),
    move: ask<[path: string, newPath: string]>(IpcChannel.File_Move, 2),
    moveDir: ask<[dirPath: string, newDirPath: string]>(IpcChannel.File_MoveDir, 2),
    rename: ask<[path: string, newName: string]>(IpcChannel.File_Rename, 2),
    renameDir: ask<[dirPath: string, newName: string]>(IpcChannel.File_RenameDir, 2),
    exists: ask<[filePath: string], boolean>(IpcChannel.File_Exists, 1),
    statExternal: ask<[filePath: string], WorkspaceFileStat>(IpcChannel.File_StatExternal, 1),
    read: ask<[fileId: string, detectEncoding?: boolean]>(IpcChannel.File_Read, 2),
    readExternal: ask<[filePath: string, detectEncoding?: boolean]>(IpcChannel.File_ReadExternal, 2),
    readExternalBinary: ask<[filePath: string], FileExternalBinaryReadResult>(IpcChannel.File_ReadExternalBinary, 1),
    get: ask<[filePath: string], FileMetadata | null>(IpcChannel.File_Get, 1),
    createTempFile: ask<[fileName: string], string>(IpcChannel.File_CreateTempFile, 1),
    mkdir: ask<[dirPath: string]>(IpcChannel.File_Mkdir, 1),
    write: ask<[filePath: string, data: Uint8Array | string]>(IpcChannel.File_Write, 2),
    appendText: ask<[filePath: string, content: string]>(IpcChannel.File_AppendText, 2),
    open: ask<[options?: OpenDialogOptions]>(IpcChannel.File_Open, 1),
    openPath: ask<[path: string]>(IpcChannel.File_OpenPath, 1),
    save: ask<[path: string, content: string | NodeJS.ArrayBufferView, options?: any]>(IpcChannel.File_Save, 3),
    selectSavePath: ask<[path: string, options?: SaveDialogOptions], string | null>(IpcChannel.File_SelectSavePath, 2),
    selectFolder: ask<[options?: OpenDialogOptions], string | null>(IpcChannel.File_SelectFolder, 1),
    saveImage: ask<[name: string, data: string]>(IpcChannel.File_SaveImage, 2),
    binaryImage: ask<[fileId: string]>(IpcChannel.File_BinaryImage, 1),
    base64Image: ask<[fileId: string], { mime: string; base64: string; data: string }>(IpcChannel.File_Base64Image, 1),
    base64ExternalImage: ask<[filePath: string], { mime: string; base64: string; data: string }>(
      IpcChannel.File_Base64ExternalImage,
      1
    ),
    download: ask<[url: string, isUseContentType?: boolean]>(IpcChannel.File_Download, 2),
    getClipboardEntries: ask<[], Array<{ path: string; name: string; isDirectory: boolean }>>(
      IpcChannel.File_GetClipboardEntries,
      0
    ),
    setClipboardEntries: ask<[sourcePaths: string[]], boolean>(IpcChannel.File_SetClipboardEntries, 1),
    copyExternalEntries: ask<
      [sourcePaths: string[], targetDir: string, conflictStrategy: 'overwrite' | 'autoRename'],
      string[]
    >(IpcChannel.File_CopyExternalEntries, 3),
    moveExternalEntries: ask<
      [sourcePaths: string[], targetDir: string, conflictStrategy: 'overwrite' | 'autoRename'],
      string[]
    >(IpcChannel.File_MoveExternalEntries, 3),
    base64File: ask<[fileId: string]>(IpcChannel.File_Base64File, 1),
    getPathForFile: (file: File) => webUtils.getPathForFile(file),
    isTextFile: ask<[filePath: string], boolean>(IpcChannel.File_IsTextFile, 1),
    isDirectory: ask<[filePath: string], boolean>(IpcChannel.File_IsDirectory, 1),
    getDirectoryStructureAll: ask<[dirPath: string, options?: Record<string, unknown>]>(
      IpcChannel.File_GetDirectoryStructureAll,
      2
    ),
    listDirectory: ask<[dirPath: string, options?: DirectoryListOptions]>(IpcChannel.File_ListDirectory, 2),
    startFileWatcher: ask<[dirPath: string, config?: any]>(IpcChannel.File_StartWatcher, 2),
    stopFileWatcher: ask(IpcChannel.File_StopWatcher, 0),
    pauseFileWatcher: ask(IpcChannel.File_PauseWatcher, 0),
    resumeFileWatcher: ask(IpcChannel.File_ResumeWatcher, 0),
    // Only object payloads reach the callback.
    onFileChange: listen<(data: FileChangeEvent) => void>('file-change', (callback, data) => {
      if (data && typeof data === 'object') callback(data)
    }),
    showInFolder: ask<[path: string], void>(IpcChannel.File_ShowInFolder, 1)
  },
  fs: {
    read: ask<[pathOrUrl: string, encoding?: BufferEncoding]>(IpcChannel.Fs_Read, 2),
    readText: ask<[pathOrUrl: string], string>(IpcChannel.Fs_ReadText, 1)
  },
  eipaper: {
    importDocx: ask<[request: EIPaperDocxImportRequest], EIPaperDocxImportResult>(IpcChannel.EIPaper_ImportDocx, 1),
    importReport: ask<[request: EIPaperReportImportRequest], EIPaperReportImportResult>(
      IpcChannel.EIPaper_ImportReport,
      1
    )
  },
  writingDocx: {
    migrateEIPaper: ask<[request: WritingDocxMigrationRequest], WritingDocxMigrationResult>(
      IpcChannel.WritingDocx_MigrateEIPaper,
      1
    ),
    importReport: ask<[request: WritingDocxReportImportRequest], WritingDocxReportImportResult>(
      IpcChannel.WritingDocx_ImportReport,
      1
    ),
    docxWorkbench: {
      open: ask<[filePath: string], DocxWorkbenchOpenResult>(DOCX_WORKBENCH_IPC_CHANNELS.open, 1),
      save: ask<[request: DocxWorkbenchSaveRequest], DocxWorkbenchSaveResult>(DOCX_WORKBENCH_IPC_CHANNELS.save, 1),
      stat: ask<[filePath: string], DocxWorkbenchStatResult>(DOCX_WORKBENCH_IPC_CHANNELS.stat, 1),
      nativeAction: {
        execute: ask<[request: DocxWorkbenchNativeActionRequest], DocxWorkbenchNativeActionResult>(
          DOCX_WORKBENCH_IPC_CHANNELS.execute,
          1
        ),
        getCapabilities: ask<[request?: DocxWorkbenchNativeCapabilitiesRequest], DocxWorkbenchNativeCapabilitiesResult>(
          DOCX_WORKBENCH_IPC_CHANNELS.capabilities,
          1,
          { 0: () => ({}) }
        )
      },
      registerLiveTransaction: ask<[record: DocxWorkbenchLiveTransactionRecord], { success: boolean; error?: string }>(
        DOCX_WORKBENCH_IPC_CHANNELS.registerLiveTransaction,
        1
      ),
      releaseLiveTransaction: ask<[transactionId: string], void>(DOCX_WORKBENCH_IPC_CHANNELS.releaseLiveTransaction, 1),
      onEvent: listen<(event: DocxWorkbenchEvent) => void>(DOCX_WORKBENCH_IPC_CHANNELS.event)
    }
  },
  export: {
    toWord: ask<[markdown: string, fileName: string, outputPath?: string]>(IpcChannel.Export_Word, 3)
  },
  office: {
    docxRead: ask<[request: OfficeDocxReadRequest], OfficeToolResult>(IpcChannel.Office_DocxRead, 1),
    docxCreate: ask<[request: OfficeDocxCreateRequest], OfficeToolResult>(IpcChannel.Office_DocxCreate, 1),
    docxReplaceText: ask<[request: OfficeDocxReplaceTextRequest], OfficeToolResult>(
      IpcChannel.Office_DocxReplaceText,
      1
    ),
    pdfRead: ask<[request: OfficePdfReadRequest], OfficeToolResult>(IpcChannel.Office_PdfRead, 1),
    pdfTransform: ask<[request: OfficePdfTransformRequest], OfficeToolResult>(IpcChannel.Office_PdfTransform, 1),
    pptxRead: ask<[request: OfficePptxReadRequest], OfficeToolResult>(IpcChannel.Office_PptxRead, 1),
    pptxCreate: ask<[request: OfficePptxCreateRequest], OfficeToolResult>(IpcChannel.Office_PptxCreate, 1),
    xlsxRead: ask<[request: OfficeXlsxReadRequest], OfficeToolResult>(IpcChannel.Office_XlsxRead, 1),
    xlsxWrite: ask<[request: OfficeXlsxWriteRequest], OfficeToolResult>(IpcChannel.Office_XlsxWrite, 1),
    xlsxValidate: ask<[request: OfficeXlsxValidateRequest], OfficeToolResult>(IpcChannel.Office_XlsxValidate, 1)
  },
  latex: {
    detect: ask(IpcChannel.LaTeX_Detect, 0),
    compile: ask<[filePath: string, recipe?: string]>(IpcChannel.LaTeX_Compile, 2),
    clean: ask<[filePath: string]>(IpcChannel.LaTeX_Clean, 1),
    getLog: ask<[filePath: string]>(IpcChannel.LaTeX_GetLog, 1),
    inverseSearch: ask<[pdfPath: string, page: number, x: number, y: number]>(IpcChannel.LaTeX_InverseSearch, 4),
    importTemplateArchive: ask<[projectDataPath: string, archivePath: string]>(
      IpcChannel.LaTeX_ImportTemplateArchive,
      2
    ),
    scanTemplates: ask<[projectDataPath?: string]>(IpcChannel.LaTeX_ScanTemplates, 1),
    onCompileLog: listen<(chunk: string) => void>(IpcChannel.LaTeX_OnLog)
  },
  writing: {
    openPdfPreviewWindow: ask<
      [payload: { projectId: string; itemId: string; pdfPath: string; filePath?: string | null }]
    >(IpcChannel.Writing_OpenPdfPreviewWindow, 1),
    sendPdfSelectionToAssistant: ask<
      [
        payload: {
          projectId: string
          itemId: string
          pdfPath: string
          filePath?: string | null
          pageNumber: number
          text: string
          x: number
          y: number
          prompt: string
        }
      ]
    >(IpcChannel.Writing_SendPdfSelectionToAssistant, 1),
    requestWorkspaceFocus: ask<
      [
        payload: {
          projectId: string
          itemId: string
          filePath?: string | null
          pdfPath?: string | null
          showPdfPreview?: boolean
          showCompileLog?: boolean
          assistantInput?: string | null
          assistantInternalSystemPrompt?: string | null
          assistantAutoSend?: boolean
          assistantMode?: 'vibe' | 'plan'
          lineNumber?: number | null
          pdfAnnotationApply?: PdfAnnotationApplyContext | null
          focusMainWindow?: boolean
        }
      ]
    >(IpcChannel.Writing_RequestWorkspaceFocusFromWindow, 1)
  },
  readingNote: {
    openWindow: ask<[payload: { noteId: string; projectId?: string; referenceId?: string }]>(
      IpcChannel.ReadingNote_OpenWindow,
      1
    ),
    requestWorkspaceFocus: ask<
      [payload: { noteId: string; projectId?: string; referenceId?: string; blockId?: string }]
    >(IpcChannel.ReadingNote_RequestWorkspaceFocusFromWindow, 1)
  },
  git: {
    init: ask<[dir: string]>(IpcChannel.Git_Init, 1),
    addAll: ask<[dir: string]>(IpcChannel.Git_AddAll, 1),
    commit: ask<[dir: string, message: string, authorName?: string, authorEmail?: string]>(IpcChannel.Git_Commit, 4),
    log: ask<[dir: string, depth?: number]>(IpcChannel.Git_Log, 2),
    status: ask<[dir: string]>(IpcChannel.Git_Status, 1),
    checkout: ask<[dir: string, ref: string]>(IpcChannel.Git_Checkout, 2),
    getRepoInfo: ask<[dir: string]>(IpcChannel.Git_GetRepoInfo, 1),
    statusDetailed: ask<[dir: string]>(IpcChannel.Git_StatusDetailed, 1),
    listBranches: ask<[dir: string]>(IpcChannel.Git_ListBranches, 1),
    diff: ask<[dir: string, options?: { filePath?: string; staged?: boolean }]>(IpcChannel.Git_Diff, 2),
    stage: ask<[dir: string, files: string[]]>(IpcChannel.Git_Stage, 2),
    unstage: ask<[dir: string, files: string[]]>(IpcChannel.Git_Unstage, 2),
    discard: ask<[dir: string, files: string[]]>(IpcChannel.Git_Discard, 2),
    fetch: ask<[dir: string, remote?: string]>(IpcChannel.Git_Fetch, 2),
    pull: ask<[dir: string, remote?: string, branch?: string]>(IpcChannel.Git_Pull, 3),
    push: ask<[dir: string, remote?: string, branch?: string, setUpstream?: boolean]>(IpcChannel.Git_Push, 4),
    addRemote: ask<[dir: string, name: string, url: string]>(IpcChannel.Git_AddRemote, 3),
    setRemoteUrl: ask<[dir: string, name: string, url: string]>(IpcChannel.Git_SetRemoteUrl, 3),
    removeRemote: ask<[dir: string, name: string]>(IpcChannel.Git_RemoveRemote, 2),
    createBranch: ask<[dir: string, name: string, fromRef?: string]>(IpcChannel.Git_CreateBranch, 3),
    graphLog: ask<[dir: string, depth?: number]>(IpcChannel.Git_GraphLog, 2),
    revert: ask<[dir: string, commitOid: string]>(IpcChannel.Git_Revert, 2),
    reset: ask<[dir: string, commitOid: string]>(IpcChannel.Git_Reset, 2),
    diffRange: ask<[dir: string, fromRef: string, toRef: string]>(IpcChannel.Git_DiffRange, 3),
    restoreFile: ask<[dir: string, ref: string, filePath: string]>(IpcChannel.Git_RestoreFile, 3),
    getFileAtRef: ask<[dir: string, ref: string, filePath: string], string | null>(IpcChannel.Git_GetFileAtRef, 3)
  },
  ungit: {
    start: ask<[config?: { port?: number; rootPath?: string }]>(IpcChannel.Ungit_Start, 1),
    stop: ask(IpcChannel.Ungit_Stop, 0),
    getStatus: ask(IpcChannel.Ungit_GetStatus, 0)
  },
  openPath: ask<[path: string]>(IpcChannel.Open_Path, 1),
  window: {
    getSize: ask<[], [number, number]>(IpcChannel.Windows_GetSize, 0)
  },
  fileService: {
    upload: ask<[provider: Provider, file: FileMetadata], FileUploadResponse>(IpcChannel.FileService_Upload, 2),
    list: ask<[provider: Provider], FileListResponse>(IpcChannel.FileService_List, 1),
    delete: ask<[provider: Provider, fileId: string]>(IpcChannel.FileService_Delete, 2),
    retrieve: ask<[provider: Provider, fileId: string], FileUploadResponse>(IpcChannel.FileService_Retrieve, 2)
  },
  vertexAI: {
    getAuthHeaders: ask<[params: { projectId: string; serviceAccount?: { privateKey: string; clientEmail: string } }]>(
      IpcChannel.VertexAI_GetAuthHeaders,
      1
    ),
    getAccessToken: ask<[params: { projectId: string; serviceAccount?: { privateKey: string; clientEmail: string } }]>(
      IpcChannel.VertexAI_GetAccessToken,
      1
    )
  },
  ovms: {
    isSupported: ask<[], boolean>(IpcChannel.Ovms_IsSupported, 0),
    addModel: ask<[modelName: string, modelId: string, modelSource: string, task: string]>(IpcChannel.Ovms_AddModel, 4),
    stopAddModel: ask(IpcChannel.Ovms_StopAddModel, 0),
    isRunning: ask(IpcChannel.Ovms_IsRunning, 0),
    getStatus: ask(IpcChannel.Ovms_GetStatus, 0),
    runOvms: ask(IpcChannel.Ovms_RunOVMS, 0),
    stopOvms: ask(IpcChannel.Ovms_StopOVMS, 0)
  },
  config: {
    set: ask<[key: string, value: any, isNotify?: boolean]>(IpcChannel.Config_Set, 3, { 2: () => false }),
    get: ask<[key: string]>(IpcChannel.Config_Get, 1)
  },
  miniWindow: {
    hide: ask(IpcChannel.MiniWindow_Hide, 0),
    close: ask(IpcChannel.MiniWindow_Close, 0),
    setResearchClawHistoryExpanded: ask<[expanded: boolean]>(IpcChannel.MiniWindow_SetResearchClawHistoryExpanded, 1),
    maximize: ask(IpcChannel.MiniWindow_Maximize, 0),
    unmaximize: ask(IpcChannel.MiniWindow_Unmaximize, 0),
    isMaximized: ask(IpcChannel.MiniWindow_IsMaximized, 0),
    onMaximizedChange: listen<(isMaximized: boolean) => void>(IpcChannel.MiniWindow_MaximizedChanged)
  },
  desktopPet: {
    getConfig: ask<[], DesktopPetConfig>(IpcChannel.DesktopPet_GetConfig, 0),
    setConfig: ask<[patch: Partial<DesktopPetConfig>], DesktopPetConfig>(IpcChannel.DesktopPet_SetConfig, 1),
    listSkins: ask<
      [],
      Array<{
        slug: string
        displayName: string
        description?: string
        spritesheetUrl?: string
        animations?: Record<string, { fps?: number }>
        source: 'builtin' | 'user' | 'codex' | 'classic'
      }>
    >(IpcChannel.DesktopPet_ListSkins, 0),
    importSkin: ask<[], { slug: string; displayName: string } | null>(IpcChannel.DesktopPet_ImportSkin, 0),
    openSkinsFolder: ask<[], string>(IpcChannel.DesktopPet_OpenSkinsFolder, 0),
    getActivity: ask<[], DesktopPetActivity>(IpcChannel.DesktopPet_GetActivity, 0),
    setMouseIgnore: tell<[ignore: boolean]>(IpcChannel.DesktopPet_SetMouseIgnore, 1),
    ackActivity: tell(IpcChannel.DesktopPet_AckActivity, 0),
    onActivityChanged: listen<(activity: DesktopPetActivity) => void>(IpcChannel.DesktopPet_ActivityChanged),
    onConfigChanged: listen<(config: DesktopPetConfig) => void>(IpcChannel.DesktopPet_ConfigChanged)
  },
  researchClaw: {
    showDialogWindow: ask(IpcChannel.ResearchClaw_ShowMiniWindow, 0),
    resetDialogWindow: ask(IpcChannel.ResearchClaw_ResetMiniWindow, 0),
    showFloatingBubble: ask(IpcChannel.ResearchClaw_ShowBubbleWindow, 0),
    hideFloatingBubble: ask(IpcChannel.ResearchClaw_HideBubbleWindow, 0),
    moveBubbleWindow: ask<[offsetX: number, offsetY: number]>(IpcChannel.ResearchClaw_MoveBubbleWindow, 2),
    showBubbleContextMenu: ask(IpcChannel.ResearchClaw_ShowBubbleContextMenu, 0),
    setFloatingBubbleEnabled: ask<[enabled: boolean]>(IpcChannel.ResearchClaw_SetBubbleEnabled, 1),
    getChannelConfig: ask<[channel: ResearchClawChannelKey], ResearchClawChannelDisplayConfig>(
      IpcChannel.ResearchClaw_GetChannelConfig,
      1
    ),
    saveChannelConfig: ask<[channel: ResearchClawChannelKey, payload: ResearchClawChannelConfigPayload]>(
      IpcChannel.ResearchClaw_SaveChannelConfig,
      2
    ),
    validateChannelConfig: ask<[channel: ResearchClawChannelKey, payload?: ResearchClawChannelConfigPayload]>(
      IpcChannel.ResearchClaw_ValidateChannelConfig,
      2
    ),
    testChannelConfig: ask<[channel: ResearchClawChannelKey, payload?: ResearchClawChannelConfigPayload]>(
      IpcChannel.ResearchClaw_TestChannelConfig,
      2
    ),
    getWindowState: ask(IpcChannel.ResearchClaw_GetWindowState, 0),
    navigateMainWindow: ask<[route: string, options?: { focus?: boolean }]>(
      IpcChannel.ResearchClaw_NavigateMainWindow,
      2
    ),
    startLocalTask: ask<[payload: ResearchClawLocalTaskPayload]>(IpcChannel.ResearchClaw_StartLocalTask, 1),
    onRemoteCommand: listen<(payload: ResearchClawRemoteCommandPayload) => void>(IpcChannel.ResearchClaw_RemoteCommand),
    onLocalTask: listen<(payload: ResearchClawLocalTaskPayload) => void>(IpcChannel.ResearchClaw_LocalTask)
  },
  /** Screenshot to copy / save / ask AI (see src/main/services/screenshot). */
  screenshot: {
    start: ask<[request: ScreenshotStartRequest], ScreenshotStartResult>(IpcChannel.Screenshot_Start, 1),
    setShortcut: ask<[setting: ScreenshotShortcutSetting], ScreenshotShortcutStatus>(
      IpcChannel.Screenshot_SetShortcut,
      1
    ),
    getShortcutStatus: ask<[], ScreenshotShortcutStatus>(IpcChannel.Screenshot_GetShortcutStatus, 0),
    onAttach: listen<(payload: ScreenshotAttachPayload) => void>(IpcChannel.Screenshot_Attach),
    onVisiblePanelQuery: listen<(query: ScreenshotVisiblePanelQuery) => void>(IpcChannel.Screenshot_QueryVisiblePanel),
    replyVisiblePanel: tell<[reply: ScreenshotVisiblePanelReply]>(IpcChannel.Screenshot_VisiblePanelReply, 1),
    /** Used by the capture overlay page only. */
    overlay: {
      getInit: ask<[], ScreenshotOverlayInit | null>(IpcChannel.Screenshot_OverlayGetInit, 0),
      ready: tell(IpcChannel.Screenshot_OverlayReady, 0),
      selectionStarted: tell(IpcChannel.Screenshot_OverlaySelectionStarted, 0),
      finish: tell<[result: ScreenshotOverlayResult]>(IpcChannel.Screenshot_OverlayFinish, 1),
      onReset: listen<() => void>(IpcChannel.Screenshot_OverlayReset, (callback) => callback()),
      /** the save dialog was cancelled: the overlay is back with its selection */
      onResume: listen<() => void>(IpcChannel.Screenshot_OverlayResume, (callback) => callback())
    }
  },
  aes: {
    encrypt: ask<[text: string, secretKey: string, iv: string]>(IpcChannel.Aes_Encrypt, 3),
    decrypt: ask<[encryptedData: string, iv: string, secretKey: string]>(IpcChannel.Aes_Decrypt, 3)
  },
  mcp: {
    removeServer: ask<[server: MCPServer]>(IpcChannel.Mcp_RemoveServer, 1),
    restartServer: ask<[server: MCPServer]>(IpcChannel.Mcp_RestartServer, 1),
    stopServer: ask<[server: MCPServer]>(IpcChannel.Mcp_StopServer, 1),
    listTools: ask<[server: MCPServer]>(IpcChannel.Mcp_ListTools, 1),
    callTool: ({ server, name, args, callId }: { server: MCPServer; name: string; args: any; callId?: string }) =>
      ipcRenderer.invoke(IpcChannel.Mcp_CallTool, { server, name, args, callId }),
    listPrompts: ask<[server: MCPServer]>(IpcChannel.Mcp_ListPrompts, 1),
    listResources: ask<[server: MCPServer]>(IpcChannel.Mcp_ListResources, 1),
    getResource: ({ server, uri }: { server: MCPServer; uri: string }) =>
      ipcRenderer.invoke(IpcChannel.Mcp_GetResource, { server, uri }),
    getInstallInfo: ask(IpcChannel.Mcp_GetInstallInfo, 0),
    checkMcpConnectivity: ask<[server: any]>(IpcChannel.Mcp_CheckConnectivity, 1),
    // The package travels as an ArrayBuffer (a File cannot cross the bridge).
    uploadDxt: async (file: File) => ipcRenderer.invoke(IpcChannel.Mcp_UploadDxt, await file.arrayBuffer(), file.name),
    abortTool: ask<[callId: string]>(IpcChannel.Mcp_AbortTool, 1),
    getServerVersion: ask<[server: MCPServer], string | null>(IpcChannel.Mcp_GetServerVersion, 1),
    getServerLogs: ask<[server: MCPServer], MCPServerLogEntry[]>(IpcChannel.Mcp_GetServerLogs, 1),
    onServerLog: listen<(log: MCPServerLogEntry & { serverId?: string }) => void>(IpcChannel.Mcp_ServerLog)
  },
  paperFetch: {
    fetchPdf: ask<[request: PaperFetchRequest], PaperFetchResult>(IpcChannel.PaperFetch_FetchPdf, 1),
    fetchWebMarkdown: ask<[request: PaperWebFetchRequest], PaperWebFetchResult>(
      IpcChannel.PaperFetch_FetchWebMarkdown,
      1
    ),
    openLandingPage: ask<[request: PaperLandingPageOpenRequest], PaperLandingPageOpenResult>(
      IpcChannel.PaperFetch_OpenLandingPage,
      1
    )
  },
  references: {
    readZoteroLocalLibrary: ask<[], ZoteroReadLocalLibraryResult>(IpcChannel.Reference_ZoteroReadLocalLibrary, 0)
  },
  python: {
    execute: ask<[script: string, context?: Record<string, any>, timeout?: number]>(IpcChannel.Python_Execute, 3)
  },
  pythonRuntime: {
    getInfo: ask<[], PythonRuntimeInfo>(IpcChannel.PythonRuntime_GetInfo, 0),
    selectInterpreter: ask<[executablePath: string], PythonRuntimeInfo>(IpcChannel.PythonRuntime_SelectInterpreter, 1),
    restoreBundled: ask<[], PythonRuntimeInfo>(IpcChannel.PythonRuntime_RestoreBundled, 0)
  },
  terminal: {
    create: ask<[options: { id: string; cwd?: string; shell?: string }]>(IpcChannel.Terminal_Create, 1),
    write: ask<[id: string, data: string]>(IpcChannel.Terminal_Write, 2),
    resize: ask<[id: string, cols: number, rows: number]>(IpcChannel.Terminal_Resize, 3),
    kill: ask<[id: string]>(IpcChannel.Terminal_Kill, 1),
    list: ask(IpcChannel.Terminal_List, 0),
    exec: ask<[id: string, command: string, timeoutMs?: number]>(IpcChannel.Terminal_Exec, 3),
    execInPty: ask<[id: string, command: string, options?: { timeoutMs?: number; background?: boolean; cwd?: string }]>(
      IpcChannel.Terminal_ExecInPty,
      3
    ),
    readBufferClean: ask<[id: string, lastN?: number]>(IpcChannel.Terminal_ReadBufferClean, 2),
    onOutput: listen<(data: { id: string; data: string }) => void>('terminal-output'),
    onExit: listen<(data: { id: string; code: number | null; signal: string | null }) => void>('terminal-exit')
  },
  remoteWorkspace: {
    testConnection: ask<[request: RemoteWorkspaceConnectionTestRequest], RemoteWorkspaceConnectionTestResult>(
      IpcChannel.RemoteWorkspace_TestConnection,
      1
    ),
    browseDirectory: ask<[request: RemoteWorkspaceBrowseDirectoryRequest], RemoteWorkspaceBrowseDirectoryResult>(
      IpcChannel.RemoteWorkspace_BrowseDirectory,
      1
    ),
    listProfiles: ask<[projectId?: string], CodingWorkspaceProfile[]>(IpcChannel.RemoteWorkspace_ListProfiles, 1),
    saveProfile: ask<[profile: CodingWorkspaceProfile], CodingWorkspaceProfile>(
      IpcChannel.RemoteWorkspace_SaveProfile,
      1
    ),
    deleteProfile: ask<[profileId: string], void>(IpcChannel.RemoteWorkspace_DeleteProfile, 1),
    activateSelection: ask<[selection: RemoteWorkspaceSelectionRequest]>(
      IpcChannel.RemoteWorkspace_ActivateSelection,
      1
    ),
    saveSecret: ask<[profileId: string, payload: RemoteWorkspaceSecretPayload], void>(
      IpcChannel.RemoteWorkspace_SaveSecret,
      2
    ),
    deleteSecret: ask<[profileId: string], void>(IpcChannel.RemoteWorkspace_DeleteSecret, 1),
    listDirectory: ask<[request: RemoteWorkspaceDirectoryRequest], string[]>(
      IpcChannel.RemoteWorkspace_ListDirectory,
      1
    ),
    getDirectoryStructureAll: ask<[request: RemoteWorkspaceDirectoryRequest]>(
      IpcChannel.RemoteWorkspace_GetDirectoryStructureAll,
      1
    ),
    readFile: ask<[request: RemoteWorkspaceFileRequest], string>(IpcChannel.RemoteWorkspace_ReadFile, 1),
    statFile: ask<[request: RemoteWorkspaceFileRequest], WorkspaceFileStat>(IpcChannel.RemoteWorkspace_StatFile, 1),
    writeFile: ask<[request: RemoteWorkspaceWriteFileRequest], void>(IpcChannel.RemoteWorkspace_WriteFile, 1),
    mkdir: ask<[request: RemoteWorkspaceCreateDirectoryRequest], void>(IpcChannel.RemoteWorkspace_Mkdir, 1),
    rename: ask<[request: RemoteWorkspaceRenameRequest], void>(IpcChannel.RemoteWorkspace_Rename, 1),
    deletePath: ask<[request: RemoteWorkspaceDeleteRequest], void>(IpcChannel.RemoteWorkspace_DeletePath, 1),
    uploadLocalEntries: ask<[request: RemoteWorkspaceUploadRequest], RemoteWorkspaceUploadResult>(
      IpcChannel.RemoteWorkspace_UploadLocalEntries,
      1
    ),
    downloadToLocal: ask<[request: RemoteWorkspaceDownloadRequest], RemoteWorkspaceDownloadResult>(
      IpcChannel.RemoteWorkspace_DownloadToLocal,
      1
    ),
    startIdeSession: ask<[request: RemoteIdeSessionStartRequest], RemoteIdeSessionStartResult>(
      IpcChannel.RemoteWorkspace_StartIdeSession,
      1
    ),
    stopIdeSession: ask<[profileId: string], void>(IpcChannel.RemoteWorkspace_StopIdeSession, 1),
    openFileInIde: ask<[request: RemoteIdeOpenFileRequest], void>(IpcChannel.RemoteWorkspace_OpenFileInIde, 1),
    createTerminal: ask<[request: RemoteTerminalCreateRequest], RemoteTerminalSessionInfo>(
      IpcChannel.RemoteWorkspace_CreateTerminal,
      1
    ),
    listTerminals: ask<[profileId?: string], RemoteTerminalSessionInfo[]>(IpcChannel.RemoteWorkspace_ListTerminals, 1),
    execTerminal: ask<[request: RemoteTerminalExecRequest], RemoteTerminalExecResult>(
      IpcChannel.RemoteWorkspace_ExecTerminal,
      1
    ),
    readTerminal: ask<[request: RemoteTerminalReadRequest], string>(IpcChannel.RemoteWorkspace_ReadTerminal, 1),
    writeTerminal: ask<[request: RemoteTerminalWriteRequest], boolean>(IpcChannel.RemoteWorkspace_WriteTerminal, 1),
    resizeTerminal: ask<[request: RemoteTerminalResizeRequest], boolean>(IpcChannel.RemoteWorkspace_ResizeTerminal, 1),
    killTerminal: ask<[request: RemoteTerminalKillRequest], boolean>(IpcChannel.RemoteWorkspace_KillTerminal, 1),
    onTerminalOutput: listen<(payload: RemoteWorkspaceTerminalOutputEvent) => void>(
      IpcChannel.RemoteWorkspace_TerminalOutput
    ),
    onTerminalExit: listen<(payload: RemoteWorkspaceTerminalExitEvent) => void>(IpcChannel.RemoteWorkspace_TerminalExit)
  },
  shell: {
    openExternal: (url: string, options?: Electron.OpenExternalOptions) => shell.openExternal(url, options)
  },
  copilot: {
    getAuthMessage: ask<[headers?: Record<string, string>]>(IpcChannel.Copilot_GetAuthMessage, 1),
    getCopilotToken: ask<[device_code: string, headers?: Record<string, string>]>(
      IpcChannel.Copilot_GetCopilotToken,
      2
    ),
    saveCopilotToken: ask<[access_token: string]>(IpcChannel.Copilot_SaveCopilotToken, 1),
    getToken: ask<[headers?: Record<string, string>]>(IpcChannel.Copilot_GetToken, 1),
    logout: ask(IpcChannel.Copilot_Logout, 0),
    getUser: ask<[token: string]>(IpcChannel.Copilot_GetUser, 1)
  },
  // Binary related APIs
  isBinaryExist: ask<[name: string]>(IpcChannel.App_IsBinaryExist, 1),
  installUVBinary: ask(IpcChannel.App_InstallUvBinary, 0),
  installBunBinary: ask(IpcChannel.App_InstallBunBinary, 0),
  installOvmsBinary: ask(IpcChannel.App_InstallOvmsBinary, 0),
  /** .docx files the OS asked EasyIdea to open (Explorer "Open with" / right-click, macOS open-file). */
  docxOpen: {
    /** Marks this window as ready and returns the files queued before it was. */
    consumePending: ask<[], string[]>(IpcChannel.DocxOpen_ConsumePending, 0),
    /** Stop receiving requests; new ones queue in the main process until consumePending is called again. */
    detach: ask<[], void>(IpcChannel.DocxOpen_Detach, 0),
    // Anything but a list of paths arrives as an empty list.
    onRequest: listen<(paths: string[]) => void>(IpcChannel.DocxOpen_Request, (callback, paths) =>
      callback(Array.isArray(paths) ? paths : [])
    )
  },
  searchService: {
    closeSearchWindow: ask<[uid: string]>(IpcChannel.SearchWindow_Close, 1),
    openUrlInSearchWindow: ask<[uid: string, url: string]>(IpcChannel.SearchWindow_OpenUrl, 2)
  },
  webview: {
    setOpenLinkExternal: ask<[webviewId: number, isExternal: boolean, openMode?: 'same-window' | 'popup']>(
      IpcChannel.Webview_SetOpenLinkExternal,
      3,
      { 2: () => 'same-window' }
    ),
    setSpellCheckEnabled: ask<[webviewId: number, isEnable: boolean]>(IpcChannel.Webview_SetSpellCheckEnabled, 2),
    printHTMLToPDF: ask<
      [
        request: {
          html: string
          landscape?: boolean
          outputPath: string
          pageSize?: 'A4' | 'A5' | 'Legal' | 'Letter' | 'Tabloid'
        }
      ]
    >(IpcChannel.Webview_PrintHTMLToPDF, 1),
    onFindShortcut: listen<(payload: WebviewKeyEvent) => void>(IpcChannel.Webview_SearchHotkey)
  },
  journalSubmission: {
    prepareSession: ask<[payload: { projectId: string; sessionId: string }]>(
      IpcChannel.JournalSubmission_PrepareSession,
      1
    ),
    startAutomationSession: ask<[payload: { projectId: string; sessionId: string }]>(
      IpcChannel.JournalSubmission_StartAutomation,
      1
    ),
    stopAutomationSession: ask<[payload: { projectId: string; sessionId: string }]>(
      IpcChannel.JournalSubmission_StopAutomation,
      1
    ),
    flushSessionStorage: ask<[payload: { projectId: string; sessionId: string }]>(
      IpcChannel.JournalSubmission_FlushSessionStorage,
      1
    )
  },
  storeSync: {
    subscribe: ask(IpcChannel.StoreSync_Subscribe, 0),
    unsubscribe: ask(IpcChannel.StoreSync_Unsubscribe, 0),
    onUpdate: ask<[action: any]>(IpcChannel.StoreSync_OnUpdate, 1)
  },
  quoteToMainWindow: ask<[text: string]>(IpcChannel.App_QuoteToMain, 1),
  setDisableHardwareAcceleration: ask<[isDisable: boolean]>(IpcChannel.App_SetDisableHardwareAcceleration, 1),
  setUseSystemTitleBar: ask<[isActive: boolean]>(IpcChannel.App_SetUseSystemTitleBar, 1),
  easyidea: {
    syncAuth: ask<[payload: EasyIdeaAuthSyncPayload], void>(IpcChannel.EasyIdea_AuthSync, 1),
    clearAuthSync: ask<[], void>(IpcChannel.EasyIdea_AuthClear, 0),
    /** Tokens main got from its own refresh; only the main window subscribes. */
    onAuthUpdated: listen<(payload: EasyIdeaAuthUpdatedPayload) => void>(IpcChannel.EasyIdea_AuthUpdated),
    /** Main's copy of the session stopped working and the user has to sign in again. */
    onReauthRequired: listen<(payload: EasyIdeaReauthRequiredPayload) => void>(IpcChannel.EasyIdea_ReauthRequired)
  },
  privacyLock: {
    getStatus: ask<[], PrivacyLockStatus>(IpcChannel.PrivacyLock_GetStatus, 0),
    setPassword: ask<[payload: PrivacyLockSetPasswordPayload], PrivacyLockStatus>(
      IpcChannel.PrivacyLock_SetPassword,
      1
    ),
    setEnabled: ask<[enabled: boolean], PrivacyLockStatus>(IpcChannel.PrivacyLock_SetEnabled, 1),
    verifyPassword: ask<[password: string], PrivacyLockVerifyResult>(IpcChannel.PrivacyLock_VerifyPassword, 1),
    resetPassword: ask<[password: string], PrivacyLockStatus>(IpcChannel.PrivacyLock_ResetPassword, 1),
    refreshWindow: ask<[], void>(IpcChannel.PrivacyLock_RefreshWindow, 0),
    onStateChanged: listen<(payload: PrivacyLockStateChangedPayload) => void>(IpcChannel.PrivacyLock_StateChanged)
  },
  windowControls: {
    minimize: ask<[], void>(IpcChannel.Windows_Minimize, 0),
    maximize: ask<[], void>(IpcChannel.Windows_Maximize, 0),
    unmaximize: ask<[], void>(IpcChannel.Windows_Unmaximize, 0),
    close: ask<[], void>(IpcChannel.Windows_Close, 0),
    isMaximized: ask<[], boolean>(IpcChannel.Windows_IsMaximized, 0),
    onMaximizedChange: listen<(isMaximized: boolean) => void>(IpcChannel.Windows_MaximizedChanged)
  },
  apiServer: {
    getStatus: ask<[], GetApiServerStatusResult>(IpcChannel.ApiServer_GetStatus, 0),
    start: ask<[], StartApiServerStatusResult>(IpcChannel.ApiServer_Start, 0),
    restart: ask<[], RestartApiServerStatusResult>(IpcChannel.ApiServer_Restart, 0),
    stop: ask<[], StopApiServerStatusResult>(IpcChannel.ApiServer_Stop, 0),
    onReady: listen<() => void>(IpcChannel.ApiServer_Ready, (callback) => callback())
  },
  scopedSkill: {
    create: ask<[options: ScopedSkillCreateOptions], ScopedSkillResult<PluginMetadata>>(
      IpcChannel.ScopedSkill_Create,
      1
    ),
    install: ask<[options: ScopedSkillInstallOptions], ScopedSkillResult<PluginMetadata>>(
      IpcChannel.ScopedSkill_Install,
      1
    ),
    uninstall: ask<[options: ScopedSkillUninstallOptions], ScopedSkillResult<void>>(
      IpcChannel.ScopedSkill_Uninstall,
      1
    ),
    listInstalled: ask<
      [
        options: {
          scope: 'project' | 'global'
          workdir?: string
          forceRebuild?: boolean
        }
      ],
      ScopedSkillResult<ScopedInstalledSkill[]>
    >(IpcChannel.ScopedSkill_ListInstalled, 1),
    readContent: ask<[options: ScopedSkillReadOptions], ScopedSkillResult<string>>(
      IpcChannel.ScopedSkill_ReadContent,
      1
    )
  },
  openCodeAgents: {
    list: ask<[], OpenCodeAgentInfo[]>(IpcChannel.OpenCodeAgents_List, 0),
    save: ask<[input: OpenCodeAgentSaveInput], OpenCodeAgentInfo>(IpcChannel.OpenCodeAgents_Save, 1),
    delete: ask<[id: string], void>(IpcChannel.OpenCodeAgents_Delete, 1),
    /** Max sub-agents running at once in one conversation (engine-enforced). */
    getSubagentLimit: ask<[], number>(IpcChannel.OpenCodeAgents_GetSubagentLimit, 0),
    setSubagentLimit: ask<[limit: number], number>(IpcChannel.OpenCodeAgents_SetSubagentLimit, 1)
  },
  openCodeConversation: {
    ensureSession: ask<
      [
        payload: {
          conversationKey?: string
          memory?: ConversationMemory
          modelId: string
          sessionId?: string
          sessionTitle?: string
          workingDirectory?: string
        }
      ],
      { conversationKey: string; sessionId: string }
    >(IpcChannel.OpenCodeConversation_EnsureSession, 1),
    listSessions: ask<
      [
        payload?: {
          includeAllDirectories?: boolean
          limit?: number
          roots?: boolean
          search?: string
          workingDirectory?: string
        }
      ],
      Record<string, unknown>[]
    >(IpcChannel.OpenCodeConversation_ListSessions, 1),
    getSession: ask<[payload: { sessionId: string; workingDirectory?: string }], Record<string, unknown>>(
      IpcChannel.OpenCodeConversation_GetSession,
      1
    ),
    getSessionDiff: ask<[payload: { sessionId: string; workingDirectory?: string }], Record<string, unknown>[]>(
      IpcChannel.OpenCodeConversation_GetSessionDiff,
      1
    ),
    listMessages: ask<
      [
        payload: {
          sessionId: string
          limit?: number
          workingDirectory?: string
        }
      ],
      Record<string, unknown>[]
    >(IpcChannel.OpenCodeConversation_ListMessages, 1),
    listChildSessions: ask<
      [
        payload: {
          sessionId: string
          workingDirectory?: string
        }
      ],
      Record<string, unknown>[]
    >(IpcChannel.OpenCodeConversation_ListChildSessions, 1),
    resolveModelLimits: ask<
      [
        payload: {
          modelId: string
        }
      ],
      {
        context: number
        input?: number
        modelId: string
        output: number
        providerId: string
      }
    >(IpcChannel.OpenCodeConversation_ResolveModelLimits, 1),
    updateSession: ask<
      [
        payload: {
          sessionId: string
          title?: string
          workingDirectory?: string
        }
      ],
      Record<string, unknown>
    >(IpcChannel.OpenCodeConversation_UpdateSession, 1),
    deleteSession: ask<[payload: { sessionId: string; workingDirectory?: string }], boolean>(
      IpcChannel.OpenCodeConversation_DeleteSession,
      1
    ),
    setSessionArchived: ask<
      [
        payload: {
          archived: boolean
          sessionId: string
          workingDirectory?: string
        }
      ],
      boolean
    >(IpcChannel.OpenCodeConversation_SetSessionArchived, 1),
    compactSession: ask<[payload: { sessionId: string; modelId: string; workingDirectory?: string }], boolean>(
      IpcChannel.OpenCodeConversation_CompactSession,
      1
    ),
    revertSession: ask<
      [
        payload: {
          sessionId: string
          messageId: string
          workingDirectory?: string
        }
      ],
      Record<string, unknown>
    >(IpcChannel.OpenCodeConversation_RevertSession, 1),
    unrevertSession: ask<[payload: { sessionId: string; workingDirectory?: string }], Record<string, unknown>>(
      IpcChannel.OpenCodeConversation_UnrevertSession,
      1
    ),
    sendTurn: ask<
      [
        payload: {
          requestId: string
          agent?: string
          conversationKey?: string
          enableWebSearch?: boolean
          memory?: ConversationMemory
          mcpServers?: unknown[]
          messages: ConversationMessage[]
          modelId: string
          sessionId?: string
          sessionTitle?: string
          systemPrompt: string
          workingDirectory?: string
        }
      ],
      string
    >(IpcChannel.OpenCodeConversation_SendTurn, 1),
    sendFollowup: ask<
      [
        payload: {
          agent?: string
          conversationKey?: string
          domainContext?: ConversationDomainContext
          enableWebSearch?: boolean
          memory?: ConversationMemory
          mcpServers?: unknown[]
          messages: ConversationMessage[]
          modelId: string
          sessionId: string
          systemPrompt?: string
          workingDirectory?: string
        }
      ],
      { sessionId: string }
    >(IpcChannel.OpenCodeConversation_SendFollowup, 1),
    start: ask<
      [
        payload: {
          requestId: string
          agent?: string
          conversationKey?: string
          domainContext?: ConversationDomainContext
          enableWebSearch?: boolean
          memory?: ConversationMemory
          mcpServers?: unknown[]
          messages: ConversationMessage[]
          modelId: string
          sessionId?: string
          sessionTitle?: string
          systemPrompt: string
          workingDirectory?: string
        }
      ],
      string
    >(IpcChannel.OpenCodeConversation_Start, 1),
    abort: ask<[requestId: string], void>(IpcChannel.OpenCodeConversation_Abort, 1),
    replyPermission: ask<
      [
        payload: {
          conversationKey?: string
          message?: string
          reply: 'always' | 'once' | 'reject'
          requestId: string
          sessionId?: string
          workingDirectory?: string
        }
      ],
      void
    >(IpcChannel.OpenCodeConversation_ReplyPermission, 1),
    replyQuestion: ask<
      [
        payload: {
          answers?: string[][]
          conversationKey?: string
          reject?: boolean
          requestId: string
          sessionId?: string
          workingDirectory?: string
        }
      ],
      void
    >(IpcChannel.OpenCodeConversation_ReplyQuestion, 1),
    reset: ask<[conversationKey: string], void>(IpcChannel.OpenCodeConversation_Reset, 1),
    onEvent: listen<(payload: OpenCodeConversationEvent) => void>(IpcChannel.OpenCodeConversation_Event)
  },
  openCodeMemory: {
    getConfig: ask<[], OpenCodeMemoryResult<OpenCodeMemoryGlobalConfig>>(IpcChannel.OpenCodeMemory_GetConfig, 0),
    updateConfig: ask<[payload: Partial<OpenCodeMemoryGlobalConfig>], OpenCodeMemoryResult<OpenCodeMemoryGlobalConfig>>(
      IpcChannel.OpenCodeMemory_UpdateConfig,
      1
    ),
    updateProjectConfig: ask<
      [payload: Partial<OpenCodeMemoryProjectConfig>],
      OpenCodeMemoryResult<OpenCodeMemoryProjectConfig>
    >(IpcChannel.OpenCodeMemory_UpdateProjectConfig, 1),
    list: ask<[payload?: OpenCodeMemoryListRequest], OpenCodeMemoryResult<OpenCodeMemoryPaginatedResponse>>(
      IpcChannel.OpenCodeMemory_List,
      1
    ),
    search: ask<[payload: OpenCodeMemoryListRequest], OpenCodeMemoryResult<OpenCodeMemoryPaginatedResponse>>(
      IpcChannel.OpenCodeMemory_Search,
      1
    ),
    add: ask<[payload: OpenCodeMemoryMutationRequest], OpenCodeMemoryResult<{ id: string }>>(
      IpcChannel.OpenCodeMemory_Add,
      1
    ),
    update: ask<[payload: OpenCodeMemoryMutationRequest], OpenCodeMemoryResult<void>>(
      IpcChannel.OpenCodeMemory_Update,
      1
    ),
    delete: ask<[payload: OpenCodeMemoryMutationRequest], OpenCodeMemoryResult<unknown>>(
      IpcChannel.OpenCodeMemory_Delete,
      1
    ),
    bulkDelete: ask<[payload: OpenCodeMemoryMutationRequest], OpenCodeMemoryResult<unknown>>(
      IpcChannel.OpenCodeMemory_BulkDelete,
      1
    ),
    pin: ask<[payload: OpenCodeMemoryMutationRequest], OpenCodeMemoryResult<void>>(IpcChannel.OpenCodeMemory_Pin, 1),
    unpin: ask<[payload: OpenCodeMemoryMutationRequest], OpenCodeMemoryResult<void>>(
      IpcChannel.OpenCodeMemory_Unpin,
      1
    ),
    stats: ask<[], OpenCodeMemoryResult<OpenCodeMemoryStats>>(IpcChannel.OpenCodeMemory_Stats, 0),
    profile: ask<[], OpenCodeMemoryResult<unknown>>(IpcChannel.OpenCodeMemory_Profile, 0),
    export: ask<[payload?: OpenCodeMemoryListRequest], OpenCodeMemoryResult<{ exportedAt: string; items: unknown[] }>>(
      IpcChannel.OpenCodeMemory_Export,
      1
    ),
    clearAll: ask<[payload?: OpenCodeMemoryListRequest], OpenCodeMemoryResult<{ deleted: number }>>(
      IpcChannel.OpenCodeMemory_ClearAll,
      1
    ),
    health: ask<
      [
        payload?: {
          cwd?: string
          projectConfig?: Partial<OpenCodeMemoryProjectConfig>
        }
      ],
      OpenCodeMemoryResult<OpenCodeMemoryHealth>
    >(IpcChannel.OpenCodeMemory_Health, 1)
  },
  codeGraph: {
    status: ask<[request: CodeGraphStatusRequest], CodeGraphStatus>(IpcChannel.CodeGraph_Status, 1),
    analyze: ask<[request: CodeGraphAnalyzeRequest], CodeGraphAnalyzeResult>(IpcChannel.CodeGraph_Analyze, 1),
    getGraph: ask<[request: CodeGraphGetGraphRequest], CodeGraphViewModel>(IpcChannel.CodeGraph_GetGraph, 1),
    search: ask<[request: CodeGraphSearchRequest], CodeGraphSearchResult>(IpcChannel.CodeGraph_Search, 1),
    getNode: ask<[request: CodeGraphGetNodeRequest], CodeGraphNodeDetail>(IpcChannel.CodeGraph_GetNode, 1),
    impact: ask<[request: CodeGraphImpactRequest], CodeGraphImpactResult>(IpcChannel.CodeGraph_Impact, 1),
    patchFiles: ask<[request: CodeGraphPatchFilesRequest], CodeGraphPatchResult>(IpcChannel.CodeGraph_PatchFiles, 1),
    applySemantics: ask<[request: CodeGraphApplySemanticsRequest], CodeGraphApplySemanticsResult>(
      IpcChannel.CodeGraph_ApplySemantics,
      1
    ),
    delete: ask<[request: CodeGraphDeleteRequest], { success: boolean }>(IpcChannel.CodeGraph_Delete, 1)
  },
  analytics: {
    trackTokenUsage: ask<[data: TokenUsageData]>(IpcChannel.Analytics_TrackTokenUsage, 1)
  },
  ideamap: {
    create: ask<
      [
        data: {
          id: string
          projectId: string
          title: string
          initialNodes: any[]
          initialEdges: any[]
          referenceId?: string
        }
      ]
    >(IpcChannel.IdeaMap_Create, 1),
    update: ask<
      [
        id: string,
        data: {
          nodesJson?: string
          edgesJson?: string
          mainBranchNodeId?: string | null
          chatMessagesJson?: string | null
          title?: string
          referenceId?: string
        }
      ]
    >(IpcChannel.IdeaMap_Update, 2),
    list: ask<[projectId: string]>(IpcChannel.IdeaMap_List, 1),
    delete: ask<[id: string]>(IpcChannel.IdeaMap_Delete, 1)
  }
}

// EasyIdea's windows run with context isolation; the fallback keeps a window without it working.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error('[Preload] could not expose the bridge:', error)
  }
} else {
  window.electron = electronAPI
  window.api = api
}

export type WindowApiType = typeof api
