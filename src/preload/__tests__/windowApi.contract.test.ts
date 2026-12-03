/**
 * The preload bridge is a contract between the two processes: every `window.api` function must keep
 * its name, send the same IPC message (method, channel, arguments) and subscribe/unsubscribe its
 * listeners the same way. This test drives every function with sample arguments against a fake
 * ipcRenderer and compares the transcript with the recorded one (__snapshots__/windowApi.contract.txt).
 * When a change to the bridge is intended, review the diff and update the file with `vitest -u`.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'

type Listener = (...args: unknown[]) => unknown

const bridge = vi.hoisted(() => {
  const transcript: unknown[] = []
  const registered: Array<{ channel: string; listener: Listener }> = []
  const exposed: Array<[string, unknown]> = []
  /** Stable labels for the values a transcript may contain. */
  const labels = new WeakMap<object, string>()
  const label = (value: object, name: string) => (labels.set(value, name), value)
  const show = (value: unknown): unknown => {
    if (value === undefined) return '<undefined>'
    if (value === null || typeof value !== 'object') return typeof value === 'function' ? '<function>' : value
    const known = labels.get(value)
    if (known) return `<${known}>`
    if (Array.isArray(value)) return value.map(show)
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, show(v)]))
  }
  const ipcRenderer = {
    invoke: (channel: string, ...args: unknown[]) => {
      transcript.push(['invoke', channel, ...args.map(show)])
      return Promise.resolve({ answeredOn: channel })
    },
    send: (channel: string, ...args: unknown[]) => {
      transcript.push(['send', channel, ...args.map(show)])
    },
    sendSync: (channel: string, ...args: unknown[]) => {
      transcript.push(['sendSync', channel, ...args.map(show)])
      return { language: 'zh-CN', source: 'system' }
    },
    on: (channel: string, listener: Listener) => {
      registered.push({ channel, listener })
      transcript.push(['on', channel])
      return ipcRenderer
    },
    // Electron's `off` is an alias of `removeListener`; both are recorded as one step.
    off: (channel: string, listener: Listener) => unsubscribe(channel, listener),
    removeListener: (channel: string, listener: Listener) => unsubscribe(channel, listener)
  }
  function unsubscribe(channel: string, listener: Listener) {
    const index = registered.findIndex((entry) => entry.channel === channel && entry.listener === listener)
    transcript.push(['unsubscribe', channel, index >= 0 ? 'same listener' : 'UNKNOWN listener'])
    if (index >= 0) registered.splice(index, 1)
    return ipcRenderer
  }
  label(ipcRenderer, 'ipcRenderer')
  const electronAPI = label({ toolkit: true }, 'electronAPI')
  return { transcript, registered, exposed, label, show, ipcRenderer, electronAPI }
})

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: (name: string, value: unknown) => bridge.exposed.push([name, value]) },
  ipcRenderer: bridge.ipcRenderer,
  shell: {
    openExternal: (...args: unknown[]) => {
      bridge.transcript.push(['shell.openExternal', ...args.map(bridge.show)])
      return Promise.resolve()
    }
  },
  webUtils: {
    getPathForFile: (file: unknown) => {
      bridge.transcript.push(['webUtils.getPathForFile', bridge.show(file)])
      return '/picked/file'
    }
  }
}))
vi.mock('@electron-toolkit/preload', () => ({ electronAPI: bridge.electronAPI }))

/** A stand-in for an object argument: any property reads as `<name>.<property>`. */
function sampleObject(name: string): object {
  const target = {}
  const proxy = new Proxy(target, {
    get: (_target, property) => {
      if (typeof property === 'symbol') return undefined
      if (property === 'then') return undefined
      if (property === 'arrayBuffer') return async () => bridge.label({ bytes: true }, `${name}.bytes`)
      return `${name}.${property}`
    }
  })
  bridge.label(proxy, name)
  return proxy
}

type Entry = { path: string; value: unknown }

function functionsOf(node: unknown, prefix = ''): Entry[] {
  if (typeof node === 'function') return [{ path: prefix, value: node }]
  if (!node || typeof node !== 'object') return [{ path: prefix, value: node }]
  return Object.keys(node)
    .sort()
    .flatMap((key) => functionsOf((node as Record<string, unknown>)[key], prefix ? `${prefix}.${key}` : key))
}

/** Calls `fn` and records what reached the fake bridge, what came back and how listeners behave. */
async function drive(fn: Listener, args: unknown[]): Promise<unknown[]> {
  bridge.transcript.length = 0
  const before = bridge.registered.length
  const received: unknown[] = []
  const callArgs = args.map((arg) =>
    arg === CALLBACK ? (...got: unknown[]) => void received.push(got.map(bridge.show)) : arg
  )
  const steps: unknown[] = []
  let raw: unknown
  let result: unknown
  try {
    raw = fn(...callArgs)
    if (raw instanceof Promise) result = ['resolves', bridge.show(await raw)]
    else result = typeof raw === 'function' ? 'returns an unsubscribe function' : ['returns', bridge.show(raw)]
  } catch (error) {
    result = ['throws', (error as Error).message]
  }
  steps.push(...bridge.transcript.splice(0), { result })
  // When a callback was passed, fire every listener this call registered with a few payload shapes.
  const fired = args.includes(CALLBACK) ? bridge.registered.slice(before) : []
  for (const { channel, listener } of fired) {
    for (const payload of [{ answer: 42 }, 'text', ['a', 'b'], undefined]) {
      received.length = 0
      let outcome: unknown = 'ok'
      try {
        listener({ sender: 'event' }, payload)
      } catch (error) {
        outcome = ['throws', (error as Error).message]
      }
      steps.push({ fired: channel, payload: bridge.show(payload), callbackGot: [...received], outcome })
    }
  }
  if (typeof raw === 'function') {
    // The unsubscribe function's own return value is not part of the contract; callers ignore it.
    ;(raw as Listener)()
    steps.push({ unsubscribed: bridge.transcript.splice(0) })
  }
  bridge.registered.length = before
  return steps
}

const CALLBACK = Symbol('callback')

let api: Record<string, unknown>

beforeAll(async () => {
  Object.defineProperty(process, 'contextIsolated', { value: true, configurable: true })
  await import('../index')
  api = Object.fromEntries(bridge.exposed)['api'] as Record<string, unknown>
})

describe('window.api contract', () => {
  it('exposes the toolkit API as `electron` and the app API as `api`, in that order', () => {
    expect(
      bridge.exposed.map(([name, value]) => [name, name === 'electron' ? bridge.show(value) : typeof value])
    ).toEqual([
      ['electron', '<electronAPI>'],
      ['api', 'object']
    ])
  })

  it('keeps every function, channel, argument and listener as recorded', async () => {
    const record: Record<string, unknown> = {}
    for (const { path, value } of functionsOf(api)) {
      if (typeof value !== 'function') {
        record[path] = { notAFunction: bridge.show(value) }
        continue
      }
      const fn = value as Listener
      record[path] = {
        noArgs: await drive(fn, []),
        strings: await drive(fn, ['s0', 's1', 's2', 's3', 's4', 's5', 's6']),
        objects: await drive(
          fn,
          [0, 1, 2, 3, 4, 5].map((i) => sampleObject(`arg${i}`))
        ),
        nulls: await drive(fn, [null, null, null, null]),
        callback: await drive(fn, [CALLBACK, 's1', 's2'])
      }
    }
    // one function per line keeps the file reviewable in a diff
    const lines = Object.entries(record).map(([path, steps]) => `${JSON.stringify(path)}: ${JSON.stringify(steps)}`)
    const text = ['{', lines.join(',\n'), '}', ''].join('\n')
    await expect(text).toMatchFileSnapshot('./__snapshots__/windowApi.contract.txt')
  })
})
