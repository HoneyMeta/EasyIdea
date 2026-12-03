/**
 * Builds the per-directory settings EasyIdea pushes to the OpenCode V2 engine
 * (`PUT /easyidea/location-config`): the selected provider/model with its credentials and the MCP
 * servers of the current surface. Replaces the old opencode.json that was written into the project.
 */
import type { LocationConfig, LocationProvider } from './host/plugin'
import type { OpenCodeProviderConfig } from './providerConfig'

type JsonRecord = Record<string, any>

/** V1 AI SDK package → V2 native provider runtime. */
const PACKAGE_MAP: Record<string, string> = {
  '@ai-sdk/openai-compatible': '@opencode/ai/providers/openai-compatible',
  '@ai-sdk/anthropic': '@opencode/ai/providers/anthropic',
  '@ai-sdk/openai': '@opencode/ai/providers/openai/responses',
  '@ai-sdk/azure': '@opencode/ai/providers/azure',
  '@ai-sdk/amazon-bedrock': '@opencode/ai/providers/amazon-bedrock',
  '@ai-sdk/google-vertex/anthropic': '@opencode/ai/providers/google-vertex/messages',
  '@ai-sdk/google-vertex': '@opencode/ai/providers/google-vertex',
  '@ai-sdk/google': '@opencode/ai/providers/google'
}

export function toV2ProviderPackage(npm: string): string {
  return PACKAGE_MAP[npm] ?? (npm.startsWith('@opencode/') ? npm : `aisdk:${npm}`)
}

export function toLocationProvider(input: {
  config: Pick<OpenCodeProviderConfig, 'npm' | 'options' | 'modelName'>
  providerKey: string
  modelId: string
  limits: { context: number; output: number; input?: number }
  modalities?: { input?: string[]; output?: string[] }
}): LocationProvider {
  const { headers, ...settings } = (input.config.options ?? {}) as JsonRecord
  const inputModalities = input.modalities?.input?.length ? input.modalities.input : ['text', 'image']
  return {
    id: input.providerKey,
    name: input.providerKey,
    package: toV2ProviderPackage(input.config.npm),
    settings,
    ...(headers && typeof headers === 'object' && Object.keys(headers).length ? { headers } : {}),
    models: [
      {
        id: input.modelId,
        modelID: input.modelId,
        name: input.config.modelName || input.modelId,
        limit: {
          context: input.limits.context,
          output: input.limits.output,
          ...(input.limits.input ? { input: input.limits.input } : {})
        },
        // No variants: like the V1 sidecar, a requested reasoning variant the model doesn't define is
        // ignored (v1compat retries switchModel without it) instead of sending unknown request fields.
        capabilities: { tools: true, input: inputModalities, output: input.modalities?.output ?? ['text'] }
      }
    ]
  }
}

/**
 * A positive, finite number, also when it arrives as a numeric string: MCP server timeouts are
 * numbers now, but installs from before 2026-11 stored the field as the text the user typed.
 */
export function positiveNumber(value: unknown): number | undefined {
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
  return Number.isFinite(number) && number > 0 ? number : undefined
}

/** V1 opencode.json `mcp` entries → V2 `mcp.servers` entries (direct tools, not Code Mode). */
export function toLocationMcp(entries: Record<string, JsonRecord>): Record<string, JsonRecord> {
  const servers: Record<string, JsonRecord> = {}
  for (const [name, entry] of Object.entries(entries ?? {})) {
    const ms = positiveNumber(entry.timeout)
    const timeout = ms === undefined ? {} : { timeout: { catalog: ms, execution: ms } }
    if (entry.type === 'remote' && entry.url) {
      servers[name] = {
        type: 'remote',
        url: entry.url,
        ...(entry.headers ? { headers: entry.headers } : {}),
        ...(entry.oauth === false ? { oauth: false } : {}),
        ...timeout,
        disabled: entry.enabled === false,
        codemode: false
      }
    } else if (entry.type === 'local' && Array.isArray(entry.command)) {
      servers[name] = {
        type: 'local',
        command: entry.command,
        ...(entry.environment ? { environment: entry.environment } : {}),
        ...timeout,
        disabled: entry.enabled === false,
        codemode: false
      }
    }
  }
  return servers
}

export type { LocationConfig }
