/**
 * Characterisation of the icon components: the drawn shapes of the app's own SVG icons, the
 * loading ring, the file type icons, and FallbackFavicon's search for a site icon (sources, the
 * 24-hour memory of failed sources in localStorage, the timeout and the letter placeholder).
 * Recorded on the code inherited from the fork.
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { domShape } from '../../__tests__/helpers/domShape'
import {
  CopyIcon,
  DeleteIcon,
  EditIcon,
  FallbackFavicon,
  FilePngIcon,
  FileSvgIcon,
  LoadingIcon,
  McpLogo,
  PoeLogo,
  ResetIcon,
  StreamlineGoodHealthAndWellBeing,
  UnWrapIcon,
  WrapIcon
} from '..'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  localStorage.clear()
})

/** Tag, attributes (sorted, so their order does not matter) and children of an SVG. */
function svgOf(element: Element | null): string {
  if (!element) return '(nothing)'
  const attributes = Array.from(element.attributes)
    .map((attribute) => `${attribute.name}="${attribute.value}"`)
    .sort()
  const inner = Array.from(element.childNodes)
    .map((child) => (child.nodeType === Node.ELEMENT_NODE ? svgOf(child as Element) : (child.textContent ?? '')))
    .join('')
  return `<${element.tagName.toLowerCase()} ${attributes.join(' ')}>${inner}</${element.tagName.toLowerCase()}>`
}

describe('drawn icons', () => {
  it('keep their shapes', () => {
    const icons = {
      mcp: <McpLogo />,
      poe: <PoeLogo />,
      health: <StreamlineGoodHealthAndWellBeing size={18} />,
      wrap: <WrapIcon />,
      unwrap: <UnWrapIcon />,
      loading: <LoadingIcon />,
      loadingSized: <LoadingIcon size={20} className="spin" />,
      svgFile: <FileSvgIcon />,
      pngFile: <FilePngIcon size={20} />
    }
    const drawn = Object.fromEntries(
      Object.entries(icons).map(([name, icon]) => {
        const view = render(icon)
        const shape = svgOf(view.container.querySelector('svg'))
        view.unmount()
        return [name, shape]
      })
    )
    expect(drawn).toMatchSnapshot()
  })

  it('size the Phosphor icons at 1rem unless told otherwise', () => {
    const sizes = [
      <CopyIcon key="c" />,
      <DeleteIcon key="d" />,
      <EditIcon key="e" size={16} />,
      <ResetIcon key="r" />
    ].map((icon) => render(icon).container.querySelector('svg')!.getAttribute('width'))
    expect(sizes).toEqual(['1rem', '1rem', '16', '1rem'])
  })

  it('the health icon pulses while checking', () => {
    const view = render(<StreamlineGoodHealthAndWellBeing isActive />)
    expect(view.container.firstElementChild!.tagName).toBe('SPAN')
  })
})

describe('FallbackFavicon', () => {
  const sources = (host: string) => [
    `https://icon.horse/icon/${host}`,
    `https://favicon.splitbee.io/?url=${host}`,
    `https://favicon.im/${host}`,
    `https://${host}/favicon.ico`
  ]

  function stubFetch(answer: (url: string) => Promise<{ ok: boolean; status: number }>) {
    const fetch = vi.fn<(url: string, init: RequestInit) => ReturnType<typeof answer>>((url) => answer(url))
    vi.stubGlobal('fetch', fetch)
    return fetch
  }

  const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))

  it('shows a grey box, then the first source that answers', async () => {
    const failing = ['splitbee', 'favicon.ico']
    const fetch = stubFetch(async (url) =>
      failing.some((part) => url.includes(part))
        ? { ok: false, status: url.endsWith('.ico') ? 500 : 404 }
        : { ok: true, status: 200 }
    )
    const view = render(<FallbackFavicon hostname="example.org" alt="example" />)
    expect(domShape(view.container.firstElementChild)).toMatchSnapshot('loading')
    await settle()
    const img = view.container.querySelector('img')!
    expect(img.getAttribute('src')).toBe('https://icon.horse/icon/example.org')
    expect(img.getAttribute('alt')).toBe('example')
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(sources('example.org'))
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'HEAD', credentials: 'omit' })
    // the sources that answered with an error are remembered
    expect(Object.keys(localStorage).sort()).toEqual(
      ['https://favicon.splitbee.io/?url=example.org', 'https://example.org/favicon.ico']
        .map((url) => `failed_favicon_${url}`)
        .sort()
    )
  })

  // changed in the rewrite: the first failure to arrive used to decide (falling back to icon.horse)
  it('uses the first source that answers OK, even when a failure arrives first', async () => {
    stubFetch(async (url) => (url.includes('favicon.im') ? { ok: true, status: 200 } : { ok: false, status: 404 }))
    const view = render(<FallbackFavicon hostname="example.org" alt="" />)
    await settle()
    expect(view.container.querySelector('img')!.getAttribute('src')).toBe('https://favicon.im/example.org')
  })

  it('skips sources that failed in the last day', async () => {
    localStorage.setItem(`failed_favicon_${sources('a.dev')[0]}`, String(Date.now()))
    localStorage.setItem(`failed_favicon_${sources('a.dev')[1]}`, String(Date.now() - 25 * 3600 * 1000))
    const fetch = stubFetch(async () => ({ ok: true, status: 200 }))
    render(<FallbackFavicon hostname="a.dev" alt="" />)
    await settle()
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(sources('a.dev').slice(1))
    expect(localStorage.getItem(`failed_favicon_${sources('a.dev')[1]}`)).toBeNull()
  })

  it('uses the first source when every source failed recently, or when none answers', async () => {
    for (const url of sources('b.dev')) localStorage.setItem(`failed_favicon_${url}`, String(Date.now()))
    const fetch = stubFetch(async () => ({ ok: true, status: 200 }))
    const view = render(<FallbackFavicon hostname="b.dev" alt="" />)
    await settle()
    expect(fetch).not.toHaveBeenCalled()
    expect(view.container.querySelector('img')!.getAttribute('src')).toBe(sources('b.dev')[0])
    cleanup()
    localStorage.clear()
    stubFetch(async () => ({ ok: false, status: 500 }))
    const again = render(<FallbackFavicon hostname="c.dev" alt="" />)
    await settle()
    expect(again.container.querySelector('img')!.getAttribute('src')).toBe(sources('c.dev')[0])
  })

  it('gives up waiting after two seconds', async () => {
    vi.useFakeTimers()
    stubFetch(() => new Promise(() => undefined))
    const view = render(<FallbackFavicon hostname="slow.dev" alt="" />)
    await act(async () => void (await vi.advanceTimersByTimeAsync(2000)))
    expect(view.container.querySelector('img')!.getAttribute('src')).toBe(sources('slow.dev')[0])
  })

  it('falls back to the first letter when the image does not load', async () => {
    stubFetch(async () => ({ ok: true, status: 200 }))
    const view = render(<FallbackFavicon hostname="zeta.io" alt="" />)
    await settle()
    fireEvent.error(view.container.querySelector('img')!)
    expect(domShape(view.container.firstElementChild)).toMatchSnapshot('letter')
    expect(localStorage.getItem(`failed_favicon_${sources('zeta.io')[0]}`)).not.toBeNull()
  })
})
