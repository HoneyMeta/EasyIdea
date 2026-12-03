import { rename } from 'node:fs/promises'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { renameWithRetry } from '../renameWithRetry'

vi.mock('node:fs/promises', () => ({ rename: vi.fn() }))

const failure = (code: string) => Object.assign(new Error(`${code}: operation not permitted, rename`), { code })

/** rename() fails with the given errors in turn, then succeeds. */
function failFirst(...errors: Error[]) {
  for (const error of errors) vi.mocked(rename).mockRejectedValueOnce(error)
  vi.mocked(rename).mockResolvedValue(undefined)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(rename).mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('renameWithRetry', () => {
  it('renames at once when nothing holds the file', async () => {
    failFirst()
    await renameWithRetry('/data/a.json.tmp', '/data/a.json')
    expect(rename).toHaveBeenCalledTimes(1)
    expect(rename).toHaveBeenCalledWith('/data/a.json.tmp', '/data/a.json')
  })

  it('waits and tries again after EPERM and EBUSY, then succeeds', async () => {
    failFirst(failure('EPERM'), failure('EBUSY'))
    const done = renameWithRetry('/data/a.json.tmp', '/data/a.json')
    await vi.advanceTimersByTimeAsync(20)
    expect(rename).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(50)
    await done
    expect(rename).toHaveBeenCalledTimes(3)
  })

  it('treats EACCES the same way', async () => {
    failFirst(failure('EACCES'))
    const done = renameWithRetry('/a.tmp', '/a')
    await vi.advanceTimersByTimeAsync(20)
    await done
    expect(rename).toHaveBeenCalledTimes(2)
  })

  it('throws the last error once the retries are used up', async () => {
    vi.mocked(rename).mockRejectedValue(failure('EPERM'))
    const done = renameWithRetry('/a.tmp', '/a')
    const outcome = expect(done).rejects.toMatchObject({ code: 'EPERM' })
    await vi.advanceTimersByTimeAsync(1000)
    await outcome
    expect(rename).toHaveBeenCalledTimes(5)
  })

  it('throws other errors without trying again', async () => {
    vi.mocked(rename).mockRejectedValue(failure('ENOENT'))
    await expect(renameWithRetry('/a.tmp', '/a')).rejects.toMatchObject({ code: 'ENOENT' })
    expect(rename).toHaveBeenCalledTimes(1)
  })
})
