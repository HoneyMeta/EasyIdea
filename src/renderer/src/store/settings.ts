/**
 * User preferences (persisted under `settings`).
 *
 * Plain on/off preferences are declared once in the two switch lists below, which fix both their
 * type and their default; everything else is typed in {@link SettingsValues}. Field names, action
 * names and default values are part of the persisted state and of the actions other windows and
 * the main process send, so they must stay as they are.
 */
import type { PayloadAction } from '@reduxjs/toolkit'
import { createSlice } from '@reduxjs/toolkit'
import { DEFAULT_STREAM_OPTIONS_INCLUDE_USAGE, isMac } from '@renderer/config/constant'
import { DEFAULT_SIDEBAR_ICONS } from '@renderer/config/sidebar'
import type * as T from '@renderer/types'
import { ThemeMode } from '@renderer/types'
import type * as Ai from '@renderer/types/aiCoreTypes'
import { API_SERVER_DEFAULTS, UpgradeChannel } from '@shared/config/constant'
import { normalizeLanguage } from '@shared/config/languages'
import {
  DEFAULT_OPENCODE_MEMORY_GLOBAL_CONFIG,
  normalizeOpenCodeMemoryGlobalConfig,
  type OpenCodeMemoryGlobalConfig
} from '@shared/openCodeMemory'
import { v4 as uuidv4 } from 'uuid'

export { DEFAULT_SIDEBAR_ICONS }

export type SendMessageShortcut = 'Enter' | 'Shift+Enter' | 'Ctrl+Enter' | 'Command+Enter' | 'Alt+Enter'
export type AssistantIconType = 'model' | 'emoji' | 'none'
export type MultiModelMessageStyle = 'horizontal' | 'vertical' | 'fold' | 'grid'

/** The accent colour and the custom fonts (empty for the defaults). */
export type UserTheme = Record<'colorPrimary' | 'userFontFamily' | 'userCodeFontFamily', string>

/** On/off preferences that start out enabled. */
const SWITCHES_ON = [
  'showAssistants',
  'showTopics',
  'showPrompt',
  'showMessageDivider',
  'tray',
  'trayOnClose',
  'clickAssistantToShowTopic',
  'autoCheckUpdate',
  'codeFancyBlock',
  'mathEnableSingleDollar',
  'showTranslateConfirm',
  'enableTopicNaming',
  'confirmDeleteMessage',
  'confirmRegenerateMessage',
  'thoughtAutoCollapse'
] as const

/** On/off preferences that start out disabled. */
const SWITCHES_OFF = [
  'initializationWizardDismissed',
  'showInputEstimatedTokens',
  'launchOnBoot',
  'launchToTray',
  'showTopicTime',
  'pinTopicsToTop',
  'pasteLongTextAsFile',
  'testPlan',
  'renderInputMessageAsMarkdown',
  // code blocks in messages
  'codeShowLineNumbers',
  'codeCollapsible',
  'codeWrappable',
  'codeImageTools',
  'autoTranslateWithSpace',
  'narrowMode',
  // markdown export
  'forceDollarMathInMarkdown',
  'useTopicNamingForMessageTitle',
  'showModelNameInMarkdown',
  'showModelProviderInMarkdown',
  'excludeCitationsInExport',
  'standardizeCitationsInExport',
  'enableDataCollection',
  'enableSpellCheck',
  'enableQuickPanelTriggers',
  'disableHardwareAcceleration',
  /** Linux only. */
  'useSystemTitleBar',
  /** Developer tools; no screen sets it any more. */
  'enableDeveloperMode'
] as const

type SwitchKey = (typeof SWITCHES_ON)[number] | (typeof SWITCHES_OFF)[number]

/** A record of `keys`, each set to `on`. */
const allTo = <K extends string>(keys: readonly K[], on: boolean) =>
  Object.fromEntries(keys.map((key) => [key, on])) as Record<K, boolean>

type CodeEditorSwitch =
  | 'enabled'
  | 'highlightActiveLine'
  | 'foldGutter'
  | 'autocompletion'
  | 'keymap'
  | 'lineNumbers'
  | 'minimap'
  | 'wordWrap'

/** Options of the code editor used for code blocks and files. */
type CodeEditorSettings = Record<CodeEditorSwitch, boolean> & {
  fontSize: number
  themeLight: string
  themeDark: string
}

/** Light/dark syntax themes of a code view. */
type CodeThemes = Record<'themeLight' | 'themeDark', T.CodeStyleVarious>

type IncludeUsage = Ai.OpenAICompletionsStreamOptions['include_usage']

type OpenAIRequestOptions = {
  /** The reasoning summary mode (the field name predates the option). */
  summaryText: Ai.OpenAIReasoningSummary
  /** @deprecated now configured per provider */
  serviceTier: T.OpenAIServiceTier
  verbosity: Ai.OpenAIVerbosity
  streamOptions: { includeUsage: IncludeUsage }
}

type NotificationSettings = {
  /** Desktop notice when a long AI task ends while the window is in the background. Older stored state lacks it, which counts as on. */
  aiTask?: boolean
  assistant: boolean
  references: boolean
}

type ExportMenuEntry = 'image' | 'markdown' | 'markdown_reason' | 'docx' | 'plain_text' | 'notes'

/** Gives a default its declared type instead of the narrower one TypeScript would infer. */
const of = <T>(value: T): T => value

/** The interface language at first start: the one main reported at startup, else the browser's. */
function firstStartLanguage(): T.LanguageVarious {
  if (typeof window === 'undefined') return normalizeLanguage(undefined)
  try {
    return window.api?.getStartupLanguagePreference?.().language || normalizeLanguage(navigator.language)
  } catch {
    return normalizeLanguage(navigator.language)
  }
}

function newApiServerConfig(): T.ApiServerConfig {
  const { HOST: host, PORT: port } = API_SERVER_DEFAULTS
  return { enabled: false, host, port, apiKey: `cs-sk-${uuidv4()}` }
}

const streamOptions = { includeUsage: DEFAULT_STREAM_OPTIONS_INCLUDE_USAGE }

/**
 * Every preference that is not a plain switch, declared once: the value is its default and
 * the `of<…>` annotation (where inference would be too narrow) its type.
 */
const valueDefaults = {
  assistantsTabSortType: of<T.AssistantsSortType>('list'),
  sendMessageShortcut: of<SendMessageShortcut>('Enter'),
  language: firstStartLanguage(),
  targetLanguage: of<T.TranslateLanguageCode>('en-us'),
  proxyMode: of<'system' | 'custom' | 'none'>('system'),
  proxyUrl: of<string | undefined>(undefined),
  proxyBypassRules: of<string | undefined>(undefined),
  userName: '',
  userId: uuidv4(),
  messageFont: of<'system' | 'serif'>('system'),
  theme: of<ThemeMode>(ThemeMode.system),
  userTheme: of<UserTheme>({ colorPrimary: '#2E7D32', userFontFamily: '', userCodeFontFamily: '' }),
  windowStyle: of<'transparent' | 'opaque'>(isMac ? 'transparent' : 'opaque'),
  fontSize: 14,
  topicPosition: of<'left' | 'right'>('left'),
  assistantIconType: of<AssistantIconType>('emoji'),
  /** Pasted text longer than this many characters may become a file attachment. */
  pasteLongTextThreshold: 1500,
  testChannel: of<UpgradeChannel>(UpgradeChannel.LATEST),
  codeExecution: { enabled: false, timeoutMinutes: 1 },
  codeEditor: of<CodeEditorSettings>({
    ...allTo(['enabled', 'highlightActiveLine', 'foldGutter', 'keymap'], false),
    ...allTo(['autocompletion', 'lineNumbers', 'minimap', 'wordWrap'], true),
    fontSize: 13,
    themeLight: 'auto',
    themeDark: 'auto'
  }),
  /** @deprecated superseded by `codeViewer` */
  codePreview: of<CodeThemes>({ themeLight: 'auto', themeDark: 'auto' }),
  codeViewer: of<CodeThemes>({ themeLight: 'auto', themeDark: 'auto' }),
  mathEngine: of<T.MathEngine>('KaTeX'),
  messageStyle: of<'plain' | 'bubble'>('plain'),
  foldDisplayMode: of<'expanded' | 'compact'>('expanded'),
  gridColumns: 2,
  gridPopoverTrigger: of<'hover' | 'click'>('click'),
  messageNavigation: of<'none' | 'buttons' | 'anchor'>('none'),
  customCss: '',
  topicNamingPrompt: '',
  sidebarIcons: of<{ visible: T.SidebarIcon[]; disabled: T.SidebarIcon[] }>({
    visible: DEFAULT_SIDEBAR_ICONS,
    disabled: []
  }),
  multiModelMessageStyle: of<MultiModelMessageStyle>('horizontal'),
  markdownExportPath: of<string | null>(null),
  spellCheckLanguages: of<string[]>([]),
  /** Which entries the message export menu offers. */
  exportMenuOptions: allTo<ExportMenuEntry>(
    ['image', 'markdown', 'markdown_reason', 'docx', 'plain_text', 'notes'],
    true
  ),
  openAI: of<OpenAIRequestOptions>({ summaryText: 'auto', serviceTier: 'auto', verbosity: undefined, streamOptions }),
  notification: of<NotificationSettings>({ aiTask: true, assistant: false, references: true }),
  navbarPosition: of<'left' | 'top'>('top'),
  /** The local OpenAI-compatible API server. */
  apiServer: newApiServerConfig(),
  git: { enabled: true, showInSidebar: true },
  openCodeMemory: of<OpenCodeMemoryGlobalConfig>(DEFAULT_OPENCODE_MEMORY_GLOBAL_CONFIG)
}

type SettingsValues = typeof valueDefaults

export interface SettingsState extends Record<SwitchKey, boolean>, SettingsValues {}

export const initialState: SettingsState = {
  ...allTo(SWITCHES_ON, true),
  ...allTo(SWITCHES_OFF, false),
  ...valueDefaults
}

/** A reducer that stores the payload in `key` unchanged. */
const assign =
  <K extends keyof SettingsState>(key: K) =>
  (state: SettingsState, action: PayloadAction<SettingsState[K]>) => {
    state[key] = action.payload
  }

/** A reducer that flips the boolean `key`. */
const flip = (key: SwitchKey) => (state: SettingsState) => {
  state[key] = !state[key]
}

/** A reducer that copies only the defined fields of the payload into the nested object `key`. */
const patchDefined =
  <K extends 'codeExecution' | 'codeEditor' | 'codeViewer'>(key: K) =>
  (state: SettingsState, action: PayloadAction<Partial<SettingsState[K]>>) => {
    const target = state[key] as Record<string, unknown>
    for (const [field, value] of Object.entries(action.payload)) {
      if (value !== undefined) target[field] = value
    }
  }

const openAIOption =
  <K extends 'summaryText' | 'verbosity'>(key: K) =>
  (state: SettingsState, action: PayloadAction<OpenAIRequestOptions[K]>) => {
    state.openAI[key] = action.payload
  }

/** The API server config is replaced, not edited, so subscribers see a new object. */
const apiServerField =
  <K extends 'enabled' | 'apiKey'>(key: K) =>
  (state: SettingsState, action: PayloadAction<T.ApiServerConfig[K]>) => {
    state.apiServer = { ...state.apiServer, [key]: action.payload }
  }

/** Older stored state may lack the `git` object. */
const gitSettings = (state: SettingsState) => (state.git ??= { enabled: true, showInSidebar: true })

const settingsSlice = createSlice({
  name: 'settings',
  initialState,
  reducers: {
    // layout and chat
    setInitializationWizardDismissed: assign('initializationWizardDismissed'),
    setShowAssistants: assign('showAssistants'),
    toggleShowAssistants: flip('showAssistants'),
    setShowTopics: assign('showTopics'),
    toggleShowTopics: flip('showTopics'),
    setAssistantsTabSortType: assign('assistantsTabSortType'),
    setSendMessageShortcut: assign('sendMessageShortcut'),
    setShowPrompt: assign('showPrompt'),
    setShowMessageDivider: assign('showMessageDivider'),
    setMessageFont: assign('messageFont'),
    setShowInputEstimatedTokens: assign('showInputEstimatedTokens'),
    setTopicPosition: assign('topicPosition'),
    setPinTopicsToTop: assign('pinTopicsToTop'),
    setAssistantIconType: assign('assistantIconType'),
    setPasteLongTextAsFile: assign('pasteLongTextAsFile'),
    setPasteLongTextThreshold: assign('pasteLongTextThreshold'),
    setRenderInputMessageAsMarkdown: assign('renderInputMessageAsMarkdown'),
    setMessageStyle: assign('messageStyle'),
    setFoldDisplayMode: assign('foldDisplayMode'),
    setGridColumns: assign('gridColumns'),
    setGridPopoverTrigger: assign('gridPopoverTrigger'),
    setMultiModelMessageStyle: assign('multiModelMessageStyle'),
    setThoughtAutoCollapse: assign('thoughtAutoCollapse'),
    setMessageNavigation: assign('messageNavigation'),
    setNarrowMode: assign('narrowMode'),
    setConfirmDeleteMessage: assign('confirmDeleteMessage'),
    setConfirmRegenerateMessage: assign('confirmRegenerateMessage'),
    setEnableQuickPanelTriggers: assign('enableQuickPanelTriggers'),
    setNavbarPosition: assign('navbarPosition'),
    setSidebarIcons: (state, { payload }: PayloadAction<Partial<SettingsState['sidebarIcons']>>) => {
      if (payload.visible) state.sidebarIcons.visible = payload.visible
      if (payload.disabled) state.sidebarIcons.disabled = payload.disabled
    },

    // language and translation
    setLanguage: (state, { payload }: PayloadAction<T.LanguageVarious>) => {
      state.language = normalizeLanguage(payload)
    },
    setTargetLanguage: assign('targetLanguage'),
    setAutoTranslateWithSpace: assign('autoTranslateWithSpace'),
    setShowTranslateConfirm: assign('showTranslateConfirm'),
    setEnableSpellCheck: assign('enableSpellCheck'),
    setSpellCheckLanguages: assign('spellCheckLanguages'),

    // network, window and system
    setProxyMode: assign('proxyMode'),
    setProxyUrl: assign('proxyUrl'),
    setProxyBypassRules: assign('proxyBypassRules'),
    setUserName: assign('userName'),
    setLaunchOnBoot: assign('launchOnBoot'),
    setLaunchToTray: assign('launchToTray'),
    setTray: assign('tray'),
    setTrayOnClose: assign('trayOnClose'),
    setTheme: assign('theme'),
    setUserTheme: assign('userTheme'),
    setFontSize: assign('fontSize'),
    setWindowStyle: assign('windowStyle'),
    setAutoCheckUpdate: assign('autoCheckUpdate'),
    setTestPlan: assign('testPlan'),
    setTestChannel: assign('testChannel'),
    setEnableDataCollection: assign('enableDataCollection'),
    setDisableHardwareAcceleration: assign('disableHardwareAcceleration'),
    setUseSystemTitleBar: assign('useSystemTitleBar'),
    setNotificationSettings: assign('notification'),

    // code blocks and math
    setCodeExecution: patchDefined('codeExecution'),
    setCodeEditor: patchDefined('codeEditor'),
    setCodeViewer: patchDefined('codeViewer'),
    setCodeShowLineNumbers: assign('codeShowLineNumbers'),
    setCodeCollapsible: assign('codeCollapsible'),
    setCodeWrappable: assign('codeWrappable'),
    setCodeImageTools: assign('codeImageTools'),
    setCodeFancyBlock: assign('codeFancyBlock'),
    setMathEngine: assign('mathEngine'),
    setMathEnableSingleDollar: assign('mathEnableSingleDollar'),

    // OpenAI request options
    setOpenAISummaryText: openAIOption('summaryText'),
    setOpenAIVerbosity: openAIOption('verbosity'),
    setOpenAIStreamOptionsIncludeUsage: (state, { payload }: PayloadAction<IncludeUsage>) => {
      state.openAI.streamOptions.includeUsage = payload
    },

    // local API server (main sends `settings/setApiServerApiKey` itself)
    setApiServerEnabled: apiServerField('enabled'),
    setApiServerApiKey: apiServerField('apiKey'),

    // git and OpenCode memory
    setGitEnabled: (state, action: PayloadAction<boolean>) => {
      gitSettings(state).enabled = action.payload
    },
    setGitShowInSidebar: (state, action: PayloadAction<boolean>) => {
      gitSettings(state).showInSidebar = action.payload
    },
    setOpenCodeMemoryConfig: (state, action: PayloadAction<Partial<OpenCodeMemoryGlobalConfig>>) => {
      const current = state.openCodeMemory || DEFAULT_OPENCODE_MEMORY_GLOBAL_CONFIG
      state.openCodeMemory = normalizeOpenCodeMemoryGlobalConfig({ ...current, ...action.payload })
    }
  }
})

const actions = settingsSlice.actions

export const { setInitializationWizardDismissed, setShowAssistants, toggleShowAssistants } = actions
export const { setShowTopics, toggleShowTopics, setAssistantsTabSortType, setSendMessageShortcut } = actions
export const { setShowPrompt, setShowMessageDivider, setMessageFont, setShowInputEstimatedTokens } = actions
export const { setTopicPosition, setPinTopicsToTop, setAssistantIconType, setPasteLongTextAsFile } = actions
export const { setPasteLongTextThreshold, setRenderInputMessageAsMarkdown, setMessageStyle } = actions
export const { setFoldDisplayMode, setGridColumns, setGridPopoverTrigger, setMultiModelMessageStyle } = actions
export const { setThoughtAutoCollapse, setMessageNavigation, setNarrowMode } = actions
export const { setConfirmDeleteMessage, setConfirmRegenerateMessage, setEnableQuickPanelTriggers } = actions
export const { setNavbarPosition, setSidebarIcons } = actions
export const { setLanguage, setTargetLanguage, setAutoTranslateWithSpace } = actions
export const { setShowTranslateConfirm, setEnableSpellCheck, setSpellCheckLanguages } = actions
export const { setProxyMode, setProxyUrl, setProxyBypassRules, setUserName } = actions
export const { setLaunchOnBoot, setLaunchToTray, setTray, setTrayOnClose, setTheme, setUserTheme } = actions
export const { setFontSize, setWindowStyle, setAutoCheckUpdate, setTestPlan, setTestChannel } = actions
export const { setEnableDataCollection, setDisableHardwareAcceleration, setUseSystemTitleBar } = actions
export const { setNotificationSettings } = actions
export const { setCodeExecution, setCodeEditor, setCodeViewer, setCodeShowLineNumbers } = actions
export const { setCodeCollapsible, setCodeWrappable, setCodeImageTools, setCodeFancyBlock } = actions
export const { setMathEngine, setMathEnableSingleDollar } = actions
export const { setOpenAISummaryText, setOpenAIVerbosity, setOpenAIStreamOptionsIncludeUsage } = actions
export const { setApiServerEnabled, setApiServerApiKey } = actions
export const { setGitEnabled, setGitShowInSidebar, setOpenCodeMemoryConfig } = actions

export default settingsSlice.reducer
