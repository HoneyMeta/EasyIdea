/**
 * Renderer-only types of the AI layer. They stay out of @renderer/types because those types are shared
 * with the main process, and ai-core may only be loaded in the browser environment.
 */
import type { ProviderSettingsMap } from '@easyidea/ai-core/provider'

/** Settings of any AI SDK provider ai-core can create. */
type AnySdkSettings = ProviderSettingsMap[keyof ProviderSettingsMap]

/** An AI SDK provider id with the settings it is created with. */
export interface AiSdkConfig {
  providerId: string
  options: AnySdkSettings
}
