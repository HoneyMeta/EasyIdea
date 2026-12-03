export type SkillCatalogScope = 'project' | 'global'
export type McpCatalogStatus = 'connected' | 'degraded' | 'pending'

export interface SkillIndexEntry {
  name: string
  displayName: string
  description?: string
  scope: SkillCatalogScope
  sourcePath: string
  skillPath: string
  packageName?: string
  allowedTools?: string[]
  tags?: string[]
  triggers?: string[]
}

export interface SkillPromptSlice {
  name: string
  displayName: string
  description?: string
  scope: SkillCatalogScope
  sourcePath: string
  packageName?: string
  allowedTools?: string[]
  tags?: string[]
}

export interface LoadedSkill {
  entry: SkillIndexEntry
  content: string
}

export interface McpCatalogEntry {
  serverId: string
  serverName: string
  status: McpCatalogStatus
  toolCount: number
  resourceCount: number
  capabilitySummary: string
}

export interface PromptBudgetBreakdown {
  base_system: number
  assistant_instructions: number
  skills_inventory: number
  loaded_skill_content: number
  mcp_catalog: number
  compaction_summary: number
  recent_messages: number
  total: number
}

export interface SkillCatalogContext {
  workdir?: string
  prompt?: string
  allowedTools?: string[]
  selectedSkillNames?: string[]
  maxInventoryItems?: number
}
