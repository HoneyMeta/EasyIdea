import store from '@renderer/store'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { Provider } from 'react-redux'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useSettings } from '../useSettings'

const api = { setAutoUpdate: vi.fn(), setTray: vi.fn(), setTrayOnClose: vi.fn() }

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(window, { api: { ...(window as any).api, ...api } })
})

const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>

describe('useSettings', () => {
  it('keeps the same setters across renders and settings changes', () => {
    const view = renderHook(() => useSettings(), { wrapper })
    const first = view.result.current
    act(() => first.setAutoCheckUpdate(!first.autoCheckUpdate))
    view.rerender()
    const second = view.result.current
    expect(second.autoCheckUpdate).toBe(!first.autoCheckUpdate)
    for (const name of ['setAutoCheckUpdate', 'setTray', 'setTheme', 'setLaunch', 'updateSidebarIcons'] as const) {
      expect(second[name]).toBe(first[name])
    }
  })

  it('stores a main-process preference and hands it to the main process', () => {
    const { result } = renderHook(() => useSettings(), { wrapper })
    act(() => result.current.setAutoCheckUpdate(false))
    expect(store.getState().settings.autoCheckUpdate).toBe(false)
    expect(api.setAutoUpdate).toHaveBeenCalledWith(false)
    act(() => result.current.setTray(true, false))
    expect(api.setTray).toHaveBeenCalledWith(true)
    expect(api.setTrayOnClose).toHaveBeenCalledWith(false)
  })
})
