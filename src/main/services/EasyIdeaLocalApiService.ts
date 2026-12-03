import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'

import { buildPwshCommandArgs, resolveWindowsPwshExecutable } from '@main/utils/pwsh'
import { app } from 'electron'

import { loggerService } from './LoggerService'

const logger = loggerService.withContext('EasyIdeaLocalApiService')

const LOCAL_API_HOST = process.env.EASYIDEA_LOCAL_API_HOST || '127.0.0.1'
const LOCAL_API_HOST_PORT = Number(process.env.EASYIDEA_LOCAL_API_HOST_PORT || '4000')
const LOCAL_API_BASE_URL = process.env.EASYIDEA_LOCAL_API_BASE_URL || `http://${LOCAL_API_HOST}:${LOCAL_API_HOST_PORT}`
const LOCAL_API_HEALTH_URL = process.env.EASYIDEA_LOCAL_API_HEALTH_URL || `${LOCAL_API_BASE_URL}/health`
const LOCAL_API_START_TIMEOUT_MS = 30000
const LOCAL_API_POLL_INTERVAL_MS = 1000

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function requestHealth(url: string): Promise<boolean> {
  const target = new URL(url)
  const client = target.protocol === 'https:' ? https : http

  return new Promise((resolve) => {
    const req = client.request(
      target,
      {
        method: 'GET',
        timeout: 3000
      },
      (res) => {
        res.resume()
        resolve((res.statusCode || 500) >= 200 && (res.statusCode || 500) < 300)
      }
    )

    req.on('timeout', () => {
      req.destroy()
      resolve(false)
    })

    req.on('error', () => resolve(false))
    req.end()
  })
}

class EasyIdeaLocalApiService {
  private child: ChildProcessWithoutNullStreams | null = null
  private startPromise: Promise<void> | null = null

  async ensureStarted(): Promise<void> {
    if (await requestHealth(LOCAL_API_HEALTH_URL)) {
      return
    }

    if (process.env.EASYIDEA_DEV_LOCAL_API_MANAGED === '1') {
      const deadline = Date.now() + LOCAL_API_START_TIMEOUT_MS
      while (Date.now() < deadline) {
        if (await requestHealth(LOCAL_API_HEALTH_URL)) {
          logger.info('Local API is healthy (managed by dev launcher)')
          return
        }

        await wait(LOCAL_API_POLL_INTERVAL_MS)
      }

      logger.warn(`Local API is managed externally but failed health check within ${LOCAL_API_START_TIMEOUT_MS}ms`)
      return
    }

    if (!this.startPromise) {
      this.startPromise = this.startAndWait().finally(() => {
        this.startPromise = null
      })
    }

    await this.startPromise
  }

  async stop(): Promise<void> {
    const child = this.child
    if (!child?.pid) {
      return
    }

    this.child = null

    if (process.platform === 'win32') {
      await new Promise<void>((resolve) => {
        const killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
          windowsHide: true,
          stdio: 'ignore'
        })

        killer.once('exit', () => resolve())
        killer.once('error', () => resolve())
      })
      return
    }

    child.kill('SIGTERM')
  }

  private async startAndWait(): Promise<void> {
    if (process.platform !== 'win32') {
      logger.info('Skipping local API auto-start because run-local-api.ps1 is Windows-only')
      return
    }

    const scriptPath = this.resolveScriptPath()
    if (!scriptPath) {
      logger.warn('Local API start script not found, skipping auto-start')
      return
    }

    if (!this.child || this.child.killed) {
      const escapedScriptPath = scriptPath.replace(/'/g, "''")
      const child = spawn(resolveWindowsPwshExecutable(), buildPwshCommandArgs(`& '${escapedScriptPath}'`), {
        cwd: path.dirname(scriptPath),
        env: {
          ...process.env,
          PYTHONUTF8: '1'
        },
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      })

      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')

      child.stdout.on('data', (chunk) => {
        logger.info(`[local-api] ${chunk.trim()}`)
      })

      child.stderr.on('data', (chunk) => {
        logger.warn(`[local-api] ${chunk.trim()}`)
      })

      child.once('error', (error) => {
        logger.error('Failed to spawn local API process', error)
        if (this.child?.pid === child.pid || !child.pid) {
          this.child = null
        }
      })

      child.once('exit', (code, signal) => {
        logger.warn(`Local API process exited (code=${code ?? 'null'}, signal=${signal ?? 'null'})`)
        if (this.child?.pid === child.pid) {
          this.child = null
        }
      })

      this.child = child
      logger.info(`Starting local API from ${scriptPath}`)
    }

    const deadline = Date.now() + LOCAL_API_START_TIMEOUT_MS
    while (Date.now() < deadline) {
      if (await requestHealth(LOCAL_API_HEALTH_URL)) {
        logger.info('Local API is healthy')
        return
      }

      await wait(LOCAL_API_POLL_INTERVAL_MS)
    }

    logger.error(`Local API failed health check within ${LOCAL_API_START_TIMEOUT_MS}ms`)
  }

  private resolveScriptPath(): string | null {
    const candidates = [
      path.join(app.getAppPath(), 'server', 'run-local-api.ps1'),
      path.join(process.cwd(), 'server', 'run-local-api.ps1')
    ]

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate
      }
    }

    return null
  }
}

export const easyIdeaLocalApiService = new EasyIdeaLocalApiService()
