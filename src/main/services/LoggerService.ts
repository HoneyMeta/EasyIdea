/* eslint-disable no-restricted-syntax */
import type { LogContextData, LogLevel, LogSourceWithContext } from '@shared/config/logger'
import { LEVEL, LEVEL_MAP } from '@shared/config/logger'
import { IpcChannel } from '@shared/IpcChannel'
import { app, ipcMain } from 'electron'
import os from 'os'
import path from 'path'
import winston from 'winston'
import DailyRotateFile from 'winston-daily-rotate-file'
import { isMainThread } from 'worker_threads'

import { isDev } from '../constant'

// Usage guide: docs/technical/how-to-use-logger-en.md (中文: how-to-use-logger-zh.md)
//
// Files (in {userData}/logs, JSON lines, rotated daily or at 10 MB):
//   app.<date>.log        everything at the active level, kept 30 days
//   app-error.<date>.log  warnings and errors only, kept 60 days
// In development every entry is also printed to the console, optionally filtered by
// CSLOGGER_MAIN_LEVEL (minimum level) and CSLOGGER_MAIN_SHOW_MODULES (comma-separated module names).

const BASE_LEVEL = isDev ? LEVEL.SILLY : LEVEL.INFO
const { combine, timestamp, errors, json } = winston.format

// Attached to warnings and errors so a pasted log line says which machine and version it came from.
const MACHINE = {
  sys: {
    os: `${os.platform()}-${os.arch()} / ${os.version()}`,
    hw: `${os.cpus()[0]?.model || 'Unknown CPU'} / ${(os.totalmem() / 1024 ** 3).toFixed(2)}GB`
  },
  appver: `${app?.getVersion?.() || 'unknown'}`
}

const ansi = (code: number) => (text: string) => `\x1b[${code}m${text}\x1b[0m`
const paint = {
  red: ansi(31),
  green: ansi(32),
  yellow: ansi(33),
  blue: ansi(34),
  cyan: ansi(36),
  bold: ansi(1),
  underline: ansi(4)
}

type ConsoleMethod = 'error' | 'warn' | 'info' | 'debug' | 'log'
const CONSOLE_STYLE: Partial<Record<LogLevel, { badge: string; method: ConsoleMethod }>> = {
  [LEVEL.ERROR]: { badge: paint.bold(paint.red('<ERROR>')), method: 'error' },
  [LEVEL.WARN]: { badge: paint.bold(paint.yellow('<WARN>')), method: 'warn' },
  [LEVEL.INFO]: { badge: paint.bold(paint.green('<INFO>')), method: 'info' },
  [LEVEL.DEBUG]: { badge: paint.bold(paint.blue('<DEBUG>')), method: 'debug' },
  [LEVEL.VERBOSE]: { badge: paint.bold('<VERBOSE>'), method: 'log' },
  [LEVEL.SILLY]: { badge: paint.bold('<SILLY>'), method: 'log' }
}

// When the dev runner that owns our stdout goes away, writes fail with EPIPE. Remember that and stop
// writing to the console rather than letting the error surface as an uncaught exception.
let consoleGone = false
for (const stream of [process.stdout, process.stderr]) {
  stream?.on?.('error', (error: NodeJS.ErrnoException) => {
    if (error?.code !== 'EPIPE') throw error
    consoleGone = true
  })
}

type Scope = { module: string; context: Record<string, any> }

const ROTATION = { datePattern: 'YYYY-MM-DD', maxSize: '10m' }

/** Owns the winston logger and the dev console; shared by every scoped logger. */
class LogSink {
  readonly logsDir = path.join(app.getPath('userData'), 'logs')
  private readonly winston: winston.Logger
  private minimumConsoleLevel: LogLevel = LEVEL.NONE
  private visibleModules: string[] = []

  constructor() {
    if (isDev) this.readDevFilters()

    const rotating = (name: string, keep: string, level?: string) =>
      new DailyRotateFile({
        ...(level ? { level } : {}),
        filename: path.join(this.logsDir, `${name}.%DATE%.log`),
        ...ROTATION,
        maxFiles: keep
      })

    this.winston = winston.createLogger({
      level: BASE_LEVEL,
      format: combine(timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }), errors({ stack: true }), json()),
      exitOnError: false,
      transports: [rotating('app', '30d'), rotating('app-error', '60d', 'warn')]
    })
    this.winston.on('error', (error) => console.error('LoggerService fatal error:', error))
  }

  private readDevFilters(): void {
    const level = process.env.CSLOGGER_MAIN_LEVEL as LogLevel | undefined
    if (level && Object.values(LEVEL).includes(level)) {
      this.minimumConsoleLevel = level
      console.log(paint.blue(`[LoggerService] env CSLOGGER_MAIN_LEVEL loaded: ${level}`))
    }
    const modules = (process.env.CSLOGGER_MAIN_SHOW_MODULES ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean)
    if (modules.length > 0) {
      this.visibleModules = modules
      console.log(paint.blue(`[LoggerService] env CSLOGGER_MAIN_SHOW_MODULES loaded: ${modules.join(' ')}`))
    }
  }

  /** Dev-only filters; they hide an entry from the file as well as from the console. */
  private filteredOut(level: LogLevel, module: string): boolean {
    if (this.minimumConsoleLevel !== LEVEL.NONE && LEVEL_MAP[level] < LEVEL_MAP[this.minimumConsoleLevel]) return true
    return Boolean(module) && this.visibleModules.length > 0 && !this.visibleModules.includes(module)
  }

  private printToConsole(source: LogSourceWithContext, scope: Scope, level: LogLevel, message: string, data: any[]) {
    const style = CONSOLE_STYLE[level]
    if (!style || consoleGone) return

    const clock = new Date().toLocaleString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      fractionalSecondDigits: 3,
      hour12: false
    })
    const fromRenderer = source.process !== 'main'
    const origin = fromRenderer
      ? ` [${paint.underline(source.window || '')}::${paint.underline(source.module || '')}] `
      : scope.module
        ? ` [${paint.underline(scope.module)}] `
        : ' '

    try {
      console[style.method](`${paint.cyan(clock)} ${style.badge}${origin}${message}`, ...data)
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'EPIPE') throw error
      consoleGone = true
    }
  }

  write(source: LogSourceWithContext, scope: Scope, level: LogLevel, message: string, data: any[]): void {
    if (isDev) {
      if (this.filteredOut(level, scope.module)) return
      this.printToConsole(source, scope, level, message, data)
    }

    // Renderer entries carry their own module and context; main entries take the scope's.
    const fromMain = source.process === 'main'
    if (fromMain) {
      source.module = scope.module
      if (Object.keys(scope.context).length > 0) source.context = scope.context
    }
    const extras: any[] = [source]
    if (level === LEVEL.ERROR || level === LEVEL.WARN) extras.push(MACHINE)
    this.winston.log(level, message, ...data, ...extras)
  }

  close(): void {
    this.winston.end()
  }
}

/** A logger bound to a module name (and optional context). Get one with `loggerService.withContext('Module')`. */
class ScopedLogger {
  private constructor(
    private readonly sink: LogSink,
    private readonly scope: Scope
  ) {}

  /** The root logger; also receives the renderer's log entries over IPC. */
  static createRoot(): ScopedLogger {
    if (isMainThread === false) {
      throw new Error('[LoggerService] only the main thread can create the logger; worker threads are not supported.')
    }
    const sink = new LogSink()
    ipcMain.handle(
      IpcChannel.App_LogToMain,
      (_event, source: LogSourceWithContext, level: LogLevel, message: string, data: any[]) =>
        sink.write(source, { module: '', context: {} }, level, message, data)
    )
    return new ScopedLogger(sink, { module: '', context: {} })
  }

  withContext(module: string, context?: Record<string, any>): ScopedLogger {
    return new ScopedLogger(this.sink, { module, context: { ...this.scope.context, ...context } })
  }

  error(message: string, ...data: LogContextData): void {
    this.sink.write({ process: 'main' }, this.scope, LEVEL.ERROR, message, data)
  }

  warn(message: string, ...data: LogContextData): void {
    this.sink.write({ process: 'main' }, this.scope, LEVEL.WARN, message, data)
  }

  info(message: string, ...data: LogContextData): void {
    this.sink.write({ process: 'main' }, this.scope, LEVEL.INFO, message, data)
  }

  verbose(message: string, ...data: LogContextData): void {
    this.sink.write({ process: 'main' }, this.scope, LEVEL.VERBOSE, message, data)
  }

  debug(message: string, ...data: LogContextData): void {
    this.sink.write({ process: 'main' }, this.scope, LEVEL.DEBUG, message, data)
  }

  silly(message: string, ...data: LogContextData): void {
    this.sink.write({ process: 'main' }, this.scope, LEVEL.SILLY, message, data)
  }

  /** Flushes and closes the log files; call once while quitting. */
  finish(): void {
    this.sink.close()
  }

  getLogsDir(): string {
    return this.sink.logsDir
  }
}

export const loggerService = ScopedLogger.createRoot()
