/**
 * Runs `exec` scripts in a worker thread. The script sees `mcp.callTool`, `mcp.log`, `parallel`, `settle` and a
 * captured `console`; tool calls are forwarded to the main thread, which owns the MCP connections. A script gets
 * 60 seconds; when time is up its pending tool calls are aborted and the worker is stopped.
 */
import { randomUUID } from 'node:crypto'
import { Worker } from 'node:worker_threads'

import { loggerService } from '@logger'

import { abortMcpTool, callMcpTool } from './bridge'

const log = loggerService.withContext('MCPServer:Hub:Runtime')

export const EXECUTION_TIMEOUT = 60_000
const LOG_LIMIT = 1000

export type ExecOutput = { result: unknown; logs?: string[]; error?: string; isError?: boolean }

/** Messages from the worker. */
type FromWorker =
  | { type: 'log'; entry: string }
  | { type: 'callTool'; requestId: string; name: string; params: unknown }
  | { type: 'result'; result: unknown; logs?: string[] }
  | { type: 'error'; error: string; logs?: string[] }

/**
 * Source of the worker. It is evaluated as CommonJS inside the worker thread, so it can only use Node built-ins
 * and must not reference anything from this module.
 */
const WORKER_SOURCE = String.raw`
const { randomUUID } = require('node:crypto')
const threads = require('node:worker_threads')
const parentPort = threads.parentPort

const LOG_LIMIT = ${LOG_LIMIT}
const entries = []
const waiting = new Map()
let started = false

function show(value) {
  switch (typeof value) {
    case 'string':
      return value
    case 'object':
      if (value === null) return 'null'
      if (value instanceof Error) return value.message
      try {
        return JSON.stringify(value, null, 2)
      } catch {
        return '' + value
      }
    default:
      return '' + value
  }
}

function note(level, parts) {
  if (entries.length >= LOG_LIMIT) return
  const entry = '[' + level + '] ' + parts.map(show).join(' ')
  entries.push(entry)
  parentPort.postMessage({ type: 'log', entry })
}

const consoleProxy = {}
for (const level of ['log', 'info', 'warn', 'error', 'debug']) consoleProxy[level] = (...parts) => note(level, parts)

const mcp = {
  callTool(name, params) {
    const requestId = randomUUID()
    const answer = new Promise((resolve, reject) => waiting.set(requestId, { resolve, reject }))
    parentPort.postMessage({ type: 'callTool', requestId, name, params })
    return answer
  },
  log(level, message, fields) {
    const parts = [typeof message === 'string' ? message : show(message)]
    if (fields !== undefined) parts.push(fields)
    note(typeof level === 'string' ? level : 'info', parts)
  }
}

const globals = {
  mcp,
  console: consoleProxy,
  parallel: (...tasks) => Promise.all(tasks),
  settle: (...tasks) => Promise.allSettled(tasks)
}

async function run(code) {
  if (started) return
  started = true
  try {
    // The script body runs inside an async function so it can use await; it must return its result.
    const body = new Function(...Object.keys(globals), 'return (async () => {\n' + code + '\n})()')
    const result = await body(...Object.values(globals))
    parentPort.postMessage({ type: 'result', result, logs: entries.length > 0 ? entries : undefined })
  } catch (error) {
    parentPort.postMessage({ type: 'error', error: error instanceof Error ? error.message : String(error), logs: entries.length > 0 ? entries : undefined })
  } finally {
    waiting.clear()
  }
}

parentPort.on('message', (message) => {
  if (!message || typeof message !== 'object') return
  if (message.type === 'exec') return void run(message.code)
  const pending = waiting.get(message.requestId)
  if (!pending) return
  waiting.delete(message.requestId)
  if (message.type === 'toolResult') pending.resolve(message.result)
  else if (message.type === 'toolError') pending.reject(new Error(message.error))
})
`

export class ScriptSandbox {
  /** Runs `code` and resolves with its result (or error) and the lines it logged. Never rejects. */
  execute(code: string): Promise<ExecOutput> {
    return new Promise<ExecOutput>((resolve) => {
      const worker = new Worker(WORKER_SOURCE, { eval: true })
      const lines: string[] = []
      const inFlight = new Map<string, string>() // worker request id -> MCP call id
      let over = false
      let expired = false

      const finish = async (output: ExecOutput, stopWorker: boolean) => {
        if (over) return
        over = true
        clearTimeout(deadline)
        worker.removeAllListeners()
        if (stopWorker)
          await worker.terminate().catch((error) => log.warn('Failed to terminate exec worker', error as Error))
        resolve(output)
      }
      const fail = (error: string, reported?: string[], stopWorker = true) => {
        const shown = reported?.length ? reported : lines
        void finish({ result: undefined, logs: shown.length ? shown : undefined, error, isError: true }, stopWorker)
      }

      const forward = async (requestId: string, name: string, params: unknown) => {
        const callId = randomUUID()
        inFlight.set(requestId, callId)
        try {
          const result = await callMcpTool(name, params, callId)
          if (!over && !expired) worker.postMessage({ type: 'toolResult', requestId, result })
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error)
          if (!over && !expired) worker.postMessage({ type: 'toolError', requestId, error: reason })
        } finally {
          inFlight.delete(requestId)
        }
      }

      const deadline = setTimeout(async () => {
        expired = true // from now on whatever the worker sends is ignored
        const calls = [...inFlight.values()]
        inFlight.clear()
        await Promise.allSettled(calls.map((callId) => abortMcpTool(callId)))
        await worker
          .terminate()
          .catch((error) => log.warn('Failed to terminate exec worker after timeout', error as Error))
        fail(`Execution timed out after ${EXECUTION_TIMEOUT}ms`, undefined, false)
      }, EXECUTION_TIMEOUT)

      worker.on('message', (message: FromWorker) => {
        if (over || expired || !message || typeof message !== 'object') return
        if (message.type === 'log') {
          if (lines.length < LOG_LIMIT) lines.push(message.entry)
        } else if (message.type === 'callTool') {
          void forward(message.requestId, message.name, message.params)
        } else if (message.type === 'result') {
          const shown = message.logs?.length ? message.logs : lines
          void finish({ result: message.result, logs: shown.length ? shown : undefined }, true)
        } else if (message.type === 'error') {
          fail(message.error, message.logs)
        }
      })
      worker.on('error', (error) => {
        if (over || expired) return
        log.error('Worker execution error', error)
        fail(error instanceof Error ? error.message : String(error))
      })
      worker.on('exit', (code) => {
        if (over || expired) return
        const reason = code === 0 ? 'Exec worker exited unexpectedly' : `Exec worker exited with code ${code}`
        log.error(reason)
        fail(reason, undefined, false)
      })

      worker.postMessage({ type: 'exec', code })
    })
  }
}
