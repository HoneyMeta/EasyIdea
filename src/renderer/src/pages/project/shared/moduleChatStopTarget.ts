/**
 * What the Stop button of a module chat has to end.
 *
 * A turn's AbortController lives in the panel instance that sent it and in a module-wide map, keyed
 * by the conversation the turn went to: its session id, or the panel's surface key when the turn
 * started a fresh conversation. A panel that was mounted again while the turn kept running (the chat
 * pane closed and reopened, the project tab reopened, a sign-in) holds no controller of its own and
 * already shows the turn's real session id, so the surface key has to be tried as well. When no
 * controller is left at all, the request id kept in the run state still lets the main process end the
 * run; otherwise Stop would only reset the panel while the model keeps working (and costing) unseen.
 */
export type ModuleChatStopTarget =
  | { kind: 'controller'; controller: AbortController; keys: string[] }
  | { kind: 'request'; requestId: string }

export function findModuleChatStopTarget(input: {
  activeSessionId: string | null | undefined
  controllers: ReadonlyMap<string, AbortController>
  ownController: AbortController | null | undefined
  runRequestId?: string
  surfaceSessionKey: string
}): ModuleChatStopTarget | null {
  const lookupKeys = [input.activeSessionId, input.surfaceSessionKey].filter((key): key is string => Boolean(key))
  const controller = [input.ownController, ...lookupKeys.map((key) => input.controllers.get(key))].find(
    (candidate): candidate is AbortController => candidate != null && !candidate.signal.aborted
  )
  if (controller) {
    return {
      kind: 'controller',
      controller,
      keys: lookupKeys.filter((key) => input.controllers.get(key) === controller)
    }
  }

  const requestId = input.runRequestId?.trim()
  return requestId ? { kind: 'request', requestId } : null
}
