import { containing, onBaseId } from './matching'

/** Qwen-MT, Alibaba's translation-only models. */
export const isQwenMTModel = onBaseId(containing('qwen-mt'))
