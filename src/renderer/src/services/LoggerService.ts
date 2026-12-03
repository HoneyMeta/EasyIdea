/* eslint-disable no-restricted-syntax -- this is the one place that writes to the console */
/**
 * The renderer's logger (`@logger`). Each window names itself once with `initWindowSource`;
 * modules take a scoped logger with `loggerService.withContext('Module', context?)`.
 *
 * Every line goes to the devtools console. Warnings and errors, and any line whose last argument
 * is `{ logToMain: true }`, are also sent to the main process over App_LogToMain as
 * `(source, level, message, data)`; the main process writes them to the log file. Workers have no
 * IPC and only print.
 *
 * The console shows `info` and up; in development everything, optionally narrowed with the
 * environment variables CSLOGGER_RENDERER_LEVEL (lowest level shown) and
 * CSLOGGER_RENDERER_SHOW_MODULES (comma-separated module names).
 */
import type { LogContextData, LogLevel, LogSourceWithContext } from '@shared/config/logger'
import { LEVEL, LEVEL_MAP } from '@shared/config/logger'
import { IpcChannel } from '@shared/IpcChannel'

const inWorker = typeof window === 'undefined'
// read the environment directly: the constants modules import things a worker cannot load
const env: Record<string, string | undefined> = inWorker ? {} : (window.electron?.process?.env ?? {})
const development = !inWorker && env.NODE_ENV === 'development'

/** Lowest level printed to the console. */
const CONSOLE_FROM: LogLevel = development ? LEVEL.SILLY : LEVEL.INFO
/** Lowest level that also reaches the log file. */
const FILE_FROM: LogLevel = LEVEL.WARN

type PrintedLevel = Exclude<LogLevel, 'none'>

/** Console method, tag and tag colour of each level. */
const PRINT: Record<PrintedLevel, { method: 'error' | 'warn' | 'info' | 'debug'; tag: string; css: string }> = {
  error: { method: 'error', tag: '<error>', css: 'color: red; font-weight: bold' },
  warn: { method: 'warn', tag: '<warn>', css: 'color: #FFA500; font-weight: bold' },
  info: { method: 'info', tag: '<info>', css: 'color: #32CD32; font-weight: bold' },
  verbose: { method: 'debug', tag: '<verbose>', css: 'color: #808080' },
  debug: { method: 'debug', tag: '<debug>', css: 'color: #7B68EE' },
  silly: { method: 'debug', tag: '<silly>', css: 'color: #808080' }
}

/** Development-only narrowing of the console from the environment. */
const devFilter = ((): { lowest?: LogLevel; modules: string[] } => {
  if (!development) return { modules: [] }
  const announce = (text: string) => console.log(`%c[LoggerService] ${text}`, 'color: blue; font-weight: bold')

  const wanted = env.CSLOGGER_RENDERER_LEVEL as LogLevel | undefined
  const lowest = wanted && (Object.values(LEVEL) as string[]).includes(wanted) ? wanted : undefined
  if (lowest) announce(`env CSLOGGER_RENDERER_LEVEL loaded: ${lowest}`)

  const modules = (env.CSLOGGER_RENDERER_SHOW_MODULES ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)
  if (modules.length > 0) announce(`env CSLOGGER_RENDERER_SHOW_MODULES loaded: ${modules.join(' ')}`)
  return { lowest, modules }
})()

/** The window name, shared by every scoped logger of this window. */
const origin = { window: '' }

class RendererLogger {
  constructor(
    private readonly module: string,
    private readonly context: Record<string, any>
  ) {}

  /** Names the window (or worker) the lines come from. Only the first call counts. */
  initWindowSource(name: string): RendererLogger {
    if (origin.window) {
      console.warn(
        '[LoggerService] window source already initialized, current: %s, want to set: %s',
        origin.window,
        name
      )
    } else {
      origin.window = name
    }
    return this
  }

  /** A logger for `module`; `context` is added to the context this logger already has. */
  withContext(module: string, context?: Record<string, any>): RendererLogger {
    return new RendererLogger(module, { ...this.context, ...context })
  }

  error(message: string, ...data: LogContextData): void {
    this.write(LEVEL.ERROR, message, data)
  }

  warn(message: string, ...data: LogContextData): void {
    this.write(LEVEL.WARN, message, data)
  }

  info(message: string, ...data: LogContextData): void {
    this.write(LEVEL.INFO, message, data)
  }

  verbose(message: string, ...data: LogContextData): void {
    this.write(LEVEL.VERBOSE, message, data)
  }

  debug(message: string, ...data: LogContextData): void {
    this.write(LEVEL.DEBUG, message, data)
  }

  silly(message: string, ...data: LogContextData): void {
    this.write(LEVEL.SILLY, message, data)
  }

  private write(level: PrintedLevel, message: string, data: unknown[]): void {
    let windowName = origin.window
    if (!windowName) {
      console.error('[LoggerService] window source not initialized, please initialize window source first')
      windowName = 'UNKNOWN'
    }

    const rank = LEVEL_MAP[level]
    if (devFilter.lowest && rank < LEVEL_MAP[devFilter.lowest]) return
    if (this.module && devFilter.modules.length > 0 && !devFilter.modules.includes(this.module)) return
    if (rank < LEVEL_MAP[CONSOLE_FROM]) return

    const { method, tag, css } = PRINT[level]
    console[method](`%c${tag}`, css, this.module ? `[${this.module}] ${message}` : message, ...data)

    const forced = (data.at(-1) as { logToMain?: unknown } | null | undefined)?.logToMain === true
    if ((rank < LEVEL_MAP[FILE_FROM] && !forced) || inWorker) return

    const source: LogSourceWithContext = { process: 'renderer', window: windowName, module: this.module }
    if (Object.keys(this.context).length > 0) source.context = this.context
    sendToMain(source, level, message, forced ? data.slice(0, -1) : data)
  }
}

/** Hands a line to the main process. Logging never throws, even when the data cannot be sent. */
function sendToMain(source: LogSourceWithContext, level: LogLevel, message: string, data: unknown[]) {
  try {
    void Promise.resolve(
      window.electron.ipcRenderer.invoke(IpcChannel.App_LogToMain, source, level, message, data)
    ).catch(() => undefined)
  } catch (error) {
    console.warn('[LoggerService] could not send a log line to the main process', error)
  }
}

export const loggerService = new RendererLogger('', {})
