/**
 * Local OpenClaw gateway, as used by ResearchClaw's DingTalk "OpenClaw AI employee" mode.
 *
 * EasyIdea does not install OpenClaw. When the user has it on PATH, ResearchClaw points the
 * gateway's default model at EasyIdea's local API server (the "bridge" provider written into
 * ~/.openclaw/openclaw.json), starts or adopts the gateway, and later puts the user's own model
 * settings back from a backup kept in EasyIdea's config store.
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import { Socket } from 'node:net'
import os from 'node:os'
import path from 'node:path'

import { loggerService } from '@logger'
import { isWin } from '@main/constant'
import { findCommandInShellEnv } from '@main/utils/process'
import { buildPwshCmdShimArgs, resolveWindowsPwshExecutable } from '@main/utils/pwsh'
import getShellEnv from '@main/utils/shell-env'
import { resolveModelLimits } from '@shared/config/modelLimits'
import {
  RESEARCH_CLAW_OPENCLAW_BRIDGE_MODEL_ID,
  RESEARCH_CLAW_OPENCLAW_BRIDGE_PRIMARY_MODEL,
  RESEARCH_CLAW_OPENCLAW_BRIDGE_PROVIDER_KEY
} from '@shared/researchClaw'
import type { Model } from '@types'
import { type ChildProcess, spawn } from 'child_process'

import { config as apiServerConfig } from '../apiServer/config'
import { configManager } from './ConfigManager'

const log = loggerService.withContext('OpenClawService')

const OPENCLAW_HOME = path.join(os.homedir(), '.openclaw')
const OPENCLAW_SETTINGS_FILE = path.join(OPENCLAW_HOME, 'openclaw.json')
const FALLBACK_GATEWAY_PORT = 18789
/** ConfigManager key holding what the bridge replaced, so it can be undone. */
const BRIDGE_BACKUP_KEY = 'researchClaw.openClawBridge.backup'

const STARTUP_DEADLINE_MS = 30_000
const STARTUP_POLL_MS = 1_000

export type GatewayStatus = 'stopped' | 'starting' | 'running' | 'error'

export interface HealthInfo {
  status: 'healthy' | 'unhealthy'
  gatewayPort: number
  uptime?: number
  version?: string
}

export interface ChannelInfo {
  id: string
  name: string
  type: string
  status: 'connected' | 'disconnected' | 'error'
}

export interface OpenClawProviderConfig {
  baseUrl: string
  apiKey: string
  api: string
  models: Array<{ id: string; name: string; contextWindow?: number }>
}

/** The parts of openclaw.json EasyIdea reads or writes; everything else is preserved as-is. */
export interface OpenClawConfig {
  gateway?: {
    mode?: 'local' | 'remote'
    port?: number
    auth?: { mode?: string; token?: string }
    http?: { endpoints?: { chatCompletions?: { enabled?: boolean } } }
  }
  agents?: { defaults?: { model?: { primary?: string } } }
  models?: { mode?: string; providers?: Record<string, OpenClawProviderConfig> }
}

interface BridgeBackup {
  primaryModel?: string | null
  providerConfig?: OpenClawProviderConfig | null
  chatCompletionsEnabled?: boolean | null
}

type ActionResult = { success: boolean; message: string }
type Env = Record<string, string>

const failure = (error: unknown): ActionResult => ({
  success: false,
  message: error instanceof Error ? error.message : String(error)
})

// ---------------------------------------------------------------------------
// Process helpers
// ---------------------------------------------------------------------------

/** npm shims on Windows are .cmd scripts; they are run through pwsh so paths and output stay UTF-8. */
function launch(binary: string, args: string[], env: Env): ChildProcess {
  if (isWin && !binary.toLowerCase().endsWith('.exe')) {
    return spawn(resolveWindowsPwshExecutable(), buildPwshCmdShimArgs(binary, args), { stdio: 'pipe', env })
  }
  return spawn(binary, args, { stdio: 'pipe', env })
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Wait for `child` to end and turn its exit code and stdout into a value. If it errors, or is still
 * running after `deadlineMs` (it is then killed), the answer is `fallback`.
 */
function settle<T>(
  child: ChildProcess,
  deadlineMs: number,
  fallback: T,
  interpret: (code: number | null, stdout: string) => T,
  endEvent: 'close' | 'exit' = 'close'
): Promise<T> {
  return new Promise<T>((resolve) => {
    let stdout = ''
    let settled = false
    const finish = (value: T) => {
      if (settled) return
      settled = true
      clearTimeout(watchdog)
      resolve(value)
    }
    const watchdog = setTimeout(() => {
      child.kill('SIGKILL')
      finish(fallback)
    }, deadlineMs)
    child.stdout?.on('data', (chunk) => (stdout += chunk.toString()))
    child.once('error', () => finish(fallback))
    child.once(endEvent, (code: number | null) => finish(interpret(code, stdout)))
  })
}

/** TCP probe on localhost, two seconds at most. */
function isPortListening(port: number): Promise<boolean> {
  const probe = new Socket()
  const answer = new Promise<boolean>((resolve) => {
    const done = (open: boolean) => {
      probe.destroy()
      resolve(open)
    }
    probe.once('connect', () => done(true))
    probe.once('timeout', () => done(false))
    probe.once('error', () => done(false))
  })
  probe.setTimeout(2000)
  probe.connect(port, 'localhost')
  return answer
}

/** Ask the CLI whether a gateway is up; this also sees gateways started outside EasyIdea. */
function cliReportsRunning(binary: string, env: Env): Promise<boolean> {
  return settle(launch(binary, ['gateway', 'status'], env), 2000, false, (code, out) => {
    return code === 0 && /listening|running/i.test(out)
  })
}

/** `openclaw gateway stop`, bounded to 5 s; after a normal exit, wait a moment for the port to free up. */
async function cliStopGateway(binary: string, env: Env): Promise<void> {
  const exited = await settle(launch(binary, ['gateway', 'stop'], env), 5000, false, () => true, 'exit')
  if (exited) await pause(500)
}

/** SIGTERM, escalating to SIGKILL if the process is still around after 5 s. */
async function terminate(gateway: ChildProcess): Promise<void> {
  const ended = settle(gateway, 5000, undefined, () => undefined, 'exit')
  gateway.kill('SIGTERM')
  await ended
}

/** Windows `where`, keeping npm's .cmd wrappers (preferred) or extension-less shims. */
function whereShim(command: string, env: Env): Promise<string | null> {
  const lookup = spawn('where', [command], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  return settle(lookup, 5000, null, (code, out) => {
    if (code !== 0) return null
    const hits = out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
    const isCmd = (p: string) => p.toLowerCase().endsWith('.cmd')
    const isExe = (p: string) => p.toLowerCase().endsWith('.exe')
    return hits.find(isCmd) ?? hits.find((p) => !isExe(p)) ?? null
  })
}

function wellKnownInstallPaths(): string[] {
  const userHome = os.homedir()
  return isWin
    ? [
        path.join(userHome, 'AppData', 'Local', 'openclaw', 'openclaw.exe'),
        path.join(OPENCLAW_HOME, 'bin', 'openclaw.exe'),
        path.join(userHome, 'AppData', 'Roaming', 'npm', 'openclaw.cmd')
      ]
    : [
        path.join(OPENCLAW_HOME, 'bin', 'openclaw'),
        path.join(userHome, '.local', 'bin', 'openclaw'),
        '/usr/local/bin/openclaw',
        '/opt/homebrew/bin/openclaw'
      ]
}

async function locateOpenClaw(env: Env): Promise<string | null> {
  const onPath = await findCommandInShellEnv('openclaw', env)
  if (onPath) return onPath

  if (isWin) {
    const shim = await whereShim('openclaw', env)
    if (shim) return shim
  }

  const known = wellKnownInstallPaths().find((candidate) => fs.existsSync(candidate))
  if (known) log.info(`Found OpenClaw binary at: ${known}`)
  return known ?? null
}

// ---------------------------------------------------------------------------
// Gateway
// ---------------------------------------------------------------------------

class OpenClawGateway {
  private child: ChildProcess | null = null
  private state: GatewayStatus = 'stopped'
  private port = FALLBACK_GATEWAY_PORT
  private authToken = ''

  async checkInstalled(): Promise<{ installed: boolean; path: string | null }> {
    const binary = await locateOpenClaw(await getShellEnv())
    return { installed: binary !== null, path: binary }
  }

  getStatus(): { status: GatewayStatus; port: number } {
    return { status: this.state, port: this.port }
  }

  /** Healthy only for a gateway this app runs and whose port answers. */
  async checkHealth(): Promise<HealthInfo> {
    const owned = this.state === 'running' && this.child !== null
    const healthy = owned && (await isPortListening(this.port).catch(() => false))
    return { status: healthy ? 'healthy' : 'unhealthy', gatewayPort: this.port }
  }

  async getChannelStatus(): Promise<ChannelInfo[]> {
    try {
      const response = await fetch(`http://localhost:${this.port}/api/channels`, { signal: AbortSignal.timeout(5000) })
      if (response.ok) {
        const body = await response.json()
        return body.channels || []
      }
    } catch (error) {
      log.debug('Failed to get channel status:', error as Error)
    }
    return []
  }

  async startGateway(port?: number): Promise<ActionResult> {
    this.port = port ?? FALLBACK_GATEWAY_PORT
    if (this.state === 'starting') {
      return { success: false, message: 'Gateway is already starting' }
    }

    const env = await getShellEnv()
    const binary = await locateOpenClaw(env)
    if (!binary) {
      return { success: false, message: 'OpenClaw binary not found. Please install OpenClaw first.' }
    }

    if (await cliReportsRunning(binary, env)) {
      // Someone (possibly the user) already runs one; adopt it rather than fight over the port.
      this.state = 'running'
      log.info(`Reusing existing gateway on port ${this.port}`)
      return { success: true, message: 'Gateway is already running' }
    }

    this.state = 'starting'
    try {
      await this.launchAndAwaitReady(binary, env)
      this.state = 'running'
      log.info(`Gateway started on port ${this.port}`)
      return { success: true, message: `Gateway started on port ${this.port}` }
    } catch (error) {
      this.state = 'error'
      log.error('Failed to start gateway:', error as Error)
      return failure(error)
    }
  }

  async stopGateway(): Promise<ActionResult> {
    try {
      if (this.child) {
        await terminate(this.child)
        this.child = null
      }

      const env = await getShellEnv()
      const binary = await locateOpenClaw(env)
      if (binary) {
        await cliStopGateway(binary, env)
        if (await cliReportsRunning(binary, env)) {
          log.warn('Gateway still running after stop attempt')
          return { success: false, message: 'Failed to stop gateway. Try running: openclaw gateway stop' }
        }
      }

      this.state = 'stopped'
      log.info('Gateway stopped')
      return { success: true, message: 'Gateway stopped successfully' }
    } catch (error) {
      log.error('Failed to stop gateway:', error as Error)
      return failure(error)
    }
  }

  /**
   * App-quit hook. Only touches a gateway this session started or adopted, so quitting EasyIdea
   * leaves alone a gateway the user runs for other purposes.
   */
  async shutdown(): Promise<void> {
    if (this.state === 'stopped' && !this.child) return
    await this.stopGateway()
  }

  /** Point OpenClaw's default model at EasyIdea's API server, remembering what it replaced. */
  async configureResearchClawBridge(): Promise<ActionResult> {
    try {
      const settings = this.loadSettings()
      const currentPrimary = settings.agents?.defaults?.model?.primary || null

      if (!this.readBackup() || currentPrimary !== RESEARCH_CLAW_OPENCLAW_BRIDGE_PRIMARY_MODEL) {
        configManager.set(BRIDGE_BACKUP_KEY, {
          primaryModel: currentPrimary,
          providerConfig: settings.models?.providers?.[RESEARCH_CLAW_OPENCLAW_BRIDGE_PROVIDER_KEY] || null,
          chatCompletionsEnabled: settings.gateway?.http?.endpoints?.chatCompletions?.enabled ?? null
        } satisfies BridgeBackup)
      }

      const api = await apiServerConfig.get()
      const apiHost = api.host && api.host !== '0.0.0.0' ? api.host : '127.0.0.1'
      this.port = settings.gateway?.port ?? this.port
      this.authToken = settings.gateway?.auth?.token || this.authToken || randomBytes(24).toString('base64url')

      const gateway = settings.gateway ?? {}
      const endpoints = gateway.http?.endpoints ?? {}
      settings.gateway = {
        ...gateway,
        mode: 'local',
        port: this.port,
        auth: { ...gateway.auth, mode: gateway.auth?.mode || 'token', token: this.authToken },
        http: {
          ...gateway.http,
          endpoints: { ...endpoints, chatCompletions: { ...endpoints.chatCompletions, enabled: true } }
        }
      }

      const bridgeModel: Model = {
        id: RESEARCH_CLAW_OPENCLAW_BRIDGE_MODEL_ID,
        name: 'EasyIdea ResearchClaw Bridge',
        provider: RESEARCH_CLAW_OPENCLAW_BRIDGE_PROVIDER_KEY,
        group: 'ResearchClaw'
      }
      const providers = this.providersOf(settings)
      providers[RESEARCH_CLAW_OPENCLAW_BRIDGE_PROVIDER_KEY] = {
        baseUrl: `http://${apiHost}:${api.port}/v1`,
        apiKey: api.apiKey,
        api: 'openai-completions',
        models: [
          {
            id: bridgeModel.id,
            name: bridgeModel.name,
            contextWindow: resolveModelLimits(bridgeModel, { id: RESEARCH_CLAW_OPENCLAW_BRIDGE_PROVIDER_KEY }).context
          }
        ]
      }

      const defaults = this.agentDefaultsOf(settings)
      defaults.model = { ...defaults.model, primary: RESEARCH_CLAW_OPENCLAW_BRIDGE_PRIMARY_MODEL }

      this.saveSettings(settings)
      log.info('Configured OpenClaw ResearchClaw bridge provider')
      return { success: true, message: 'OpenClaw 科研Claw 桥接配置已写入。' }
    } catch (error) {
      log.error('Failed to configure ResearchClaw bridge in OpenClaw', error as Error)
      return failure(error)
    }
  }

  /** Undo {@link configureResearchClawBridge} using the stored backup. */
  async restoreResearchClawBridgeConfig(): Promise<ActionResult> {
    try {
      const backup = this.readBackup()
      if (!backup) {
        return { success: true, message: '没有需要恢复的 OpenClaw 科研Claw 桥接配置。' }
      }

      const settings = this.loadSettings()
      const providers = this.providersOf(settings)
      if (backup.providerConfig) {
        providers[RESEARCH_CLAW_OPENCLAW_BRIDGE_PROVIDER_KEY] = backup.providerConfig
      } else {
        delete providers[RESEARCH_CLAW_OPENCLAW_BRIDGE_PROVIDER_KEY]
      }

      const defaults = this.agentDefaultsOf(settings)
      defaults.model = defaults.model ?? {}
      if (backup.primaryModel) {
        defaults.model.primary = backup.primaryModel
      } else {
        delete defaults.model.primary
      }

      if (backup.chatCompletionsEnabled !== null && backup.chatCompletionsEnabled !== undefined) {
        const gateway = (settings.gateway ??= {})
        const endpoints = ((gateway.http ??= {}).endpoints ??= {})
        endpoints.chatCompletions = { ...endpoints.chatCompletions, enabled: backup.chatCompletionsEnabled }
      }

      this.saveSettings(settings)
      configManager.set(BRIDGE_BACKUP_KEY, null)
      log.info('Restored OpenClaw configuration after disabling ResearchClaw bridge')
      return { success: true, message: '已恢复 OpenClaw 原始模型配置。' }
    } catch (error) {
      log.error('Failed to restore ResearchClaw bridge config in OpenClaw', error as Error)
      return failure(error)
    }
  }

  // -------------------------------------------------------------------------

  private async launchAndAwaitReady(binary: string, env: Env): Promise<void> {
    let exited = false
    let reason: string | null = null

    log.info(`Spawning gateway process: ${binary} gateway --port ${this.port}`)
    const child = launch(binary, ['gateway', '--port', String(this.port)], env)
    this.child = child
    log.info(`Gateway process spawned with pid: ${child.pid}`)

    child.stdout?.on('data', (chunk) => log.info('Gateway stdout:', chunk.toString()))
    child.stderr?.on('data', (chunk) => {
      const text = chunk.toString()
      log.warn('Gateway stderr:', text)
      if (text.includes('already running')) reason = 'Gateway already running (port conflict)'
      else if (text.includes('already in use')) reason = `Port ${this.port} is already in use`
    })
    child.on('exit', (code) => {
      log.info(`Gateway process exited with code ${code}`)
      exited = true
      if (code !== 0 && !reason) reason = `Process exited with code ${code}`
      if (this.child === child) this.child = null
    })
    child.on('error', (error) => {
      log.error('Gateway process error:', error)
      exited = true
      reason = error.message
    })

    const deadline = Date.now() + STARTUP_DEADLINE_MS
    let polls = 0
    while (Date.now() < deadline) {
      if (exited) throw new Error(reason || 'Gateway process exited unexpectedly')
      await pause(STARTUP_POLL_MS)
      polls++
      // The CLI is authoritative; an open port is accepted too in case `gateway status` lags.
      if ((await cliReportsRunning(binary, env)) || (await isPortListening(this.port))) {
        log.info(`Gateway is ready after ${polls} polls`)
        return
      }
    }
    throw new Error(`Gateway failed to start within ${STARTUP_DEADLINE_MS}ms (${polls} polls)`)
  }

  private readBackup(): BridgeBackup | null {
    return configManager.get<BridgeBackup | null>(BRIDGE_BACKUP_KEY, null)
  }

  private providersOf(settings: OpenClawConfig): Record<string, OpenClawProviderConfig> {
    const models = (settings.models ??= { mode: 'merge', providers: {} })
    return (models.providers ??= {})
  }

  private agentDefaultsOf(settings: OpenClawConfig): NonNullable<NonNullable<OpenClawConfig['agents']>['defaults']> {
    const agents = (settings.agents ??= { defaults: {} })
    return (agents.defaults ??= {})
  }

  /** Read openclaw.json (creating ~/.openclaw if needed) and pick up its port and token. */
  private loadSettings(): OpenClawConfig {
    fs.mkdirSync(OPENCLAW_HOME, { recursive: true })
    if (!fs.existsSync(OPENCLAW_SETTINGS_FILE)) return {}
    try {
      const settings = JSON.parse(fs.readFileSync(OPENCLAW_SETTINGS_FILE, 'utf-8')) as OpenClawConfig
      this.adoptGatewaySettings(settings)
      return settings
    } catch {
      log.warn('Failed to parse existing OpenClaw config, creating new one')
      return {}
    }
  }

  private saveSettings(settings: OpenClawConfig): void {
    fs.mkdirSync(OPENCLAW_HOME, { recursive: true })
    this.adoptGatewaySettings(settings)
    fs.writeFileSync(OPENCLAW_SETTINGS_FILE, JSON.stringify(settings, null, 2), 'utf-8')
  }

  private adoptGatewaySettings(settings: OpenClawConfig): void {
    if (settings.gateway?.auth?.token) this.authToken = settings.gateway.auth.token
    if (settings.gateway?.port) this.port = settings.gateway.port
  }
}

export const openClawService = new OpenClawGateway()
