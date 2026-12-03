import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const env = vi.hoisted(() => ({
  mac: false,
  shortcuts: [] as any[],
  hotkeys: vi.fn()
}))

vi.mock('@renderer/config/constant', () => ({
  get isMac() {
    return env.mac
  },
  isWin: true
}))
vi.mock('@renderer/store', () => ({
  useAppSelector: (select: any) => select({ shortcuts: { shortcuts: env.shortcuts } })
}))
vi.mock('react-hotkeys-hook', () => ({ useHotkeys: env.hotkeys }))

import { useShortcut, useShortcuts } from '../useShortcuts'

const shortcut = (key: string, keys: string[], enabled = true, system = false) => ({
  key,
  shortcut: keys,
  enabled,
  system,
  editable: true
})

beforeEach(() => {
  env.mac = false
  env.hotkeys.mockReset()
  env.shortcuts = [
    shortcut('project_editor_search', ['CommandOrControl', 'F']),
    shortcut('zoom_in', ['CommandOrControl', '='], true, true),
    shortcut('switched_off', ['CommandOrControl', 'T'], false),
    shortcut('meta_combo', ['Command', 'Shift', 'K']),
    shortcut('exit_fullscreen', ['Escape'], true, true)
  ]
})

const lastHotkey = () => {
  const [keys, handler, options] = env.hotkeys.mock.calls.at(-1)!
  return { keys, handler, options }
}

describe('useShortcut', () => {
  it('binds the stored keys, Ctrl on Windows and Linux, Cmd on macOS', () => {
    renderHook(() => useShortcut('project_editor_search', vi.fn()))
    expect(lastHotkey().keys).toBe('ctrl+f')
    expect(lastHotkey().options).toEqual({
      enableOnFormTags: true,
      description: 'project_editor_search',
      enabled: true
    })
    env.mac = true
    renderHook(() => useShortcut('project_editor_search', vi.fn()))
    expect(lastHotkey().keys).toBe('meta+f')
    renderHook(() => useShortcut('meta_combo', vi.fn()))
    expect(lastHotkey().keys).toBe('meta+shift+k')
    renderHook(() => useShortcut('exit_fullscreen', vi.fn()))
    expect(lastHotkey().keys).toBe('escape')
  })

  it('passes enableOnContentEditable on, so Ctrl+F also works inside the CodeMirror editor', () => {
    renderHook(() =>
      useShortcut('project_editor_search', vi.fn(), {
        enableOnFormTags: true,
        enableOnContentEditable: true,
        enabled: true
      })
    )
    expect(lastHotkey().options).toMatchObject({ enableOnFormTags: true, enableOnContentEditable: true })
  })

  it('binds nothing for disabled or unknown shortcuts', () => {
    renderHook(() => useShortcut('switched_off', vi.fn()))
    expect(lastHotkey()).toMatchObject({ keys: 'none', options: { enabled: false, description: 'switched_off' } })
    renderHook(() => useShortcut('missing', vi.fn(), { description: 'mine' }))
    expect(lastHotkey()).toMatchObject({ keys: 'none', options: { enabled: false, description: 'mine' } })
  })

  it('by default stops the browser action and works inside inputs', () => {
    const callback = vi.fn()
    renderHook(() => useShortcut('project_editor_search', callback))
    const event = { preventDefault: vi.fn() } as unknown as KeyboardEvent
    lastHotkey().handler(event)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(callback).toHaveBeenCalledWith(event)
  })

  it('takes given options as they are: no preventDefault unless asked, and can be switched off', () => {
    const callback = vi.fn()
    renderHook(() => useShortcut('project_editor_search', callback, { enableOnFormTags: false, enabled: false }))
    const event = { preventDefault: vi.fn() } as unknown as KeyboardEvent
    expect(lastHotkey().options).toEqual({
      enableOnFormTags: false,
      description: 'project_editor_search',
      enabled: true
    })
    lastHotkey().handler(event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(callback).not.toHaveBeenCalled()
  })
})

describe('useShortcuts', () => {
  it('lists system shortcuts first, keeping the stored order otherwise', () => {
    const { result } = renderHook(() => useShortcuts())
    expect(result.current.shortcuts.map((s) => s.key)).toEqual([
      'zoom_in',
      'exit_fullscreen',
      'project_editor_search',
      'switched_off',
      'meta_combo'
    ])
  })
})
