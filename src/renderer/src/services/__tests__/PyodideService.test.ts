import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** Stand-in for pyodide.worker: start-up behaviour and run outputs are set per test. */
const fake = vi.hoisted(() => ({
  created: 0,
  terminated: 0,
  startup: 'ok' as 'ok' | 'error' | 'silent',
  output: (python: string): any => ({ result: null, text: `ran ${python}\n`, error: null }),
  silentRuns: false,
  posted: [] as any[]
}))

vi.mock('../../workers/pyodide.worker?worker', () => ({
  default: class {
    onmessage: ((event: { data: unknown }) => void) | null = null
    constructor() {
      fake.created++
      setTimeout(() => {
        if (fake.startup === 'ok') this.onmessage?.({ data: { type: 'initialized' } })
        if (fake.startup === 'error') this.onmessage?.({ data: { type: 'init-error', error: 'no network' } })
      }, 0)
    }
    postMessage(message: { id: string; python: string }) {
      fake.posted.push(message)
      if (fake.silentRuns) return
      setTimeout(() => this.onmessage?.({ data: { id: message.id, output: fake.output(message.python) } }), 0)
    }
    terminate() {
      fake.terminated++
    }
  }
}))

async function load() {
  vi.resetModules()
  return import('../PyodideService')
}

beforeEach(() => {
  Object.assign(fake, { created: 0, terminated: 0, startup: 'ok', silentRuns: false, posted: [] })
  fake.output = (python: string) => ({ result: null, text: `ran ${python}\n`, error: null })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('describeRun', () => {
  it.each([
    [{ text: '  printed \n', result: 42, error: null }, 'printed'],
    [{ text: '', result: 42, error: null }, '42'],
    [{ text: null, result: { a: [1] }, error: null }, '{\n  "a": [\n    1\n  ]\n}'],
    [
      { text: null, result: { __error__: 'x', details: 'cannot convert' }, error: null },
      'Result Error: cannot convert'
    ],
    [{ text: 'out', result: null, error: 'Traceback\n' }, 'out\n\nTraceback'],
    [{ text: null, result: null, error: ' boom ' }, 'boom'],
    [{ text: '  ', result: undefined, error: null }, 'Execution completed with no output.']
  ])('%j', async (output, shown) => {
    const { describeRun } = await load()
    expect(describeRun(output)).toBe(shown)
  })
})

describe('pyodideService', () => {
  it('starts the worker once and runs scripts in it', async () => {
    const { pyodideService } = await load()
    fake.output = () => ({ result: null, text: 'hi\n', error: null, image: 'data:image/png;base64,AA' })
    expect(await pyodideService.runScript('print("hi")', { x: 1 })).toEqual({
      text: 'hi',
      image: 'data:image/png;base64,AA'
    })
    await pyodideService.runScript('1 + 1')
    expect(fake.created).toBe(1)
    expect(fake.posted[0]).toMatchObject({ python: 'print("hi")', context: { x: 1 } })
  })

  it('shares one start between runs that arrive together', async () => {
    const { pyodideService } = await load()
    const results = await Promise.all([pyodideService.runScript('a'), pyodideService.runScript('b')])
    expect(results.map((result) => result.text)).toEqual(['ran a', 'ran b'])
    expect(fake.created).toBe(1)
  })

  it('reports a failed start and gives up after five', async () => {
    const { pyodideService } = await load()
    fake.startup = 'error'
    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await pyodideService.runScript('x')).text).toBe(
        'Initialization failed: Pyodide initialization failed: no network'
      )
    }
    expect((await pyodideService.runScript('x')).text).toBe(
      'Initialization failed: Pyodide worker initialization failed too many times'
    )
    expect(fake.created).toBe(5)
    expect(fake.terminated).toBe(5)
  })

  it('stops a worker that does not finish loading in 30 seconds', async () => {
    vi.useFakeTimers()
    const { pyodideService } = await load()
    fake.startup = 'silent'
    const result = pyodideService.runScript('x')
    await vi.advanceTimersByTimeAsync(30 * 1000)
    expect((await result).text).toBe('Initialization failed: Pyodide initialization timeout')
    expect(fake.terminated).toBe(1)
  })

  it('reports a run that takes longer than its timeout', async () => {
    vi.useFakeTimers()
    const { pyodideService } = await load()
    const warmUp = pyodideService.runScript('warm up')
    await vi.advanceTimersByTimeAsync(10)
    await warmUp
    fake.silentRuns = true
    const slow = pyodideService.runScript('while True: pass', {}, 1000)
    await vi.advanceTimersByTimeAsync(1000)
    expect(await slow).toEqual({ text: 'Internal error: Python execution timed out' })
  })

  it('answers the main process over IPC', async () => {
    const on = window.electron.ipcRenderer.on as unknown as ReturnType<typeof vi.fn>
    const send = window.electron.ipcRenderer.send as unknown as ReturnType<typeof vi.fn>
    on.mockClear()
    send.mockClear()
    await load()

    const [channel, listener] = on.mock.calls.find((call) => call[0] === 'python-execution-request')!
    expect(channel).toBe('python-execution-request')
    await listener({}, { id: 'r1', script: 'job', context: {}, timeout: 5000 })
    expect(send).toHaveBeenCalledWith('python-execution-response', { id: 'r1', result: 'ran job' })
  })
})
