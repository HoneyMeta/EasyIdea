import { beforeEach, describe, expect, it, vi } from 'vitest'

import type * as ShortcutServiceModule from '../ShortcutService'

const mocks = vi.hoisted(() => {
  const registered = new Map<string, () => void>()
  /** accelerators another application holds */
  const takenElsewhere = new Set<string>()
  const globalShortcut = {
    register: vi.fn((accelerator: string, callback: () => void) => {
      if (registered.has(accelerator) || takenElsewhere.has(accelerator)) return false
      registered.set(accelerator, callback)
      return true
    }),
    unregister: vi.fn((accelerator: string) => {
      registered.delete(accelerator)
    }),
    unregisterAll: vi.fn(() => registered.clear()),
    isRegistered: vi.fn((accelerator: string) => registered.has(accelerator))
  }
  let stored: any[] = []
  const configManager = {
    getShortcuts: vi.fn(() => stored),
    saveShortcut: vi.fn((shortcut: any) => {
      const at = stored.findIndex((entry) => entry.key === shortcut.key)
      stored = at === -1 ? [...stored, shortcut] : stored.map((entry, index) => (index === at ? shortcut : entry))
    }),
    getLaunchToTray: vi.fn(() => false),
    setStored: (list: any[]) => {
      stored = list
    }
  }
  return {
    registered,
    takenElsewhere,
    globalShortcut,
    configManager,
    startFromShortcut: vi.fn(),
    toggleResearchClawMiniWindow: vi.fn()
  }
})

vi.mock('electron', () => ({ globalShortcut: mocks.globalShortcut }))
vi.mock('../ConfigManager', () => ({ configManager: mocks.configManager }))
vi.mock('../WindowService', () => ({
  windowService: {
    getMainWindow: vi.fn(() => null),
    toggleMainWindow: vi.fn(),
    toggleResearchClawMiniWindow: mocks.toggleResearchClawMiniWindow
  }
}))
vi.mock('../screenshot/ScreenshotService', () => ({
  screenshotService: { startFromShortcut: mocks.startFromShortcut }
}))
vi.mock('@main/utils/zoom', () => ({ handleZoomFactor: vi.fn() }))

type Service = typeof ShortcutServiceModule

const shortcut = (key: string, keys: string[], enabled = true) => ({
  key,
  shortcut: keys,
  enabled,
  editable: true,
  system: true
})

/** A main window whose focus and blur handlers can be fired. */
function fakeWindow() {
  const handlers = new Map<string, () => void>()
  return {
    on: vi.fn((event: string, handler: () => void) => handlers.set(event, handler)),
    once: vi.fn(),
    isDestroyed: () => false,
    isFocused: () => true,
    fire: (event: string) => handlers.get(event)?.()
  }
}

let service: Service

beforeEach(async () => {
  vi.resetModules()
  vi.clearAllMocks()
  mocks.registered.clear()
  mocks.takenElsewhere.clear()
  mocks.configManager.setStored([
    shortcut('research_claw_window', ['Alt', 'O']),
    shortcut('screenshot', ['Ctrl', 'Alt', 'Q'])
  ])
  service = await import('../ShortcutService')
})

describe('the screenshot shortcut', () => {
  it('is registered with the main window and starts a capture', () => {
    service.registerShortcuts(fakeWindow() as any)
    expect(mocks.registered.has('Ctrl+Alt+Q')).toBe(true)
    mocks.registered.get('Ctrl+Alt+Q')!()
    expect(mocks.startFromShortcut).toHaveBeenCalledTimes(1)
    expect(service.screenshotShortcutStatus()).toEqual({ accelerator: 'Ctrl+Alt+Q', enabled: true, registered: true })
  })

  it('stays registered when the main window loses the focus (it is universal)', () => {
    const win = fakeWindow()
    service.registerShortcuts(win as any)
    win.fire('blur')
    expect(mocks.globalShortcut.unregisterAll).toHaveBeenCalled()
    expect([...mocks.registered.keys()].sort()).toEqual(['Alt+O', 'Ctrl+Alt+Q'])

    mocks.globalShortcut.register.mockClear()
    win.fire('focus')
    // already registered: not asked for again, still reported as registered
    expect(mocks.globalShortcut.register).not.toHaveBeenCalledWith('Ctrl+Alt+Q', expect.any(Function))
    expect(service.screenshotShortcutStatus().registered).toBe(true)
  })

  it('moves to new keys: releases the old ones, registers and stores the new ones', () => {
    service.registerShortcuts(fakeWindow() as any)
    const status = service.applyScreenshotShortcut({ keys: ['Ctrl', 'Shift', 'S'], enabled: true })

    expect(status).toEqual({ accelerator: 'Ctrl+Shift+S', enabled: true, registered: true })
    expect(mocks.registered.has('Ctrl+Alt+Q')).toBe(false)
    expect(mocks.registered.has('Ctrl+Shift+S')).toBe(true)
    expect(mocks.configManager.saveShortcut).toHaveBeenCalledWith(shortcut('screenshot', ['Ctrl', 'Shift', 'S']))
  })

  it('says so when another application holds the keys', () => {
    service.registerShortcuts(fakeWindow() as any)
    mocks.takenElsewhere.add('Alt+A')
    expect(service.applyScreenshotShortcut({ keys: ['Alt', 'A'], enabled: true })).toEqual({
      accelerator: 'Alt+A',
      enabled: true,
      registered: false
    })
  })

  it('does not take the keys of another EasyIdea shortcut', () => {
    service.registerShortcuts(fakeWindow() as any)
    expect(service.applyScreenshotShortcut({ keys: ['Alt', 'O'], enabled: true }).registered).toBe(false)
    mocks.registered.get('Alt+O')!()
    expect(mocks.toggleResearchClawMiniWindow).toHaveBeenCalledTimes(1)
    expect(mocks.startFromShortcut).not.toHaveBeenCalled()
  })

  it('can be switched off and on again', () => {
    const win = fakeWindow()
    service.registerShortcuts(win as any)
    expect(service.applyScreenshotShortcut({ keys: ['Ctrl', 'Alt', 'Q'], enabled: false })).toEqual({
      accelerator: 'Ctrl+Alt+Q',
      enabled: false,
      registered: false
    })
    expect(mocks.registered.has('Ctrl+Alt+Q')).toBe(false)
    win.fire('blur')
    win.fire('focus')
    expect(mocks.registered.has('Ctrl+Alt+Q')).toBe(false)

    expect(service.applyScreenshotShortcut({ keys: ['Ctrl', 'Alt', 'Q'], enabled: true }).registered).toBe(true)
  })

  it('is registered even before the main window is wired, once it is', () => {
    mocks.configManager.setStored([])
    service.applyScreenshotShortcut({ keys: ['Ctrl', 'Alt', 'Q'], enabled: true })
    expect(mocks.registered.has('Ctrl+Alt+Q')).toBe(false)
    service.registerShortcuts(fakeWindow() as any)
    expect(mocks.registered.has('Ctrl+Alt+Q')).toBe(true)
  })
})

describe('toAccelerator', () => {
  it('spells recorded keys the way Electron expects', () => {
    expect(service.toAccelerator(['Command', 'Shift', 'ArrowUp'])).toBe('CommandOrControl+Shift+Up')
    expect(service.toAccelerator('Control+Alt+Q')).toBe('Ctrl+Alt+Q')
  })
})
