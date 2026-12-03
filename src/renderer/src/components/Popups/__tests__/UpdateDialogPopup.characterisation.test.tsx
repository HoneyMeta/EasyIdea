/**
 * Characterisation of the update dialog in its three modes (an update to download, a downloaded
 * update to install, an install that did not finish): texts, buttons, the install hand-off to the
 * main process, the manual install fallback and "later". Recorded on the code inherited from the fork.
 */
import type * as Constants from '@renderer/config/constant'
import i18n from '@renderer/i18n'
import { IpcChannel } from '@shared/IpcChannel'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type React from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { domShape } from '../../__tests__/helpers/domShape'

const hoisted = vi.hoisted(() => ({
  shown: [] as Array<{ element: unknown; id: string }>,
  hidden: [] as string[],
  dispatched: [] as unknown[],
  saveData: vi.fn(async () => undefined)
}))

vi.mock('@renderer/components/TopView', () => ({
  TopView: {
    show: (element: unknown, id: string) => hoisted.shown.push({ element, id }),
    hide: (id: string) => hoisted.hidden.push(id)
  }
}))
vi.mock('@renderer/store', () => ({
  handleSaveData: () => hoisted.saveData(),
  useAppDispatch: () => (action: unknown) => hoisted.dispatched.push(action)
}))
vi.mock('@renderer/config/constant', async (importOriginal) => ({
  ...(await importOriginal<typeof Constants>()),
  isWin: true
}))

import UpdateDialogPopup from '../UpdateDialogPopup'

const api = {
  getDownloadedInstallerInfo: vi.fn(async () => ({ installerPath: 'C:/Updates/EasyIdea-2.1.0.exe' })),
  downloadUpdate: vi.fn(async () => undefined),
  quitAndInstall: vi.fn(async () => undefined),
  file: { showInFolder: vi.fn(async () => undefined) }
}
const toast = { error: vi.fn(), success: vi.fn() }
const confirm = vi.fn()

const FEATURES = "## What's New\n- Faster search in references\n- A darker dark theme\n\n## Fixes\n- Crash on start"
const PROSE = 'This release mostly improves stability.'

function open(params: Parameters<typeof UpdateDialogPopup.show>[0]) {
  const result = UpdateDialogPopup.show(params)
  const shown = hoisted.shown.at(-1)!
  expect(shown.id).toBe('UpdateDialogPopup')
  render(shown.element as React.ReactElement)
  return result
}

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))
const footer = () => Array.from(document.querySelectorAll('.ant-modal-footer button')).map((b) => b.textContent)
const modal = () => document.querySelector('.ant-modal-content')

beforeAll(async () => {
  await i18n.changeLanguage('cimode')
})

beforeEach(() => {
  hoisted.shown.length = 0
  hoisted.hidden.length = 0
  hoisted.dispatched.length = 0
  hoisted.saveData.mockReset().mockResolvedValue(undefined)
  Object.values(api).forEach((fn) => typeof fn === 'function' && fn.mockClear())
  api.file.showInFolder.mockClear()
  api.getDownloadedInstallerInfo.mockResolvedValue({ installerPath: 'C:/Updates/EasyIdea-2.1.0.exe' })
  toast.error.mockReset()
  toast.success.mockReset()
  confirm.mockReset()
  ;(window as any).api = api
  ;(window as any).toast = toast
  ;(window as any).modal = { confirm }
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('update dialog', () => {
  it('offers a found update for download', async () => {
    open({ releaseInfo: { version: '2.1.0', releaseNotes: FEATURES } as any, mode: 'available' })
    await settle()
    expect(api.getDownloadedInstallerInfo).not.toHaveBeenCalled()
    expect(footer()).toEqual(['update.later', 'button.download'])
    expect(domShape(modal())).toMatchSnapshot()
  })

  it('downloads and closes, or says the download failed', async () => {
    open({ releaseInfo: { version: '2.1.0', releaseNotes: PROSE } as any, mode: 'available' })
    await act(async () => void fireEvent.click(screen.getByText('button.download')))
    expect(api.downloadUpdate).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(hoisted.hidden).toEqual(['UpdateDialogPopup']), { timeout: 3000 })

    cleanup()
    api.downloadUpdate.mockRejectedValueOnce(new Error('offline'))
    open({ releaseInfo: { version: '2.1.0', releaseNotes: PROSE } as any, mode: 'available' })
    await act(async () => void fireEvent.click(screen.getByText('button.download')))
    expect(toast.error).toHaveBeenCalledWith('settings.about.updateError')
    expect(document.querySelector('.ant-modal-footer .ant-btn-loading')).toBeNull()
  })

  it('offers a downloaded update for install, with the manual fallback', async () => {
    open({ releaseInfo: { version: '2.1.0', releaseNotes: PROSE } as any })
    await settle()
    expect(api.getDownloadedInstallerInfo).toHaveBeenCalledTimes(1)
    expect(footer()).toEqual(['update.later', 'update.manualInstall', 'update.install'])
    expect(domShape(modal())).toMatchSnapshot()
  })

  it('skips the lookup when it was given the installer', async () => {
    open({ releaseInfo: { version: '2.1.0', releaseNotes: '' } as any, installerPath: 'D:/x.exe', mode: 'downloaded' })
    await settle()
    expect(api.getDownloadedInstallerInfo).not.toHaveBeenCalled()
    expect(footer()).toEqual(['update.later', 'update.manualInstall', 'update.install'])
    expect(document.querySelector('.ant-modal-body')?.textContent).toContain('update.noReleaseNotes')
  })

  it('has no manual install without an installer', async () => {
    api.getDownloadedInstallerInfo.mockResolvedValueOnce(null as any)
    open({ releaseInfo: { version: '2.1.0', releaseNotes: PROSE } as any, mode: 'downloaded' })
    await settle()
    expect(footer()).toEqual(['update.later', 'update.install'])
  })

  it('saves, shows the installing state and hands over to the installer', async () => {
    vi.useFakeTimers()
    open({ releaseInfo: { version: '2.1.0', releaseNotes: PROSE } as any, mode: 'downloaded' })
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
    await act(async () => void fireEvent.click(screen.getByText('update.install')))
    expect(hoisted.saveData).toHaveBeenCalledTimes(1)
    expect(footer()).toEqual([])
    expect(document.querySelector('.ant-modal-close')).toBeNull()
    expect(domShape(modal())).toMatchSnapshot()
    await act(async () => void (await vi.advanceTimersByTimeAsync(899)))
    expect(api.quitAndInstall).not.toHaveBeenCalled()
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)))
    expect(api.quitAndInstall).toHaveBeenCalledWith({ version: '2.1.0' })
  })

  it('returns to the offer when the installer does not start', async () => {
    vi.useFakeTimers()
    api.quitAndInstall.mockRejectedValueOnce(new Error('busy'))
    open({ releaseInfo: { version: '2.1.0', releaseNotes: PROSE } as any, mode: 'downloaded' })
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
    await act(async () => void fireEvent.click(screen.getByText('update.install')))
    await act(async () => void (await vi.advanceTimersByTimeAsync(900)))
    expect(toast.error).toHaveBeenCalledWith('update.installStartError')
    expect(footer()).toEqual(['update.later', 'update.manualInstall', 'update.install'])
  })

  it('leaves the installing state when the installer reports an error, and offers the install again', async () => {
    vi.useFakeTimers()
    const listeners = new Map<string, (...args: any[]) => void>()
    const unsubscribe = vi.fn()
    const ipc = (window as any).electron.ipcRenderer
    const originalOn = ipc.on
    ipc.on = vi.fn((channel: string, listener: (...args: any[]) => void) => {
      listeners.set(channel, listener)
      return unsubscribe
    })
    try {
      open({ releaseInfo: { version: '2.1.0', releaseNotes: PROSE } as any, mode: 'downloaded' })
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
      await act(async () => void fireEvent.click(screen.getByText('update.install')))
      await act(async () => void (await vi.advanceTimersByTimeAsync(900)))
      expect(api.quitAndInstall).toHaveBeenCalledTimes(1)
      expect(footer()).toEqual([])

      // Squirrel.Mac rejected the update: main only sends UpdateError, the app keeps running
      await act(async () => listeners.get(IpcChannel.UpdateError)?.({}, { message: 'Code signature did not pass' }))
      expect(document.querySelector('.ant-modal-header')?.textContent).toContain('update.installErrorTitle')
      expect(document.querySelector('.ant-modal-body')?.textContent).toContain('Code signature did not pass')
      expect(document.querySelector('.ant-modal-close')).not.toBeNull()
      expect(footer()).toEqual(['update.later', 'update.manualInstall', 'update.retryInstall'])
      expect(unsubscribe).toHaveBeenCalled()

      await act(async () => void fireEvent.click(screen.getByText('update.retryInstall')))
      await act(async () => void (await vi.advanceTimersByTimeAsync(900)))
      expect(api.quitAndInstall).toHaveBeenCalledTimes(2)
      expect(footer()).toEqual([])
    } finally {
      ipc.on = originalOn
    }
  })

  it('does not install when saving fails', async () => {
    hoisted.saveData.mockRejectedValueOnce(new Error('disk full'))
    open({ releaseInfo: { version: '2.1.0', releaseNotes: PROSE } as any, mode: 'downloaded' })
    await settle()
    await act(async () => void fireEvent.click(screen.getByText('update.install')))
    expect(toast.error).toHaveBeenCalledWith('update.saveDataError')
    expect(footer()).toEqual(['update.later', 'update.manualInstall', 'update.install'])
  })

  it('remembers "later" for a downloaded update only', async () => {
    const result = open({ releaseInfo: { version: '2.1.0', releaseNotes: PROSE } as any, mode: 'downloaded' })
    await settle()
    fireEvent.click(screen.getByText('update.later'))
    expect(hoisted.dispatched).toEqual([{ type: 'runtime/setUpdateState', payload: { ignore: true } }])
    await waitFor(() => expect(hoisted.hidden).toEqual(['UpdateDialogPopup']), { timeout: 3000 })
    await expect(result).resolves.toEqual({})

    cleanup()
    open({ releaseInfo: { version: '2.1.0', releaseNotes: PROSE } as any, mode: 'available' })
    fireEvent.click(screen.getByText('update.later'))
    expect(hoisted.dispatched).toHaveLength(1)
  })

  it('offers only the manual install after a failed install', async () => {
    open({
      releaseInfo: { version: '2.1.0', releaseNotes: '' } as any,
      installerPath: 'C:/x.exe',
      mode: 'installFailed'
    })
    await settle()
    expect(footer()).toEqual(['update.later', 'update.manualInstall'])
    expect(domShape(document.querySelector('.ant-modal-header'))).toMatchSnapshot()
  })

  it('reveals the installer after confirmation', async () => {
    open({
      releaseInfo: { version: '2.1.0', releaseNotes: '' } as any,
      installerPath: 'C:/x.exe',
      mode: 'installFailed'
    })
    await settle()
    fireEvent.click(screen.getByText('update.manualInstall'))
    const config = confirm.mock.calls[0][0]
    expect({
      title: config.title,
      content: config.content,
      okText: config.okText,
      cancelText: config.cancelText,
      centered: config.centered
    }).toMatchSnapshot()
    await act(async () => void (await config.onOk()))
    expect(api.file.showInFolder).toHaveBeenCalledWith('C:/x.exe')
    expect(toast.success).toHaveBeenCalledWith('update.manualInstallOpened')
    await waitFor(() => expect(hoisted.hidden).toEqual(['UpdateDialogPopup']), { timeout: 3000 })
  })

  it('says when the installer folder cannot be opened', async () => {
    api.file.showInFolder.mockRejectedValueOnce(new Error('gone'))
    open({
      releaseInfo: { version: '2.1.0', releaseNotes: '' } as any,
      installerPath: 'C:/x.exe',
      mode: 'installFailed'
    })
    await settle()
    fireEvent.click(screen.getByText('update.manualInstall'))
    await act(async () => void (await confirm.mock.calls[0][0].onOk()))
    expect(toast.error).toHaveBeenCalledWith('update.manualInstallOpenError')
  })

  it('lets the class close the open dialog', async () => {
    open({ releaseInfo: { version: '2.1.0', releaseNotes: PROSE } as any, mode: 'available' })
    await settle()
    act(() => UpdateDialogPopup.hide())
    await waitFor(() => expect(hoisted.hidden).toEqual(['UpdateDialogPopup']), { timeout: 3000 })
  })
})
