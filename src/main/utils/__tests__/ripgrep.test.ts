import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getRipgrepDir, getRipgrepPath, resetRipgrepPathCache } from '../ripgrep'

vi.unmock('node:fs')
vi.unmock('node:os')
vi.unmock('node:path')

const binaryName = process.platform === 'win32' ? 'rg.exe' : 'rg'

describe('getRipgrepPath', () => {
  const tempDirs: string[] = []
  const originalResourcesPath = process.resourcesPath
  const originalOverride = process.env.EASYIDEA_RIPGREP_PATH
  const originalPath = process.env.PATH

  const makeDir = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ei-rg-'))
    tempDirs.push(dir)
    return dir
  }
  const placeBinary = (dir: string) => {
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, binaryName)
    fs.writeFileSync(file, '')
    return file
  }
  const setResourcesPath = (value: string | undefined) => {
    Object.defineProperty(process, 'resourcesPath', { value, configurable: true, writable: true })
  }

  beforeEach(() => {
    resetRipgrepPathCache()
    delete process.env.EASYIDEA_RIPGREP_PATH
    setResourcesPath(undefined)
    // Keep the project's own build/ripgrep download out of the lookup.
    vi.spyOn(process, 'cwd').mockReturnValue(makeDir())
  })

  afterEach(() => {
    vi.restoreAllMocks()
    setResourcesPath(originalResourcesPath)
    if (originalOverride === undefined) delete process.env.EASYIDEA_RIPGREP_PATH
    else process.env.EASYIDEA_RIPGREP_PATH = originalOverride
    process.env.PATH = originalPath
    resetRipgrepPathCache()
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('prefers the binary shipped in the app resources', () => {
    const resources = makeDir()
    const bundled = placeBinary(path.join(resources, 'ripgrep'))
    setResourcesPath(resources)
    process.env.PATH = path.dirname(placeBinary(path.join(makeDir(), 'bin')))

    expect(getRipgrepPath()).toBe(bundled)
    expect(getRipgrepDir()).toBe(path.join(resources, 'ripgrep'))
  })

  it('honours EASYIDEA_RIPGREP_PATH first', () => {
    const override = placeBinary(makeDir())
    const resources = makeDir()
    placeBinary(path.join(resources, 'ripgrep'))
    setResourcesPath(resources)
    process.env.EASYIDEA_RIPGREP_PATH = override

    expect(getRipgrepPath()).toBe(override)
  })

  it('uses the development download under build/ripgrep', () => {
    const projectRoot = makeDir()
    vi.spyOn(process, 'cwd').mockReturnValue(projectRoot)
    const staged = placeBinary(path.join(projectRoot, 'build', 'ripgrep', `${process.platform}-${process.arch}`))
    process.env.PATH = ''

    expect(getRipgrepPath()).toBe(staged)
  })

  it('falls back to rg on PATH, and to null when there is none', () => {
    const binDir = path.join(makeDir(), 'bin')
    const systemRg = placeBinary(binDir)
    process.env.PATH = binDir
    expect(getRipgrepPath()).toBe(systemRg)

    resetRipgrepPathCache()
    process.env.PATH = makeDir()
    expect(getRipgrepPath()).toBeNull()
    expect(getRipgrepDir()).toBeNull()
  })
})
