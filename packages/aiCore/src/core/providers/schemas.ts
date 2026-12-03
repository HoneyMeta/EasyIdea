/**
 * Provider ids, and the config of a provider registered at run time. The base ids are the providers that
 * ai-core creates by itself (baseProviders.ts); every other id needs a registered config (configs.ts).
 */

/** The ids of the providers ai-core creates by itself. */
export type BaseProviderId =
  | 'openai'
  | 'openai-chat'
  | 'openai-compatible'
  | 'anthropic'
  | 'google'
  | 'xai'
  | 'azure'
  | 'azure-responses'
  | 'deepseek'
  | 'openrouter'
  | 'easyidea'
  | 'easyidea-chat'

/** A base id, or the id of a registered provider. (`string & {}` keeps the base ids in autocompletion.) */
export type ProviderId = BaseProviderId | (string & {})

/**
 * A provider created on demand. It brings its create function either directly (`creator`) or as a module to
 * load first (`import`) and the name of the function in it (`creatorFunctionName`).
 */
export interface ProviderConfig {
  id: string
  name: string
  creator?: (settings: any) => any
  import?: () => Promise<any>
  creatorFunctionName?: string
  /** The provider can make images. */
  supportsImageGeneration: boolean
  /** More names under which the config is found. */
  aliases?: string[]
}
