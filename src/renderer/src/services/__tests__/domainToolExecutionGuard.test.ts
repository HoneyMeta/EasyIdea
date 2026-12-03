import { afterEach, describe, expect, it, vi } from 'vitest'

import { DomainToolTimeoutError, runDomainToolWithGuard } from '../domainToolExecutionGuard'

describe('runDomainToolWithGuard', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns the tool result when it finishes in time', async () => {
    await expect(runDomainToolWithGuard({ toolName: 'references_get_all', run: async () => 42 })).resolves.toBe(42)
  })

  it('fails with a clear message the model can act on when the tool hangs', async () => {
    vi.useFakeTimers()
    const result = runDomainToolWithGuard({
      toolName: 'references_add',
      timeoutMs: 15 * 60_000,
      run: () => new Promise<never>(() => {})
    })
    const assertion = expect(result).rejects.toThrow(DomainToolTimeoutError)
    await vi.advanceTimersByTimeAsync(15 * 60_000)
    await assertion
    await expect(result).rejects.toThrow(/references_add 在 15 分钟内没有完成/)
  })

  it('passes tool errors through unchanged', async () => {
    await expect(
      runDomainToolWithGuard({
        toolName: 'references_add',
        run: async () => {
          throw new Error('boom')
        }
      })
    ).rejects.toThrow('boom')
  })
})
