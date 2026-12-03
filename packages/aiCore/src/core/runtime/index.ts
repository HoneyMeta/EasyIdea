import type { ProviderId } from '../providers'
import { RuntimeExecutor } from './executor'

export type { GenerateImageParams, GenerateTextParams, StreamTextParams } from './executor'

/** An executor that makes the AI SDK calls for one provider. */
export const createExecutor = <T extends ProviderId>(providerId: T, settings: Record<string, any>) =>
  new RuntimeExecutor(providerId, settings)
