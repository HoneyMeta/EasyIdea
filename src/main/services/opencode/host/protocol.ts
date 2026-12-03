/**
 * Messages exchanged between the main process (OpenCodeHostService) and the OpenCode utility
 * process (host/entry.ts). Requests are fetch-shaped so callers keep using Request/Response; response
 * bodies stream as chunks, which is what keeps `GET /event` (SSE) working across the process boundary.
 *
 * Only structured-cloneable values: strings, numbers, plain objects, arrays and Uint8Array.
 */

/** Origin of URLs that are served by the in-process OpenCode host instead of the network. */
export const OPENCODE_INPROC_ORIGIN = 'http://opencode.inproc'

export type HostInitMessage = {
  type: 'init'
  /** OpenCode V2 SQLite database (prepared by host/migration.ts before OpenCode opens it). */
  databasePath: string
  /** OpenCode global config directory (agents/, skills/, opencode.jsonc live here). */
  configDirectory: string
  /** Root for OpenCode's own data/cache/state (XDG_* are pointed below it). */
  dataRoot: string
  /** Static OpenCode V2 config merged into every location (JSON object). */
  config: Record<string, unknown>
  appVersion?: string
  logLevel?: 'debug' | 'info' | 'warn' | 'error'
  /** Git Bash for the shell tool on Windows, when EasyIdea knows one. */
  gitBashPath?: string
  /** User settings the engine enforces (also updated live with PUT /easyidea/settings). */
  settings?: HostSettings
}

export type HostSettings = {
  /** Max sub-agents running at the same time in one conversation, all depths together. */
  subagentLimit?: number
}

export type HostRequestMessage = {
  type: 'request'
  id: number
  url: string
  method: string
  headers: Array<[string, string]>
  body?: Uint8Array | null
}

export type HostAbortMessage = { type: 'abort'; id: number }

export type HostShutdownMessage = { type: 'shutdown' }

export type MainToHostMessage = HostInitMessage | HostRequestMessage | HostAbortMessage | HostShutdownMessage

export type HostReadyMessage = {
  type: 'ready'
  version: string
  database: { status: 'existing' | 'copied' | 'fresh'; source?: string; target: string }
  startupMs: number
}

export type HostResponseMessage = {
  type: 'response'
  id: number
  status: number
  statusText?: string
  headers: Array<[string, string]>
}

export type HostChunkMessage = { type: 'chunk'; id: number; data: Uint8Array }

export type HostEndMessage = { type: 'end'; id: number }

export type HostErrorMessage = { type: 'error'; id: number; message: string }

export type HostLogMessage = {
  type: 'log'
  level: 'debug' | 'info' | 'warn' | 'error'
  message: string
  attributes?: Record<string, unknown>
}

export type HostFatalMessage = { type: 'fatal'; message: string; stack?: string }

export type HostToMainMessage =
  | HostReadyMessage
  | HostResponseMessage
  | HostChunkMessage
  | HostEndMessage
  | HostErrorMessage
  | HostLogMessage
  | HostFatalMessage

export function isInProcessOpenCodeUrl(url: string): boolean {
  return typeof url === 'string' && url.startsWith(OPENCODE_INPROC_ORIGIN)
}
