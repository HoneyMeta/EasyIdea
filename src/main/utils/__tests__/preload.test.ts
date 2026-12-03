import { existsSync } from 'fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { resolvePreloadPath } from '../preload'

vi.mock('fs', () => ({
  existsSync: vi.fn()
}))

const mockedExistsSync = vi.mocked(existsSync)
const toPortablePath = (value: string) => value.replace(/\\/g, '/')

describe('resolvePreloadPath', () => {
  beforeEach(() => {
    mockedExistsSync.mockReset()
  })

  it('prefers the electron-vite .mjs preload output', () => {
    mockedExistsSync.mockImplementation((candidate) => String(candidate).endsWith('index.mjs'))

    const result = resolvePreloadPath()

    expect(toPortablePath(result)).toMatch(/\/preload\/index\.mjs$/)
    expect(mockedExistsSync).toHaveBeenCalledTimes(1)
  })

  it('falls back to .js for older preload builds', () => {
    mockedExistsSync.mockImplementation((candidate) => String(candidate).endsWith('index.js'))

    const result = resolvePreloadPath('index')

    expect(toPortablePath(result)).toMatch(/\/preload\/index\.js$/)
    expect(
      mockedExistsSync.mock.calls.map(([candidate]) => toPortablePath(String(candidate)).split('/').pop())
    ).toEqual(['index.mjs', 'index.js'])
  })

  it('returns the .mjs candidate when no preload file exists yet', () => {
    mockedExistsSync.mockReturnValue(false)

    const result = resolvePreloadPath('index')

    expect(toPortablePath(result)).toMatch(/\/preload\/index\.mjs$/)
  })
})
