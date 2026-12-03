/**
 * AI SDK providers that ai-core does not know by itself. They are registered once (factory.ts does it
 * on load) and their packages are imported only when such a provider is first created.
 */
import { type ProviderConfig, registerMultipleProviderConfigs } from '@easyidea/ai-core/provider'
import { loggerService } from '@logger'

const log = loggerService.withContext('ProviderConfigs')

type Loader = () => Promise<Record<string, unknown>>

/** One entry: id, display name, package loader, creator export, image support, other names. */
const extra = (
  id: string,
  name: string,
  load: Loader,
  creator: string,
  images: boolean,
  aliases?: string[]
): ProviderConfig => ({
  id,
  name,
  import: load,
  creatorFunctionName: creator,
  supportsImageGeneration: images,
  ...(aliases ? { aliases } : {})
})

export const NEW_PROVIDER_CONFIGS: ProviderConfig[] = [
  extra('google-vertex', 'Google Vertex AI', () => import('@ai-sdk/google-vertex/edge'), 'createVertex', true, [
    'vertexai'
  ]),
  extra(
    'google-vertex-anthropic',
    'Google Vertex AI Anthropic',
    () => import('@ai-sdk/google-vertex/anthropic/edge'),
    'createVertexAnthropic',
    true,
    ['vertexai-anthropic']
  ),
  extra('azure-anthropic', 'Azure AI Anthropic', () => import('@ai-sdk/anthropic'), 'createAnthropic', false, [
    'azure-anthropic'
  ]),
  extra(
    'github-copilot-openai-compatible',
    'GitHub Copilot OpenAI Compatible',
    () => import('@opeoginni/github-copilot-openai-compatible'),
    'createGitHubCopilotOpenAICompatible',
    false,
    ['copilot', 'github-copilot']
  ),
  extra('bedrock', 'Amazon Bedrock', () => import('@ai-sdk/amazon-bedrock'), 'createAmazonBedrock', true, [
    'aws-bedrock'
  ]),
  extra('perplexity', 'Perplexity', () => import('@ai-sdk/perplexity'), 'createPerplexity', false, ['perplexity']),
  extra('mistral', 'Mistral', () => import('@ai-sdk/mistral'), 'createMistral', false, ['mistral']),
  extra('huggingface', 'HuggingFace', () => import('@ai-sdk/huggingface'), 'createHuggingFace', true, [
    'hf',
    'hugging-face'
  ]),
  extra('gateway', 'Vercel AI Gateway', () => import('@ai-sdk/gateway'), 'createGateway', true, ['ai-gateway']),
  extra('cerebras', 'Cerebras', () => import('@ai-sdk/cerebras'), 'createCerebras', false),
  extra('ollama', 'Ollama', () => import('ollama-ai-provider-v2'), 'createOllama', false)
]

/** Registers the configs above with ai-core; a config it refuses is logged. */
export function initializeNewProviders(): void {
  try {
    const accepted = registerMultipleProviderConfigs(NEW_PROVIDER_CONFIGS)
    if (accepted < NEW_PROVIDER_CONFIGS.length) log.warn('Some provider configs were not registered')
  } catch (error) {
    log.error('Registering the provider configs failed', error as Error)
  }
}
