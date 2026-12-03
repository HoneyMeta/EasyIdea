export function isResearchClawTurnBusy(input: {
  hasActiveOpenCodeRun: boolean
  isLocalActionRunning: boolean
  loading: boolean
  streamingAskCount: number
}): boolean {
  return input.isLocalActionRunning || input.streamingAskCount > 0 || input.loading || input.hasActiveOpenCodeRun
}

export function isResearchClawTurnStoppable(input: {
  hasActiveOpenCodeRun: boolean
  hasPendingPermission: boolean
  hasPendingQuestion: boolean
  isLocalActionRunning: boolean
  loading: boolean
  streamingAskCount: number
}): boolean {
  return isResearchClawTurnBusy(input) || input.hasPendingPermission || input.hasPendingQuestion
}
