import path from 'node:path'

import { describe, expect, it, vi } from 'vitest'

// Only path resolution is exercised: nothing exists at these locations and nothing is written. The config
// dir is a plain string on purpose (resolving it inside the mock factory drops the drive letter on Windows).
vi.mock('@main/utils/file', () => ({ getConfigDir: () => '/easyidea-memory-test/config' }))
vi.mock('@logger', () => ({
  loggerService: { withContext: () => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }) }
}))

import { resolveMemoryPath } from '../memory'

describe('resolveMemoryPath', () => {
  const defaultPath = path.join('/easyidea-memory-test/config', 'memory.json')

  it('uses the default memory file when no path is configured', async () => {
    expect(await resolveMemoryPath('')).toBe(defaultPath)
  })

  it('treats the shipped placeholder as "not configured" instead of a path relative to the cwd', async () => {
    expect(await resolveMemoryPath('YOUR_MEMORY_FILE_PATH')).toBe(defaultPath)
  })

  it('keeps a real configured path', async () => {
    const custom = path.resolve('/somewhere/custom-memory.json')
    expect(await resolveMemoryPath(custom)).toBe(custom)
  })
})
