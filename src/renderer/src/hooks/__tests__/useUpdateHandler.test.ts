import { IpcChannel } from '@shared/IpcChannel'
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const env = vi.hoisted(() => ({
  dispatch: vi.fn(),
  show: vi.fn(async () => {}),
  listeners: new Map<string, (...args: any[]) => void>(),
  removed: [] as string[],
  failedInstall: null as any
}))

vi.mock('@renderer/store', () => ({ useAppDispatch: () => env.dispatch }))
vi.mock('@renderer/components/Popups/UpdateDialogPopup', () => ({ default: { show: env.show } }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

import useUpdateHandler from '../useUpdateHandler'

const toast = { success: vi.fn() }
const closeError = vi.fn()
const modal = { info: vi.fn() }

beforeEach(() => {
  env.dispatch.mockReset()
  env.show.mockClear()
  env.listeners.clear()
  env.removed.length = 0
  env.failedInstall = null
  toast.success.mockReset()
  closeError.mockReset()
  modal.info.mockReset().mockReturnValue({ destroy: closeError })
  window.toast = toast as any
  window.modal = modal as any
  window.location.hash = ''
  ;(window as any).electron = {
    ipcRenderer: {
      on: (channel: string, listener: (...args: any[]) => void) => {
        env.listeners.set(channel, listener)
        return () => env.removed.push(channel)
      }
    }
  }
  ;(window as any).api = { consumeFailedUpdateInstall: vi.fn(async () => env.failedInstall) }
})

const emit = (channel: string, ...args: unknown[]) => env.listeners.get(channel)!({}, ...args)
const states = () => env.dispatch.mock.calls.map((call) => call[0].payload)

describe('useUpdateHandler', () => {
  it('tracks the update lifecycle in the runtime state', () => {
    renderHook(() => useUpdateHandler())
    const info = { version: '9.0.0' }
    emit(IpcChannel.UpdateAvailable, info)
    emit(IpcChannel.DownloadUpdate)
    emit(IpcChannel.DownloadProgress, { percent: 40 })
    emit(IpcChannel.DownloadProgress, { percent: 100 })
    emit(IpcChannel.UpdateDownloaded, info)
    expect(states()).toEqual([
      {
        checking: false,
        downloading: false,
        downloaded: false,
        downloadProgress: 0,
        info,
        available: true,
        ignore: false
      },
      { checking: false, downloading: true, downloaded: false, downloadProgress: 0 },
      { downloading: true, downloadProgress: 40 },
      { downloading: false, downloadProgress: 100 },
      { checking: false, downloading: false, info, downloaded: true, available: true, ignore: false }
    ])
    expect(env.dispatch.mock.calls.every((call) => call[0].type === 'runtime/setUpdateState')).toBe(true)
  })

  it('offers each downloaded version once', () => {
    renderHook(() => useUpdateHandler())
    emit(IpcChannel.UpdateDownloaded, { version: '1.1' })
    emit(IpcChannel.UpdateDownloaded, { version: '1.1' })
    emit(IpcChannel.UpdateDownloaded, { version: '1.2' })
    expect(env.show.mock.calls.map((call: any[]) => [call[0].mode, call[0].releaseInfo.version])).toEqual([
      ['downloaded', '1.1'],
      ['downloaded', '1.2']
    ])
  })

  it('says "up to date" and shows errors only on the About page', () => {
    renderHook(() => useUpdateHandler())
    emit(IpcChannel.UpdateNotAvailable)
    emit(IpcChannel.UpdateError, new Error('net'))
    expect(toast.success).not.toHaveBeenCalled()
    expect(modal.info).not.toHaveBeenCalled()
    expect(states()).toEqual([
      {
        checking: false,
        downloading: false,
        downloaded: false,
        downloadProgress: 0,
        available: false,
        info: null,
        ignore: false
      },
      { checking: false, downloading: false, downloadProgress: 0 }
    ])

    window.location.hash = '#/settings/about'
    emit(IpcChannel.UpdateNotAvailable)
    emit(IpcChannel.UpdateError, new Error('net'))
    emit(IpcChannel.UpdateError, undefined)
    expect(toast.success).toHaveBeenCalledWith('settings.about.updateNotAvailable')
    expect(modal.info.mock.calls.map((call) => call[0])).toEqual([
      { title: 'settings.about.updateError', content: 'net', icon: null },
      { title: 'settings.about.updateError', content: 'settings.about.updateError', icon: null }
    ])
    // the second error took the place of the first
    expect(closeError).toHaveBeenCalledTimes(1)
  })

  it('reopens the dialog for an install that failed last time', async () => {
    env.failedInstall = { targetVersion: '3.0', attemptedAt: 5, installerPath: '/tmp/setup.exe' }
    renderHook(() => useUpdateHandler())
    await waitFor(() => expect(env.show).toHaveBeenCalled())
    expect(env.show).toHaveBeenCalledWith({
      installerPath: '/tmp/setup.exe',
      mode: 'installFailed',
      releaseInfo: { releaseNotes: '', version: '3.0' }
    })
  })

  it('stops listening when unmounted', () => {
    const { unmount } = renderHook(() => useUpdateHandler())
    unmount()
    expect(env.removed.sort()).toEqual(
      [
        IpcChannel.UpdateNotAvailable,
        IpcChannel.UpdateAvailable,
        IpcChannel.DownloadUpdate,
        IpcChannel.DownloadProgress,
        IpcChannel.UpdateDownloaded,
        IpcChannel.UpdateError
      ].sort()
    )
  })
})
