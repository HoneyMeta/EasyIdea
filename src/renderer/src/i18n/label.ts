/**
 * Display names for ids that come from data (provider ids, route names, MCP transports, HTTP codes,
 * built-in MCP servers). Each lookup turns an id into a locale key and translates it; an id without
 * a key is logged and shown as-is (or as the lookup's fallback text).
 */
import { loggerService } from '@logger'
import { isBuiltinMCPServerName } from '@renderer/types'

import i18n from './index'

const logger = loggerService.withContext('i18n:label')

type KeyOf = (id: string) => string | undefined

function translated(keyOf: KeyOf, fallback?: () => string) {
  return (id: string): string => {
    const fallbackText = fallback?.()
    const key = keyOf(id)
    if (key) return i18n.t(key)
    logger.error(`Missing key ${id}`)
    return fallbackText ?? id
  }
}

/** Ids whose key is `<prefix><id>`, plus ids whose key is spelled differently. */
function prefixed(prefix: string, ids: readonly string[], renamed: Record<string, string> = {}): KeyOf {
  const known = new Set(ids)
  return (id) => (Object.hasOwn(renamed, id) ? renamed[id] : known.has(id) ? prefix + id : undefined)
}

const PROVIDER_IDS = [
  ...['302ai', 'aihubmix', 'aionly', 'alayanew', 'anthropic', 'aws-bedrock', 'azure-openai', 'baichuan'],
  ...['baidu-cloud', 'burncloud', 'cephalon', 'cerebras', 'copilot', 'dashscope', 'deepseek', 'dmxapi'],
  ...['doubao', 'easyidea', 'easyidea-enterprise', 'fireworks', 'gemini', 'gitee-ai', 'github', 'gpustack'],
  ...['grok', 'groq', 'huggingface', 'hunyuan', 'hyperbolic', 'infini', 'jina', 'lanyun', 'lmstudio'],
  ...['longcat', 'mimo', 'minimax', 'mistral', 'modelscope', 'moonshot', 'new-api', 'nvidia', 'o3', 'ocoolai'],
  ...['ollama', 'openai', 'openrouter', 'ovms', 'perplexity', 'ph8', 'poe', 'ppio', 'qiniu', 'qwenlm'],
  ...['silicon', 'sophnet', 'stepfun', 'tencent-cloud-ti', 'together', 'tokenflux', 'vertexai', 'voyageai'],
  ...['xirang', 'yi', 'zhinao', 'zhipu']
]

/**
 * Name of a provider that ships with the app. Custom providers have no key and would come back as
 * their id (with an error logged), so code that may see them should use getProviderName instead.
 */
export const getProviderLabel = translated(prefixed('provider.', PROVIDER_IDS, { gateway: 'provider.ai-gateway' }))

/** Tab titles, by the first segment of the route; most live under `title.`. */
export const getTitleLabel = translated(
  prefixed('title.', ['home', 'notes', 'settings'], {
    growth: 'title.my_invite_code',
    openclaw: 'openclaw.title',
    project: 'projects.title',
    projects: 'projects.title',
    'topic-plaza': 'topicPlaza.title'
  })
)

export const getMcpTypeLabel = translated(
  prefixed('settings.mcp.types.', ['inMemory', 'sse', 'stdio', 'streamableHttp'])
)

/** Explanations of the HTTP errors a provider may answer with. */
export const getHttpMessageLabel = translated(
  prefixed('error.http.', ['400', '401', '403', '404', '429', '500', '502', '503', '504'])
)

/**
 * Description of a built-in MCP server. The key is the server name without its scope, with dashes
 * as underscores (`@easyidea/brave-search` -> `brave_search`).
 */
export const getBuiltInMcpServerDescriptionLabel = translated(
  (name) =>
    isBuiltinMCPServerName(name)
      ? `settings.mcp.builtinServersDescriptions.${name.slice('@easyidea/'.length).replaceAll('-', '_')}`
      : undefined,
  () => i18n.t('settings.mcp.builtinServersDescriptions.no')
)
