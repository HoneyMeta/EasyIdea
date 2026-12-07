/**
 * The IPC channels between the main process, the preload scripts and the renderer windows. Main,
 * preload and renderer always come from the same build and nothing stores these strings, so a
 * channel's string carries no meaning of its own. One rule makes it:
 *
 *   a channel's string is its member name: IpcChannel.App_Info === 'App_Info'
 *
 * Channels are listed per area and named `<Area>_<Action>`; the app-wide update and window events
 * have no area. As a value `IpcChannel` holds every channel; as a type it is the union of their
 * strings.
 */

type AreaChannels<Area extends string, Actions extends readonly string[]> = {
  readonly [Action in Actions[number] as `${Area}_${Action}`]: `${Area}_${Action}`
}

/** The members of every group in one object type. */
type Merged<Groups extends readonly object[]> = (
  Groups[number] extends infer Group
    ? Group extends object
      ? (group: Group) => void
      : never
    : never
) extends (group: infer All) => void
  ? { readonly [Name in keyof All]: All[Name] }
  : never

type PlainChannels<Names extends readonly string[]> = { readonly [Name in Names[number]]: Name }

/** Each name becomes a member whose channel string is the name itself. */
const named = (names: readonly string[]) => Object.fromEntries(names.map((name) => [name, name]))

/** The channels `<area>_<action>` of one area. */
function area<const Area extends string, const Actions extends readonly string[]>(name: Area, actions: Actions) {
  return named(actions.map((action) => `${name}_${action}`)) as AreaChannels<Area, Actions>
}

/** Channels without an area. */
function plain<const Names extends readonly string[]>(names: Names) {
  return named(names) as PlainChannels<Names>
}

/** All groups in one frozen object; a name listed twice is a mistake and fails at load. */
function channels<const Groups extends readonly object[]>(...groups: Groups): Readonly<Merged<Groups>> {
  const all: Record<string, string> = {}
  for (const group of groups) {
    for (const [name, channel] of Object.entries(group)) {
      if (name in all) throw new Error(`IpcChannel ${name} is listed twice`)
      all[name] = channel
    }
  }
  return Object.freeze(all) as Readonly<Merged<Groups>>
}

export const IpcChannel = channels(
  // app-wide settings the main process applies, paths and helper binaries, updates, logging
  area('App', [
    'SetLaunchOnBoot',
    'SetLanguage',
    'GetStartupLanguageSync',
    'SetEnableSpellCheck',
    'SetSpellCheckLanguages',
    'CheckForUpdate',
    'DownloadUpdate',
    'QuitAndInstall',
    'GetDownloadedInstallerInfo',
    'ConsumeFailedUpdateInstall',
    'Reload',
    'Quit',
    'Info',
    'Proxy',
    'SetLaunchToTray',
    'SetTray',
    'SetTrayOnClose',
    'SetTheme',
    'SetAutoUpdate',
    'SetTestPlan',
    'SetTestChannel',
    'Select',
    'HasWritePermission',
    'ResolvePath',
    'IsPathInside',
    'Copy',
    'RelaunchApp',
    'IsBinaryExist',
    'InstallUvBinary',
    'InstallBunBinary',
    'InstallOvmsBinary',
    'LogToMain',
    'ReportStartupDiagnostics',
    'SaveData',
    'GetDiskInfo',
    'SetFullScreen',
    'IsFullScreen',
    'QuoteToMain',
    'SetDisableHardwareAcceleration',
    'SetUseSystemTitleBar'
  ]),
  // the frame of the window that sends the call
  area('Windows', [
    'Resize',
    'GetSize',
    'Minimize',
    'Maximize',
    'Unmaximize',
    'Close',
    'IsMaximized',
    'MaximizedChanged',
    'NavigateToAbout'
  ]),
  // the ResearchClaw mini window
  area('MiniWindow', [
    'Hide',
    'Close',
    'SetResearchClawHistoryExpanded',
    'Maximize',
    'Unmaximize',
    'IsMaximized',
    'MaximizedChanged'
  ]),
  // ResearchClaw: mini view, bubble, remote channels and local tasks
  area('ResearchClaw', [
    'ShowMiniWindow',
    'ResetMiniWindow',
    'ShowBubbleWindow',
    'HideBubbleWindow',
    'MoveBubbleWindow',
    'ShowBubbleContextMenu',
    'SetBubbleEnabled',
    'ShowMiniView',
    'SessionRenamed',
    'NavigateMainWindow',
    'MainWindowNavigate',
    'StartLocalTask',
    'LocalTask',
    'GetChannelConfig',
    'SaveChannelConfig',
    'ValidateChannelConfig',
    'TestChannelConfig',
    'RemoteCommand',
    'RemoteCommandResult',
    'RemoteQuestionState',
    'MiniViewReady',
    'GetWindowState'
  ]),
  // writing workspace: PDF preview window and focus hand-over
  area('Writing', [
    'OpenPdfPreviewWindow',
    'SendPdfSelectionToAssistant',
    'RequestWorkspaceFocusFromWindow',
    'RequestWorkspaceFocus'
  ]),
  // reading-note window and focus hand-over
  area('ReadingNote', ['OpenWindow', 'RequestWorkspaceFocusFromWindow', 'RequestWorkspaceFocus']),
  // the in-app browser window used for searches
  area('SearchWindow', ['Close', 'OpenUrl']),
  // system notifications
  area('Notification', ['Send']),
  // embedded webviews
  area('Webview', ['SetOpenLinkExternal', 'SetSpellCheckEnabled', 'SearchHotkey', 'PrintHTMLToPDF']),
  // automated journal submission in a webview
  area('JournalSubmission', ['PrepareSession', 'StartAutomation', 'StopAutomation', 'FlushSessionStorage']),
  // paths and websites opened by the OS
  area('Open', ['Path', 'Website']),
  // main-process config store
  area('Config', ['Set', 'Get', 'Changed']),
  // redux actions relayed between windows
  area('StoreSync', ['Subscribe', 'Unsubscribe', 'OnUpdate', 'BroadcastSync']),
  // machine information, git and Git Bash locations, dev tools
  area('System', [
    'GetDeviceType',
    'GetHostname',
    'GetCpuName',
    'CheckGitBash',
    'GetGitBashPath',
    'GetGitBashPathInfo',
    'SetGitBashPath',
    'GetGitPath',
    'GetGitPathInfo',
    'SetGitPath',
    'ToggleDevTools'
  ]),
  // EasyIdea sign-in state handed to the main process, and main's own token refreshes and
  // re-auth requests sent back to the main window
  area('EasyIdea', ['AuthSync', 'AuthClear', 'AuthUpdated', 'ReauthRequired']),
  // GitHub Copilot sign-in
  area('Copilot', ['GetAuthMessage', 'GetCopilotToken', 'SaveCopilotToken', 'GetToken', 'Logout', 'GetUser']),
  // Vertex AI credentials
  area('VertexAI', ['GetAuthHeaders', 'GetAccessToken']),
  // AES helpers
  area('Aes', ['Encrypt', 'Decrypt']),
  // app lock password
  area('PrivacyLock', [
    'GetStatus',
    'SetPassword',
    'SetEnabled',
    'VerifyPassword',
    'ResetPassword',
    'RefreshWindow',
    'StateChanged'
  ]),
  // files and folders: pickers, reads and writes, watchers, clipboard
  area('File', [
    'Open',
    'OpenPath',
    'Save',
    'SelectSavePath',
    'Select',
    'Upload',
    'Read',
    'ReadExternal',
    'ReadExternalBinary',
    'Delete',
    'DeleteExternalFile',
    'DeleteExternalDir',
    'TrashExternalPath',
    'Move',
    'MoveDir',
    'Rename',
    'RenameDir',
    'Exists',
    'StatExternal',
    'Get',
    'SelectFolder',
    'CreateTempFile',
    'Mkdir',
    'Write',
    'AppendText',
    'SaveImage',
    'Base64Image',
    'Base64ExternalImage',
    'Download',
    'GetClipboardEntries',
    'SetClipboardEntries',
    'CopyExternalEntries',
    'MoveExternalEntries',
    'BinaryImage',
    'Base64File',
    'IsTextFile',
    'IsDirectory',
    'ListDirectory',
    'GetDirectoryStructureAll',
    'StartWatcher',
    'StopWatcher',
    'PauseWatcher',
    'ResumeWatcher',
    'ShowInFolder'
  ]),
  // raw file reads
  area('Fs', ['Read', 'ReadText']),
  // provider-side file uploads
  area('FileService', ['Upload', 'List', 'Delete', 'Retrieve']),
  // compression
  area('Zip', ['Compress', 'Decompress']),
  // document export
  area('Export', ['Word']),
  // Office document tools
  area('Office', [
    'DocxRead',
    'DocxCreate',
    'DocxReplaceText',
    'PdfRead',
    'PdfTransform',
    'PptxRead',
    'PptxCreate',
    'XlsxRead',
    'XlsxWrite',
    'XlsxValidate'
  ]),
  // EIPaper import
  area('EIPaper', ['ImportDocx', 'ImportReport']),
  // writing documents kept as .docx
  area('WritingDocx', ['MigrateEIPaper', 'ImportReport']),
  // the .docx workbench
  area('DocxWorkbench', [
    'Open',
    'Save',
    'Stat',
    'Execute',
    'Capabilities',
    'RegisterLiveTransaction',
    'ReleaseLiveTransaction',
    'Event'
  ]),
  // .docx files the OS asked EasyIdea to open (Explorer "Open with", macOS open-file)
  area('DocxOpen', ['ConsumePending', 'Detach', 'Request']),
  // MCP servers, tools, prompts and resources
  area('Mcp', [
    'AddServer',
    'RemoveServer',
    'RestartServer',
    'StopServer',
    'ListTools',
    'CallTool',
    'ListPrompts',
    'ListResources',
    'GetResource',
    'GetInstallInfo',
    'CheckConnectivity',
    'UploadDxt',
    'AbortTool',
    'GetServerVersion',
    'Progress',
    'GetServerLogs',
    'ServerLog'
  ]),
  // EasyIdea domain tools run by the renderer for the MCP bridge
  area('EasyIdeaDomainMcp', ['Execute', 'Result', 'SkipTool']),
  // the local API server
  area('ApiServer', ['Start', 'Stop', 'Restart', 'GetStatus', 'Ready']),
  // OpenCode sessions and turns
  area('OpenCodeConversation', [
    'EnsureSession',
    'ListSessions',
    'GetSession',
    'GetSessionDiff',
    'ListMessages',
    'ListChildSessions',
    'ResolveModelLimits',
    'UpdateSession',
    'DeleteSession',
    'SetSessionArchived',
    'SessionArchiveChanged',
    'CompactSession',
    'RevertSession',
    'UnrevertSession',
    'SendTurn',
    'SendFollowup',
    'Start',
    'Abort',
    'ReplyPermission',
    'ReplyQuestion',
    'Reset',
    'Event'
  ]),
  // OpenCode sub-agents (built-in + ~/.easyidea/opencode-v2/config/agents/*.md)
  area('OpenCodeAgents', ['List', 'Save', 'Delete', 'GetSubagentLimit', 'SetSubagentLimit']),
  // OpenCode memory
  area('OpenCodeMemory', [
    'GetConfig',
    'UpdateConfig',
    'UpdateProjectConfig',
    'List',
    'Search',
    'Add',
    'Update',
    'Delete',
    'BulkDelete',
    'Pin',
    'Unpin',
    'Stats',
    'Profile',
    'Export',
    'ClearAll',
    'Health'
  ]),
  // skills installed per scope
  area('ScopedSkill', ['Install', 'Create', 'Uninstall', 'ListInstalled', 'ReadContent']),
  // the desktop pet window
  area('DesktopPet', [
    'GetConfig',
    'SetConfig',
    'ListSkins',
    'ImportSkin',
    'OpenSkinsFolder',
    'GetActivity',
    'ActivityChanged',
    'ConfigChanged',
    'SetMouseIgnore',
    'AckActivity'
  ]),
  // screenshots: the global shortcut, the capture overlay windows and "ask AI" into a chat input
  area('Screenshot', [
    'Start',
    'SetShortcut',
    'GetShortcutStatus',
    'Attach',
    'QueryVisiblePanel',
    'VisiblePanelReply',
    'OverlayGetInit',
    'OverlayReady',
    'OverlaySelectionStarted',
    'OverlayFinish',
    'OverlayReset',
    'OverlayResume'
  ]),
  // Python execution
  area('Python', ['Execute']),
  // the Python interpreter EasyIdea uses
  area('PythonRuntime', ['GetInfo', 'SelectInterpreter', 'RestoreBundled']),
  // paper downloads
  area('PaperFetch', ['FetchPdf', 'FetchWebMarkdown', 'OpenLandingPage']),
  // reference library imports
  area('Reference', ['ZoteroReadLocalLibrary']),
  // code graph of a project
  area('CodeGraph', [
    'Status',
    'Analyze',
    'GetGraph',
    'Search',
    'GetNode',
    'Impact',
    'PatchFiles',
    'ApplySemantics',
    'Delete'
  ]),
  // idea maps
  area('IdeaMap', ['Create', 'Update', 'List', 'Delete']),
  // LaTeX toolchain
  area('LaTeX', [
    'Detect',
    'Compile',
    'Clean',
    'GetLog',
    'InverseSearch',
    'OnLog',
    'ImportTemplateArchive',
    'ScanTemplates'
  ]),
  // project git (native git CLI)
  area('Git', [
    'Init',
    'AddAll',
    'Commit',
    'Log',
    'Status',
    'Checkout',
    'GetRepoInfo',
    'StatusDetailed',
    'ListBranches',
    'Diff',
    'Stage',
    'Unstage',
    'Discard',
    'Fetch',
    'Pull',
    'Push',
    'AddRemote',
    'SetRemoteUrl',
    'RemoveRemote',
    'CreateBranch',
    'GraphLog',
    'Revert',
    'Reset',
    'DiffRange',
    'RestoreFile',
    'GetFileAtRef'
  ]),
  // the ungit web UI
  area('Ungit', ['Start', 'Stop', 'GetStatus']),
  // remote (SSH) workspaces and their terminals
  area('RemoteWorkspace', [
    'TestConnection',
    'BrowseDirectory',
    'ListProfiles',
    'SaveProfile',
    'DeleteProfile',
    'ActivateSelection',
    'SaveSecret',
    'DeleteSecret',
    'ListDirectory',
    'GetDirectoryStructureAll',
    'ReadFile',
    'StatFile',
    'WriteFile',
    'Mkdir',
    'Rename',
    'DeletePath',
    'UploadLocalEntries',
    'DownloadToLocal',
    'StartIdeSession',
    'StopIdeSession',
    'OpenFileInIde',
    'CreateTerminal',
    'ExecTerminal',
    'ReadTerminal',
    'WriteTerminal',
    'ResizeTerminal',
    'KillTerminal',
    'ListTerminals',
    'TerminalOutput',
    'TerminalExit'
  ]),
  // local terminals
  area('Terminal', ['Create', 'Write', 'Resize', 'Kill', 'List', 'Exec', 'ExecInPty', 'ReadBufferClean']),
  // OpenVINO model server
  area('Ovms', ['IsSupported', 'AddModel', 'StopAddModel', 'IsRunning', 'GetStatus', 'RunOVMS', 'StopOVMS']),
  // usage analytics
  area('Analytics', ['TrackTokenUsage']),
  // update progress and window state, sent to the renderer
  plain([
    'ThemeUpdated',
    'UpdateError',
    'UpdateAvailable',
    'UpdateNotAvailable',
    'DownloadProgress',
    'UpdateDownloaded',
    'DownloadUpdate',
    'FullscreenStatusChanged',
    'ReduxStoreReady'
  ])
)

export type IpcChannel = (typeof IpcChannel)[keyof typeof IpcChannel]
