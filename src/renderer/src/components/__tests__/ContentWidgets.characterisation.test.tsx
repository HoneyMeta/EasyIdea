/**
 * Characterisation of the content widgets used in chat messages and settings: the "thinking" header
 * (ThinkingEffect), the model row card (FileItem), the link preview card (OGCard) and the image
 * viewer with its context menu and preview toolbar (ImageViewer). Recorded on the code inherited
 * from the fork, with the props their callers pass.
 */
import { File } from '@phosphor-icons/react'
import i18n from '@renderer/i18n'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { domShape } from './helpers/domShape'

const hoisted = vi.hoisted(() => ({
  page: { metadata: {} as Record<string, string>, isLoading: true },
  parseMetadata: vi.fn(),
  parserArgs: [] as unknown[][],
  download: vi.fn(),
  toPng: vi.fn<(blob: Blob) => Promise<Blob>>(async () => new Blob(['png'], { type: 'image/png' }))
}))

vi.mock('@renderer/hooks/useMetaDataParser', () => ({
  useMetaDataParser: (...args: unknown[]) => {
    hoisted.parserArgs.push(args)
    return { ...hoisted.page, error: null, parseMetadata: hoisted.parseMetadata }
  }
}))
vi.mock('@renderer/components/Icons/FallbackFavicon', () => ({
  default: ({ hostname, alt }: { hostname: string; alt: string }) => (
    <img data-testid="favicon" data-host={hostname} alt={alt} />
  )
}))
vi.mock('@renderer/utils/download', () => ({ download: (...args: unknown[]) => hoisted.download(...args) }))
vi.mock('@renderer/utils/image', () => ({ convertImageToPng: (blob: Blob) => hoisted.toPng(blob) }))

import FileItem from '../FileItem'
import ImageViewer from '../ImageViewer'
import { OGCard } from '../OGCard'
import ThinkingEffect from '../ThinkingEffect'

const toast = { success: vi.fn(), error: vi.fn() }
const clipboard = { write: vi.fn(async () => undefined), writeText: vi.fn(async () => undefined) }
const fsRead = vi.fn(async () => new Uint8Array([1, 2, 3]))
const fetchImage = vi.fn<(url: string) => Promise<{ blob: () => Promise<Blob> }>>(async () => ({
  blob: async () => new Blob(['img'], { type: 'image/webp' })
}))

class FakeClipboardItem {
  constructor(readonly items: Record<string, Blob>) {}
}

beforeAll(async () => {
  await i18n.changeLanguage('cimode')
})

beforeEach(() => {
  hoisted.page = { metadata: {}, isLoading: true }
  hoisted.parseMetadata.mockReset()
  hoisted.parserArgs.length = 0
  hoisted.download.mockReset()
  hoisted.toPng.mockClear()
  toast.success.mockReset()
  toast.error.mockReset()
  clipboard.write.mockClear()
  clipboard.writeText.mockClear()
  fsRead.mockClear()
  fetchImage.mockClear()
  vi.stubGlobal('fetch', fetchImage)
  ;(window as any).toast = toast
  ;(window as any).api = { fs: { read: fsRead } }
  ;(globalThis as any).ClipboardItem = FakeClipboardItem
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('ThinkingEffect', () => {
  const view = (props: Partial<ComponentProps<typeof ThinkingEffect>>) => {
    const { container } = render(
      <ThinkingEffect isThinking={false} thinkingTimeText="Thought for 3s" content="" expanded={false} {...props} />
    )
    const root = container.firstElementChild as HTMLElement
    const [bulb, caret] = Array.from(root.querySelectorAll('svg'))
    return {
      root,
      height: root.style.height,
      classes: root.className.split(' ').filter((name) => name === 'expanded'),
      bulb: bulb.getAttribute('width'),
      caret: caret.getAttribute('width'),
      title: within(root).getByText('Thought for 3s'),
      messages: Array.from(root.querySelectorAll('div'))
        .filter((div) => div.children.length === 0 && div.textContent && div.textContent !== 'Thought for 3s')
        .map((div) => div.textContent)
    }
  }

  it('while thinking, scrolls the last five finished lines under the title', () => {
    const shown = view({ isThinking: true, content: 'a\nb\nc\nd\n\ne\nf\ng\nhalf a li' })
    expect([shown.height, shown.bulb, shown.caret]).toEqual(['75px', '30', '20'])
    expect(shown.messages).toEqual(['c', 'd', 'e', 'f', 'g'])
    expect(shown.title.className.split(' ')).not.toContain('showThinking')
    expect(shown.classes).toEqual([])
  })

  it('grows with the first lines and keeps the small bulb for one line', () => {
    const one = view({ isThinking: true, content: 'a\nhalf' })
    expect([one.height, one.bulb, one.messages]).toEqual(['53px', '20', ['a']])
    cleanup()
    const two = view({ isThinking: true, content: 'a\n\nb\nhalf' })
    expect([two.height, two.bulb, two.messages]).toEqual(['67px', '30', ['a', 'b']])
  })

  it('shows only the title when nothing has finished, when done, or when expanded', () => {
    const nothing = view({ isThinking: true, content: 'half' })
    expect([nothing.height, nothing.bulb, nothing.messages]).toEqual(['38px', '20', []])
    expect(nothing.title.className.split(' ')).toContain('showThinking')
    cleanup()
    const done = view({ content: 'a\nb\nc' })
    expect([done.height, done.bulb, done.messages]).toEqual(['38px', '20', []])
    expect(done.title.className.split(' ')).toContain('showThinking')
    cleanup()
    const expanded = view({ isThinking: true, content: 'a\nb\nc\nhalf', expanded: true })
    expect([expanded.height, expanded.bulb, expanded.messages, expanded.classes]).toEqual([
      '38px',
      '20',
      [],
      ['expanded']
    ])
    const arrows = Array.from(expanded.root.children).filter((child) => child.className.split(' ').includes('expanded'))
    expect(arrows).toHaveLength(1)
  })
})

describe('FileItem', () => {
  it("shows the caller's icon, name, extra and actions, with the caller's style", () => {
    const { container } = render(
      <FileItem
        style={{ backgroundColor: 'rgba(0, 126, 0, 0.06)', border: 'none', boxShadow: 'none' }}
        fileInfo={{
          icon: <span data-testid="logo">G</span>,
          name: <b>gpt-5</b>,
          extra: <i>fast model</i>,
          ext: '.model',
          actions: <button type="button">add</button>
        }}
      />
    )
    expect(domShape(container)).toMatchSnapshot()
    const card = container.firstElementChild as HTMLElement
    expect(card.style.backgroundColor).toBe('rgba(0, 126, 0, 0.06)')
    expect(card.style.boxShadow).toBe('none')
  })

  it('falls back to a file icon and leaves out a missing extra', () => {
    const { container } = render(<FileItem fileInfo={{ name: 'notes', ext: '.model', actions: null }} />)
    const expected = render(<File weight="fill" />).container.innerHTML
    expect(container.querySelector('svg')!.outerHTML).toBe(expected)
    expect(domShape(container)).toMatchSnapshot()
  })
})

describe('OGCard', () => {
  it('shows a skeleton while loading and asks for the page only once shown', () => {
    const { container, rerender } = render(<OGCard link="https://example.com/post" show={false} />)
    expect(hoisted.parseMetadata).not.toHaveBeenCalled()
    expect(hoisted.parserArgs[0]).toEqual([
      'https://example.com/post',
      ['og:title', 'og:description', 'og:image', 'og:imageAlt']
    ])
    expect(domShape(container)).toMatchSnapshot()
    rerender(<OGCard link="https://example.com/post" show />)
    expect(hoisted.parseMetadata).toHaveBeenCalled()
  })

  it('shows the page image, favicon, title and description', () => {
    hoisted.page = {
      isLoading: false,
      metadata: {
        'og:title': 'A post',
        'og:description': 'About things',
        'og:image': 'https://example.com/cover.png',
        'og:imageAlt': 'Cover'
      }
    }
    const { container } = render(<OGCard link="https://example.com/post" show />)
    expect(hoisted.parseMetadata).not.toHaveBeenCalled()
    expect(domShape(container)).toMatchSnapshot()
  })

  it('draws a title block when the page has no image, and falls back to the link', () => {
    hoisted.page = { isLoading: false, metadata: {} }
    const { container } = render(<OGCard link="https://example.com/post" show />)
    expect(domShape(container)).toMatchSnapshot()
    cleanup()
    const odd = render(<OGCard link="not a url" show />)
    expect(odd.container.querySelector('[data-testid="favicon"]')).toBeNull()
    expect(domShape(odd.container)).toMatchSnapshot()
  })
})

describe('ImageViewer', () => {
  const openMenu = () => {
    fireEvent.contextMenu(document.querySelector('.ant-image')!)
    return Array.from(document.querySelectorAll('.ant-dropdown-menu-item')) as HTMLElement[]
  }

  it('renders nothing without a source', () => {
    const { container } = render(<ImageViewer src="  " />)
    expect(container.innerHTML).toBe('')
  })

  it('renders the image with the caller style and offers copy, copy link and download', async () => {
    const { container } = render(
      <ImageViewer src=" https://example.com/a.png " alt="chart" style={{ maxWidth: 200 }} />
    )
    const image = container.querySelector('img')!
    expect([image.getAttribute('src'), image.getAttribute('alt'), image.style.maxWidth]).toEqual([
      'https://example.com/a.png',
      'chart',
      '200px'
    ])
    const items = openMenu()
    expect(items.map((item) => item.textContent)).toEqual(['common.copy', 'preview.copy.src', 'common.download'])

    fireEvent.click(items[1])
    expect(clipboard.writeText).toHaveBeenCalledWith('https://example.com/a.png')
    expect(toast.success).toHaveBeenCalledWith('message.copy.success')

    fireEvent.click(openMenu()[2])
    expect(hoisted.download).toHaveBeenCalledWith('https://example.com/a.png')
  })

  it('copies a data URL image as PNG', async () => {
    render(<ImageViewer src="data:image/jpeg;base64,AQID" />)
    fireEvent.click(openMenu()[0])
    await waitFor(() => expect(clipboard.write).toHaveBeenCalledTimes(1))
    const [[item]] = clipboard.write.mock.calls as unknown as [[FakeClipboardItem[]]]
    expect(Object.keys(item[0].items)).toEqual(['image/png'])
    expect(hoisted.toPng.mock.calls[0][0].type).toBe('image/jpeg')
    expect(hoisted.toPng.mock.calls[0][0].size).toBe(3)
    expect(toast.success).toHaveBeenCalledWith('message.copy.success')
  })

  it('reads local files without their query and reports a bad data URL', async () => {
    render(<ImageViewer src="file:///C:/img/a.png?v=2#x" />)
    fireEvent.click(openMenu()[0])
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('message.copy.success'))
    expect(fsRead).toHaveBeenCalledWith('file:///C:/img/a.png')
    expect(hoisted.toPng.mock.calls[0][0].type).toBe('image/png')
    cleanup()
    document.body.innerHTML = ''

    render(<ImageViewer src="data:image/png,plain" />)
    fireEvent.click(openMenu()[0])
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('message.copy.failed'))
  })

  it('opens a preview with its own toolbar', async () => {
    render(<ImageViewer src="https://example.com/a.png" />)
    await act(async () => void fireEvent.click(document.querySelector('.ant-image')!))
    const toolbar = await waitFor(() => {
      const found = document.querySelector('.toolbar-wrapper')
      expect(found).not.toBeNull()
      return found!
    })
    const icons = Array.from(toolbar.querySelectorAll('svg')) as unknown as SVGElement[]
    expect(icons).toHaveLength(9)
    expect(icons[0].style.transform).toBe('rotate(90deg)')
    expect([icons[4].style.opacity, icons[4].style.pointerEvents]).toEqual(['0.5', 'none'])
    expect([icons[5].style.opacity, icons[5].style.pointerEvents]).toEqual(['1', 'auto'])
    fireEvent.click(icons[8])
    expect(hoisted.download).toHaveBeenCalledWith('https://example.com/a.png')
    fireEvent.click(icons[7])
    await waitFor(() => expect(clipboard.write).toHaveBeenCalledTimes(1))
    expect(fetchImage).toHaveBeenCalledWith('https://example.com/a.png')
    expect(hoisted.toPng.mock.calls[0][0].type).toBe('image/webp')
  })

  it('keeps a preview passed by the caller', () => {
    const onVisibleChange = vi.fn()
    render(
      <ImageViewer
        src="https://example.com/a.png"
        style={{ display: 'none' }}
        preview={{ visible: true, onVisibleChange }}
      />
    )
    expect(document.querySelector('.toolbar-wrapper')).not.toBeNull()
    expect(screen.queryByText('common.copy')).toBeNull()
  })
})
