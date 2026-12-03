/**
 * Characterisation of the TopView host (popups shown over the app by id, the window.modal and
 * window.toast globals it installs, Escape leaving full screen) and of the toast helpers behind
 * window.toast. Recorded on the code inherited from the fork.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { App as AntdApp, message as staticMessage } from 'antd'
import type { MessageInstance } from 'antd/es/message/interface'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { domShape } from '../../__tests__/helpers/domShape'

const hoisted = vi.hoisted(() => ({
  appInit: vi.fn(),
  shortcuts: [{ key: 'exit_fullscreen', enabled: true }] as Array<{ key: string; enabled: boolean }>
}))

vi.mock('@renderer/hooks/useAppInit', () => ({ useAppInit: () => hoisted.appInit() }))
vi.mock('@renderer/hooks/useShortcuts', () => ({ useShortcuts: () => ({ shortcuts: hoisted.shortcuts }) }))

import TopViewContainer, { TopView } from '..'
import { getToastUtilities, initMessageApi, TURN_ERROR_TOAST_DURATION_MS } from '../toast'

function fakeMessageApi() {
  const calls: Array<[string, unknown]> = []
  const method = (name: string) => vi.fn((arg: unknown) => void calls.push([name, arg]))
  const api = {
    error: method('error'),
    success: method('success'),
    warning: method('warning'),
    info: method('info'),
    open: vi.fn((arg: unknown) => {
      calls.push(['open', arg])
      return 'closer'
    }),
    loading: method('loading'),
    destroy: method('destroy')
  }
  return { api: api as unknown as MessageInstance, calls }
}

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

describe('toast helpers', () => {
  it('fall back to the static antd message before the app mounts', () => {
    const spy = vi.spyOn(staticMessage, 'warning').mockImplementation((() => undefined) as any)
    getToastUtilities().warning('careful')
    expect(spy).toHaveBeenCalledWith('careful')
    spy.mockRestore()
  })

  it('show plain text with the matching message type', () => {
    const { api, calls } = fakeMessageApi()
    initMessageApi(api)
    const toast = getToastUtilities()
    expect(toast.error('e')).toBeNull()
    expect(toast.success('s')).toBeNull()
    expect(toast.warning('w')).toBeNull()
    expect(toast.info('i')).toBeNull()
    expect(calls).toEqual([
      ['error', 'e'],
      ['success', 's'],
      ['warning', 'w'],
      ['info', 'i']
    ])
  })

  it('show a title, description and icon, with the timeout in seconds', () => {
    const { api, calls } = fakeMessageApi()
    initMessageApi(api)
    const onClick = vi.fn()
    const result = getToastUtilities().error({
      title: 'Request failed',
      description: 'quota exceeded',
      icon: <i data-icon />,
      timeout: TURN_ERROR_TOAST_DURATION_MS,
      key: 'turn',
      onClick
    })
    expect(result).toBe('closer')
    const [kind, config] = calls[0] as [string, any]
    expect(kind).toBe('open')
    expect({ ...config, content: undefined }).toEqual({
      type: 'error',
      duration: 10,
      key: 'turn',
      onClick,
      content: undefined
    })
    const view = render(config.content)
    expect(domShape(view.container.firstElementChild)).toMatchSnapshot()
  })

  it('last three seconds by default and leave out empty parts', () => {
    const { api, calls } = fakeMessageApi()
    initMessageApi(api)
    getToastUtilities().success({ title: 'Saved' })
    getToastUtilities().info({ description: 'Only a description' })
    const [, saved] = calls[0] as [string, any]
    const [, described] = calls[1] as [string, any]
    expect(saved.type).toBe('success')
    expect(saved.duration).toBe(3)
    expect(described.type).toBe('info')
    expect(domShape(render(saved.content).container.firstElementChild)).toMatchSnapshot('title only')
    expect(domShape(render(described.content).container.firstElementChild)).toMatchSnapshot('description only')
  })

  it('keep the longer timeout for failed turns', () => {
    expect(TURN_ERROR_TOAST_DURATION_MS).toBe(10_000)
  })
})

describe('TopView', () => {
  function mount(children: React.ReactNode = <p data-testid="app">app</p>) {
    return render(
      <AntdApp>
        <TopViewContainer>{children}</TopViewContainer>
      </AntdApp>
    )
  }

  it('renders the app and installs the globals', () => {
    mount()
    expect(screen.getByTestId('app')).toBeInTheDocument()
    expect(hoisted.appInit).toHaveBeenCalled()
    expect(typeof (window as any).modal.confirm).toBe('function')
    expect(Object.keys((window as any).toast)).toEqual(expect.arrayContaining(['error', 'success', 'warning', 'info']))
  })

  it('shows popups above the app, once per id, and hides them by id', () => {
    const view = mount()
    const Dialog = () => <section data-testid="from-component">component</section>
    act(() => TopView.show(<section data-testid="first">first</section>, 'First'))
    act(() => TopView.show(Dialog, 'Second'))
    act(() => TopView.show(<section data-testid="again">again</section>, 'First'))
    expect(screen.queryByTestId('again')).toBeNull()
    expect(domShape(view.container)).toMatchSnapshot()
    act(() => TopView.hide('First'))
    expect(screen.queryByTestId('first')).toBeNull()
    expect(screen.getByTestId('from-component')).toBeInTheDocument()
  })

  it('closes the top popup when its backdrop is clicked', () => {
    const view = mount()
    act(() => TopView.show(<section data-testid="first">first</section>, 'First'))
    act(() => TopView.show(<section data-testid="second">second</section>, 'Second'))
    const layers = view.container.querySelectorAll('.topview-fullscreen-container')
    expect(layers).toHaveLength(2)
    fireEvent.click(layers[0].firstElementChild!)
    expect(screen.queryByTestId('second')).toBeNull()
    expect(screen.getByTestId('first')).toBeInTheDocument()
  })

  it('leaves full screen on a bare Escape when that shortcut is on', () => {
    const setFullScreen = vi.fn()
    ;(window as any).api = { setFullScreen }
    mount()
    fireEvent.keyDown(window, { key: 'Escape', ctrlKey: true })
    expect(setFullScreen).not.toHaveBeenCalled()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(setFullScreen).toHaveBeenCalledWith(false)
    cleanup()
    hoisted.shortcuts = [{ key: 'exit_fullscreen', enabled: false }]
    mount()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(setFullScreen).toHaveBeenCalledTimes(1)
  })
})
