import { setLMStudioKeepAliveTime } from '@renderer/store/llm'

import { stateWithSetters } from './stateWithSetters'

/** LM Studio settings (how long a model stays loaded, in minutes) and the setter. */
export const useLMStudioSettings = stateWithSetters((state) => state.llm.settings.lmstudio, {
  setKeepAliveTime: setLMStudioKeepAliveTime
})
