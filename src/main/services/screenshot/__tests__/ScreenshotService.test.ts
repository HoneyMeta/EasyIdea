import { promises as fs } from 'node:fs'

import { IpcChannel } from '@shared/IpcChannel'
import { screen } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  /** A NativeImage stand-in that remembers its size. */
  const picture = (width: number, height: number): any => ({
    getSize: () => ({ width, height }),
    isEmpty: () => false,
    crop: vi.fn((area: { width: number; height: number }) => picture(area.width, area.height)),
    toJPEG: () => Buffer.from('jpeg'),
    toPNG: () => Buffer.from('png')
  })
  let nextId = 100
  /** An overlay window stand-in. */
  const overlayWindow = () => {
    const win = {
      webContents: { id: nextId++, send: vi.fn(), focus: vi.fn() },
      destroyed: false,
      isDestroyed: () => win.destroyed,
      destroy: vi.fn(() => {
        win.destroyed = true
      }),
      hide: vi.fn(),
      on: vi.fn()
    }
    return win
  }
  const display = { id: 1, bounds: { x: 0, y: 0, width: 200, height: 100 }, scaleFactor: 2 }
  return {
    picture,
    overlayWindow,
    display,
    overlays: [] as ReturnType<typeof overlayWindow>[],
    windowService: {
      getMainWindow: vi.fn(() => null),
      hideMiniWindow: vi.fn(),
      showResearchClawMiniWindow: vi.fn(),
      sendToResearchClawView: vi.fn(),
      showMainWindow: vi.fn(),
      holdResearchClawBubble: vi.fn(() => true),
      releaseResearchClawBubble: vi.fn()
    },
    getSources: vi.fn(),
    showSaveDialog: vi.fn(),
    clawWindow: { isDestroyed: () => false, isVisible: () => true },
    clawContents: { id: 7 },
    reveal: vi.fn(),
    toast: vi.fn()
  }
})

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => '/pictures'), focus: vi.fn(), isHidden: vi.fn(() => false), show: vi.fn() },
  BrowserWindow: { getFocusedWindow: vi.fn(() => null), fromWebContents: vi.fn(() => mocks.clawWindow) },
  clipboard: { writeImage: vi.fn() },
  desktopCapturer: { getSources: mocks.getSources },
  dialog: { showSaveDialog: mocks.showSaveDialog },
  screen: {
    getAllDisplays: vi.fn(() => [mocks.display]),
    getCursorScreenPoint: vi.fn(() => ({ x: 10, y: 10 })),
    getDisplayNearestPoint: vi.fn(() => mocks.display),
    on: vi.fn(),
    removeListener: vi.fn()
  },
  webContents: { fromId: vi.fn((id: number) => (id === mocks.clawContents.id ? mocks.clawContents : null)) }
}))
vi.mock('@main/constant', () => ({ isMac: false }))
vi.mock('@main/utils/file', () => ({ getTempDir: () => '/tmp/EasyIdea' }))
vi.mock('@main/utils/locales', () => ({ t: (key: string) => key }))
vi.mock('../../ConfigManager', () => ({
  ConfigKeys: { ScreenshotSaveFolder: 'screenshotSaveFolder' },
  configManager: { get: vi.fn(), set: vi.fn() }
}))
vi.mock('../../WindowService', () => ({ windowService: mocks.windowService }))
vi.mock('../overlayWindow', () => ({
  createOverlayWindow: vi.fn(() => {
    const win = mocks.overlayWindow()
    mocks.overlays.push(win)
    return win
  }),
  revealOverlayWindow: mocks.reveal
}))
vi.mock('../screenAccess', () => ({ ensureScreenAccess: vi.fn(async () => true) }))
vi.mock('../toast', () => ({ showScreenshotToast: mocks.toast }))
vi.mock('../screenshotFiles', () => ({
  saveFolder: vi.fn(async () => '/pictures'),
  screenshotFileName: vi.fn(() => 'shot.png'),
  writeTempScreenshot: vi.fn(async () => '/tmp/EasyIdea/screenshots/shot.png'),
  removeOldScreenshots: vi.fn(async () => 0)
}))

import { ScreenshotService } from '../ScreenshotService'

const HALF = { x: 0, y: 0, width: 0.5, height: 0.5 }

let service: ScreenshotService

/** Starts a capture and shows its overlay; returns the overlay window. */
async function capture(origin: 'panel' | 'claw' = 'panel') {
  const sender = origin === 'claw' ? mocks.clawContents : { id: 3 }
  await expect(service.startFromButton(sender as any, { origin, panelId: 'p' })).resolves.toEqual({ started: true })
  const overlay = mocks.overlays.at(-1)!
  service.overlayReady(overlay.webContents as any)
  return overlay
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.overlays.length = 0
  mocks.windowService.holdResearchClawBubble.mockReturnValue(true)
  mocks.getSources.mockResolvedValue([
    { id: 'screen:1:0', display_id: '1', name: 'Screen', thumbnail: mocks.picture(400, 200) }
  ])
  service = new ScreenshotService()
})

afterEach(() => {
  // every test leaves the capture finished
  expect(service.isCapturing()).toBe(false)
})

describe('saving from the overlay', () => {
  it('brings the overlay back with its selection when the save dialog is cancelled', async () => {
    mocks.showSaveDialog.mockResolvedValueOnce({ canceled: true })
    const overlay = await capture()
    expect(mocks.reveal).toHaveBeenCalledTimes(1)

    service.overlayFinish(overlay.webContents as any, { action: 'save', rect: HALF })
    await vi.waitFor(() => expect(overlay.webContents.send).toHaveBeenCalledWith(IpcChannel.Screenshot_OverlayResume))
    expect(overlay.hide).toHaveBeenCalled()
    expect(mocks.reveal).toHaveBeenCalledTimes(2)
    expect(mocks.reveal.mock.calls[1][2]).toBe(true)
    expect(overlay.destroy).not.toHaveBeenCalled()
    expect(fs.writeFile).not.toHaveBeenCalled()
    expect(service.isCapturing()).toBe(true)
    expect(mocks.windowService.releaseResearchClawBubble).not.toHaveBeenCalled()

    // the same selection can be saved after all
    mocks.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: '/pictures/mine' })
    service.overlayFinish(overlay.webContents as any, { action: 'save', rect: HALF })
    await vi.waitFor(() => expect(overlay.destroy).toHaveBeenCalled())
    expect(fs.writeFile).toHaveBeenCalledWith('/pictures/mine.png', Buffer.from('png'))
    await vi.waitFor(() => expect(mocks.windowService.releaseResearchClawBubble).toHaveBeenCalledWith(true))
  })

  it('cuts the selection out at physical pixels and ends the capture once saved', async () => {
    mocks.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: '/pictures/a.png' })
    const overlay = await capture()
    service.overlayFinish(overlay.webContents as any, { action: 'save', rect: HALF })
    await vi.waitFor(() => expect(fs.writeFile).toHaveBeenCalledWith('/pictures/a.png', Buffer.from('png')))
    const thumbnail = (await mocks.getSources.mock.results[0].value)[0].thumbnail
    expect(thumbnail.crop).toHaveBeenCalledWith({ x: 0, y: 0, width: 200, height: 100 })
    await vi.waitFor(() => expect(overlay.destroy).toHaveBeenCalled())
  })

  it('ignores other actions while the save dialog is open', async () => {
    let answer: (value: unknown) => void = () => undefined
    mocks.showSaveDialog.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const overlay = await capture()
    service.overlayFinish(overlay.webContents as any, { action: 'save', rect: HALF })
    await vi.waitFor(() => expect(mocks.showSaveDialog).toHaveBeenCalled())
    service.overlayFinish(overlay.webContents as any, { action: 'cancel' })
    expect(overlay.destroy).not.toHaveBeenCalled()

    answer({ canceled: true })
    await vi.waitFor(() => expect(overlay.webContents.send).toHaveBeenCalledWith(IpcChannel.Screenshot_OverlayResume))
    service.overlayFinish(overlay.webContents as any, { action: 'cancel' })
    expect(overlay.destroy).toHaveBeenCalled()
  })
})

describe('screens changing during a capture', () => {
  const metricsListener = () => {
    const calls = vi.mocked(screen.on).mock.calls as unknown as [string, (...args: unknown[]) => void][]
    return calls.filter(([name]) => name === 'display-metrics-changed').at(-1)![1]
  }

  it('keeps going when only the work area changes (taskbar, docked side bar)', async () => {
    const overlay = await capture()
    metricsListener()({}, mocks.display, ['workArea'])
    expect(service.isCapturing()).toBe(true)
    expect(overlay.destroy).not.toHaveBeenCalled()
    service.overlayFinish(overlay.webContents as any, { action: 'cancel' })
  })

  it('cancels when a display changes size or scale', async () => {
    const overlay = await capture()
    metricsListener()({}, mocks.display, ['workArea', 'scaleFactor'])
    expect(service.isCapturing()).toBe(false)
    expect(overlay.destroy).toHaveBeenCalled()
    expect(screen.removeListener).toHaveBeenCalledWith('display-metrics-changed', expect.any(Function))
  })
})

describe('the Claw bubble (desktop pet) and the Claw window', () => {
  it('keeps the bubble off the screen during the capture and brings it back on cancel', async () => {
    const overlay = await capture()
    expect(mocks.windowService.holdResearchClawBubble).toHaveBeenCalledTimes(1)
    expect(mocks.windowService.holdResearchClawBubble.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.getSources.mock.invocationCallOrder[0]
    )
    service.overlayFinish(overlay.webContents as any, { action: 'cancel' })
    await vi.waitFor(() => expect(mocks.windowService.releaseResearchClawBubble).toHaveBeenCalledWith(true))
  })

  it('brings the bubble and the Claw back when the screens cannot be captured', async () => {
    mocks.getSources.mockRejectedValueOnce('Failed to get sources.')
    await expect(service.startFromButton(mocks.clawContents as any, { origin: 'claw' })).resolves.toEqual({
      started: false,
      reason: 'failed'
    })
    expect(mocks.windowService.hideMiniWindow).toHaveBeenCalled()
    expect(mocks.windowService.showResearchClawMiniWindow).toHaveBeenCalled()
    expect(mocks.windowService.releaseResearchClawBubble).toHaveBeenCalledWith(true)
    expect(mocks.toast).toHaveBeenCalledWith('screenshot.capture_failed', null)
  })

  it('hides the Claw for its own button and shows it again after cancelling', async () => {
    mocks.windowService.holdResearchClawBubble.mockReturnValue(false)
    const overlay = await capture('claw')
    expect(mocks.windowService.hideMiniWindow).toHaveBeenCalled()
    service.overlayFinish(overlay.webContents as any, { action: 'cancel' })
    await vi.waitFor(() => expect(mocks.windowService.showResearchClawMiniWindow).toHaveBeenCalled())
    expect(mocks.windowService.releaseResearchClawBubble).toHaveBeenCalledWith(false)
  })
})
