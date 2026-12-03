import type { MCPServerLogEntry } from '@shared/config/types'

export type { MCPServerLogEntry }

/**
 * Keeps the most recent log lines of every MCP server in memory, so the settings page can show what a
 * server printed before the page was opened. Each server key holds at most `capacity` lines; older ones
 * fall off the front.
 */
export class ServerLogBuffer {
  private readonly lines = new Map<string, MCPServerLogEntry[]>()

  constructor(private readonly capacity = 200) {}

  append(serverKey: string, entry: MCPServerLogEntry): void {
    let list = this.lines.get(serverKey)
    if (!list) {
      list = []
      this.lines.set(serverKey, list)
    }
    list.push(entry)
    const overflow = list.length - this.capacity
    if (overflow > 0) list.splice(0, overflow)
  }

  /** A copy of the lines kept for `key`, oldest first. */
  get(key: string): MCPServerLogEntry[] {
    return this.lines.get(key)?.slice() ?? []
  }

  remove(serverKey: string): void {
    this.lines.delete(serverKey)
  }
}
