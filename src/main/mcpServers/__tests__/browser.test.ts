import { beforeEach, describe, expect, it, vi } from 'vitest'

const PAGE_HTML = '<html><body><h1>Heading</h1><p>Body text</p></body></html>'
const PAGE_TEXT = 'Heading\nBody text'

vi.mock('node:fs', () => {
  const fs = { existsSync: vi.fn(() => false), mkdirSync: vi.fn() }
  return { ...fs, default: fs }
})

vi.mock('electron', () => {
  // Every tab shares one fake DevTools connection that answers the two page reads the controller makes.
  const devtools = {
    isAttached: () => true,
    attach: vi.fn(),
    detach: vi.fn(),
    sendCommand: vi.fn(async (method: string, params?: { expression?: string }) => {
      if (method !== 'Runtime.evaluate') return {}
      if (params?.expression === 'document.documentElement.outerHTML') return { result: { value: PAGE_HTML } }
      if (params?.expression === 'document.body.innerText') return { result: { value: PAGE_TEXT } }
      return { result: { value: 'evaluated' } }
    })
  }
  const contents = () => ({
    debugger: devtools,
    on: vi.fn(),
    once: vi.fn(),
    removeListener: vi.fn(),
    isDestroyed: () => false,
    loadURL: vi.fn(async () => undefined),
    getURL: vi.fn(() => 'https://landed.example/'),
    getTitle: vi.fn(async () => 'Landed'),
    canGoBack: () => false,
    canGoForward: () => false,
    executeJavaScript: vi.fn(async () => undefined),
    setUserAgent: vi.fn(),
    setWindowOpenHandler: vi.fn()
  })

  class FakeWindow {
    closed = false
    webContents = contents()
    on = vi.fn()
    show = vi.fn()
    addBrowserView = vi.fn()
    removeBrowserView = vi.fn()
    getContentSize = vi.fn(() => [1000, 700])
    isDestroyed = vi.fn(() => this.closed)
    close = vi.fn(() => {
      this.closed = true
    })
  }

  class FakeView {
    webContents = contents()
    setBounds = vi.fn()
    setAutoResize = vi.fn()
    destroy = vi.fn()
  }

  return {
    app: {
      isReady: () => true,
      whenReady: async () => undefined,
      on: vi.fn(),
      getPath: () => '/fake',
      getAppPath: () => '/fake/app',
      setPath: vi.fn()
    },
    nativeTheme: { on: vi.fn(), shouldUseDarkColors: false },
    BrowserWindow: FakeWindow,
    BrowserView: FakeView
  }
})

import { CdpBrowserController } from '../browser'

describe('CdpBrowserController (browser MCP server)', () => {
  let browser: CdpBrowserController

  beforeEach(() => {
    vi.clearAllMocks()
    browser = new CdpBrowserController()
  })

  describe('pages and scripts', () => {
    it('opens a page and reports where it landed', async () => {
      for (const privateMode of [false, true]) {
        const page = await browser.open('https://start.example/', { timeout: 5000, privateMode })
        expect(page).toMatchObject({ currentUrl: 'https://landed.example/', title: 'Landed' })
        expect(page.tabId).toEqual(expect.any(String))
      }
    })

    it('runs scripts, including multi-statement ones, in the opened tab', async () => {
      expect(await browser.execute('2 * 21')).toBe('evaluated')
      await browser.open('https://start.example/', { timeout: 5000 })
      expect(await browser.execute('let a = 1; let b = 2; a + b', { timeout: 5000 })).toBe('evaluated')
    })

    it('keeps the normal and the private window apart', async () => {
      await browser.open('https://start.example/')
      await browser.open('https://start.example/', { privateMode: true })
      const [normal, secret] = [await browser.listTabs(false), await browser.listTabs(true)]

      expect(normal).toHaveLength(1)
      expect(secret).toHaveLength(1)
      expect(normal[0].tabId).not.toBe(secret[0].tabId)
      expect(await browser.execute('1', { privateMode: true })).toBe('evaluated')
    })
  })

  describe('fetch()', () => {
    it.each([
      ['html', PAGE_HTML],
      ['txt', PAGE_TEXT]
    ] as const)('returns the page as %s', async (format, expected) => {
      const { tabId, content } = await browser.fetch('https://start.example/', format)
      expect(tabId).toEqual(expect.any(String))
      expect(content).toBe(expected)
    })

    it('converts to Markdown by default', async () => {
      const { content } = await browser.fetch('https://start.example/')
      expect(content).toContain('Heading')
      expect(content).toContain('Body text')
    })

    it('wraps text that is not JSON when json is asked for', async () => {
      expect((await browser.fetch('https://start.example/', 'json')).content).toEqual({ data: PAGE_TEXT })
    })

    it('works in the private window and with showWindow', async () => {
      expect((await browser.fetch('https://start.example/', 'html', { privateMode: true })).content).toBe(PAGE_HTML)
      expect((await browser.fetch('https://start.example/', 'html', { showWindow: true })).content).toBe(PAGE_HTML)
    })
  })

  describe('tabs', () => {
    it('reuses the visible tab unless a new one is asked for', async () => {
      const first = await browser.open('https://one.example/')
      const again = await browser.open('https://two.example/')
      const fresh = await browser.open('https://three.example/', { newTab: true })

      expect(again.tabId).toBe(first.tabId)
      expect(fresh.tabId).not.toBe(first.tabId)
      expect(await browser.listTabs()).toHaveLength(2)
    })

    it('fetch with newTab adds a tab', async () => {
      await browser.open('https://one.example/')
      await browser.fetch('https://two.example/', 'html', { newTab: true })
      expect(await browser.listTabs()).toHaveLength(2)
    })

    it('closes and switches tabs', async () => {
      const a = await browser.open('https://a.example/', { newTab: true })
      const b = await browser.open('https://b.example/', { newTab: true })
      await browser.switchTab(a.tabId)
      await browser.switchTab(b.tabId)

      await browser.closeTab(a.tabId)

      expect((await browser.listTabs()).map((tab) => tab.tabId)).toEqual([b.tabId])
    })

    it('refuses to switch to a tab that does not exist', async () => {
      await browser.open('https://a.example/')
      await expect(browser.switchTab('missing')).rejects.toThrow('Tab missing not found')
      await expect(browser.switchTab('missing', true)).rejects.toThrow('Window not found for private mode')
    })

    it('createTab hands back the new view', async () => {
      const { tabId, view } = await browser.createTab({ showWindow: true })
      expect(tabId).toEqual(expect.any(String))
      expect(view).toBeDefined()
    })
  })

  describe('reset', () => {
    beforeEach(async () => {
      await browser.open('https://n1.example/', { newTab: true })
      await browser.open('https://n2.example/', { newTab: true })
      await browser.open('https://p.example/', { privateMode: true })
    })

    it('closes a single tab', async () => {
      const [first] = await browser.listTabs(false)
      await browser.reset({ privateMode: false, tabId: first.tabId })
      expect(await browser.listTabs(false)).toHaveLength(1)
    })

    it('closes one window', async () => {
      await browser.reset({ privateMode: false })
      expect(await browser.listTabs(false)).toHaveLength(0)
      expect(await browser.listTabs(true)).toHaveLength(1)
    })

    it('closes everything without arguments', async () => {
      await browser.reset()
      expect([...(await browser.listTabs(false)), ...(await browser.listTabs(true))]).toHaveLength(0)
    })
  })

  describe('window housekeeping', () => {
    it('brings an existing window on screen when asked', async () => {
      await browser.open('https://a.example/', { showWindow: false })
      expect((await browser.open('https://a.example/', { showWindow: true })).currentUrl).toBe(
        'https://landed.example/'
      )
    })

    it('closes the least recently used window beyond maxWindows', async () => {
      const limited = new CdpBrowserController({ maxWindows: 1 })
      await limited.open('https://a.example/')
      await limited.open('https://a.example/', { privateMode: true })

      expect(await limited.listTabs(false)).toHaveLength(0)
      expect(await limited.listTabs(true)).toHaveLength(1)
    })

    it('closes idle windows on the next call', async () => {
      const impatient = new CdpBrowserController({ idleTimeoutMs: 1 })
      await impatient.open('https://a.example/')
      await new Promise((resolve) => setTimeout(resolve, 10))
      await impatient.open('https://a.example/', { privateMode: true })

      expect(await impatient.listTabs(false)).toHaveLength(0)
    })
  })
})
