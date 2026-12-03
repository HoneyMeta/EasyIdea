/**
 * OpenCode utility process. Started by OpenCodeHostService with `utilityProcess.fork`; bundled on its
 * own (esbuild, see electron.vite.config.ts) to out/main/opencode-host.mjs with every package external.
 *
 * Flow: wait for `init` → prepare the V2 database (one-time copy of the V1 history) → create the
 * in-process OpenCode host → serve fetch-shaped requests from main through the V1 compat router.
 */
import fs from 'node:fs'
import path from 'node:path'

import { releaseInterruptedRuns } from './interruptedRuns'
import { EasyIdeaMemoryRuntime } from './memory'
import { prepareOpenCodeV2Database } from './migration'
import { createEasyIdeaPlugin, LocationConfigRegistry } from './plugin'
import type { HostInitMessage, HostToMainMessage, MainToHostMessage } from './protocol'
import { SubagentLimiter } from './subagentLimiter'
import { V1CompatRouter } from './v1compat/router'

type Post = (message: HostToMainMessage, transfer?: unknown[]) => void

export type HostRuntime = {
  handle(message: MainToHostMessage): void
  close(): Promise<void>
}

function setXdgRoots(dataRoot: string) {
  const dirs = {
    XDG_DATA_HOME: path.join(dataRoot, 'data'),
    XDG_STATE_HOME: path.join(dataRoot, 'state'),
    XDG_CACHE_HOME: path.join(dataRoot, 'cache')
  }
  for (const [key, dir] of Object.entries(dirs)) {
    fs.mkdirSync(dir, { recursive: true })
    process.env[key] = dir
  }
}

export async function createHostRuntime(init: HostInitMessage, post: Post): Promise<HostRuntime> {
  const started = Date.now()
  const log = (level: 'debug' | 'info' | 'warn' | 'error', message: string, attributes?: Record<string, unknown>) =>
    post({ type: 'log', level, message, ...(attributes ? { attributes } : {}) })

  setXdgRoots(init.dataRoot)
  fs.mkdirSync(init.configDirectory, { recursive: true })
  fs.mkdirSync(path.dirname(init.databasePath), { recursive: true })

  // One-time copy of the 1.18 sidecar's history (plus its legacy merges) into the V2 database. If this
  // fails we must not continue: OpenCode would create an empty database at the target and the next
  // start would treat it as "existing", so the old history would never be imported.
  const database = prepareOpenCodeV2Database({
    targetPath: init.databasePath,
    log: (level, message) => log(level, message)
  })
  log('info', 'OpenCode V2 database prepared', {
    status: database.status,
    source: database.source,
    sessions: database.sessions,
    merged: database.merged,
    durationMs: database.durationMs
  })

  // OpenCode would resume the runs cut off by the last shutdown on its own; they must not start again.
  try {
    const released = releaseInterruptedRuns(init.databasePath)
    if (released.sessions || released.jobs) {
      log('info', 'Released OpenCode runs cut off by the last shutdown; they are not resumed', released)
    }
  } catch (error) {
    log('warn', 'Could not release OpenCode runs cut off by the last shutdown', { error: String(error) })
  }

  const sdk: any = await import('@opencode/sdk')
  const { OpenCode } = sdk
  const subagents = new SubagentLimiter(init.settings?.subagentLimit ?? 4)
  const registry = new LocationConfigRegistry()
  // opencode-mem is imported only when a project turns memory on (or the memory manager is used); the
  // wrapper plugin itself is cheap. The main process configures it through EASYIDEA_OPENCODE_MEM_* env.
  const memory = new EasyIdeaMemoryRuntime({ log })
  const oc: any = await OpenCode.create({
    app: { name: 'EasyIdea', version: init.appVersion ?? '0.0.0', channel: 'easyidea' },
    database: { path: init.databasePath },
    config: {
      directory: init.configDirectory,
      project: false,
      claude: false,
      content: JSON.stringify(init.config ?? {})
    },
    instructions: { claude: false },
    models: { fetch: false },
    ...(init.gitBashPath ? { windows: { gitbash: init.gitBashPath } } : {}),
    plugins: [
      createEasyIdeaPlugin(registry, log, {
        subagents,
        toolError: (message: string) => new sdk.Tool.Error({ message })
      }) as any,
      ...(memory.available() ? [memory.plugin() as any] : [])
    ],
    log: {
      level: init.logLevel ?? 'warn',
      emit: (entry: any) =>
        log(entry.level ?? 'info', String(entry.message ?? ''), {
          ...entry.attributes,
          ...(entry.cause ? { cause: String(entry.cause) } : {})
        })
    }
  } as any)

  // OpenCode converts V1 sessions in the background right after create; session lists are partial
  // until it finishes (≈3–4 s for 700 sessions), so EasyIdea reports ready only afterwards.
  const migrationStarted = Date.now()
  let lastProgress = ''
  while (true) {
    const status = await oc.experimental?.migration?.v1?.status?.().catch(() => undefined)
    if (!status || status.status === 'completed') break
    if (status.status !== 'running' && Date.now() - migrationStarted > 30_000) {
      log('warn', 'OpenCode history migration did not start; continuing', { status: status.status })
      break
    }
    if (status.status === 'error') {
      throw new Error(`OpenCode history migration failed: ${status.error ?? 'unknown error'}`)
    }
    const progress = status.progress ? `${status.progress.numerator ?? 0}/${status.progress.denominator ?? '?'}` : ''
    if (progress !== lastProgress && Date.now() - migrationStarted > 2000) {
      lastProgress = progress
      log('info', 'Migrating OpenCode history', { progress, label: status.progress?.label })
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  if (Date.now() - migrationStarted > 500) {
    log('info', 'OpenCode history migration finished', { ms: Date.now() - migrationStarted })
  }

  const version: string = (await oc.server.info().catch(() => undefined))?.version ?? 'unknown'
  const router = new V1CompatRouter({
    oc,
    version,
    subagents,
    locationConfig: registry,
    memory,
    log,
    status: async () => ({
      database,
      migration: await oc.experimental?.migration?.v1?.status?.().catch(() => undefined)
    })
  })
  subagents.attach(router.subagentTrees)
  router.start()

  const inflight = new Map<number, AbortController>()

  const serve = async (message: Extract<MainToHostMessage, { type: 'request' }>) => {
    const controller = new AbortController()
    inflight.set(message.id, controller)
    try {
      const request = new Request(message.url, {
        method: message.method,
        headers: message.headers,
        ...(message.body && message.method !== 'GET' && message.method !== 'HEAD'
          ? { body: message.body as BodyInit }
          : {}),
        signal: controller.signal
      })
      const response = await router.handle(request)
      post({
        type: 'response',
        id: message.id,
        status: response.status,
        statusText: response.statusText,
        headers: Array.from(response.headers.entries())
      })
      if (response.body) {
        const reader = response.body.getReader()
        controller.signal.addEventListener('abort', () => void reader.cancel().catch(() => undefined), { once: true })
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (value?.byteLength) post({ type: 'chunk', id: message.id, data: value })
        }
      }
      post({ type: 'end', id: message.id })
    } catch (error) {
      if (!controller.signal.aborted)
        post({ type: 'error', id: message.id, message: error instanceof Error ? error.message : String(error) })
      else post({ type: 'end', id: message.id })
    } finally {
      inflight.delete(message.id)
    }
  }

  post({ type: 'ready', version, database, startupMs: Date.now() - started })

  return {
    handle(message) {
      if (message.type === 'request') void serve(message)
      else if (message.type === 'abort') inflight.get(message.id)?.abort()
    },
    async close() {
      router.stop()
      for (const controller of inflight.values()) controller.abort()
      await oc.close().catch(() => undefined)
    }
  }
}

/** Electron utility process wiring (no-op when imported by tests). */
function bindParentPort() {
  const parentPort = (process as any).parentPort
  if (!parentPort) return
  let runtime: HostRuntime | undefined
  let starting: Promise<void> | undefined
  const queue: MainToHostMessage[] = []
  const post: Post = (message) => parentPort.postMessage(message)

  process.on('uncaughtException', (error) => {
    post({ type: 'fatal', message: error?.message ?? String(error), stack: error?.stack })
  })
  process.on('unhandledRejection', (reason) => {
    post({
      type: 'log',
      level: 'error',
      message: 'Unhandled rejection in OpenCode host',
      attributes: { reason: String(reason) }
    })
  })

  parentPort.on('message', (event: { data: MainToHostMessage }) => {
    const message = event.data
    if (message.type === 'init') {
      if (starting) return
      starting = createHostRuntime(message, post)
        .then((created) => {
          runtime = created
          for (const queued of queue.splice(0)) created.handle(queued)
        })
        .catch((error) => {
          post({ type: 'fatal', message: error instanceof Error ? error.message : String(error), stack: error?.stack })
        })
      return
    }
    if (message.type === 'shutdown') {
      void (runtime?.close() ?? Promise.resolve()).finally(() => process.exit(0))
      return
    }
    if (runtime) runtime.handle(message)
    else queue.push(message)
  })
}

bindParentPort()
