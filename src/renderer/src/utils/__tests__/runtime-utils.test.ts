import { describe, expect, it, vi } from 'vitest'

import { scrollElementIntoView, scrollIntoView } from '../dom'
import { isOnHomePage } from '../window'

describe('scrolling', () => {
  const element = (top = 0, height = 20) =>
    ({ scrollIntoView: vi.fn(), getBoundingClientRect: () => ({ top, height }) }) as unknown as HTMLElement

  it('scrolls an element into view, centred by default', () => {
    const el = element()
    scrollIntoView(el)
    expect(el.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center', inline: 'nearest' })
    expect(() => scrollIntoView(null as unknown as HTMLElement)).not.toThrow()
  })

  it('centres the element inside a scrollable container', () => {
    const el = element(300, 20)
    const box = {
      scrollHeight: 1000,
      clientHeight: 100,
      scrollWidth: 100,
      clientWidth: 100,
      scrollTop: 50,
      getBoundingClientRect: () => ({ top: 100 }),
      scrollTo: vi.fn()
    } as unknown as HTMLElement
    scrollElementIntoView(el, box, 'auto')
    expect(box.scrollTo).toHaveBeenCalledWith({ top: 210, behavior: 'auto' })
    expect(el.scrollIntoView).not.toHaveBeenCalled()
  })

  it('falls back to scrollIntoView without a scrollable container', () => {
    const el = element()
    scrollElementIntoView(el, null)
    const still = { scrollHeight: 10, clientHeight: 10, scrollWidth: 10, clientWidth: 10 } as HTMLElement
    scrollElementIntoView(el, still, 'instant')
    expect(el.scrollIntoView).toHaveBeenLastCalledWith({ behavior: 'instant', block: 'center', inline: 'nearest' })
  })
})

describe('window state', () => {
  it.each([
    ['', true],
    ['#', true],
    ['#/', true],
    ['#/settings', false]
  ])('hash %j is home: %s', (hash, home) => {
    window.location.hash = hash
    expect(isOnHomePage()).toBe(home)
  })
})
