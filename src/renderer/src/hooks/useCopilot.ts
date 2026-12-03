import { setDefaultHeaders, updateCopilotState } from '@renderer/store/copilot'

import { stateWithSetters } from './stateWithSetters'

/** The signed-in GitHub Copilot account and request headers, with their setters. */
export const useCopilot = stateWithSetters((state) => state.copilot, {
  updateDefaultHeaders: setDefaultHeaders,
  updateState: updateCopilotState
})
