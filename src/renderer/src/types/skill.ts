import type { MCPServer } from './index'
import type { InstalledPlugin, PluginResult, SelectedSkillReference } from './plugin'

export type SkillScope = 'project' | 'global'

export type ProjectModuleKey =
  | 'all'
  | 'idea'
  | 'coding'
  | 'writing'
  | 'report'
  | 'research'
  | 'datahub'
  | 'references'
  | 'authors'
  | 'git'
  | 'journals'

export interface SkillBinding {
  id: string
  scope: SkillScope
  projectId?: string
  filename: string
  provider: string
  enabled: boolean
  moduleKeys: ProjectModuleKey[]
  createdAt: string
  updatedAt: string
}

export interface SkillMarketplaceEntry {
  provider: string
  scopeInstallable: SkillScope[]
  sourcePath?: string
  name: string
  description?: string
  version?: string
  author?: string
  category?: string
  tags?: string[]
  stats?: {
    stars?: number
    installs?: number
    downloads?: number
  }
  externalUrl?: string
}

export interface SkillRuntimeContext {
  disableProjectFallback?: boolean
  projectId?: string
  moduleKey?: ProjectModuleKey
  assistantId: string
  selectedSkills?: SelectedSkillReference[]
  surface: 'assistant' | 'research-claw'
  workspaceRoot?: string
}

export interface SkillRuntimeActiveRef extends SelectedSkillReference {
  scope?: SkillScope | 'selected'
  provider?: string
  format: 'skill' | 'agents-md' | 'claude-md'
  origin: 'selected' | 'project' | 'global' | 'workspace-agents' | 'workspace-claude'
  originPath?: string
}

export interface SkillRuntimeResult {
  promptAdditions: string
  activeSkillRefs: SkillRuntimeActiveRef[]
  inventorySkillRefs?: SkillRuntimeActiveRef[]
  resolvedToolHints: string[]
  workspaceMcpServers: MCPServer[]
}

export interface WorkspaceInstruction {
  filename: string
  name: string
  description?: string
  content: string
  format: 'agents-md' | 'claude-md'
  origin: 'workspace-agents' | 'workspace-claude'
  originPath: string
}

export interface WorkspaceMcpSource {
  workspaceRoot: string
  configPath: string
  servers: MCPServer[]
}

export interface SkillRecommendation {
  name: string
  reason: string
}

export interface SkillAiResponse {
  reply: string
  recommendations: SkillRecommendation[]
  suggestedQuery?: string
}

export interface SkillDraft {
  filename: string
  name: string
  description: string
  body: string
}

export interface ScopedSkillBaseOptions {
  scope: SkillScope
  workdir?: string
  // listInstalled 专用：true 时跳过缓存、直接从磁盘重建（卸载/外部改动后刷新用，保证与磁盘一致）。
  forceRebuild?: boolean
}

export interface ScopedSkillInstallOptions extends ScopedSkillBaseOptions {
  sourcePath: string
}

export interface ScopedSkillUninstallOptions extends ScopedSkillBaseOptions {
  filename: string
}

export interface ScopedSkillReadOptions extends ScopedSkillBaseOptions {
  filename: string
}

export interface ScopedSkillCreateOptions extends ScopedSkillBaseOptions {
  filename: string
  name: string
  description: string
  content: string
  sourcePath?: string
  resourceDir?: string
  useResourceSkillMd?: boolean
}

export type ScopedSkillResult<T> = PluginResult<T>

export type ScopedInstalledSkill = InstalledPlugin
