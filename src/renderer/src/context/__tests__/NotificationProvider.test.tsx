import type { Notification } from '@renderer/types/notification'
import { act, render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const env = vi.hoisted(() => ({ focused: true, open: vi.fn(), destroy: vi.fn() }))

vi.mock('@renderer/utils/window', () => ({ isFocused: () => env.focused }))
vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<Record<string, any>>()
  return {
    ...actual,
    notification: {
      ...actual.notification,
      useNotification: (config: unknown) => {
        ;(env as any).config = config
        return [{ open: env.open, destroy: env.destroy }, <div key="holder" data-testid="holder" />]
      }
    }
  }
})

import { NotificationQueue } from '@renderer/queue/NotificationQueue'

import { NotificationProvider } from '../NotificationProvider'

const send = vi.fn()

const note = (over: Partial<Notification>): Notification =>
  ({
    id: 'n1',
    type: 'info',
    title: 'Title',
    message: 'Body',
    timestamp: 1,
    source: 'assistant',
    ...over
  }) as Notification

beforeEach(() => {
  env.focused = true
  env.open.mockReset()
  send.mockReset()
  ;(window as any).api = { notification: { send } }
})

describe('NotificationQueue', () => {
  it('is one shared queue that delivers each notification to every listener, one at a time', async () => {
    const queue = NotificationQueue.getInstance()
    expect(NotificationQueue.getInstance()).toBe(queue)
    const order: string[] = []
    let release: () => void = () => {}
    const slow = vi.fn(
      (n: Notification) =>
        new Promise<void>((resolve) => {
          order.push(`slow:${n.id}`)
          release = resolve
        })
    )
    const quick = vi.fn((n: Notification) => {
      order.push(`quick:${n.id}`)
    })
    queue.subscribe(slow)
    queue.subscribe(quick)
    const first = queue.add(note({ id: 'a' }))
    const second = queue.add(note({ id: 'b' }))
    await vi.waitFor(() => expect(order).toEqual(['slow:a', 'quick:a']))
    expect(queue.pending).toBe(1)
    release()
    await first
    await vi.waitFor(() => expect(order).toEqual(['slow:a', 'quick:a', 'slow:b', 'quick:b']))
    release()
    await second
    queue.unsubscribe(slow)
    queue.unsubscribe(quick)
    await queue.add(note({ id: 'c' }))
    expect(quick).toHaveBeenCalledTimes(2)
    queue.clear()
    expect(queue.pending).toBe(0)
  })
})

describe('NotificationProvider', () => {
  it('shows in-app notifications in the top right while the window is focused', async () => {
    const view = render(<NotificationProvider>child</NotificationProvider>)
    expect(view.getByTestId('holder')).toBeTruthy()
    expect(view.getByText('child')).toBeTruthy()
    expect((env as any).config).toEqual({ stack: { threshold: 3 }, showProgress: true })

    const done = NotificationQueue.getInstance().add(note({ type: 'progress', message: 'x'.repeat(60) }))
    await vi.waitFor(() => expect(env.open).toHaveBeenCalled())
    const options = env.open.mock.calls[0][0]
    expect(options).toMatchObject({
      message: 'Title',
      description: 'x'.repeat(47) + '...',
      duration: 3,
      placement: 'topRight',
      type: 'info',
      key: 'n1'
    })
    act(() => options.onClose())
    await done
    expect(send).not.toHaveBeenCalled()
    view.unmount()
  })

  it('keeps short messages and maps the notification types', async () => {
    const view = render(<NotificationProvider>child</NotificationProvider>)
    for (const [type, shown] of [
      ['error', 'error'],
      ['success', 'success'],
      ['warning', 'warning'],
      ['info', 'info'],
      ['action', 'info']
    ]) {
      env.open.mockReset()
      const done = NotificationQueue.getInstance().add(note({ type: type as Notification['type'], message: 'short' }))
      await vi.waitFor(() => expect(env.open).toHaveBeenCalled())
      expect(env.open.mock.calls[0][0]).toMatchObject({ type: shown, description: 'short' })
      act(() => env.open.mock.calls[0][0].onClose())
      await done
    }
    view.unmount()
  })

  it('hands system-channel notifications, and all of them while unfocused, to the OS', async () => {
    const view = render(<NotificationProvider>child</NotificationProvider>)
    await NotificationQueue.getInstance().add(note({ channel: 'system' } as Partial<Notification>))
    env.focused = false
    await NotificationQueue.getInstance().add(note({ id: 'n2' }))
    expect(send).toHaveBeenCalledTimes(2)
    expect(env.open).not.toHaveBeenCalled()
    view.unmount()
    await NotificationQueue.getInstance().add(note({ id: 'n3' }))
    expect(send).toHaveBeenCalledTimes(2)
  })
})
