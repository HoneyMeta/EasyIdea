/**
 * Provider configs registered at runtime (the renderer adds Vertex, Bedrock, Ollama and others), and
 * createProvider(), which builds a provider from a registered config or from a base provider.
 */
import { BASE_PROVIDERS } from './baseProviders'
import type { BaseProviderId, ProviderConfig } from './schemas'

const registered = new Map<string, ProviderConfig>()
/** alias -> config id */
const aliases = new Map<string, string>()

const isBaseId = (id: string): id is BaseProviderId => BASE_PROVIDERS.has(id as BaseProviderId)

/** Whether a provider can be created under exactly this id (aliases do not count). */
export function hasProviderConfig(id: string): boolean {
  return registered.has(id) || isBaseId(id)
}

/** The config id behind an alias; other ids come back unchanged. */
export function resolveProviderConfigId(name: string): string {
  return aliases.get(name) ?? name
}

export function hasProviderConfigByAlias(name: string): boolean {
  return hasProviderConfig(resolveProviderConfigId(name))
}

function registerOne(config: ProviderConfig | null | undefined): boolean {
  if (!config?.id || !config.name) return false
  if (hasProviderConfig(config.id)) console.warn(`[ai-core] provider config "${config.id}" is replaced`)
  registered.set(config.id, config)
  for (const alias of Array.isArray(config.aliases) ? config.aliases : []) {
    if (aliases.has(alias)) console.warn(`[ai-core] provider alias "${alias}" now points to "${config.id}"`)
    aliases.set(alias, config.id)
  }
  return true
}

/**
 * Registers configs (a later one replaces an earlier one with the same id, base ids included).
 * Returns how many were accepted; a config needs an id and a name.
 */
export function registerMultipleProviderConfigs(list: ProviderConfig[]): number {
  return list.filter(registerOne).length
}

async function creatorFor(config: ProviderConfig): Promise<(options: any) => any> {
  if (config.creator) return config.creator
  if (!config.import || !config.creatorFunctionName) {
    throw new Error('No valid creator method provided in ProviderConfig')
  }
  const loaded = await config.import()
  const creator = loaded?.[config.creatorFunctionName]
  if (typeof creator !== 'function') {
    throw new Error(`Creator function "${config.creatorFunctionName}" not found in imported module`)
  }
  return creator
}

/** Creates the provider for an id or alias with the given settings. */
export async function createProvider(name: string, settings: any): Promise<any> {
  const id = resolveProviderConfigId(name)
  const config = registered.get(id)
  const baseCreator = config ? undefined : BASE_PROVIDERS.get(id as BaseProviderId)
  if (!config && !baseCreator) throw new Error(`ProviderConfig not found for id: ${name}`)

  try {
    const create = config ? await creatorFor(config) : baseCreator!
    return create(settings)
  } catch (error) {
    console.error(`[ai-core] could not create provider "${name}"`, error)
    throw error
  }
}
