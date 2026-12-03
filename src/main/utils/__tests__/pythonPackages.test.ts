import fs from 'node:fs'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { applyPythonBytecodeCache, getBundledPythonPackagesDir } from '../pythonPackages'

const slashes = (value: string | null) => value?.replace(/\\/g, '/') ?? null

/** Only these folders exist (fs is stubbed for main tests). */
function foldersThatExist(...dirs: string[]) {
  vi.mocked(fs.statSync).mockImplementation(((candidate: fs.PathLike) => {
    if (dirs.includes(slashes(String(candidate)) as string)) return { isDirectory: () => true }
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
  }) as unknown as typeof fs.statSync)
}

describe('getBundledPythonPackagesDir', () => {
  const originalResourcesPath = process.resourcesPath
  const originalDefaultApp = process.defaultApp
  const setResourcesPath = (value: string | undefined) =>
    Object.defineProperty(process, 'resourcesPath', { value, configurable: true, writable: true })
  // true when Electron runs the app from source (pnpm dev), unset in a packaged app
  const setDefaultApp = (value: boolean | undefined) =>
    Object.defineProperty(process, 'defaultApp', { value, configurable: true, writable: true })

  beforeEach(() => {
    vi.spyOn(process, 'cwd').mockReturnValue('/repo')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    setResourcesPath(originalResourcesPath)
    setDefaultApp(originalDefaultApp)
  })

  it('uses the folder shipped next to the packaged app', () => {
    setResourcesPath('/app/resources')
    foldersThatExist('/app/resources/python-packages', '/repo/build/mineru-runtime/python-packages')
    expect(slashes(getBundledPythonPackagesDir())).toBe('/app/resources/python-packages')
  })

  it('uses the build folder the packages are copied from when running from the source tree', () => {
    // pnpm dev: resourcesPath is Electron's own folder, which has no python-packages
    setDefaultApp(true)
    setResourcesPath('/repo/node_modules/electron/dist/resources')
    foldersThatExist('/repo/build/mineru-runtime/python-packages')
    expect(slashes(getBundledPythonPackagesDir())).toBe('/repo/build/mineru-runtime/python-packages')
  })

  it('never takes a folder from the working directory in a packaged app', () => {
    // a packaged app can be started from any folder; one planted there must not reach the Python path
    setDefaultApp(undefined)
    setResourcesPath('/app/resources')
    foldersThatExist('/repo/build/mineru-runtime/python-packages')
    expect(getBundledPythonPackagesDir()).toBeNull()
  })

  it('is null when neither folder exists', () => {
    setDefaultApp(true)
    setResourcesPath('/repo/node_modules/electron/dist/resources')
    foldersThatExist()
    expect(getBundledPythonPackagesDir()).toBeNull()
  })
})

describe('applyPythonBytecodeCache', () => {
  it('sends the bytecode cache to a folder under userData, out of the app', () => {
    const env: Record<string, string | undefined> = { PATH: '/usr/bin' }
    applyPythonBytecodeCache(env, '/data/EasyIdea')
    expect(slashes(env.PYTHONPYCACHEPREFIX ?? null)).toBe('/data/EasyIdea/python-pycache')
    expect(env.PATH).toBe('/usr/bin')
  })

  it('keeps a cache folder the environment already names', () => {
    const env: Record<string, string | undefined> = { PYTHONPYCACHEPREFIX: '/home/me/.pycache' }
    applyPythonBytecodeCache(env, '/data/EasyIdea')
    expect(env.PYTHONPYCACHEPREFIX).toBe('/home/me/.pycache')
  })
})
