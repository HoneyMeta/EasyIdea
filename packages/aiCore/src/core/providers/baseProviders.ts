import { createAnthropic } from '@ai-sdk/anthropic'
import { createAzure } from '@ai-sdk/azure'
import { createDeepSeek } from '@ai-sdk/deepseek'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type { LanguageModelV2, ProviderV2 } from '@ai-sdk/provider'
import { createXai } from '@ai-sdk/xai'
import { createEasyIdea } from '@easyidea/ai-sdk-provider'
import { createOpenRouter } from '@openrouter/ai-sdk-provider'
import { customProvider } from 'ai'

import type { BaseProviderId } from './schemas'

type Creator = (settings: any) => unknown

/**
 * The same provider, except that languageModel() builds its models with `build`. The other model kinds
 * (images, embeddings, ...) still come from the provider itself.
 */
function withLanguageModels<P extends ProviderV2>(provider: P, build: (modelId: string) => LanguageModelV2) {
  return customProvider({ fallbackProvider: { ...provider, languageModel: build } })
}

/**
 * How each base provider is created. The '-chat' and '-responses' ids pick the API that languageModel()
 * uses when the default provider would pick the other one.
 */
export const BASE_PROVIDERS = new Map<BaseProviderId, Creator>([
  ['openai', createOpenAI],
  [
    'openai-chat',
    (settings) => {
      const openai = createOpenAI(settings)
      return withLanguageModels(openai, (modelId) => openai.chat(modelId))
    }
  ],
  ['openai-compatible', createOpenAICompatible],
  ['anthropic', createAnthropic],
  ['google', createGoogleGenerativeAI],
  ['xai', createXai],
  ['azure', createAzure],
  [
    'azure-responses',
    (settings) => {
      const azure = createAzure(settings)
      return withLanguageModels(azure, (modelId) => azure.responses(modelId))
    }
  ],
  ['deepseek', createDeepSeek],
  ['openrouter', createOpenRouter],
  ['easyidea', createEasyIdea],
  [
    'easyidea-chat',
    (settings) => {
      const easyIdea = createEasyIdea(settings)
      return withLanguageModels(easyIdea, (modelId) => easyIdea.chat(modelId))
    }
  ]
])
