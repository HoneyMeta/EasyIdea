/**
 * The HTTP listener of the local API server (default 127.0.0.1:23333).
 *
 * Project chat and ResearchClaw start it on demand; users who switched it on in older versions get it
 * at launch. Once it listens, the main window is told through `ApiServer_Ready`.
 */
import { createServer, type Server as HttpServer } from 'node:http'

import { loggerService } from '@logger'
import { IpcChannel } from '@shared/IpcChannel'
import type { Express } from 'express'

import { windowService } from '../services/WindowService'
import { createApiApp } from './app'
import { config } from './config'

const log = loggerService.withContext('ApiServer')

/**
 * Socket limits. A request must arrive within five minutes; the response itself has no deadline, because
 * a ResearchClaw bridge reply or an MCP tool call can legitimately take much longer.
 */
const LIMITS = {
  requestMs: 5 * 60_000,
  headersMs: 5 * 60_000 + 5_000,
  keepAliveMs: 60_000
}

function applyLimits(http: HttpServer): void {
  http.requestTimeout = LIMITS.requestMs
  http.headersTimeout = Math.max(LIMITS.headersMs, http.requestTimeout + 1_000)
  http.keepAliveTimeout = LIMITS.keepAliveMs
  http.setTimeout(0)
}

function announceReady(): void {
  const main = windowService.getMainWindow()
  if (main && !main.isDestroyed()) main.webContents.send(IpcChannel.ApiServer_Ready)
}

/** Resolves once `http` accepts connections; a listen failure (port taken, ...) rejects. */
function listenOn(http: HttpServer, host: string, port: number, onError: (error: Error) => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    http.on('error', (error) => {
      onError(error)
      reject(error)
    })
    http.listen(port, host, () => resolve())
  })
}

/** Resolves once `http` stopped accepting connections and the open ones have finished. */
function closeGracefully(http: HttpServer): Promise<void> {
  return new Promise<void>((resolve) => http.close(() => resolve()))
}

export class LocalApiServer {
  private http: HttpServer | null = null
  private handler: Express | null = null

  /** Listens on the configured address; does nothing while already listening. */
  async open(): Promise<void> {
    if (this.http?.listening) {
      log.warn('API server is already listening')
      return
    }
    if (this.http) log.warn('Discarding an API server instance that never started listening')

    const { host, port } = await config.refresh()
    this.handler ??= createApiApp()
    const http = createServer(this.handler)
    applyLimits(http)
    this.http = http

    await listenOn(http, host, port, () => {
      if (this.http === http) this.http = null
    })
    log.info('API server listening', { host, port })
    announceReady()
  }

  async shutdown(): Promise<void> {
    const http = this.http
    if (!http) return
    await closeGracefully(http)
    if (this.http === http) this.http = null
    log.info('API server stopped')
  }

  /** Shut down and listen again with freshly read settings. */
  async reopen(): Promise<void> {
    await this.shutdown()
    await this.open()
  }

  isListening(): boolean {
    return Boolean(this.http?.listening)
  }
}

export const apiServer = new LocalApiServer()
