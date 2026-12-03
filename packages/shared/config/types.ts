/** What the main process sends to renderer windows without being asked: file, MCP and webview events. */

/** Chokidar's events, and `refresh` when the whole watched folder was scanned again. */
export type FileChangeEventType = 'add' | 'addDir' | 'change' | 'unlink' | 'unlinkDir' | 'refresh'

/** Something changed in a folder that a window watches. */
export interface FileChangeEvent {
  eventType: FileChangeEventType
  /** The changed file or folder. */
  filePath: string
  /** The watched folder it is in. */
  watchPath: string
}

/** How far a running MCP tool call has got, from 0 to 1. */
export interface MCPProgressEvent {
  callId: string
  progress: number
}

/** Protocol log levels, plus the two output streams of a server process. */
type ServerLogLevel = 'debug' | 'info' | 'warn' | 'error' | 'stdout' | 'stderr'

/** A line of an MCP server's log. */
export interface MCPServerLogEntry {
  /** When it was written, in milliseconds since the epoch. */
  timestamp: number
  level: ServerLogLevel
  message: string
  data?: any
  source?: string
}

/** The modifier keys held during a key press. */
interface HeldModifiers {
  control: boolean
  meta: boolean
  shift: boolean
  alt: boolean
}

/** A key press in a webview that the app answers itself (the find-in-page shortcuts). */
export interface WebviewKeyEvent extends HeldModifiers {
  webviewId: number
  key: string
}
