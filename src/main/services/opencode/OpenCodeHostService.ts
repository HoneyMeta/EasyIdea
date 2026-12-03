/**
 * Runs the OpenCode V2 engine in an Electron utility process and exposes it through `openCodeFetch`.
 *
 * Callers keep building `http://opencode.inproc/...` URLs and get real `Response` objects back; the
 * request and the streamed response body travel over the utility process's message port. There is no
 * port, password or health polling, and the engine starts once per app run (lazily, on first use).
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { loggerService } from '@logger'
import { clampSubagentLimit, OPENCODE_SUBAGENT_LIMIT_DEFAULT } from '@shared/openCodeAgents'
import { app, type UtilityProcess, utilityProcess } from 'electron'

import { configManager } from '../ConfigManager'
import { buildOpenCodeChildEnv } from './childEnv'
import { buildOpenCodeEngineConfig } from './engineConfig'
import {
  type HostReadyMessage,
  type HostToMainMessage,
  isInProcessOpenCodeUrl,
  type MainToHostMessage,
  OPENCODE_INPROC_ORIGIN
} from './host/protocol'

const logger = loggerService.withContext('OpenCodeHost')

const READY_TIMEOUT_MS = 10 * 60_000
const SUBAGENT_LIMIT_CONFIG_KEY = 'opencodeSubagentLimit'
const SHUTDOWN_GRACE_MS = 3_000

export const OPENCODE_V2_ROOT = path.join(os.homedir(), '.easyidea', 'opencode-v2')
export const OPENCODE_V2_CONFIG_DIR = path.join(OPENCODE_V2_ROOT, 'config')
export const OPENCODE_V2_DATABASE = path.join(OPENCODE_V2_ROOT, 'opencode.db')

const ENGINE_LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const
type EngineLogLevel = (typeof ENGINE_LOG_LEVELS)[number]

/** Engine log level forwarded to the app log: warn in packaged builds, info in dev; EASYIDEA_OPENCODE_LOG_LEVEL overrides (support/diagnosis). */
function engineLogLevel(): EngineLogLevel {
  const requested = process.env.EASYIDEA_OPENCODE_LOG_LEVEL?.trim().toLowerCase()
  if (requested && (ENGINE_LOG_LEVELS as readonly string[]).includes(requested)) return requested as EngineLogLevel
  return app.isPackaged ? 'warn' : 'info'
}

type Pending = {
  resolve: (response: Response) => void
  reject: (error: Error) => void
  controller?: ReadableStreamDefaultController<Uint8Array>
  signal?: AbortSignal
  onAbort?: () => void
  headersReceived: boolean
}

function toHeaderPairs(headers: HeadersInit | undefined): Array<[string, string]> {
  if (!headers) return []
  return Array.from(new Headers(headers).entries())
}

async function toBodyBytes(body: BodyInit | null | undefined): Promise<Uint8Array | null> {
  if (body === undefined || body === null) return null
  if (typeof body === 'string') return new TextEncoder().encode(body)
  if (body instanceof Uint8Array) return body
  if (body instanceof ArrayBuffer) return new Uint8Array(body)
  return new Uint8Array(await new Response(body).arrayBuffer())
}

class OpenCodeHostService {
  private child?: UtilityProcess
  private ready?: Promise<HostReadyMessage>
  private readyInfo?: HostReadyMessage
  private pending = new Map<number, Pending>()
  private nextId = 1
  private quitting = false
  private quitHookInstalled = false

  /** Registered on first start (not at import time, so tests with a mocked electron can import this). */
  private installQuitHook() {
    if (this.quitHookInstalled) return
    this.quitHookInstalled = true
    app.on('before-quit', () => {
      this.quitting = true
      void this.shutdown()
    })
  }

  get origin(): string {
    return OPENCODE_INPROC_ORIGIN
  }

  getReadyInfo(): HostReadyMessage | undefined {
    return this.readyInfo
  }

  private hostEntryPath(): string {
    return path.join(__dirname, 'opencode-host.mjs')
  }

  private async buildEnv(): Promise<NodeJS.ProcessEnv> {
    // Same session environment as the old sidecar: bundled Python, git, ripgrep, uv/bun on PATH.
    const pythonEnv = await import('@main/services/PythonRuntimeService')
      .then(({ pythonRuntimeService }) => pythonRuntimeService.buildProcessEnv())
      .catch(() => ({}) as Record<string, string | undefined>)
    delete pythonEnv.PYTHONHOME
    void import('@main/utils/process').then(({ ensureGitAvailable }) => ensureGitAvailable()).catch(() => {})
    const memoryEnv = await import('@main/services/OpenCodeMemoryService')
      .then(({ openCodeMemoryService }) => openCodeMemoryService.getRuntimeEnv())
      .catch(() => ({}) as Record<string, string>)
    return buildOpenCodeChildEnv({
      ...Object.fromEntries(
        Object.entries(pythonEnv).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      ),
      ...memoryEnv,
      // node:sqlite still prints an ExperimentalWarning on every start under Node 24
      NODE_NO_WARNINGS: '1',
      OPENCODE_DISABLE_AUTOUPDATE: '1',
      OPENCODE_DISABLE_SHARE: '1'
    })
  }

  /** Starts the engine if needed and resolves once it accepts requests. */
  ensureStarted(): Promise<HostReadyMessage> {
    if (this.ready) return this.ready
    this.ready = this.start().catch((error) => {
      this.ready = undefined
      throw error
    })
    return this.ready
  }

  private async start(): Promise<HostReadyMessage> {
    this.installQuitHook()
    const entry = this.hostEntryPath()
    if (!fs.existsSync(entry)) {
      throw new Error(`OpenCode host bundle is missing: ${entry}`)
    }
    const env = await this.buildEnv()
    const started = Date.now()
    logger.info('Starting OpenCode engine', { entry })
    const child = utilityProcess.fork(entry, [], {
      serviceName: 'EasyIdea AI Engine',
      stdio: 'pipe',
      env: env as Record<string, string>
    })
    this.child = child

    child.stdout?.on('data', (data) => logger.debug('opencode-host stdout', { chunk: String(data).slice(0, 2000) }))
    child.stderr?.on('data', (data) => logger.warn('opencode-host stderr', { chunk: String(data).slice(0, 2000) }))

    const ready = new Promise<HostReadyMessage>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('OpenCode engine did not become ready in time')),
        READY_TIMEOUT_MS
      )
      child.on('message', (message: HostToMainMessage) => {
        if (message.type === 'ready') {
          clearTimeout(timer)
          resolve(message)
          return
        }
        if (message.type === 'fatal' && !this.readyInfo) {
          clearTimeout(timer)
          reject(new Error(`OpenCode engine failed to start: ${message.message}`))
        }
        this.onMessage(message)
      })
      child.once('exit', (code) => {
        clearTimeout(timer)
        reject(new Error(`OpenCode engine exited during startup (code ${code})`))
      })
    })

    child.on('exit', (code) => this.onExit(child, code))

    const init: MainToHostMessage = {
      type: 'init',
      databasePath: OPENCODE_V2_DATABASE,
      configDirectory: OPENCODE_V2_CONFIG_DIR,
      dataRoot: OPENCODE_V2_ROOT,
      config: await buildOpenCodeEngineConfig(),
      appVersion: app.getVersion(),
      settings: { subagentLimit: this.getSubagentLimit() },
      logLevel: engineLogLevel()
    }
    child.postMessage(init)

    const info = await ready
    this.readyInfo = info
    logger.info('OpenCode engine ready', {
      version: info.version,
      database: info.database.status,
      startupMs: info.startupMs,
      totalMs: Date.now() - started
    })
    return info
  }

  private onMessage(message: HostToMainMessage) {
    switch (message.type) {
      case 'log': {
        const attributes = message.attributes ?? {}
        if (message.level === 'error') logger.error(message.message, attributes)
        else if (message.level === 'warn') logger.warn(message.message, attributes)
        else if (message.level === 'info') logger.info(message.message, attributes)
        else logger.debug(message.message, attributes)
        return
      }
      case 'fatal':
        logger.error('OpenCode engine error', { message: message.message, stack: message.stack })
        return
      case 'response': {
        const pending = this.pending.get(message.id)
        if (!pending) return
        pending.headersReceived = true
        const noBody = message.status === 204 || message.status === 205 || message.status === 304
        const stream = noBody
          ? null
          : new ReadableStream<Uint8Array>({
              start: (controller) => {
                pending.controller = controller
              },
              cancel: () => this.abortRequest(message.id)
            })
        pending.resolve(
          new Response(stream, { status: message.status, statusText: message.statusText, headers: message.headers })
        )
        return
      }
      case 'chunk':
        this.pending.get(message.id)?.controller?.enqueue(message.data)
        return
      case 'end': {
        const pending = this.pending.get(message.id)
        if (!pending) return
        try {
          pending.controller?.close()
        } catch {
          // stream already cancelled by the reader
        }
        this.finish(message.id)
        return
      }
      case 'error': {
        const pending = this.pending.get(message.id)
        if (!pending) return
        const error = new Error(message.message)
        if (pending.headersReceived) pending.controller?.error(error)
        else pending.reject(error)
        this.finish(message.id)
        return
      }
      default:
        return
    }
  }

  private finish(id: number) {
    const pending = this.pending.get(id)
    if (pending?.signal && pending.onAbort) pending.signal.removeEventListener('abort', pending.onAbort)
    this.pending.delete(id)
  }

  private abortRequest(id: number) {
    if (!this.pending.has(id)) return
    this.child?.postMessage({ type: 'abort', id } satisfies MainToHostMessage)
  }

  private onExit(child: UtilityProcess, code: number) {
    if (this.child !== child) return
    this.child = undefined
    this.ready = undefined
    this.readyInfo = undefined
    if (!this.quitting) logger.warn('OpenCode engine exited', { code })
    const error = new Error(`OpenCode engine exited (code ${code})`)
    for (const [id, pending] of this.pending) {
      if (pending.headersReceived) {
        try {
          pending.controller?.error(error)
        } catch {
          // already closed
        }
      } else {
        pending.reject(error)
      }
      this.finish(id)
    }
  }

  /** fetch() for the in-process engine; other URLs go to the network as usual. */
  fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!isInProcessOpenCodeUrl(url)) {
      return globalThis.fetch(input as any, init)
    }
    const request = input instanceof Request ? input : undefined
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase()
    const headers = toHeaderPairs(init?.headers ?? request?.headers)
    const body = await toBodyBytes(init?.body ?? (request && method !== 'GET' ? await request.arrayBuffer() : null))
    const signal = init?.signal ?? request?.signal ?? undefined
    if (signal?.aborted) {
      throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError')
    }

    await this.ensureStarted()
    const child = this.child
    if (!child) throw new Error('OpenCode engine is not running')

    const id = this.nextId++
    return await new Promise<Response>((resolve, reject) => {
      const pending: Pending = { resolve, reject, headersReceived: false, signal: signal ?? undefined }
      if (signal) {
        pending.onAbort = () => {
          const reason = signal.reason ?? new DOMException('The operation was aborted.', 'AbortError')
          this.abortRequest(id)
          if (pending.headersReceived) {
            try {
              pending.controller?.error(reason)
            } catch {
              // already closed
            }
          } else {
            reject(reason)
          }
          this.finish(id)
        }
        signal.addEventListener('abort', pending.onAbort, { once: true })
      }
      this.pending.set(id, pending)
      child.postMessage({ type: 'request', id, url, method, headers, body } satisfies MainToHostMessage)
    })
  }

  async shutdown(): Promise<void> {
    const child = this.child
    if (!child) return
    child.postMessage({ type: 'shutdown' } satisfies MainToHostMessage)
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          child.kill()
        } catch {
          // already gone
        }
        resolve()
      }, SHUTDOWN_GRACE_MS)
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }

  private restartTimer?: ReturnType<typeof setInterval>

  getSubagentLimit(): number {
    return clampSubagentLimit(configManager.get<number>(SUBAGENT_LIMIT_CONFIG_KEY, OPENCODE_SUBAGENT_LIMIT_DEFAULT))
  }

  /** Saves the limit and applies it to a running engine at once (the next sub-agent call sees it). */
  async setSubagentLimit(value: unknown): Promise<number> {
    const limit = clampSubagentLimit(value)
    configManager.set(SUBAGENT_LIMIT_CONFIG_KEY, limit)
    if (this.readyInfo) {
      await this.fetch(`${OPENCODE_INPROC_ORIGIN}/easyidea/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subagentLimit: limit })
      }).catch((error) => logger.warn('Failed to apply the sub-agent limit', { error: String(error) }))
    }
    return limit
  }

  /**
   * Restarts the engine as soon as no request (including a running turn's event stream) is in flight,
   * e.g. after the user changed custom agents, which OpenCode only reads at startup.
   */
  restartWhenIdle(): void {
    if (!this.child || this.restartTimer) return
    const tryRestart = () => {
      if (this.pending.size > 0) return
      if (this.restartTimer) clearInterval(this.restartTimer)
      this.restartTimer = undefined
      void this.restart().catch((error) => logger.warn('OpenCode engine restart failed', { error: String(error) }))
    }
    this.restartTimer = setInterval(tryRestart, 5_000)
    tryRestart()
  }

  /** Restarts the engine, e.g. after the user changed global agent or skill settings. */
  async restart(): Promise<void> {
    await this.shutdown()
    this.child = undefined
    this.ready = undefined
    this.readyInfo = undefined
    await this.ensureStarted()
  }
}

export const openCodeHostService = new OpenCodeHostService()

/** Drop-in for `fetch` in code that talks to OpenCode. */
export const openCodeFetch: typeof globalThis.fetch = (input: any, init?: RequestInit) =>
  openCodeHostService.fetch(input, init)
