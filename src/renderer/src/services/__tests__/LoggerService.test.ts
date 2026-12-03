import { IpcChannel } from '@shared/IpcChannel'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type * as LoggerModule from '../LoggerService'

const invoke = vi.fn()

/** A fresh copy of the real logger (the test setup mocks `@logger`) for the given environment. */
async function realLogger(env: Record<string, string> = {}) {
  vi.stubGlobal('electron', { process: { env }, ipcRenderer: { invoke } })
  vi.resetModules()
  const { loggerService } = await vi.importActual<typeof LoggerModule>('../LoggerService')
  return loggerService
}

const consoleSpies = () => ({
  error: vi.spyOn(console, 'error').mockImplementation(() => {}),
  warn: vi.spyOn(console, 'warn').mockImplementation(() => {}),
  info: vi.spyOn(console, 'info').mockImplementation(() => {}),
  debug: vi.spyOn(console, 'debug').mockImplementation(() => {}),
  log: vi.spyOn(console, 'log').mockImplementation(() => {})
})

let spies: ReturnType<typeof consoleSpies>

beforeEach(() => {
  invoke.mockReset().mockResolvedValue(undefined)
  spies = consoleSpies()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('renderer LoggerService', () => {
  it('prints tagged lines with the module name and sends warnings and errors to the main process', async () => {
    const root = await realLogger()
    root.initWindowSource('mainWindow')
    const log = root.withContext('Chat')
    const detail = { id: 1 }

    log.info('hello', detail)
    log.warn('careful')
    log.error('broken', detail)

    expect(spies.info).toHaveBeenCalledWith('%c<info>', 'color: #32CD32; font-weight: bold', '[Chat] hello', detail)
    expect(spies.error).toHaveBeenCalledWith('%c<error>', 'color: red; font-weight: bold', '[Chat] broken', detail)
    expect(invoke.mock.calls).toEqual([
      [IpcChannel.App_LogToMain, { process: 'renderer', window: 'mainWindow', module: 'Chat' }, 'warn', 'careful', []],
      [
        IpcChannel.App_LogToMain,
        { process: 'renderer', window: 'mainWindow', module: 'Chat' },
        'error',
        'broken',
        [detail]
      ]
    ])
  })

  it('stays at info and up outside development', async () => {
    const log = (await realLogger()).initWindowSource('w').withContext('M')
    log.debug('d')
    log.verbose('v')
    log.silly('s')
    expect(spies.debug).not.toHaveBeenCalled()
    expect(invoke).not.toHaveBeenCalled()
  })

  it('sends a lower line when its last argument asks for it, without that marker', async () => {
    const log = (await realLogger()).initWindowSource('w').withContext('M')
    const marker = { logToMain: true }
    log.info('noted', { a: 1 }, marker)
    expect(spies.info.mock.calls[0].slice(2)).toEqual(['[M] noted', { a: 1 }, marker])
    expect(invoke).toHaveBeenCalledWith(IpcChannel.App_LogToMain, expect.anything(), 'info', 'noted', [{ a: 1 }])
  })

  it('merges context along the chain and sends it only when there is some', async () => {
    const root = (await realLogger()).initWindowSource('w')
    root.withContext('A', { a: 1 }).withContext('B', { b: 2 }).error('x')
    root.withContext('C').error('y')
    expect(invoke.mock.calls[0][1]).toEqual({ process: 'renderer', window: 'w', module: 'B', context: { a: 1, b: 2 } })
    expect(invoke.mock.calls[1][1]).toEqual({ process: 'renderer', window: 'w', module: 'C' })
  })

  it('keeps the first window name and lets loggers made earlier use it', async () => {
    const root = await realLogger()
    const early = root.withContext('Early')
    root.initWindowSource('first')
    root.initWindowSource('second')
    early.error('x')
    expect(spies.warn).toHaveBeenCalledWith(
      '[LoggerService] window source already initialized, current: %s, want to set: %s',
      'first',
      'second'
    )
    expect(invoke.mock.calls[0][1]).toMatchObject({ window: 'first', module: 'Early' })
  })

  it('marks lines from a window that never named itself', async () => {
    const log = (await realLogger()).withContext('M')
    log.error('x')
    expect(spies.error).toHaveBeenCalledWith(
      '[LoggerService] window source not initialized, please initialize window source first'
    )
    expect(invoke.mock.calls[0][1]).toMatchObject({ window: 'UNKNOWN' })
  })

  it('does not throw when a line cannot be sent', async () => {
    const log = (await realLogger()).initWindowSource('w')
    invoke.mockImplementation(() => {
      throw new Error('An object could not be cloned')
    })
    expect(() => log.error('x', { fn: () => 1 })).not.toThrow()
  })

  describe('in development', () => {
    it('prints every level', async () => {
      const log = (await realLogger({ NODE_ENV: 'development' })).initWindowSource('w').withContext('M')
      log.silly('s')
      log.debug('d')
      expect(spies.debug.mock.calls.map((call) => call[0])).toEqual(['%c<silly>', '%c<debug>'])
    })

    it('narrows the console to a level and to modules from the environment', async () => {
      const root = await realLogger({
        NODE_ENV: 'development',
        CSLOGGER_RENDERER_LEVEL: 'warn',
        CSLOGGER_RENDERER_SHOW_MODULES: ' Shown , Other '
      })
      root.initWindowSource('w')
      expect(spies.log).toHaveBeenCalledTimes(2)

      root.withContext('Shown').info('below the level')
      root.withContext('Hidden').error('other module')
      root.withContext('Shown').error('kept')
      root.error('no module')

      expect(spies.info).not.toHaveBeenCalled()
      expect(invoke.mock.calls.map((call) => call[3])).toEqual(['kept', 'no module'])
    })
  })
})
