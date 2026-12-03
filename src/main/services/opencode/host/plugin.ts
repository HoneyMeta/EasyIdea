/**
 * EasyIdea's OpenCode V2 plugin. One instance is loaded per Location (project directory). It applies
 * the settings EasyIdea pushes for that directory (providers/models with credentials, MCP servers)
 * through V2 transforms, so nothing has to be written into the user's project folder, and it adds the
 * EasyIdea session id to domain MCP tool calls (EasyIdeaDomainMcpService uses it to find the module
 * and scope of the current turn).
 */
import path from 'node:path'

type JsonRecord = Record<string, any>

export const EASYIDEA_DOMAIN_TOOL_PREFIX = 'easyidea-domain_'
export const EASYIDEA_DOMAIN_SESSION_ARG = '__easyidea_session'

export type LocationProviderModel = {
  id: string
  modelID?: string
  name?: string
  limit?: { context: number; output: number; input?: number }
  capabilities?: { tools?: boolean; input?: string[]; output?: string[]; reasoning?: boolean }
  variants?: Array<{ id: string; settings?: JsonRecord; body?: JsonRecord; headers?: Record<string, string> }>
  settings?: JsonRecord
  headers?: Record<string, string>
  body?: JsonRecord
}

export type LocationProvider = {
  id: string
  name?: string
  package: string
  settings?: JsonRecord
  headers?: Record<string, string>
  body?: JsonRecord
  compatibility?: JsonRecord
  models: LocationProviderModel[]
}

export type LocationConfig = {
  providers?: LocationProvider[]
  mcp?: Record<string, JsonRecord>
}

export function normalizeLocationKey(directory: string): string {
  const resolved = path.resolve(directory)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** Holds the latest per-directory config and notifies the loaded plugin instance of changes. */
export class LocationConfigRegistry {
  private configs = new Map<string, LocationConfig>()
  private listeners = new Map<string, Set<() => Promise<void>>>()
  /** Providers are global in practice (one account, one key); remember the last ones as a fallback. */
  private lastProviders: LocationProvider[] = []

  get(directory: string): LocationConfig {
    const config = this.configs.get(normalizeLocationKey(directory))
    return config ?? { providers: this.lastProviders }
  }

  /** ifAbsent: only store the config when the directory has none yet (bootstrap writes). */
  async put(directory: string, config: LocationConfig, options: { ifAbsent?: boolean } = {}): Promise<void> {
    const key = normalizeLocationKey(directory)
    const previous = this.configs.get(key)
    if (options.ifAbsent && previous) return
    this.configs.set(key, config)
    if (config.providers?.length) {
      const merged = new Map(this.lastProviders.map((provider) => [provider.id, provider]))
      for (const provider of config.providers) merged.set(provider.id, provider)
      this.lastProviders = Array.from(merged.values())
    }
    if (previous && JSON.stringify(previous) === JSON.stringify(config)) return
    for (const listener of this.listeners.get(key) ?? []) {
      await listener()
    }
  }

  subscribe(directory: string, listener: () => Promise<void>): () => void {
    const key = normalizeLocationKey(directory)
    let set = this.listeners.get(key)
    if (!set) {
      set = new Set()
      this.listeners.set(key, set)
    }
    set.add(listener)
    return () => set!.delete(listener)
  }
}

function toModelInfo(providerID: string, model: LocationProviderModel): JsonRecord {
  return {
    id: model.id,
    modelID: model.modelID ?? model.id,
    providerID,
    name: model.name ?? model.id,
    capabilities: {
      tools: model.capabilities?.tools ?? true,
      input: model.capabilities?.input ?? ['text', 'image'],
      output: model.capabilities?.output ?? ['text'],
      ...(model.capabilities?.reasoning !== undefined ? { reasoning: model.capabilities.reasoning } : {})
    },
    variants: model.variants ?? [],
    time: { released: 0 },
    cost: [],
    status: 'active',
    enabled: true,
    limit: {
      context: model.limit?.context ?? 200_000,
      output: model.limit?.output ?? 32_000,
      ...(model.limit?.input ? { input: model.limit.input } : {})
    },
    ...(model.settings ? { settings: model.settings } : {}),
    ...(model.headers ? { headers: model.headers } : {}),
    ...(model.body ? { body: model.body } : {})
  }
}

function toProviderInfo(provider: LocationProvider): JsonRecord {
  return {
    id: provider.id,
    name: provider.name ?? provider.id,
    activation: 'enabled',
    package: provider.package,
    ...(provider.settings ? { settings: provider.settings } : {}),
    ...(provider.headers ? { headers: provider.headers } : {}),
    ...(provider.body ? { body: provider.body } : {}),
    ...(provider.compatibility ? { compatibility: provider.compatibility } : {})
  }
}

export type EasyIdeaPluginOptions = {
  /** Sub-agent concurrency limit; checked when the `subagent` tool is about to start a new child. */
  subagents?: { admit(sessionID: string, callID: string): string | undefined }
  /** Builds the error type OpenCode accepts from an execute.before hook (Tool.Error of the SDK). */
  toolError?: (message: string) => unknown
}

export function createEasyIdeaPlugin(
  registry: LocationConfigRegistry,
  log?: (level: 'debug' | 'info' | 'warn' | 'error', message: string, attributes?: JsonRecord) => void,
  options: EasyIdeaPluginOptions = {}
) {
  return {
    id: 'easyidea',
    async setup(ctx: any) {
      const directory: string = ctx.location?.directory ?? process.cwd()
      const current = () => registry.get(directory)

      await ctx.provider.transform((editor: any) => {
        for (const provider of current().providers ?? []) {
          try {
            if (editor.get(provider.id)) editor.remove(provider.id)
            editor.add({
              info: toProviderInfo(provider),
              models: provider.models.map((model) => toModelInfo(provider.id, model))
            })
          } catch (error) {
            log?.('warn', 'EasyIdea provider transform failed', { provider: provider.id, error: String(error) })
          }
        }
      })

      // OpenCode's built-in `general` sub-agent may not start sub-agents; EasyIdea lets it split a large
      // task once more (depth is capped by experimental.subagent_depth).
      await ctx.agent.transform((editor: any) => {
        try {
          editor.update('general', (agent: any) => {
            agent.permissions = [...(agent.permissions ?? []), { action: 'subagent', resource: '*', effect: 'allow' }]
          })
        } catch (error) {
          log?.('warn', 'EasyIdea agent transform failed', { error: String(error) })
        }
      })

      await ctx.mcp.transform((editor: any) => {
        for (const [name, server] of Object.entries(current().mcp ?? {})) {
          try {
            editor.set(name, server)
          } catch (error) {
            log?.('warn', 'EasyIdea MCP transform failed', { server: name, error: String(error) })
          }
        }
      })

      // Sub-agent concurrency limit (EasyIdea setting). A follow-up to an existing child (sessionID
      // given) doesn't start a new one and is never limited.
      await ctx.tool.hook('execute.before', (event: any) => {
        if (event?.tool !== 'subagent' || !options.subagents) return
        const input = event.input && typeof event.input === 'object' ? event.input : {}
        if (typeof input.sessionID === 'string' && input.sessionID) return
        const refusal = options.subagents.admit(String(event.sessionID ?? ''), String(event.id ?? ''))
        if (refusal) throw options.toolError ? options.toolError(refusal) : new Error(refusal)
      })

      // Domain tools read the OpenCode session id from their arguments (V1 behaviour). V2 also sends it
      // in `_meta["ai.opencode/sessionID"]`, which EasyIdeaDomainMcpService accepts too.
      await ctx.tool.hook('execute.before', (event: any) => {
        const tool = String(event?.tool ?? event?.name ?? '')
        if (!tool.startsWith(EASYIDEA_DOMAIN_TOOL_PREFIX)) return
        const sessionID = event?.sessionID ?? event?.context?.sessionID
        if (typeof sessionID !== 'string' || !sessionID) return
        const input = event.input
        if (input && typeof input === 'object' && !Array.isArray(input)) {
          event.input = { ...input, [EASYIDEA_DOMAIN_SESSION_ARG]: sessionID }
        }
      })

      const unsubscribe = registry.subscribe(directory, async () => {
        try {
          await ctx.provider.reload()
          await ctx.mcp.reload()
        } catch (error) {
          log?.('warn', 'EasyIdea location config reload failed', { directory, error: String(error) })
        }
      })
      return () => unsubscribe()
    }
  }
}
