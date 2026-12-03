import { setGPUStackKeepAliveTime } from '@renderer/store/llm'

import { stateWithSetters } from './stateWithSetters'

/** GPUStack settings (how long a model stays loaded, in minutes) and the setter. */
export const useGPUStackSettings = stateWithSetters((state) => state.llm.settings.gpustack, {
  setKeepAliveTime: setGPUStackKeepAliveTime
})
