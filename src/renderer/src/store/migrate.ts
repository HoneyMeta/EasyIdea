/**
 * Upgrades of the persisted Redux state (redux-persist key `easyidea`).
 *
 * EasyIdea first wrote its own persisted state at version 198, so the first upgrade that can
 * ever run is 199 (Cherry Studio's steps 2-198 were dropped). Version 214 was never used.
 * Every step edits the state in place and hands it back; a step that throws is logged and the
 * state is passed on as far as that step got, so one bad field never blocks the upgrade.
 */
import { loggerService } from '@logger'
import { SYSTEM_MODELS } from '@renderer/config/models'
import { SYSTEM_PROVIDERS } from '@renderer/config/providers'
import { DEFAULT_SIDEBAR_ICONS, isSidebarIcon } from '@renderer/config/sidebar'
import type { Model, Provider } from '@renderer/types'
import { SystemProviderIds } from '@renderer/types'
import { normalizeLanguage } from '@shared/config/languages'
import { readPositiveInt } from '@shared/config/modelLimits'
import { SCREENSHOT_SHORTCUT_KEY } from '@shared/screenshot'
import { createMigrate } from 'redux-persist'

import type { RootState } from '.'
import { initialState as shortcutDefaults } from './shortcuts'

const logger = loggerService.withContext('Migrate')

/**
 * The stored state, typed loosely: it may still carry slices and fields that this version no
 * longer has, and the sidebar lists may hold icons of removed features.
 */
type StoredState = Omit<RootState, 'settings'> & {
  settings: Omit<RootState['settings'], 'sidebarIcons'> & {
    sidebarIcons: { visible: string[]; disabled: string[] }
  } & Record<string, any>
} & Record<string, any>

type Step = (state: StoredState) => StoredState | void

/** Where the EasyIdea provider pointed before the user set a host of their own. */
const LOCAL_EASYIDEA_API = 'http://127.0.0.1:4000/api/easyidea'

/**
 * Slices of features removed in 215 (paintings, mini apps, translate, code tools, …). The notes slice
 * `note` is not one of them: the notes page stays, and its stored settings (notes folder, sort order,
 * editor settings) are kept as they are.
 */
const SLICES_DROPPED_IN_215 = [
  'paintings',
  'minapps',
  'translate',
  'codeTools',
  'selectionStore',
  'knowledge',
  'preprocess'
]

/** Slices dropped in 216 together with the backup, note-export and quick-assistant settings below. */
const SLICES_DROPPED_IN_216 = ['backup', 'nutstore']

const SETTINGS_DROPPED_IN_216 = [
  // backup: WebDAV, local folder, S3
  'skipBackupFile',
  'webdavHost',
  'webdavUser',
  'webdavPass',
  'webdavPath',
  'webdavAutoSync',
  'webdavSyncInterval',
  'webdavMaxBackups',
  'webdavSkipBackupFile',
  'webdavDisableStream',
  'localBackupDir',
  'localBackupAutoSync',
  'localBackupSyncInterval',
  'localBackupMaxBackups',
  'localBackupSkipBackupFile',
  's3',
  // export to note apps
  'notionDatabaseID',
  'notionApiKey',
  'notionPageNameKey',
  'notionExportReasoning',
  'yuqueToken',
  'yuqueUrl',
  'yuqueRepoId',
  'joplinToken',
  'joplinUrl',
  'joplinExportReasoning',
  'defaultObsidianVault',
  'siyuanApiUrl',
  'siyuanToken',
  'siyuanBoxId',
  'siyuanRootPath',
  // quick assistant of the mini window
  'enableQuickAssistant',
  'clickTrayToShowQuickAssistant',
  'readClipboardAtStartup'
]

/** Entries of nested settings objects dropped in 216, by the object that holds them. */
const NESTED_SETTINGS_DROPPED_IN_216: Array<[holder: string, keys: string[]]> = [
  ['notification', ['backup']],
  ['exportMenuOptions', ['notion', 'yuque', 'joplin', 'obsidian', 'siyuan']]
]

const freshBilling = () => ({ summary: null, plans: null, loading: false })

const freshEnterprise = (): any => ({
  easyideaMode: 'personal',
  activationStatus: 'inactive',
  licenseStatus: 'none',
  organizationSummary: null,
  seatBinding: null,
  managedModels: [],
  expiresAt: null,
  activatedAt: null,
  loading: false,
  lastSyncedAt: null
})

/** A built-in provider as stored: a shallow copy with its own model list. */
const storedCopy = (provider: Provider): Provider => ({ ...provider, models: [...provider.models] })

const builtinProvider = (id: string) => SYSTEM_PROVIDERS.find((provider) => provider.id === id)

/**
 * Inserts the default shortcuts named in `keys` that the stored list lacks, right after the
 * `anchor` shortcut, or at the end when the anchor is not there.
 */
function insertDefaultShortcuts(state: StoredState, keys: string[], anchor: string) {
  const list = state.shortcuts?.shortcuts
  if (!state.shortcuts) return
  const present = new Set(list.map((shortcut) => shortcut.key))
  const missing = shortcutDefaults.shortcuts.filter(
    (shortcut) => keys.includes(shortcut.key) && !present.has(shortcut.key)
  )
  if (missing.length === 0) return
  const anchorAt = list.findIndex((shortcut) => shortcut.key === anchor)
  if (anchorAt === -1) list.push(...missing)
  else list.splice(anchorAt + 1, 0, ...missing)
}

function dropShortcuts(state: StoredState, keys: string[]) {
  if (Array.isArray(state.shortcuts?.shortcuts)) {
    state.shortcuts.shortcuts = state.shortcuts.shortcuts.filter((shortcut) => !keys.includes(shortcut.key))
  }
}

/** The context window a stored model declares, under any of the names older versions used. */
function declaredContextTokens(model?: Model | null): number | undefined {
  if (!model) return undefined
  const loose = model as Model & Record<string, unknown>
  for (const field of [
    'maxContextTokens',
    'contextWindow',
    'context_window',
    'contextLength',
    'context_length',
    'max_context_tokens'
  ]) {
    const tokens = readPositiveInt(loose[field])
    if (tokens) return tokens
  }
  return undefined
}

/** Sets `maxContextTokens` from the model's own declaration, else from `source`'s. */
function settleContextTokens(model?: Model | null, source?: Model | null) {
  if (!model) return
  const tokens = declaredContextTokens(model) ?? declaredContextTokens(source)
  if (tokens) model.maxContextTokens = tokens
}

const steps: Array<[version: number, step: Step]> = [
  // The sidebar gains the Git entry.
  [
    199,
    (state) => {
      const icons = state.settings?.sidebarIcons
      if (icons && !icons.visible.includes('git')) icons.visible = [...icons.visible, 'git']
    }
  ],
  // Provider list clean-up, the two EasyIdea providers and the enterprise slice.
  [
    200,
    (state) => {
      const stored = state.llm?.providers
      state.llm.providers = Array.isArray(stored)
        ? stored.filter((provider) => !!provider && typeof provider === 'object' && typeof provider.id === 'string')
        : []
      const providers = state.llm.providers
      const has = (id: string) => providers.some((provider) => provider.id === id)
      for (const id of [SystemProviderIds.easyidea, SystemProviderIds['easyidea-enterprise']]) {
        const builtin = builtinProvider(id)
        if (builtin && !has(id)) providers.unshift(storedCopy(builtin))
      }
      if (providers.length === 0) state.llm.providers = SYSTEM_PROVIDERS.map(storedCopy)
      const modeOf: Record<string, string> = {
        [SystemProviderIds.easyidea]: 'personal',
        [SystemProviderIds['easyidea-enterprise']]: 'enterprise'
      }
      state.llm.providers = state.llm.providers.map((provider) =>
        modeOf[provider.id] ? { ...provider, easyideaMode: modeOf[provider.id] as Provider['easyideaMode'] } : provider
      )
      if (!state.enterprise || typeof state.enterprise !== 'object') state.enterprise = freshEnterprise()
    }
  ],
  // The EasyIdea provider gets its built-in models and a default host; billing slice appears.
  [
    201,
    (state) => {
      state.llm.providers = state.llm.providers.map((provider) =>
        provider.id === 'easyidea'
          ? {
              ...provider,
              models: [...SYSTEM_MODELS.easyidea],
              apiHost: provider.apiHost || LOCAL_EASYIDEA_API,
              anthropicApiHost: provider.anthropicApiHost || LOCAL_EASYIDEA_API
            }
          : provider
      )
      if (!state.billing || typeof state.billing !== 'object') state.billing = freshBilling()
    }
  ],
  [202, (state) => insertDefaultShortcuts(state, ['research_claw_window'], 'mini_window')],
  [
    203,
    (state) => {
      if (state.researchClaw) state.researchClaw.enabled = true
    }
  ],
  [
    204,
    (state) => {
      if (state.researchClaw && state.researchClaw.floatingBubbleEnabled === undefined) {
        state.researchClaw.floatingBubbleEnabled = true
      }
    }
  ],
  [
    205,
    (state) => {
      if (state.researchClaw && state.researchClaw.silentModeEnabled === undefined) {
        state.researchClaw.silentModeEnabled = false
      }
    }
  ],
  // The sidebar gains the MCP entry, next to the (since removed) code tools entry when present.
  [
    206,
    (state) => {
      const icons = state.settings?.sidebarIcons
      if (!icons || icons.visible.includes('mcp') || icons.disabled.includes('mcp')) return
      const visible = [...icons.visible]
      const codeToolsAt = visible.indexOf('code_tools')
      if (codeToolsAt === -1) visible.push('mcp')
      else visible.splice(codeToolsAt + 1, 0, 'mcp')
      icons.visible = visible
    }
  ],
  [207, (state) => insertDefaultShortcuts(state, ['project_editor_search'], 'search_message_in_chat')],
  // Language codes are normalised (for example `zh-cn` becomes `zh-CN`).
  [
    208,
    (state) => ({
      ...state,
      settings: { ...state.settings, language: normalizeLanguage(state.settings?.language) }
    })
  ],
  [
    209,
    (state) => {
      if (state.researchClaw && !state.researchClaw.contextScope) state.researchClaw.contextScope = 'currentStay'
    }
  ],
  // Cached billing data from older builds is discarded.
  [
    210,
    (state) => {
      state.billing = freshBilling()
    }
  ],
  [
    211,
    (state) => {
      const editor = state.settings.codeEditor
      state.settings.codeEditor = {
        ...editor,
        fontSize: editor?.fontSize ?? 13,
        lineNumbers: editor?.lineNumbers ?? true,
        minimap: editor?.minimap ?? true,
        wordWrap: editor?.wordWrap ?? true
      }
    }
  ],
  [
    212,
    (state) => {
      const editor = state.settings.codeEditor
      state.settings.codeEditor = { ...editor, lineNumbers: editor?.lineNumbers ?? true }
    }
  ],
  // Every stored model gets `maxContextTokens`: from its own older field names, else from the
  // built-in model of the same id; model references elsewhere copy it from their provider's model.
  [
    213,
    (state) => {
      for (const provider of state.llm.providers) {
        const builtinModels = SYSTEM_MODELS[provider.id as keyof typeof SYSTEM_MODELS] || []
        for (const model of provider.models) {
          settleContextTokens(
            model,
            builtinModels.find((builtin) => builtin.id === model.id)
          )
        }
      }

      const byProviderAndId = new Map<string, Model>()
      for (const provider of state.llm.providers) {
        for (const model of provider.models) byProviderAndId.set(`${provider.id}:${model.id}`, model)
      }
      const settleReference = (model?: Model | null) => {
        if (model?.provider && model.id)
          settleContextTokens(model, byProviderAndId.get(`${model.provider}:${model.id}`))
      }

      const { llm, assistants } = state
      for (const model of [
        llm.defaultModel,
        llm.topicNamingModel,
        llm.quickModel,
        llm.translateModel,
        llm.imageModel
      ]) {
        settleReference(model)
      }
      for (const assistant of assistants.assistants) {
        settleReference(assistant.model)
        settleReference(assistant.defaultModel)
      }
      settleReference(assistants.defaultAssistant.model)
      settleReference(assistants.defaultAssistant.defaultModel)
    }
  ],
  // Removed Cherry Studio features (see SLICES_DROPPED_IN_215): their slices, the knowledge-base
  // fields of assistants, RAG web-search compression, selection-assistant shortcuts and sidebar
  // icons that no longer exist.
  [
    215,
    (state) => {
      for (const slice of SLICES_DROPPED_IN_215) delete state[slice]

      const withoutKnowledge = (assistant?: Record<string, any>) => {
        if (!assistant) return
        delete assistant.knowledge_bases
        delete assistant.knowledgeRecognition
      }
      state.assistants?.assistants?.forEach(withoutKnowledge)
      state.assistants?.presets?.forEach(withoutKnowledge)
      withoutKnowledge(state.assistants?.defaultAssistant)

      if ((state.websearch?.compressionConfig?.method as string) === 'rag') {
        state.websearch.compressionConfig = { method: 'none' }
      }

      dropShortcuts(state, ['selection_assistant_toggle', 'selection_assistant_select_text'])

      const icons = state.settings?.sidebarIcons
      if (icons) {
        const visible = (icons.visible ?? []).filter(isSidebarIcon)
        icons.visible = visible.length > 0 ? visible : [...DEFAULT_SIDEBAR_ICONS]
        icons.disabled = (icons.disabled ?? []).filter(isSidebarIcon)
      }
    }
  ],
  // More removed Cherry Studio features: backup, export to note apps and the quick assistant.
  [
    216,
    (state) => {
      for (const slice of SLICES_DROPPED_IN_216) delete state[slice]

      const settings = state.settings as Record<string, any> | undefined
      if (settings) {
        for (const field of SETTINGS_DROPPED_IN_216) delete settings[field]
        for (const [holder, keys] of NESTED_SETTINGS_DROPPED_IN_216) {
          const nested = settings[holder]
          if (nested && typeof nested === 'object') for (const key of keys) delete nested[key]
        }
      }

      dropShortcuts(state, ['mini_window'])
    }
  ],
  // The Claude subscription sign-in was removed: a provider that used it signs in with its API key
  // again. The key it stored, if any, stays as it is.
  [
    217,
    (state) => {
      for (const provider of state.llm?.providers ?? []) {
        if ((provider as { authType?: string } | null)?.authType === 'oauth') provider.authType = 'apiKey'
      }
    }
  ],
  // The screenshot shortcut (Ctrl+Alt+Q) joins the list, after the ResearchClaw one.
  [218, (state) => insertDefaultShortcuts(state, [SCREENSHOT_SHORTCUT_KEY], 'research_claw_window')]
]

/** Step 208 never logged its success; keep the log output as it was. */
const SILENT_ON_SUCCESS = new Set([208])

const runStep =
  (version: number, step: Step) =>
  (state: StoredState): StoredState => {
    try {
      const next = step(state) ?? state
      if (!SILENT_ON_SUCCESS.has(version)) logger.info(`migrate ${version} success`)
      return next
    } catch (error) {
      logger.error(`migrate ${version} error`, error as Error)
      return state
    }
  }

const migrations = Object.fromEntries(steps.map(([version, step]) => [version, runStep(version, step)]))

// A new step needs the persist `version` in ./index.ts raised to match.
const migrate = createMigrate(migrations as any)

export default migrate
