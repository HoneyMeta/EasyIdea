/** The settings each provider is created with, and the helper that assembles them from a connection. */
import type { createAnthropic } from '@ai-sdk/anthropic'
import type { AzureOpenAIProviderSettings, createAzure } from '@ai-sdk/azure'
import type { createDeepSeek } from '@ai-sdk/deepseek'
import type { createGoogleGenerativeAI } from '@ai-sdk/google'
import type { createOpenAI } from '@ai-sdk/openai'
import type { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type { createXai } from '@ai-sdk/xai'

import type { ProviderId } from './schemas'

/** What a provider's create function accepts as its settings. */
type SettingsOf<Create extends (settings: never) => unknown> = NonNullable<Parameters<Create>[0]>

/** Ids whose settings are typed: they are the settings of the AI SDK package the id is created with. */
interface TypedSettings {
  openai: SettingsOf<typeof createOpenAI>
  'openai-responses': SettingsOf<typeof createOpenAI>
  'openai-compatible': SettingsOf<typeof createOpenAICompatible>
  anthropic: SettingsOf<typeof createAnthropic>
  google: SettingsOf<typeof createGoogleGenerativeAI>
  xai: SettingsOf<typeof createXai>
  azure: SettingsOf<typeof createAzure>
  deepseek: SettingsOf<typeof createDeepSeek>
}

/** The settings type of each provider id; other ids take settings of any shape. */
export type ProviderSettingsMap = TypedSettings & Record<string, any>

/** The connection of a provider as the app stores it; for Azure also its API version and resource name. */
type Connection<Id extends ProviderId> = { apiKey?: string; baseURL?: string } & Partial<ProviderSettingsMap[Id]>

/** Extra settings for the call; `headers` is copied, everything else is taken as it is. */
type ExtraSettings = { headers?: Record<string, string>; [setting: string]: any }

/** Builds the settings object that createProvider() is called with. */
export const ProviderConfigFactory = {
  /**
   * The connection's key and base URL (when set), a copy of the extra headers, for Azure its API version and
   * resource name (when set), and then the other extra settings, which override anything before them.
   */
  fromProvider<Id extends ProviderId>(providerId: Id, connection: Connection<Id>, extra?: ExtraSettings) {
    const { headers, ...overrides } = extra ?? {}
    const azure = providerId === 'azure' ? (connection as Partial<AzureOpenAIProviderSettings>) : {}
    const picked: Array<[string, unknown]> = [
      ['apiKey', connection.apiKey],
      ['baseURL', connection.baseURL],
      ['headers', headers && { ...headers }],
      ['apiVersion', azure.apiVersion],
      ['resourceName', azure.resourceName]
    ]
    const settings = Object.fromEntries(picked.filter(([, value]) => value))
    return Object.assign(settings, overrides) as ProviderSettingsMap[Id]
  },

  /** Settings for a generic OpenAI-compatible endpoint. */
  createOpenAICompatible(baseURL: string, apiKey: string) {
    // the AI SDK also wants a provider name here; the caller's provider config supplies it
    return { baseURL, apiKey } as ProviderSettingsMap['openai-compatible']
  }
}
