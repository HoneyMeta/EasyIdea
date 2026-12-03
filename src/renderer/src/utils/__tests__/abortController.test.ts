import { afterEach, describe, expect, it, vi } from 'vitest'

import * as aborts from '../abortController'

afterEach(() => {
  aborts.abortMap.clear()
  aborts.pendingAbortIds.clear()
})

describe('registering abort callbacks', () => {
  it('keeps every callback per id, including duplicates and the empty id', () => {
    const a = vi.fn()
    const b = vi.fn()
    aborts.addAbortController('id', a)
    aborts.addAbortController('id', b)
    aborts.addAbortController('id', a)
    aborts.addAbortController('', b)
    expect(aborts.abortMap.get('id')).toEqual([a, b, a])
    expect(aborts.abortMap.get('')).toEqual([b])
  })

  it('removes one callback, the whole id when it was the last, and tolerates unknown ones', () => {
    const a = vi.fn()
    const b = vi.fn()
    aborts.addAbortController('id', a)
    aborts.addAbortController('id', b)
    aborts.removeAbortController('id', a)
    expect(aborts.abortMap.get('id')).toEqual([b])
    aborts.removeAbortController('id', vi.fn())
    expect(aborts.abortMap.get('id')).toEqual([b])
    aborts.removeAbortController('id', b)
    expect(aborts.abortMap.has('id')).toBe(false)
    expect(() => aborts.removeAbortController('missing', a)).not.toThrow()
  })
})

describe('aborting', () => {
  it('runs and unregisters every callback', () => {
    const a = vi.fn()
    const b = vi.fn()
    aborts.addAbortController('id', a)
    aborts.addAbortController('id', b)
    aborts.abortCompletion('id')
    expect([a.mock.calls.length, b.mock.calls.length]).toEqual([1, 1])
    expect(aborts.abortMap.has('id')).toBe(false)
  })

  it('remembers an early abort and applies it on registration', () => {
    aborts.abortCompletion('late')
    expect(aborts.pendingAbortIds.has('late')).toBe(true)
    const late = vi.fn()
    aborts.addAbortController('late', late)
    expect(late).toHaveBeenCalledTimes(1)
    expect(aborts.pendingAbortIds.has('late')).toBe(false)
    expect(aborts.abortMap.has('late')).toBe(false)
  })

  it('treats an empty callback list as nothing registered', () => {
    aborts.abortMap.set('empty', [])
    expect(() => aborts.abortCompletion('empty')).not.toThrow()
    expect(aborts.abortMap.has('empty')).toBe(true)
    expect(aborts.pendingAbortIds.has('empty')).toBe(true)
  })

  it('aborts only existing registrations with abortCompletionIfExists', () => {
    expect(aborts.abortCompletionIfExists('none')).toBe(false)
    expect(aborts.pendingAbortIds.has('none')).toBe(false)
    const fn = vi.fn()
    aborts.addAbortController('x', fn)
    expect(aborts.abortCompletionIfExists('x')).toBe(true)
    expect(fn).toHaveBeenCalled()
  })

  it('hands out signals that abortCompletion aborts', () => {
    const signal = aborts.readyToAbort('req')
    expect(signal.aborted).toBe(false)
    aborts.abortCompletion('req')
    expect(signal.aborted).toBe(true)
  })
})

describe('abort promises', () => {
  const never = () => new Promise<never>(() => undefined)

  it('rejects with an AbortError at once or when the signal fires', async () => {
    const done = new AbortController()
    done.abort()
    await expect(aborts.createAbortPromise(done.signal, never())).rejects.toMatchObject({
      name: 'AbortError',
      message: 'Operation aborted'
    })

    const later = new AbortController()
    const pending = aborts.createAbortPromise(later.signal, never())
    later.abort()
    await expect(pending).rejects.toThrow('Operation aborted')
  })

  it('stops listening once the guarded promise settles, also when it fails', async () => {
    const controller = new AbortController()
    const removed = vi.spyOn(controller.signal, 'removeEventListener')
    let rejected = false
    aborts.createAbortPromise(controller.signal, Promise.resolve('ok')).catch(() => (rejected = true))
    aborts.createAbortPromise(controller.signal, Promise.reject(new Error('x'))).catch(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(removed).toHaveBeenCalledTimes(2)
    controller.abort()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(rejected).toBe(false)
  })
})
