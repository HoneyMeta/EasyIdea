import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * Runs the worker's handler in-process against a fake pyodide (the real one is fetched from a
 * CDN). Requests go in through `self.onmessage`, replies are read from `self.postMessage`.
 */

const fake = vi.hoisted(() => {
  const state = {
    failLoad: null as string | null,
    stdout: (() => {}) as (line: string) => void,
    stderr: (() => {}) as (line: string) => void,
    loadOptions: null as any,
    scripts: [] as string[],
    lastGlobals: null as any
  }
  const makeGlobals = () => {
    const values = new Map<string, unknown>()
    const globals = {
      get: (key: string) => values.get(key),
      set: (key: string, value: unknown) => values.set(key, value),
      destroy: vi.fn()
    }
    state.lastGlobals = globals
    return globals
  }
  const pyodide = {
    globals: { get: (name: string) => (name === 'dict' ? makeGlobals : undefined) },
    loadPackagesFromImports: async (code: string) => {
      if (code.includes('import missing_pkg')) throw new Error('no such package')
    },
    runPythonAsync: async (code: string, { globals }: { globals: any }) => {
      state.scripts.push(code)
      if (code.includes('MPLBACKEND')) return undefined
      if (code.includes('plt.plot')) {
        globals.set('pyodide_matplotlib_image', 'data:image/png;base64,AAA')
        return undefined
      }
      if (code === 'print("hi")') {
        state.stdout('hi')
        state.stdout('there')
        return undefined
      }
      if (code === 'boom') {
        state.stderr('warning')
        throw new Error('ZeroDivisionError')
      }
      if (code === 'nested') return { toJs: () => [1, { a: { toJs: () => 2 } }, 'x'] }
      if (code === 'unconvertible')
        return {
          toJs: () => {
            throw new Error('bad proxy')
          }
        }
      return 42
    }
  }
  const loadPyodide = async (options: any) => {
    state.loadOptions = options
    state.stdout = options.stdout
    state.stderr = options.stderr
    if (state.failLoad) throw new Error(state.failLoad)
    return pyodide
  }
  return { state, loadPyodide }
})

vi.mock('https://cdn.jsdelivr.net/pyodide/v0.28.0/full/pyodide.mjs', () => ({ loadPyodide: fake.loadPyodide }))

type Reply = { type?: string; id?: string; error?: string; output?: any }
let replies: Reply[] = []

async function loadWorker() {
  vi.resetModules()
  replies = []
  vi.spyOn(self, 'postMessage').mockImplementation(((message: Reply) => {
    replies.push(message)
  }) as typeof self.postMessage)
  await import('../pyodide.worker')
  await vi.waitFor(() => expect(replies.some((r) => r.type === 'initialized' || r.type === 'init-error')).toBe(true))
}

async function run(id: string, python: string) {
  await (self.onmessage as unknown as (event: { data: unknown }) => Promise<void>)({
    data: { id, python, context: {} }
  })
  return replies.filter((reply) => reply.id === id)
}

beforeEach(() => {
  fake.state.failLoad = null
  fake.state.scripts = []
})

describe('pyodide worker', () => {
  it('loads pyodide from the CDN and reports when it is ready', async () => {
    await loadWorker()
    expect(fake.state.loadOptions.indexURL).toBe('https://cdn.jsdelivr.net/pyodide/v0.28.0/full/')
    expect(replies).toEqual([{ type: 'initialized' }])
  })

  it('returns the value and the printed lines of a run, in a fresh scope it then frees', async () => {
    await loadWorker()
    // a script ending in None (pyodide: undefined) has no result
    expect(await run('a', 'print("hi")')).toEqual([
      { id: 'a', output: { result: undefined, text: 'hi\nthere\n', error: null } }
    ])
    expect(fake.state.lastGlobals.destroy).toHaveBeenCalled()
    expect(await run('b', '6 * 7')).toEqual([{ id: 'b', output: { result: 42, text: null, error: null } }])
  })

  it('turns pyodide proxies into plain data', async () => {
    await loadWorker()
    const [reply] = await run('c', 'nested')
    expect(reply.output.result).toEqual([1, { a: 2 }, 'x'])
    const [bad] = await run('d', 'unconvertible')
    expect(bad.output.result).toEqual({ __error__: 'Result processing failed', details: 'bad proxy' })
  })

  it('reports Python errors after anything already written to stderr', async () => {
    await loadWorker()
    expect(await run('e', 'boom')).toEqual([
      { id: 'e', output: { result: null, text: null, error: 'warning\n\nExecution error:\nZeroDivisionError' } }
    ])
  })

  it('reports packages that cannot be loaded as a system error', async () => {
    await loadWorker()
    const replies = await run('f', 'import missing_pkg')
    expect(replies).toEqual([
      { type: 'system-error', id: 'f', error: 'Failed to load required packages: no such package' },
      {
        id: 'f',
        output: { result: null, text: null, error: 'System error:\nFailed to load required packages: no such package' }
      }
    ])
  })

  it('captures a matplotlib figure shown by the script', async () => {
    await loadWorker()
    const [reply] = await run('g', 'import matplotlib.pyplot as plt\nplt.plot([1, 2])\nplt.show()')
    expect(reply.output.image).toBe('data:image/png;base64,AAA')
    expect(fake.state.scripts).toHaveLength(2)
    expect(fake.state.scripts[0]).toContain('MPLBACKEND')
    expect(fake.state.scripts[0]).toContain('pyodide_matplotlib_image')
  })

  it('reports a failed download, and fails every later run as a system error', async () => {
    fake.state.failLoad = 'cdn down'
    await loadWorker()
    expect(replies[0]).toEqual({ type: 'init-error', error: 'cdn down' })
    expect(replies.every((reply) => reply.type === 'init-error')).toBe(true)
    const result = await run('h', '1')
    expect(result).toEqual([
      { type: 'system-error', id: 'h', error: 'cdn down' },
      { id: 'h', output: { result: null, text: null, error: 'System error:\ncdn down' } }
    ])
  })
})
