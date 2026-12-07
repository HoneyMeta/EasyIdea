import type * as ScreenshotPanelsModule from '@renderer/services/screenshot/screenshotPanels'
import { clearScreenshotPanels, deliverToPanel, findVisiblePanel } from '@renderer/services/screenshot/screenshotPanels'
import type { ScreenshotAttachPayload, ScreenshotImage } from '@shared/screenshot'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

vi.mock('@renderer/services/screenshot/screenshotPanels', async (importOriginal) => {
  const actual = await importOriginal<typeof ScreenshotPanelsModule>()
  // jsdom does no layout: treat every connected element as on screen
  return { ...actual, isElementShown: (element: Element | null | undefined) => Boolean(element?.isConnected) }
})

import { type ScreenshotAskOptions, useScreenshotAsk } from '../useScreenshotAsk'

const image: ScreenshotImage = {
  path: '/tmp/s.png',
  name: 's.png',
  dataUrl: 'data:image/png;base64,AA',
  width: 4,
  height: 2
}

let attachListener: ((payload: ScreenshotAttachPayload) => void) | null
const screenshotApi = {
  start: vi.fn(),
  onAttach: vi.fn((callback: (payload: ScreenshotAttachPayload) => void) => {
    attachListener = callback
    return () => {
      if (attachListener === callback) attachListener = null
    }
  })
}

beforeEach(() => {
  attachListener = null
  screenshotApi.start.mockReset().mockResolvedValue({ started: true })
  ;(window.api as any).screenshot = screenshotApi
})

afterEach(() => {
  delete (window.api as any).screenshot
  clearScreenshotPanels()
  document.body.innerHTML = ''
})

type Props = Pick<ScreenshotAskOptions, 'draft' | 'attachmentCount' | 'hidden'>

function mountModule(onImage = vi.fn(), initial: Props = { draft: '', attachmentCount: 0 }) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const containerRef = { current: container }
  const hook = renderHook((props: Props) => useScreenshotAsk({ surface: 'module', containerRef, onImage, ...props }), {
    initialProps: initial
  })
  return { hook, container, onImage }
}

describe('useScreenshotAsk in a module chat panel', () => {
  it('registers the panel and starts a capture that comes back to it', () => {
    const { hook } = mountModule()
    const panelId = findVisiblePanel()
    expect(panelId).toMatch(/^chat-panel-/)

    act(() => hook.result.current.start())
    expect(screenshotApi.start).toHaveBeenCalledWith({ origin: 'panel', panelId })
  })

  it('is not offered to a shortcut capture while collapsed or after unmounting', () => {
    const { hook } = mountModule(vi.fn(), { draft: '', attachmentCount: 0, hidden: true })
    expect(findVisiblePanel()).toBeNull()
    hook.rerender({ draft: '', attachmentCount: 0, hidden: false })
    expect(findVisiblePanel()).not.toBeNull()
    hook.unmount()
    expect(findVisiblePanel()).toBeNull()
  })

  it('attaches the picture and asks for the question until the user types', async () => {
    const onImage = vi.fn()
    const { hook } = mountModule(onImage)
    expect(hook.result.current.placeholder).toBeUndefined()

    act(() => void deliverToPanel(findVisiblePanel()!, image))
    expect(onImage).toHaveBeenCalledWith(image)
    hook.rerender({ draft: '', attachmentCount: 1 })
    await waitFor(() => expect(hook.result.current.placeholder).toBe('screenshot.ask_placeholder'))

    hook.rerender({ draft: '这张图', attachmentCount: 1 })
    expect(hook.result.current.placeholder).toBeUndefined()
  })

  it('drops the question placeholder when the picture is sent or removed', async () => {
    const { hook } = mountModule()
    hook.rerender({ draft: '', attachmentCount: 1 })
    act(() => void deliverToPanel(findVisiblePanel()!, image))
    await waitFor(() => expect(hook.result.current.placeholder).toBe('screenshot.ask_placeholder'))

    hook.rerender({ draft: '', attachmentCount: 0 })
    expect(hook.result.current.placeholder).toBeUndefined()
  })

  it('keeps the normal placeholder when the picture could not be added', async () => {
    const onImage = vi.fn().mockRejectedValue(new Error('too big'))
    const { hook } = mountModule(onImage)
    await act(async () => void deliverToPanel(findVisiblePanel()!, image))
    expect(onImage).toHaveBeenCalled()
    expect(hook.result.current.placeholder).toBeUndefined()
  })
})

describe('useScreenshotAsk in the Research Claw', () => {
  const mountClaw = (onImage = vi.fn()) =>
    renderHook(() => useScreenshotAsk({ surface: 'claw', draft: '', attachmentCount: 0, onImage }))

  it('starts a capture for the Claw and takes only pictures meant for it', async () => {
    const onImage = vi.fn()
    const hook = mountClaw(onImage)
    expect(findVisiblePanel()).toBeNull()

    act(() => hook.result.current.start())
    expect(screenshotApi.start).toHaveBeenCalledWith({ origin: 'claw' })

    act(() => attachListener?.({ target: 'panel', panelId: 'x', image }))
    expect(onImage).not.toHaveBeenCalled()
    act(() => attachListener?.({ target: 'claw', image }))
    expect(onImage).toHaveBeenCalledWith(image)
    await waitFor(() => expect(hook.result.current.placeholder).toBe('screenshot.ask_placeholder'))

    hook.unmount()
    expect(attachListener).toBeNull()
  })

  it('does nothing without the screenshot bridge', () => {
    delete (window.api as any).screenshot
    const hook = mountClaw()
    expect(() => act(() => hook.result.current.start())).not.toThrow()
    expect(screenshotApi.start).not.toHaveBeenCalled()
  })
})
