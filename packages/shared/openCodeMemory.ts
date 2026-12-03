export const OPENCODE_MEMORY_PACKAGE_NAME = 'opencode-mem'
/** Keep in sync with package.json and patches/opencode-mem@<version>.patch. */
export const OPENCODE_MEMORY_PACKAGE_VERSION = '2.43.0'
export const OPENCODE_MEMORY_CONFIG_DIRNAME = '.opencode'
export const OPENCODE_MEMORY_CONFIG_FILENAME = 'opencode-mem.jsonc'
export const OPENCODE_MEMORY_LEGACY_USER_DATA_DIRNAME = '.opencode-memory'
export const OPENCODE_MEMORY_USER_DATA_DIRNAME = '.easyidea-memory'
/**
 * Read by the patched opencode-mem config.js (patches/opencode-mem@2.43.0.patch) in the OpenCode host:
 * global config/data live in EasyIdea's memory directory instead of ~/.config/opencode and ~/.opencode-mem.
 */
export const OPENCODE_MEMORY_ENV_CONFIG_DIR = 'EASYIDEA_OPENCODE_MEM_CONFIG_DIR'
export const OPENCODE_MEMORY_ENV_CONFIG_FILE = 'EASYIDEA_OPENCODE_MEM_CONFIG_FILE'
export const OPENCODE_MEMORY_ENV_DATA_DIR = 'EASYIDEA_OPENCODE_MEM_DATA_DIR'
/** Per-project config files: `<config dir>/projects/<key>/opencode-mem.jsonc` (see memoryProjectKey). */
export const OPENCODE_MEMORY_PROJECTS_DIRNAME = 'projects'

export type OpenCodeMemoryScope = 'project' | 'global' | 'all'

export type OpenCodeMemoryProviderMode = 'follow-opencode' | 'custom-opencode'

export interface OpenCodeMemoryGlobalConfig {
  enabled: boolean
  autoLearnProfile: boolean
  autoCaptureProjectMemoryDefault: boolean
  storagePath?: string
  providerMode: OpenCodeMemoryProviderMode
  opencodeProvider?: string
  opencodeModel?: string
  webServerEnabled: false
}

export interface OpenCodeMemoryProjectConfig {
  memoryEnabled: boolean
  autoCaptureEnabled: boolean
  injectProjectMemoryEnabled: boolean
  injectProjectMemoryUserDisabled?: boolean
}

export interface OpenCodeMemoryConversationConfig {
  globalConfig?: Partial<OpenCodeMemoryGlobalConfig>
  projectConfig?: Partial<OpenCodeMemoryProjectConfig>
  projectId?: string
  projectName?: string
}

export interface OpenCodeMemoryRecord {
  id: string
  content: string
  enabled?: boolean
  type?: 'memory' | 'prompt' | string
  memoryType?: string
  tags?: string[]
  createdAt: string
  updatedAt?: string
  metadata?: Record<string, unknown>
  displayName?: string
  userName?: string
  userEmail?: string
  projectPath?: string
  projectName?: string
  gitRepoUrl?: string
  isPinned?: boolean
  linkedPromptId?: string
  linkedMemoryId?: string
  sessionId?: string
  similarity?: number
}

export interface OpenCodeMemoryListRequest {
  scope?: OpenCodeMemoryScope
  projectId?: string
  projectPath?: string
  query?: string
  page?: number
  pageSize?: number
  includePrompts?: boolean
}

export interface OpenCodeMemoryMutationRequest {
  id?: string
  ids?: string[]
  scope?: OpenCodeMemoryScope
  projectId?: string
  projectPath?: string
  projectName?: string
  content?: string
  type?: string
  tags?: string[]
  enabled?: boolean
}

export interface OpenCodeMemoryPaginatedResponse<T = OpenCodeMemoryRecord> {
  items: T[]
  page: number
  pageSize: number
  total: number
  totalPages: number
}

export interface OpenCodeMemoryStats {
  total: number
  byScope: {
    user: number
    project: number
  }
  byType: Record<string, number>
}

export interface OpenCodeMemoryHealth {
  available: boolean
  enabled: boolean
  globalEnabled: boolean
  projectEnabled: boolean
  configPath: string
  storagePath: string
  pluginPath?: string
  packageVersion: string
  errors?: string[]
}

export type OpenCodeMemoryResult<T = unknown> =
  | {
      success: true
      data: T
    }
  | {
      success: false
      error: {
        code: string
        message: string
        detail?: unknown
      }
    }

export const DEFAULT_OPENCODE_MEMORY_GLOBAL_CONFIG: OpenCodeMemoryGlobalConfig = {
  enabled: false,
  autoLearnProfile: false,
  autoCaptureProjectMemoryDefault: false,
  providerMode: 'follow-opencode',
  opencodeProvider: '',
  opencodeModel: '',
  webServerEnabled: false
}

export const DEFAULT_OPENCODE_MEMORY_PROJECT_CONFIG: OpenCodeMemoryProjectConfig = {
  memoryEnabled: false,
  autoCaptureEnabled: false,
  injectProjectMemoryEnabled: false,
  injectProjectMemoryUserDisabled: false
}

export function normalizeOpenCodeMemoryGlobalConfig(
  value?: Partial<OpenCodeMemoryGlobalConfig> | null
): OpenCodeMemoryGlobalConfig {
  return {
    ...DEFAULT_OPENCODE_MEMORY_GLOBAL_CONFIG,
    ...value,
    enabled: Boolean(value?.enabled),
    autoLearnProfile: Boolean(value?.autoLearnProfile),
    autoCaptureProjectMemoryDefault: Boolean(value?.autoCaptureProjectMemoryDefault),
    providerMode:
      value?.providerMode === 'custom-opencode' || value?.providerMode === 'follow-opencode'
        ? value.providerMode
        : DEFAULT_OPENCODE_MEMORY_GLOBAL_CONFIG.providerMode,
    opencodeProvider: value?.opencodeProvider || '',
    opencodeModel: value?.opencodeModel || '',
    webServerEnabled: false
  }
}

export function normalizeOpenCodeMemoryProjectConfig(
  value?: Partial<OpenCodeMemoryProjectConfig> | null
): OpenCodeMemoryProjectConfig {
  return {
    ...DEFAULT_OPENCODE_MEMORY_PROJECT_CONFIG,
    ...value,
    memoryEnabled: Boolean(value?.memoryEnabled),
    autoCaptureEnabled: Boolean(value?.autoCaptureEnabled),
    injectProjectMemoryEnabled: Boolean(value?.injectProjectMemoryEnabled),
    injectProjectMemoryUserDisabled: Boolean(value?.injectProjectMemoryUserDisabled)
  }
}

export function normalizeOpenCodeMemoryProjectConversationConfig(
  value?: Partial<OpenCodeMemoryProjectConfig> | null
): OpenCodeMemoryProjectConfig {
  const config = normalizeOpenCodeMemoryProjectConfig(value)
  if (config.memoryEnabled && !config.injectProjectMemoryEnabled && !config.injectProjectMemoryUserDisabled) {
    return {
      ...config,
      injectProjectMemoryEnabled: true
    }
  }
  return config
}
