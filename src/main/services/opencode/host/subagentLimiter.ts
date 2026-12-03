/**
 * Caps how many sub-agents run at the same time in one conversation (the whole tree under the
 * user's session, all depths). Checked in the `subagent` tool's execute.before hook: over the limit,
 * the call fails with a message the model reads, so it waits for running sub-agents instead.
 *
 * Calls admitted but whose child session isn't visible yet are "reserved" until the tool call ends,
 * so a burst of parallel calls in one model step can't slip past the limit.
 */
export type SubagentTreeView = {
  /** The top-level (user) session of the tree `sessionID` belongs to. */
  rootOf(sessionID: string): string
  /** Sub-agents currently running in that tree (excluding the root). */
  runningInTree(sessionID: string): number
}

const RESERVATION_TTL_MS = 60_000

export class SubagentLimiter {
  private reservations = new Map<string, { root: string; at: number }>()
  private view?: SubagentTreeView

  constructor(private limit: number) {}

  attach(view: SubagentTreeView) {
    this.view = view
  }

  setLimit(limit: number) {
    this.limit = limit
  }

  getLimit(): number {
    return this.limit
  }

  /** Returns an error message when a new sub-agent may not start now, otherwise reserves a slot. */
  admit(sessionID: string, callID: string): string | undefined {
    const view = this.view
    if (!view) return undefined
    const now = Date.now()
    for (const [id, item] of this.reservations) {
      if (now - item.at > RESERVATION_TTL_MS) this.reservations.delete(id)
    }
    const root = view.rootOf(sessionID)
    const reserved = Array.from(this.reservations.values()).filter((item) => item.root === root).length
    const running = view.runningInTree(sessionID) + reserved
    if (running >= this.limit) {
      return [
        `Sub-agent limit reached: ${running} of ${this.limit} sub-agents are already running in this conversation (the user's setting).`,
        'Do not start more now. Wait for the running sub-agents to report back (they arrive as <background-result> messages), do the work yourself, or continue an existing sub-agent with its sessionID.'
      ].join(' ')
    }
    this.reservations.set(callID, { root, at: now })
    return undefined
  }

  /** The tool call ended (child created or failed): its slot is now counted from the session itself. */
  release(callID: string) {
    this.reservations.delete(callID)
  }
}
