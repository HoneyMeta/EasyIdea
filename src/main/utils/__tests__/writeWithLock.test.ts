import { open, rename, stat, unlink, writeFile } from 'node:fs/promises'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { writeWithLock } from '../file'

vi.mock('node:fs/promises', () => ({
  access: vi.fn(),
  open: vi.fn(),
  readdir: vi.fn(),
  readFile: vi.fn(),
  rename: vi.fn(),
  stat: vi.fn(),
  unlink: vi.fn(),
  writeFile: vi.fn()
}))

const close = vi.fn(async () => undefined)
const lockTaken = () => Object.assign(new Error('exists'), { code: 'EEXIST' })

/** open() fails with EEXIST for the first `busyTimes` calls, then hands out a handle. */
function lockBusyFor(busyTimes: number) {
  let calls = 0
  vi.mocked(open).mockImplementation((async () => {
    calls += 1
    if (calls <= busyTimes) throw lockTaken()
    return { close }
  }) as unknown as typeof open)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  lockBusyFor(0)
  vi.mocked(writeFile).mockResolvedValue(undefined)
  vi.mocked(rename).mockResolvedValue(undefined)
  vi.mocked(unlink).mockResolvedValue(undefined)
  vi.mocked(stat).mockResolvedValue({ mtimeMs: Date.now() } as Awaited<ReturnType<typeof stat>>)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('writeWithLock', () => {
  it('takes the lock, writes through the temp file and releases the lock', async () => {
    await writeWithLock('/data/state.json', '{}', { atomic: true, tempPath: '/data/state.json.tmp', encoding: 'utf-8' })

    expect(open).toHaveBeenCalledWith('/data/state.json.lock', 'wx')
    expect(close).toHaveBeenCalled()
    expect(writeFile).toHaveBeenCalledWith('/data/state.json.tmp', '{}', { encoding: 'utf-8' })
    expect(rename).toHaveBeenCalledWith('/data/state.json.tmp', '/data/state.json')
    expect(unlink).toHaveBeenCalledWith('/data/state.json.lock')
  })

  it('writes in place when not atomic and still releases the lock on failure', async () => {
    vi.mocked(writeFile).mockRejectedValueOnce(new Error('disk full'))

    await expect(writeWithLock('/data/a.txt', 'x')).rejects.toThrow('disk full')
    expect(writeFile).toHaveBeenCalledWith('/data/a.txt', 'x', {})
    expect(rename).not.toHaveBeenCalled()
    expect(unlink).toHaveBeenCalledWith('/data/a.txt.lock')
  })

  it('waits and tries again while another writer holds the lock', async () => {
    lockBusyFor(1)

    const pending = writeWithLock('/data/a.txt', 'x', { retries: 1, retryDelayMs: 25, lockStaleMs: 0 })
    await vi.advanceTimersByTimeAsync(25)
    await pending

    expect(open).toHaveBeenCalledTimes(2)
    expect(writeFile).toHaveBeenCalledTimes(1)
  })

  it('gives up after the allowed retries', async () => {
    lockBusyFor(10)

    const pending = writeWithLock('/data/a.txt', 'x', { retries: 2, retryDelayMs: 5, lockStaleMs: 0 })
    const outcome = expect(pending).rejects.toMatchObject({ code: 'EEXIST' })
    await vi.advanceTimersByTimeAsync(50)
    await outcome

    expect(open).toHaveBeenCalledTimes(3)
    expect(writeFile).not.toHaveBeenCalled()
  })

  it('removes an abandoned lock and retries without waiting', async () => {
    vi.setSystemTime(new Date('2025-06-01T00:00:00Z'))
    vi.mocked(stat).mockResolvedValue({ mtimeMs: 0 } as Awaited<ReturnType<typeof stat>>)
    lockBusyFor(1)

    await writeWithLock('/data/a.txt', 'x', { retries: 1, lockStaleMs: 1000 })

    expect(unlink).toHaveBeenCalledWith('/data/a.txt.lock')
    expect(open).toHaveBeenCalledTimes(2)
  })
})
