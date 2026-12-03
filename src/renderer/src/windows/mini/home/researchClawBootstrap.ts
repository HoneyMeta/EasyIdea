/**
 * Whether the Research Claw window may create or load its first conversation now: the folder of the
 * current project is known, no conversation is open and none is being set up elsewhere, and there is
 * a model. Without a model (before sign-in, or when no usable model is configured) the engine refuses
 * the session ("Invalid OpenCode model ''"), so the window waits until the model is there; the window
 * shows the sign-in or model-setup card meanwhile.
 */
export function shouldBootstrapResearchClawTopic(state: {
  workingDirectoryResolved: boolean
  suppressed: boolean
  hasActiveTopic: boolean
  modelId: string
}): boolean {
  return state.workingDirectoryResolved && !state.suppressed && !state.hasActiveTopic && Boolean(state.modelId.trim())
}
