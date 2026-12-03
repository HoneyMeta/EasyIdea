import { beforeEach, describe, expect, it, vi } from 'vitest'

const windowRef = vi.hoisted(() => ({ current: null as Electron.BrowserWindow | null }))

vi.mock('../WindowService', () => ({ windowService: { getMainWindow: () => windowRef.current } }))

const READY_PROBE =
  "Boolean(window.store && typeof window.store.getState === 'function' && typeof window.store.dispatch === 'function' && window.__easyideaReduxStoreReady === true)"

function fakeWindow(run: (script: string) => unknown) {
  const executeJavaScript = vi.fn(async (script: string) => run(script))
  windowRef.current = {
    isDestroyed: () => false,
    webContents: { executeJavaScript, isDestroyed: () => false }
  } as unknown as Electron.BrowserWindow
  return executeJavaScript
}

describe('ReduxService', () => {
  beforeEach(() => {
    vi.resetModules()
    windowRef.current = null
  })

  it('treats a store the renderer already flagged as ready and reads from it', async () => {
    const run = fakeWindow((script) => {
      if (script === READY_PROBE) return true
      if (script.includes('const state = window.store.getState()')) return { language: 'zh-CN' }
      return undefined
    })
    const { ReduxService } = await import('../ReduxService')

    await expect(new ReduxService().select('state.settings')).resolves.toEqual({ language: 'zh-CN' })
    expect(run).toHaveBeenCalledWith(READY_PROBE, true)
    expect(run.mock.calls.at(-1)?.[0]).toContain('return state.settings;')
  })

  it('dispatches the action as JSON', async () => {
    const run = fakeWindow((script) => script === READY_PROBE)
    const { ReduxService } = await import('../ReduxService')

    await new ReduxService().dispatch({ type: 'settings/setLanguage', payload: 'en-US' })
    expect(run).toHaveBeenLastCalledWith('window.store.dispatch({"type":"settings/setLanguage","payload":"en-US"})')
  })
})
