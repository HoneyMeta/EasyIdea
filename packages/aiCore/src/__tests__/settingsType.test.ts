/** The settings type ai-core gives each provider id (checked by the type checker, not at run time). */
import type { AnthropicProviderSettings } from '@ai-sdk/anthropic'
import type { AzureOpenAIProviderSettings } from '@ai-sdk/azure'
import type { DeepSeekProviderSettings } from '@ai-sdk/deepseek'
import type { GoogleGenerativeAIProviderSettings } from '@ai-sdk/google'
import type { OpenAIProviderSettings } from '@ai-sdk/openai'
import type { OpenAICompatibleProviderSettings } from '@ai-sdk/openai-compatible'
import type { XaiProviderSettings } from '@ai-sdk/xai'
import { describe, expectTypeOf, it } from 'vitest'

import type { ProviderSettingsMap } from '../core/providers'

describe('provider settings types', () => {
  it('follow the AI SDK package of each known provider', () => {
    expectTypeOf<ProviderSettingsMap['openai']>().toEqualTypeOf<OpenAIProviderSettings>()
    expectTypeOf<ProviderSettingsMap['openai-responses']>().toEqualTypeOf<OpenAIProviderSettings>()
    expectTypeOf<ProviderSettingsMap['openai-compatible']>().toEqualTypeOf<OpenAICompatibleProviderSettings>()
    expectTypeOf<ProviderSettingsMap['anthropic']>().toEqualTypeOf<AnthropicProviderSettings>()
    expectTypeOf<ProviderSettingsMap['google']>().toEqualTypeOf<GoogleGenerativeAIProviderSettings>()
    expectTypeOf<ProviderSettingsMap['xai']>().toEqualTypeOf<XaiProviderSettings>()
    expectTypeOf<ProviderSettingsMap['azure']>().toEqualTypeOf<AzureOpenAIProviderSettings>()
    expectTypeOf<ProviderSettingsMap['deepseek']>().toEqualTypeOf<DeepSeekProviderSettings>()
  })

  it('take anything for the other ids', () => {
    expectTypeOf<ProviderSettingsMap['some-gateway']>().toBeAny()
    expectTypeOf<ProviderSettingsMap['openai-chat']>().toBeAny()
    expectTypeOf<ProviderSettingsMap[keyof ProviderSettingsMap]>().toBeAny()
  })
})
