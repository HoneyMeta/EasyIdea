/**
 * Pending user approvals for MCP tool calls. The tool runner awaits
 * {@link requestToolConfirmation}; the approval buttons in the chat settle it
 * through {@link confirmToolAction} / {@link cancelToolAction}.
 */
import { loggerService } from '@logger'

const log = loggerService.withContext('Utils:UserConfirmation')

interface PendingApproval {
  settle: (approved: boolean) => void
  /** Detaches the abort listener, if one was attached. */
  detach?: () => void
}

const pending = new Map<string, PendingApproval>()

/**
 * Waits for the user's decision on `toolId`. Resolves `false` right away when
 * the signal is already aborted, and as soon as it aborts later.
 */
export const requestToolConfirmation = (callId: string, signal?: AbortSignal): Promise<boolean> =>
  new Promise<boolean>((resolve) => {
    if (signal?.aborted) {
      resolve(false)
      return
    }
    const approval: PendingApproval = { settle: resolve }
    pending.set(callId, approval)
    if (!signal) return

    const withdraw = () => {
      if (pending.get(callId)?.settle !== resolve) return
      pending.delete(callId)
      resolve(false)
    }
    signal.addEventListener('abort', withdraw)
    approval.detach = () => signal.removeEventListener('abort', withdraw)
  })

function settle(toolId: string, approved: boolean): void {
  const approval = pending.get(toolId)
  if (!approval) {
    log.warn(`No resolver found for tool: ${toolId}`)
    return
  }
  pending.delete(toolId)
  approval.settle(approved)
  approval.detach?.()
}

/** The user approved this call. */
export const confirmToolAction = (toolId: string) => settle(toolId, true)

/** The user rejected this call. */
export const cancelToolAction = (toolId: string) => settle(toolId, false)

/** Is this call still waiting for the user? */
export const isToolPending = (toolId: string): boolean => pending.has(toolId)
