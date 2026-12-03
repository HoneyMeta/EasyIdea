/**
 * Log levels, and how a renderer window describes itself on the lines it sends to the main process logger.
 */

/** From least to most severe. Each level ranks two above the previous one, starting at 0. */
const BY_SEVERITY = ['silly', 'verbose', 'debug', 'info', 'warn', 'error'] as const

/** A level, or `none`, which ranks below all of them and turns output off. */
export type LogLevel = (typeof BY_SEVERITY)[number] | 'none'

/** The levels by constant name: `LEVEL.WARN` is `'warn'`. */
export const LEVEL: { [Name in Uppercase<LogLevel>]: Lowercase<Name> } = {
  ERROR: 'error',
  WARN: 'warn',
  INFO: 'info',
  DEBUG: 'debug',
  VERBOSE: 'verbose',
  SILLY: 'silly',
  NONE: 'none'
}

/** The rank of each level. A line is written when its rank is at least the rank of the configured level. */
export const LEVEL_MAP = Object.fromEntries([
  ['none', -1],
  ...BY_SEVERITY.map((level, position) => [level, 2 * position])
]) as Record<LogLevel, number>

/** The Electron process a line was written in. */
type ProcessKind = 'main' | 'renderer'

/** Where a log line comes from. Renderer windows add their name; any module may add structured fields. */
export interface LogSourceWithContext {
  process: ProcessKind
  window?: string
  module?: string
  context?: { [field: string]: any }
}

type Loggable = object | null | undefined

/** What may follow the message: nothing, an error or object, then any number of further objects. */
export type LogContextData = [] | [Error | Loggable] | [Error | Loggable, ...Loggable[]]
