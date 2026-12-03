import type { DriveStep } from 'driver.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const driverMock = vi.hoisted(() => {
  const instances: Array<{ steps: DriveStep[]; config: Record<string, any> }> = []
  return {
    instances,
    driver: vi.fn((config: Record<string, any>) => {
      const instance = { steps: [] as DriveStep[], config }
      instances.push(instance)
      return {
        setSteps: (steps: DriveStep[]) => {
          instance.steps = steps
        },
        drive: vi.fn(),
        hasNextStep: () => false,
        moveNext: vi.fn(),
        destroy: () => config.onDestroyed?.(undefined, {}, {})
      }
    })
  }
})

vi.mock('driver.js', () => ({ driver: driverMock.driver }))
vi.mock('driver.js/dist/driver.css', () => ({}))
vi.mock('@renderer/styles/tour.css', () => ({}))

const step = (tour: string): DriveStep => ({
  element: `[data-tour="${tour}"]`,
  popover: { title: tour }
})

const mount = (tour: string, visible = true): HTMLElement => {
  const element = document.createElement('div')
  element.setAttribute('data-tour', tour)
  element.getClientRects = () => (visible ? ([{}] as unknown as DOMRectList) : ([] as unknown as DOMRectList))
  document.body.appendChild(element)
  return element
}

const titles = (steps: DriveStep[]) => steps.map((item) => item.popover?.title)

async function loadService() {
  vi.resetModules()
  return (await import('../TourService')).tourService
}

describe('TourService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'requestAnimationFrame'] })
    localStorage.clear()
    document.body.innerHTML = ''
    driverMock.instances.length = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('prepends the shared intro once and marks both tours completed', async () => {
    const service = await loadService()
    mount('intro-nav')
    mount('writing-editor')

    const intro = { tourId: 'project-intro' as const, steps: [step('intro-nav'), step('intro-missing')] }
    const shown = service.startTourWhenReady('writing', [step('writing-editor')], undefined, { intro })
    await vi.runAllTimersAsync()

    expect(titles(driverMock.instances[0].steps)).toEqual(['intro-nav', 'writing-editor'])
    service.destroy()
    await expect(shown).resolves.toBe(true)
    expect(service.isCompleted('writing')).toBe(true)
    expect(service.isCompleted('project-intro')).toBe(true)

    mount('coding-editor')
    void service.startTourWhenReady('coding', [step('coding-editor')], undefined, { intro })
    await vi.runAllTimersAsync()
    expect(titles(driverMock.instances[1].steps)).toEqual(['coding-editor'])
  })

  it.each([
    ['en-US', ['Next', 'Back', 'Done']],
    ['zh-CN', ['下一步', '上一步', '完成']]
  ])('labels the tour buttons in the UI language (%s)', async (language, labels) => {
    const service = await loadService()
    const i18n = (await import('@renderer/i18n')).default
    await i18n.changeLanguage(language)
    mount('home-actions')

    void service.startTourWhenReady('home', [step('home-actions')])
    await vi.runAllTimersAsync()

    const { nextBtnText, prevBtnText, doneBtnText } = driverMock.instances[0].config
    expect([nextBtnText, prevBtnText, doneBtnText]).toEqual(labels)
  })

  it('resolves selectors to the visible element instead of a hidden keep-alive copy', async () => {
    const service = await loadService()
    mount('ai-chat', false)
    const visible = mount('ai-chat')

    void service.startTourWhenReady('datahub', [step('ai-chat')])
    await vi.runAllTimersAsync()

    const element = driverMock.instances[0].steps[0].element
    expect(typeof element).toBe('function')
    expect((element as () => Element)()).toBe(visible)
  })

  it('drops a queued tour whose page is no longer active without completing it', async () => {
    const service = await loadService()
    mount('home-actions')
    mount('idea-panel')

    void service.startTourWhenReady('home', [step('home-actions')])
    await vi.runAllTimersAsync()

    let ideaActive = true
    const idea = service.startTourWhenReady('idea', [step('idea-panel')], undefined, { isActive: () => ideaActive })
    await vi.runAllTimersAsync()

    ideaActive = false
    service.destroy()
    await vi.runAllTimersAsync()

    await expect(idea).resolves.toBe(false)
    expect(driverMock.instances).toHaveLength(1)
    expect(service.isCompleted('idea')).toBe(false)
  })

  describe('when its window closes (pagehide)', () => {
    // Every window that imports the service (main window, ResearchClaw mini window) keeps its own copy of
    // the finished tours; only the handler of the instance under test is called.
    async function loadWithPageHide() {
      const add = vi.spyOn(window, 'addEventListener')
      const service = await loadService()
      const onPageHide = add.mock.calls.find((call) => String(call[0]) === 'pagehide')![1] as () => void
      add.mockRestore()
      return { service, onPageHide }
    }
    const stored = () => JSON.parse(localStorage.getItem('easyidea_completed_tours') ?? 'null')

    it('leaves tours another window finished in the meantime alone', async () => {
      const { onPageHide } = await loadWithPageHide()
      localStorage.setItem('easyidea_completed_tours', JSON.stringify(['home', 'project-intro']))

      onPageHide()

      expect(stored()).toEqual(['home', 'project-intro'])
    })

    it('still saves a tour it finished just before closing', async () => {
      const { service, onPageHide } = await loadWithPageHide()
      service.markCompleted('home')

      onPageHide()

      expect(stored()).toEqual(['home'])
    })
  })

  describe('with several windows', () => {
    const stored = () => JSON.parse(localStorage.getItem('easyidea_completed_tours') ?? 'null')

    it('keeps the tours another window finished when this one finishes its own', async () => {
      // the ResearchClaw mini window loads the list at start, before the user has finished anything
      const miniWindow = await loadService()
      localStorage.setItem('easyidea_completed_tours', JSON.stringify(['home', 'project-intro']))

      miniWindow.markCompleted('idea')
      await vi.runAllTimersAsync()

      expect(stored()).toEqual(['home', 'project-intro', 'idea'])
      expect(miniWindow.isCompleted('home')).toBe(true)
    })

    it('still removes a tour this window resets, and resetting all clears the list', async () => {
      localStorage.setItem('easyidea_completed_tours', JSON.stringify(['home', 'project-intro']))
      const service = await loadService()

      service.resetTour('project-intro')
      await vi.runAllTimersAsync()
      expect(stored()).toEqual(['home'])

      service.resetAllTours()
      await vi.runAllTimersAsync()
      expect(stored()).toEqual([])
    })
  })

  it('treats the intro as seen for users who finished an old module tour', async () => {
    localStorage.setItem('easyidea_completed_tours', JSON.stringify(['writing']))
    const service = await loadService()
    expect(service.isCompleted('project-intro')).toBe(true)

    // and stores it with the next save
    service.markCompleted('home')
    await vi.runAllTimersAsync()
    expect(JSON.parse(localStorage.getItem('easyidea_completed_tours') ?? '[]')).toEqual([
      'writing',
      'project-intro',
      'home'
    ])
  })

  it('closes the tour and returns focus when the user starts typing into the chat input', async () => {
    const service = await loadService()
    const composer = mount('chat-composer')
    const textarea = document.createElement('textarea')
    composer.appendChild(textarea)

    const shown = service.startTourWhenReady('researchclaw-mini', [step('chat-composer')], undefined, {
      dismissOnInputIn: '[data-tour="chat-composer"]'
    })
    await vi.runAllTimersAsync()
    expect(driverMock.instances).toHaveLength(1)

    // 方向键留给引导翻页，不关闭
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    expect(service.isCompleted('researchclaw-mini')).toBe(false)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h' }))
    await expect(shown).resolves.toBe(true)
    expect(service.isCompleted('researchclaw-mini')).toBe(true)
    await vi.runAllTimersAsync()
    expect(document.activeElement).toBe(textarea)

    // 引导结束后监听已解除：之后的引导不会被打字关掉
    mount('writing-editor')
    void service.startTourWhenReady('writing', [step('writing-editor')])
    await vi.runAllTimersAsync()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h' }))
    expect(service.isCompleted('writing')).toBe(false)
  })
})
