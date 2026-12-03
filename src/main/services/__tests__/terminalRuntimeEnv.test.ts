import path from 'node:path'

import type * as ChildEnv from '@main/services/opencode/childEnv'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.unmock('node:path')

const execFileMock = vi.hoisted(() => vi.fn())
const getRuntimeInfoMock = vi.hoisted(() => vi.fn())

vi.mock('node:child_process', () => ({ execFile: execFileMock }))
vi.mock('@main/services/PythonRuntimeService', () => ({
  pythonRuntimeService: { getRuntimeInfo: getRuntimeInfoMock }
}))
vi.mock('@main/services/opencode/childEnv', async () => {
  const actual = await vi.importActual<typeof ChildEnv>('@main/services/opencode/childEnv')
  return { ...actual, applyBundledToolPaths: vi.fn() }
})

const bundledPython = path.join('C:', 'EasyIdea', 'python-runtime', 'python.exe')
const sep = process.platform === 'win32' ? ';' : ':'

function mockSystemPython(result: { error?: Error; stdout?: string; stderr?: string }) {
  execFileMock.mockImplementation((_file, _args, _options, callback) => {
    callback(result.error ?? null, result.stdout ?? '', result.stderr ?? '')
  })
}

async function loadModule() {
  vi.resetModules()
  return import('../terminalRuntimeEnv')
}

describe('buildTerminalRuntimeEnv', () => {
  beforeEach(() => {
    execFileMock.mockReset()
    getRuntimeInfoMock.mockReset()
    getRuntimeInfoMock.mockResolvedValue({ health: 'ready', executablePath: bundledPython })
  })

  it('keeps the user python first when it works', async () => {
    mockSystemPython({ stdout: 'Python 3.11.9' })
    const { buildTerminalRuntimeEnv } = await loadModule()

    const env = await buildTerminalRuntimeEnv({ PATH: 'C:/conda' })

    expect(env.PATH).toBe('C:/conda')
    expect(env.EASYIDEA_PYTHON).toBe(bundledPython)
  })

  it('puts the bundled python first when the system python cannot run', async () => {
    // Windows Store placeholder / launcher pointing at an uninstalled Python
    mockSystemPython({ error: Object.assign(new Error('exit 9009'), { code: 9009 }) })
    const { buildTerminalRuntimeEnv } = await loadModule()

    const env = await buildTerminalRuntimeEnv({ PATH: 'C:/WindowsApps' })

    expect(env.PATH).toBe(`${path.dirname(bundledPython)}${sep}C:/WindowsApps`)
  })

  it('probes the system python only once per app session', async () => {
    mockSystemPython({ stdout: 'Python 3.12.1' })
    const { buildTerminalRuntimeEnv } = await loadModule()

    await buildTerminalRuntimeEnv({ PATH: 'a' })
    await buildTerminalRuntimeEnv({ PATH: 'b' })

    expect(execFileMock).toHaveBeenCalledTimes(1)
  })

  it('keeps the bytecode of the bundled python out of the app folder', async () => {
    mockSystemPython({ stdout: 'Python 3.11.9' })
    getRuntimeInfoMock.mockResolvedValue({ health: 'ready', source: 'bundled', executablePath: bundledPython })
    const { buildTerminalRuntimeEnv } = await loadModule()

    const env = await buildTerminalRuntimeEnv({ PATH: 'C:/conda' })

    expect(env.PYTHONPYCACHEPREFIX).toBe(path.join('/mock/userData', 'python-pycache'))
  })

  it('does not move the bytecode of a python the user chose', async () => {
    mockSystemPython({ stdout: 'Python 3.11.9' })
    getRuntimeInfoMock.mockResolvedValue({ health: 'ready', source: 'custom', executablePath: 'C:/conda/python.exe' })
    const { buildTerminalRuntimeEnv } = await loadModule()

    const env = await buildTerminalRuntimeEnv({ PATH: 'C:/conda' })

    expect(env.PYTHONPYCACHEPREFIX).toBeUndefined()
  })

  it('leaves the environment alone when the bundled runtime is not ready', async () => {
    mockSystemPython({ error: new Error('not found') })
    getRuntimeInfoMock.mockResolvedValue({ health: 'missing' })
    const { buildTerminalRuntimeEnv } = await loadModule()

    const env = await buildTerminalRuntimeEnv({ PATH: 'C:/bin' })

    expect(env.PATH).toBe('C:/bin')
    expect(env.EASYIDEA_PYTHON).toBeUndefined()
  })
})
