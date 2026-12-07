import type { ScreenshotAttachPayload, ScreenshotImage, ScreenshotVisiblePanelQuery } from '@shared/screenshot'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  clearScreenshotPanels,
  deliverToPanel,
  findVisiblePanel,
  installScreenshotBridge,
  isElementShown,
  markScreenshotPanelActive,
  registerScreenshotPanel
} from '../screenshotPanels'

const image: ScreenshotImage = {
  path: '/tmp/a.png',
  name: 'a.png',
  dataUrl: 'data:image/png;base64,AA',
  width: 2,
  height: 1
}

afterEach(() => {
  clearScreenshotPanels()
  vi.restoreAllMocks()
})

describe('the chat panel registry', () => {
  it('finds the panel on screen, preferring the one used last', () => {
    registerScreenshotPanel('hidden-tab', { isVisible: () => false, attach: vi.fn() })
    registerScreenshotPanel('writing', { isVisible: () => true, attach: vi.fn() })
    registerScreenshotPanel('notes', { isVisible: () => true, attach: vi.fn() })
    expect(findVisiblePanel()).toBe('writing')

    markScreenshotPanelActive('notes', 10)
    expect(findVisiblePanel()).toBe('notes')
    markScreenshotPanelActive('hidden-tab', 20)
    expect(findVisiblePanel()).toBe('notes')
  })

  it('has no answer when nothing is on screen, or a check fails', () => {
    registerScreenshotPanel('collapsed', { isVisible: () => false, attach: vi.fn() })
    registerScreenshotPanel('broken', {
      isVisible: () => {
        throw new Error('gone')
      },
      attach: vi.fn()
    })
    expect(findVisiblePanel()).toBeNull()
  })

  it('hands the picture to the named panel, or to the visible one when that panel is gone', () => {
    const named = vi.fn()
    const visible = vi.fn()
    registerScreenshotPanel('named', { isVisible: () => false, attach: named })
    registerScreenshotPanel('visible', { isVisible: () => true, attach: visible })

    expect(deliverToPanel('named', image)).toBe(true)
    expect(named).toHaveBeenCalledWith(image)
    expect(deliverToPanel('closed-tab', image)).toBe(true)
    expect(visible).toHaveBeenCalledWith(image)
  })

  it('forgets a panel when it unmounts, but not a newer registration under the same id', () => {
    const first = vi.fn()
    const unregisterFirst = registerScreenshotPanel('p', { isVisible: () => true, attach: first })
    const second = vi.fn()
    registerScreenshotPanel('p', { isVisible: () => true, attach: second })
    unregisterFirst()
    expect(deliverToPanel('p', image)).toBe(true)
    expect(second).toHaveBeenCalledTimes(1)
    expect(first).not.toHaveBeenCalled()
  })
})

describe('installScreenshotBridge', () => {
  function fakeApi() {
    let onQuery: ((query: ScreenshotVisiblePanelQuery) => void) | null = null
    let onAttach: ((payload: ScreenshotAttachPayload) => void) | null = null
    const stopQuery = vi.fn()
    const stopAttach = vi.fn()
    const api = {
      onVisiblePanelQuery: vi.fn((callback) => ((onQuery = callback), stopQuery)),
      onAttach: vi.fn((callback) => ((onAttach = callback), stopAttach)),
      replyVisiblePanel: vi.fn()
    }
    return { api, stopQuery, stopAttach, query: (q: any) => onQuery?.(q), attach: (p: any) => onAttach?.(p) }
  }

  it('answers which panel is visible and delivers pictures for panels', () => {
    const bridge = fakeApi()
    const attach = vi.fn()
    registerScreenshotPanel('chat', { isVisible: () => true, attach })
    const uninstall = installScreenshotBridge(bridge.api as any)

    bridge.query({ requestId: 'r1' })
    expect(bridge.api.replyVisiblePanel).toHaveBeenCalledWith({ requestId: 'r1', panelId: 'chat' })

    bridge.attach({ target: 'claw', image })
    expect(attach).not.toHaveBeenCalled()
    bridge.attach({ target: 'panel', panelId: 'chat', image })
    expect(attach).toHaveBeenCalledWith(image)

    uninstall()
    expect(bridge.stopQuery).toHaveBeenCalled()
    expect(bridge.stopAttach).toHaveBeenCalled()
  })

  it('answers null when no panel is on screen and ignores malformed queries', () => {
    const bridge = fakeApi()
    installScreenshotBridge(bridge.api as any)
    bridge.query({ requestId: 'r2' })
    bridge.query({})
    expect(bridge.api.replyVisiblePanel).toHaveBeenCalledTimes(1)
    expect(bridge.api.replyVisiblePanel).toHaveBeenCalledWith({ requestId: 'r2', panelId: null })
  })
})

describe('isElementShown', () => {
  const element = (rect: Partial<DOMRect>, rects = 1, visibility = 'visible') => {
    const node = document.createElement('div')
    document.body.appendChild(node)
    vi.spyOn(node, 'getClientRects').mockReturnValue({ length: rects } as DOMRectList)
    vi.spyOn(node, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 100,
      bottom: 100,
      width: 100,
      height: 100,
      ...rect
    } as DOMRect)
    node.style.visibility = visibility
    return node
  }

  it('is true for a laid-out element inside the window', () => {
    expect(isElementShown(element({}))).toBe(true)
  })

  it('is false for missing, detached, display:none, empty, off-screen or invisible elements', () => {
    expect(isElementShown(null)).toBe(false)
    expect(isElementShown(document.createElement('div'))).toBe(false)
    expect(isElementShown(element({}, 0))).toBe(false)
    expect(isElementShown(element({ width: 0, right: 0 }))).toBe(false)
    expect(isElementShown(element({ left: -500, right: -10 }))).toBe(false)
    expect(isElementShown(element({}, 1, 'hidden'))).toBe(false)
  })
})
