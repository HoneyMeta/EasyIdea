/**
 * The link preview card with the real metadata hook: the page is fetched once, when the card is
 * first shown, and its Open Graph tags fill the card.
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const hoisted = vi.hoisted(() => ({ get: vi.fn() }))

vi.mock('axios', () => ({
  default: { get: (...args: unknown[]) => hoisted.get(...args), isCancel: () => false }
}))
vi.mock('@renderer/components/Icons/FallbackFavicon', () => ({ default: () => null }))

import { OGCard } from '../OGCard'

afterEach(() => {
  cleanup()
  hoisted.get.mockReset()
})

describe('OGCard with the page fetch', () => {
  it('fetches the page once, only after it is shown', async () => {
    let answer: (value: { data: string }) => void = () => undefined
    hoisted.get.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    const { rerender } = render(<OGCard link="https://example.com/a" show={false} />)
    await act(async () => undefined)
    expect(hoisted.get).not.toHaveBeenCalled()

    rerender(<OGCard link="https://example.com/a" show />)
    await act(async () => undefined)
    rerender(<OGCard link="https://example.com/a" show />)
    await act(async () => undefined)
    expect(hoisted.get).toHaveBeenCalledTimes(1)
    expect(hoisted.get.mock.calls[0][0]).toBe('https://example.com/a')

    await act(async () =>
      answer({
        data: '<html><head><meta property="og:title" content="Hello"><meta name="og:description" content="World"></head></html>'
      })
    )
    // no image: the title fills the image area and heads the card
    await waitFor(() => expect(screen.getAllByText('Hello').map((node) => node.tagName)).toEqual(['H2', 'H1']))
    expect(screen.getByText('World')).not.toBeNull()
    expect(hoisted.get).toHaveBeenCalledTimes(1)
  })
})
