import { adaptProvider } from '@renderer/aiCore/provider/providerConfig'
import type { Provider, SystemProviderId } from '@renderer/types'
import { isSystemProviderId } from '@renderer/types'
import { formatApiHost } from '@renderer/utils'
import * as kind from '@renderer/utils/provider'

/** System providers that also answer the Anthropic Messages API on a host of their own. */
const SECOND_ANTHROPIC_HOST = new Set<string>([
  ...(['deepseek', 'moonshot', 'zhipu', 'dashscope', 'modelscope', 'aihubmix', 'grok', 'longcat'] as const),
  ...(['minimax', 'silicon', 'qiniu', 'dmxapi', 'mimo', 'openrouter', 'tokenflux'] as const)
] satisfies SystemProviderId[])

/** New API providers, and the system providers above unless they are Anthropic already, take an Anthropic host. */
export function takesAnthropicHost(provider: Provider) {
  if (kind.isNewApiProvider(provider)) return true
  return provider.type !== 'anthropic' && isSystemProviderId(provider.id) && SECOND_ANTHROPIC_HOST.has(provider.id)
}

/** The Azure path depends on whether the API version is one of the newer "v1" style ones. */
const azurePath = (version = '') =>
  ['preview', 'v1'].includes(version) ? '/v1/responses?apiVersion=v1' : '/v1/chat/completions?apiVersion=v1'

type Route = [(provider: Provider) => boolean, string | ((provider: Provider) => string)]

/** The path a chat request adds to the host, by the first kind of provider that matches. */
const ROUTES: Route[] = [
  [kind.isOllamaProvider, '/chat'],
  [kind.isOpenAICompatibleProvider, '/chat/completions'],
  [kind.isAzureOpenAIProvider, (azure) => azurePath(azure.apiVersion)],
  [kind.isAnthropicProvider, '/messages'],
  [kind.isGeminiProvider, '/models'],
  [kind.isOpenAIProvider, '/responses'],
  [kind.isVertexProvider, '/publishers/google'],
  [kind.isAIGatewayProvider, '/language-model']
]

/** The first endpoint a chat request goes to, for the preview under the host field. */
export function chatEndpoint(provider: Provider, host: string): string {
  const base = adaptProvider({ provider: { ...provider, apiHost: host } }).apiHost
  const route = ROUTES.find(([matches]) => matches(provider))?.[1]
  return base + (typeof route === 'function' ? route(provider) : (route ?? ''))
}

/** Where Anthropic requests go: the AI SDK adds /messages to the host with its version path. */
export const anthropicEndpoint = (host?: string) => `${formatApiHost(host)}/messages`
