import { afterEach, describe, expect, it, vi } from 'vitest'

import * as utils from '../index'

vi.mock('@renderer/store', () => ({ default: { getState: () => ({ llm: { settings: {} } }) } }))

afterEach(() => {
  vi.useRealTimers()
})

describe('general helpers', () => {
  it('runs async functions and propagates their errors', async () => {
    let ran = false
    await utils.runAsyncFunction(async () => {
      ran = true
    })
    expect(ran).toBe(true)
    await expect(
      utils.runAsyncFunction(async () => {
        throw new Error('Test error')
      })
    ).rejects.toThrow('Test error')
  })

  it('waits the given number of seconds', async () => {
    vi.useFakeTimers()
    const waiting = utils.delay(2)
    vi.advanceTimersByTime(2000)
    await expect(waiting).resolves.toBe(true)
  })

  it('accepts proxy URLs with a scheme', () => {
    expect(utils.isValidProxyUrl('http://localhost')).toBe(true)
    expect(utils.isValidProxyUrl('socks5://127.0.0.1:1080')).toBe(true)
    expect(utils.isValidProxyUrl('localhost')).toBe(false)
    expect(utils.isValidProxyUrl('127.0.0.1:1080')).toBe(false)
    expect(utils.isValidProxyUrl('')).toBe(false)
  })

  it('removes deep-equal duplicates', () => {
    expect(utils.uniqueObjectArray([{ a: 1 }, { a: 1 }, { a: 2 }])).toEqual([{ a: 1 }, { a: 2 }])
  })

  it('reads user-selected model capabilities', () => {
    const model = { id: 'm', capabilities: [{ type: 'vision', isUserSelected: true }] } as any
    expect(utils.isUserSelectedModelType(model, 'vision')).toBe(true)
    expect(utils.isUserSelectedModelType(model, 'reasoning')).toBeUndefined()
  })
})

describe('modal confirmation', () => {
  it('resolves with the button the user pressed', async () => {
    const confirm = vi.fn()
    Object.defineProperty(window, 'modal', { value: { confirm }, writable: true, configurable: true })
    const ok = utils.modalConfirm({ title: 'Sure?' })
    confirm.mock.calls[0][0].onOk()
    await expect(ok).resolves.toBe(true)
    const cancel = utils.modalConfirm({ title: 'Sure?' })
    confirm.mock.calls[1][0].onCancel()
    await expect(cancel).resolves.toBe(false)
    expect(confirm.mock.calls[0][0]).toMatchObject({ centered: true, title: 'Sure?' })
  })
})
