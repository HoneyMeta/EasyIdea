import type { PythonRuntimeInfo } from '@shared/pythonRuntime'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../ConfigManager', () => ({ configManager: { get: vi.fn(() => null), set: vi.fn() } }))

import { pythonRuntimeService } from '../PythonRuntimeService'

const slashes = (value: string | undefined) => value?.replace(/\\/g, '/')

function readyRuntime(source: 'bundled' | 'custom'): PythonRuntimeInfo {
  return {
    source,
    health: 'ready',
    version: '3.13.12',
    executablePath: '/runtime/bin/python3',
    runtimeRoot: '/runtime',
    managedRoot: '/mock/userData/python-runtime',
    bundledVersion: '3.13.12',
    configuredCustomPath: source === 'custom' ? '/runtime/bin/python3' : null,
    message: null
  }
}

describe('PythonRuntimeService.buildProcessEnv', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('sends the bytecode cache of the bundled python to userData', async () => {
    vi.spyOn(pythonRuntimeService, 'getRuntimeInfo').mockResolvedValue(readyRuntime('bundled'))

    const env = await pythonRuntimeService.buildProcessEnv({ PYTHONUTF8: '1' })

    // the electron mock reports /mock/userData
    expect(slashes(env.PYTHONPYCACHEPREFIX)).toBe('/mock/userData/python-pycache')
    expect(env.PYTHONHOME).toBe('/runtime')
    expect(env.PYTHONUTF8).toBe('1')
  })

  it('does the same for a python the user chose, which also runs the scripts shipped in the app', async () => {
    vi.spyOn(pythonRuntimeService, 'getRuntimeInfo').mockResolvedValue(readyRuntime('custom'))

    const env = await pythonRuntimeService.buildProcessEnv({})

    expect(slashes(env.PYTHONPYCACHEPREFIX)).toBe('/mock/userData/python-pycache')
    expect(env.PYTHONHOME).toBeUndefined()
  })

  it('keeps a cache folder the caller already set', async () => {
    vi.spyOn(pythonRuntimeService, 'getRuntimeInfo').mockResolvedValue(readyRuntime('bundled'))

    const env = await pythonRuntimeService.buildProcessEnv({ PYTHONPYCACHEPREFIX: '/elsewhere' })

    expect(env.PYTHONPYCACHEPREFIX).toBe('/elsewhere')
  })
})
