import { AISDKError } from 'ai'

const ERROR_NAME = 'AI_ProviderSpecificError'
// AI SDK errors are recognised across bundles by a global symbol marker, not by instanceof.
const MARKER = `vercel.ai.error.${ERROR_NAME}`
const MARKER_SYMBOL = Symbol.for(MARKER)

/** An AI SDK error raised for a provider-specific failure; `provider` names the provider. */
export class ProviderSpecificError extends AISDKError {
  // @ts-ignore the computed symbol key exists only for AISDKError.hasMarker
  private readonly [MARKER_SYMBOL] = true

  readonly provider: string

  constructor(init: { message: string; provider: string; cause?: unknown }) {
    super({ name: ERROR_NAME, message: init.message, cause: init.cause })
    this.provider = init.provider
  }

  static isInstance(candidate: unknown): candidate is ProviderSpecificError {
    return AISDKError.hasMarker(candidate, MARKER)
  }
}
