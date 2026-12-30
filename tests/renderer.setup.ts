/**
 * Setup for the `renderer` vitest project (jsdom): jest-dom matchers, styled-components snapshots, stubs for
 * the logger, the preload bridge and a few libraries, and the browser APIs jsdom lacks.
 */
import '@testing-library/jest-dom/vitest'

import { createRequire } from 'node:module'
import { styleSheetSerializer } from 'jest-styled-components/serializer'
import { expect, vi } from 'vitest'

// Some dependencies still reach for buffer.SlowBuffer, which newer Node versions dropped.
const nodeBuffer = createRequire(import.meta.url)('buffer')
nodeBuffer.SlowBuffer ??= nodeBuffer.Buffer

expect.addSnapshotSerializer(styleSheetSerializer)

const uuids = vi.hoisted(() => ({ issued: 0 }))

vi.mock('@logger', async () => (await import('./__mocks__/logger')).loggerModule)

// plotly.js-dist-min needs canvas and URL.createObjectURL while loading; nothing in jsdom provides them.
vi.mock('plotly.js-dist-min', () => ({ default: {} }))

// Predictable ids: test-uuid-1, test-uuid-2, ...
vi.mock('uuid', () => ({ v4: () => `test-uuid-${++uuids.issued}` }))

vi.mock('axios', () => ({
  default: {
    get: vi.fn().mockResolvedValue({ data: {} }),
    post: vi.fn().mockResolvedValue({ data: {} })
  },
  isAxiosError: (error: unknown): error is { isAxiosError?: boolean } =>
    Boolean((error as { isAxiosError?: boolean } | undefined)?.isAxiosError)
}))

// The preload bridge: IPC is silent and files read as an empty JSON list unless a test says otherwise.
vi.stubGlobal('electron', {
  ipcRenderer: { on: vi.fn(), send: vi.fn(), invoke: vi.fn().mockResolvedValue(undefined) }
})
vi.stubGlobal('api', { file: { read: vi.fn().mockResolvedValue('[]') } })

// No test reaches the network: a page that loads something (a site icon, say) would depend on the connection.
// Assigned rather than stubbed, so that vi.unstubAllGlobals() in a test does not bring the real one back.
const realFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input)
  if (/^(data|blob):/.test(url)) return realFetch(input, init)
  throw new TypeError(`Tests have no network: ${url}`)
}

function memoryStorage(): Storage {
  const entries = new Map<string, string>()
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => void entries.set(key, String(value)),
    removeItem: (key) => void entries.delete(key),
    clear: () => entries.clear(),
    key: (index) => [...entries.keys()][index] ?? null,
    get length() {
      return entries.size
    }
  }
}

if (typeof globalThis.localStorage?.getItem !== 'function') {
  const storage = memoryStorage()
  vi.stubGlobal('localStorage', storage)
  if (typeof window !== 'undefined') Object.defineProperty(window, 'localStorage', { value: storage })
}

if (typeof window !== 'undefined') {
  if (typeof window.matchMedia !== 'function') {
    // Nothing ever matches: components see the default (light, wide-screen) layout.
    Object.defineProperty(window, 'matchMedia', {
      value: (media: string) => ({
        media,
        matches: false,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false
      })
    })
  }

  // jsdom throws "not implemented" for the pseudo-element argument; ignore it.
  const computedStyle = window.getComputedStyle.bind(window)
  Object.defineProperty(window, 'getComputedStyle', { value: (element: Element) => computedStyle(element) })

  // jsdom does no SVG layout. The resize-observer polyfill behind antd popups measures an SVG target with
  // getBBox in an animation frame; without it that frame throws after the test that opened the popup.
  const svgGraphics = window.SVGGraphicsElement
  if (typeof svgGraphics === 'function' && typeof svgGraphics.prototype.getBBox !== 'function') {
    Object.defineProperty(svgGraphics.prototype, 'getBBox', {
      configurable: true,
      value: () => ({ x: 0, y: 0, width: 0, height: 0 })
    })
  }
}
