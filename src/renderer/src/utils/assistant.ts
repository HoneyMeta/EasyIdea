import type { Assistant } from '@renderer/types'

/** True when the assistant calls tools through native function calling rather than prompt-embedded XML. */
export const isToolUseModeFunction = ({ settings }: Assistant) => settings?.toolUseMode === 'function'
