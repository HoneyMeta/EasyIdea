/**
 * Python for the built-in python MCP server: scripts run in Pyodide inside the main window's
 * renderer (PyodideService), reached over a request/response pair of IPC messages.
 */
import { randomUUID } from 'node:crypto'

import { ipcMain } from 'electron'

import { windowService } from './WindowService'

/** Extra time on top of the script timeout for the IPC round trip. */
const IPC_MARGIN_MS = 5000

type Waiting = { resolve: (output: string) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }
type Reply = { id: string; result?: string; error?: string }

class PythonBridge {
  private readonly waiting = new Map<string, Waiting>()

  constructor() {
    ipcMain.on('python-execution-response', (_event, reply: Reply) =>
      this.finish(reply.id, reply.error ? new Error(reply.error) : reply.result || '')
    )
  }

  private finish(id: string, outcome: string | Error) {
    const entry = this.waiting.get(id)
    if (!entry) return
    this.waiting.delete(id)
    clearTimeout(entry.timer)
    if (outcome instanceof Error) entry.reject(outcome)
    else entry.resolve(outcome)
  }

  /** Run `script` with `context` as globals; resolves with its output as text. */
  executeScript(script: string, context: Record<string, any> = {}, timeout: number = 60000): Promise<string> {
    const main = windowService.getMainWindow()
    if (!main) return Promise.reject(new Error('Main window not found'))

    const id = randomUUID()
    const outcome = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => this.finish(id, new Error('Python execution timed out')), timeout + IPC_MARGIN_MS)
      this.waiting.set(id, { resolve, reject, timer })
    })
    main.webContents.send('python-execution-request', { id, script, context, timeout })
    return outcome
  }
}

export const pythonService = new PythonBridge()
