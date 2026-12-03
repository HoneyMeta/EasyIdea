import { act, render } from '@testing-library/react'
import type { DriveStep } from 'driver.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const driverMock = vi.hoisted(() => {
  const live = { count: 0 }
  return {
    live,
    driver: vi.fn((config: Record<string, any>) => ({
      setSteps: vi.fn(),
      drive: () => {
        live.count++
      },
      hasNextStep: () => false,
      moveNext: vi.fn(),
      destroy: () => {
        live.count--
        config.onDestroyed?.(undefined, {}, {})
      }
    }))
  }
})

vi.mock('driver.js', () => ({ driver: driverMock.driver }))
vi.mock('driver.js/dist/driver.css', () => ({}))
vi.mock('@renderer/styles/tour.css', () => ({}))
vi.mock('@renderer/services/tour', () => ({ getProjectIntroTourSteps: () => [] }))

import { RouteActivityProvider } from '@renderer/context/RouteActivityContext'
import { tourService } from '@renderer/services/TourService'

import { useTour } from '../useTour'

const STEPS: DriveStep[] = [{ element: '[data-tour="writing-editor"]', popover: { title: 'editor' } }]

function WritingPage() {
  useTour({ tourId: 'writing', steps: STEPS })
  return <div data-tour="writing-editor" />
}

/** The project page as the tab container keeps it: mounted, active or in the background. */
const page = (active: boolean) => (
  <RouteActivityProvider value={active}>
    <WritingPage />
  </RouteActivityProvider>
)

describe('useTour', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'requestAnimationFrame'] })
    localStorage.clear()
    tourService.resetAllTours()
    driverMock.live.count = 0
    // jsdom has no layout: every element counts as visible
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
  })

  afterEach(() => {
    tourService.destroy()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('takes its tour down when the page goes to the background, and shows it again when it comes back', async () => {
    const view = render(page(true))
    await act(() => vi.runAllTimersAsync())
    expect(driverMock.live.count).toBe(1)

    // e.g. the user opened Settings while the project page's tour was on screen
    view.rerender(page(false))
    await act(() => vi.runAllTimersAsync())
    expect(driverMock.live.count).toBe(0)
    expect(tourService.isCompleted('writing')).toBe(false)

    view.rerender(page(true))
    await act(() => vi.runAllTimersAsync())
    expect(driverMock.live.count).toBe(1)
  })

  it('takes its tour down when the page unmounts', async () => {
    const view = render(page(true))
    await act(() => vi.runAllTimersAsync())
    expect(driverMock.live.count).toBe(1)

    view.unmount()
    expect(driverMock.live.count).toBe(0)
    expect(tourService.isCompleted('writing')).toBe(false)
  })

  it('still counts a tour the user closed as seen', async () => {
    render(page(true))
    await act(() => vi.runAllTimersAsync())
    act(() => tourService.destroy())
    expect(tourService.isCompleted('writing')).toBe(true)
  })
})
