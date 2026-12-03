/**
 * Recorders for what the settings screens send out of the React tree: preload calls
 * (`window.api.*`), toasts, modals and navigation.
 */

type Impl = (...args: any[]) => unknown

/** Every `window.api.<path>(...args)` call, in order. */
export const apiCalls: [string, ...unknown[]][] = []
/** toast.*, modal.*, navigate and clipboard calls, in order. */
export const uiCalls: [string, ...unknown[]][] = []

const apiImpls = new Map<string, Impl>()

/** Makes `window.api.<path>` answer with `impl` instead of resolving to undefined. */
export function onApi(path: string, impl: Impl) {
  apiImpls.set(path, impl)
}

const isListener = (path: string) => /^on[A-Z]/.test(path.split('.').pop() ?? '')

function apiNode(path: string): unknown {
  return new Proxy(function apiFunction() {}, {
    get(_target, property) {
      if (typeof property === 'symbol' || property === 'then') return undefined
      return apiNode(path ? `${path}.${property}` : property)
    },
    apply(_target, _self, args) {
      apiCalls.push([path, ...args])
      const impl = apiImpls.get(path)
      if (impl) return impl(...args)
      return isListener(path) ? () => undefined : Promise.resolve(undefined)
    }
  })
}

export type ModalAnswer = 'ok' | 'cancel' | 'none'
let modalAnswer: ModalAnswer = 'ok'

/** What a confirm dialog does when it opens: run onOk, run onCancel, or wait forever. */
export function answerConfirmWith(answer: ModalAnswer) {
  modalAnswer = answer
}

const plain = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? value : typeof value)

function recordModal(kind: string) {
  return (config: { title?: unknown; content?: unknown; onOk?: () => unknown; onCancel?: () => unknown }) => {
    uiCalls.push([`modal.${kind}`, plain(config.title), plain(config.content)])
    if (kind === 'confirm') {
      queueMicrotask(() => {
        if (modalAnswer === 'ok') void config.onOk?.()
        if (modalAnswer === 'cancel') void config.onCancel?.()
      })
    }
    return { destroy: () => undefined, update: () => undefined }
  }
}

function recordToast(kind: string) {
  return (message: unknown) => {
    uiCalls.push([`toast.${kind}`, typeof message === 'object' && message ? { ...message } : message])
  }
}

export const clipboardWrites: string[] = []

let computedStylePatched = false

/**
 * jsdom's selector engine (nwsapi) throws on some antd `:has()` rules when an element carries a
 * Tailwind class with brackets (`mb-[5px]`); browsers do not. A failed lookup reads as no style.
 */
function tolerateStyleLookups() {
  if (computedStylePatched) return
  computedStylePatched = true
  const lookup = window.getComputedStyle.bind(window)
  Object.defineProperty(window, 'getComputedStyle', {
    configurable: true,
    value: (element: Element, pseudo?: string | null) => {
      try {
        return lookup(element, pseudo)
      } catch {
        return document.createElement('div').style
      }
    }
  })
}

/** Installs fresh recorders on window; call it in beforeEach. */
/** jsdom has no ResizeObserver; components that measure themselves get one that never reports. */
class SilentResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

export function installWindowStubs() {
  tolerateStyleLookups()
  if (typeof (globalThis as any).ResizeObserver === 'undefined')
    (globalThis as any).ResizeObserver = SilentResizeObserver
  apiCalls.length = 0
  uiCalls.length = 0
  clipboardWrites.length = 0
  apiImpls.clear()
  modalAnswer = 'ok'
  const target = window as any
  target.api = apiNode('')
  target.toast = Object.fromEntries(
    ['success', 'error', 'info', 'warning', 'loading'].map((kind) => [kind, recordToast(kind)])
  )
  target.modal = Object.fromEntries(
    ['confirm', 'error', 'info', 'success', 'warning'].map((kind) => [kind, recordModal(kind)])
  )
  target.navigate = (to: string) => uiCalls.push(['navigate', to])
  target.open = (url: string, where?: string) => uiCalls.push(['window.open', url, where])
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (text: string) => void clipboardWrites.push(text) }
  })
}
