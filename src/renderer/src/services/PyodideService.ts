/**
 * Runs Python in Pyodide inside a Web Worker (workers/pyodide.worker.ts), for the "run" button of
 * Python code blocks and, over IPC, for the built-in python MCP server of the main process
 * (main/services/PythonService.ts). The worker is started on the first run and kept.
 */
import { loggerService } from '@logger'
import { uuid } from '@renderer/utils/uuid'

const log = loggerService.withContext('PyodideService')

/** What the worker reports for one run. */
interface RunOutput {
  result: any
  text: string | null
  error: string | null
  image?: string
}

/** A finished run as shown to the user: the text, and a matplotlib figure when one was shown. */
export interface PyodideExecutionResult {
  text: string
  image?: string
}

const START_TIMEOUT_MS = 30 * 1000
const RUN_TIMEOUT_MS = 60 * 1000
/** Starting is not attempted again after this many failures in a row. */
const START_ATTEMPTS = 5

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The returned value of a script, as text; '' when there is none. */
function describeResult(result: any): string {
  if (result === null || result === undefined) return ''
  if (typeof result === 'object' && result.__error__) return `Result Error: ${result.details}`
  try {
    return typeof result === 'object' ? JSON.stringify(result, null, 2) : String(result)
  } catch (error) {
    return `Result formatting failed: ${String(error)}`
  }
}

/**
 * The text shown for a run: what it printed, or else its returned value; then the error output.
 */
export function describeRun(output: RunOutput): string {
  let shown = (output.text && output.text.trim()) || describeResult(output.result)
  if (output.error) shown = shown ? `${shown}\n\n${output.error.trim()}` : output.error.trim()
  return shown || 'Execution completed with no output.'
}

class PyodideRunner {
  private started: Worker | null = null
  private starting: Promise<Worker> | null = null
  private failedStarts = 0
  private readonly runs = new Map<string, (output: RunOutput) => void>()

  /** Runs `script`; failures come back as the result text, this never rejects. */
  async runScript(
    script: string,
    globals: Record<string, any> = {},
    timeout: number = RUN_TIMEOUT_MS
  ): Promise<PyodideExecutionResult> {
    let worker: Worker
    try {
      worker = await this.ready()
    } catch (error) {
      log.error('Pyodide initialization failed, cannot execute Python code', error as Error)
      return { text: `Initialization failed: ${messageOf(error)}` }
    }

    try {
      const output = await this.run(worker, script, globals, timeout)
      return { text: describeRun(output), image: output.image }
    } catch (error) {
      return { text: `Internal error: ${messageOf(error)}` }
    }
  }

  /** The started worker; starts it when needed, sharing a start that is under way. */
  private ready(): Promise<Worker> {
    if (this.starting) return this.starting
    if (this.started) return Promise.resolve(this.started)
    if (this.failedStarts >= START_ATTEMPTS) {
      return Promise.reject(new Error('Pyodide worker initialization failed too many times'))
    }

    this.starting = this.start().then(
      (worker) => {
        this.starting = null
        this.failedStarts = 0
        this.started = worker
        return worker
      },
      (error) => {
        this.starting = null
        this.failedStarts++
        throw error
      }
    )
    return this.starting
  }

  /** Creates the worker and waits until Pyodide has loaded in it (or failed to). */
  private async start(): Promise<Worker> {
    let worker: Worker
    try {
      const { default: PyodideWorker } = await import('../workers/pyodide.worker?worker')
      worker = new PyodideWorker()
    } catch (error) {
      throw new Error(`Failed to load Pyodide worker: ${messageOf(error)}`)
    }

    return new Promise<Worker>((resolve, reject) => {
      const fail = (error: Error) => {
        clearTimeout(timer)
        worker.terminate()
        reject(error)
      }
      const timer = setTimeout(() => fail(new Error('Pyodide initialization timeout')), START_TIMEOUT_MS)
      worker.onmessage = ({ data }: MessageEvent) => {
        if (data?.type === 'init-error') {
          fail(new Error(`Pyodide initialization failed: ${data.error}`))
        } else if (data?.type === 'initialized') {
          clearTimeout(timer)
          worker.onmessage = (event: MessageEvent) => this.receive(event.data)
          resolve(worker)
        }
      }
    })
  }

  private receive(data: any): void {
    if (data?.type === 'system-error') {
      log.error(data.error)
      return
    }
    const finish = this.runs.get(data?.id)
    if (!finish) return
    this.runs.delete(data.id)
    finish(data.output)
  }

  private run(worker: Worker, python: string, context: Record<string, any>, timeout: number): Promise<RunOutput> {
    const id = uuid()
    return new Promise<RunOutput>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.runs.delete(id)
        reject(new Error('Python execution timed out'))
      }, timeout)
      this.runs.set(id, (output) => {
        clearTimeout(timer)
        resolve(output)
      })
      try {
        worker.postMessage({ id, python, context })
      } catch (error) {
        clearTimeout(timer)
        this.runs.delete(id)
        reject(error)
      }
    })
  }
}

export const pyodideService = new PyodideRunner()

// The main process asks this window to run scripts for the python MCP server.
const ipc = typeof window === 'undefined' ? undefined : window.electron?.ipcRenderer
if (ipc) {
  type ScriptRequest = { id: string; script: string; context: Record<string, any>; timeout: number }

  ipc.on('python-execution-request', async (_event, request: ScriptRequest) => {
    const reply = await pyodideService.runScript(request.script, request.context, request.timeout).then(
      ({ text }) => ({ id: request.id, result: text }),
      (error: unknown) => ({ id: request.id, error: messageOf(error) })
    )
    ipc.send('python-execution-response', reply)
  })
}
