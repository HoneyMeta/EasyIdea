/**
 * Skill/plugin shapes shared with the main process. The zod schemas validate
 * files the main process reads from disk (the plugin cache, plugin manifests)
 * and the skills-resolve API response, so their fields are a stored contract.
 */
import * as z from 'zod'

/** The three kinds of file a plugin package can contribute. */
const pluginKinds = ['agent', 'command', 'skill'] as const
const pluginKind = z.enum(pluginKinds)

export type PluginType = (typeof pluginKinds)[number]

/** Field schemas the records below share; zod schemas are immutable, so one instance serves every field. */
const str = z.string()
const num = z.number()
const optionalText = str.optional()
const optionalTextList = z.array(str).optional()
/** Manifest fields that accept one relative path or several. */
const onePathOrMany = z.union([str, z.array(str)]).optional()
/** Manifest fields that accept a path to a config file or the config itself. */
const pathOrInlineConfig = z.union([str, z.record(str, z.unknown())]).optional()

/**
 * What the main process knows about one installed agent/command/skill file.
 * `filename` keeps the `.md` extension for agents and commands; for a skill it
 * is the folder name.
 */
const PluginMetadataSchema = z.object({
  sourcePath: str,
  filename: str,
  name: str,
  description: optionalText,
  allowed_tools: optionalTextList,
  tools: optionalTextList,
  category: str,
  type: pluginKind,
  tags: optionalTextList,
  triggers: optionalTextList,
  version: optionalText,
  author: optionalText,
  /** Size of the file in bytes. */
  size: num,
  /** SHA-256 of the content, used to notice changes. */
  contentHash: str,
  installedAt: num.optional(),
  updatedAt: num.optional(),
  /** Set when the file came from a plugin package (ZIP or folder). */
  packageName: optionalText,
  packageVersion: optionalText
})

export type PluginMetadata = z.infer<typeof PluginMetadataSchema>

const InstalledPluginSchema = z.object({
  filename: str,
  type: pluginKind,
  metadata: PluginMetadataSchema
})

export type InstalledPlugin = z.infer<typeof InstalledPluginSchema>

/** Layout of the `.claude/plugins.json` cache file. */
export const CachedPluginsDataSchema = z.object({
  version: num.default(1),
  /** Milliseconds since the epoch. */
  lastUpdated: num,
  plugins: z.array(InstalledPluginSchema)
})

export type CachedPluginsData = z.infer<typeof CachedPluginsDataSchema>

/** `.claude-plugin/plugin.json` of a plugin package. Only `name` is required. */
export const PluginManifestSchema = z.object({
  name: str.min(1),
  version: optionalText,
  description: optionalText,
  author: z
    .object({
      name: optionalText,
      email: optionalText,
      url: optionalText
    })
    .optional(),
  homepage: optionalText,
  repository: optionalText,
  license: optionalText,
  keywords: optionalTextList,
  commands: onePathOrMany,
  agents: onePathOrMany,
  skills: onePathOrMany,
  outputStyles: onePathOrMany,
  hooks: pathOrInlineConfig,
  mcpServers: pathOrInlineConfig,
  lspServers: pathOrInlineConfig
})

export type PluginManifest = z.infer<typeof PluginManifestSchema>

/** Details of each way a skill file operation can fail, by error `type`. */
interface PluginErrorDetails {
  FILE_NOT_FOUND: { path: string }
  /** A SKILL.md or marketplace reference that does not parse. */
  INVALID_METADATA: { path: string; reason: string }
  READ_FAILED: { path: string; reason: string }
  WRITE_FAILED: { path: string; reason: string }
  /** A multi-step change (install, remove) that had to be abandoned. */
  TRANSACTION_FAILED: { operation: string; reason: string }
}

/** A failed skill file operation, tagged by `type`; thrown by the main process and passed over IPC. */
export type PluginError = {
  [K in keyof PluginErrorDetails]: { type: K } & PluginErrorDetails[K]
}[keyof PluginErrorDetails]

export type PluginResult<T> = { success: true; data: T } | { success: false; error: PluginError }

/** A skill the user picked to attach to a chat request. */
export interface SelectedSkillReference {
  filename: string
  name: string
  description?: string
}

/** One skill returned by the skills-resolve API. */
export const ResolvedSkillSchema = z.object({
  namespace: str,
  name: str,
  relDir: str,
  sourceUrl: str
})

export type ResolvedSkill = z.infer<typeof ResolvedSkillSchema>

export const SkillsResolveResponseSchema = z.object({
  skills: z.array(ResolvedSkillSchema)
})

export type SkillsResolveResponse = z.infer<typeof SkillsResolveResponseSchema>
