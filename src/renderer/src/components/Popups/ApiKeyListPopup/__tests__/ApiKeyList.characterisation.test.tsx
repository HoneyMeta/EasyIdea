/**
 * Characterisation of the API key list popup as the provider settings and the setup wizard open it
 * (`ApiKeyListPopup.show({ providerId, title, providerType: 'llm' })`): the keys it lists, adding,
 * editing and deleting keys, connectivity checks and the health indicator next to each key.
 * Recorded on the code inherited from the fork.
 */
import i18n from '@renderer/i18n'
import type { Model, Provider } from '@renderer/types'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type React from 'react'
import { useSyncExternalStore } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { domShape } from '../../../__tests__/helpers/domShape'

const hoisted = vi.hoisted(() => ({
  shown: [] as Array<{ element: unknown; id: string }>,
  hidden: [] as string[],
  provider: null as any,
  listeners: new Set<() => void>(),
  updates: [] as unknown[],
  checkApi: null as any,
  pickModel: null as any
}))

vi.mock('@renderer/components/TopView', () => ({
  TopView: {
    show: (element: unknown, id: string) => hoisted.shown.push({ element, id }),
    hide: (id: string) => hoisted.hidden.push(id)
  }
}))
vi.mock('@renderer/hooks/useProvider', () => ({
  useProvider: (id: string) => {
    const provider = useSyncExternalStore(
      (listener) => {
        hoisted.listeners.add(listener)
        return () => hoisted.listeners.delete(listener)
      },
      () => hoisted.provider
    )
    expect(id).toBe(provider.id)
    return {
      provider,
      updateProvider: (patch: Record<string, unknown>) => {
        hoisted.updates.push(patch)
        hoisted.provider = { ...hoisted.provider, ...patch }
        hoisted.listeners.forEach((listener) => listener())
      }
    }
  }
}))
vi.mock('@renderer/services/ApiService', () => ({ checkApi: (...args: unknown[]) => hoisted.checkApi(...args) }))
vi.mock('@renderer/pages/settings/ProviderSettings/SelectProviderModelPopup', () => ({
  default: { show: (...args: unknown[]) => hoisted.pickModel(...args) }
}))
vi.mock('@renderer/pages/settings', () => ({
  SettingHelpText: ({ children }: { children: React.ReactNode }) => <p data-testid="help">{children}</p>
}))

import { HealthStatusIndicator } from '@renderer/components/HealthStatusIndicator'
import { HealthStatus } from '@renderer/types/healthCheck'

import { ApiKeyListPopup } from '..'

const chat = { id: 'gpt-x', name: 'GPT X', provider: 'openai', group: 'gpt' } as Model
const embedding = { id: 'text-embedding-3-small', name: 'Embedding', provider: 'openai', group: 'embedding' } as Model

function provider(apiKey: string, extra: Partial<Provider> = {}): Provider {
  return {
    id: 'openai',
    name: 'OpenAI',
    type: 'openai',
    apiKey,
    apiHost: 'https://api.openai.com',
    models: [chat, embedding],
    enabled: true,
    ...extra
  } as Provider
}

const toast = { warning: vi.fn(), error: vi.fn(), success: vi.fn(), info: vi.fn() }

/** Opens the popup the way the settings page does and renders what it handed to TopView. */
function open(params: Record<string, unknown> = {}) {
  const result = ApiKeyListPopup.show({ providerId: 'openai', title: 'OpenAI keys', providerType: 'llm', ...params })
  const shown = hoisted.shown.at(-1)!
  expect(shown.id).toBe('ApiKeyListPopup')
  const view = render(shown.element as React.ReactElement)
  return { view, result }
}

const listedKeys = () =>
  Array.from(document.querySelectorAll('.ant-list-item')).map((item) => item.textContent?.trim() ?? '')

beforeAll(async () => {
  await i18n.changeLanguage('cimode')
})

beforeEach(() => {
  hoisted.shown.length = 0
  hoisted.hidden.length = 0
  hoisted.updates.length = 0
  hoisted.listeners.clear()
  hoisted.checkApi = vi.fn(async () => undefined)
  hoisted.pickModel = vi.fn(async () => chat)
  Object.values(toast).forEach((fn) => fn.mockReset())
  ;(window as any).toast = toast
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

const rows = () => Array.from(document.querySelectorAll('.ant-list-item'))
/** The icon buttons of a key row, in order: check, edit, delete (check only with health checks on). */
const rowButtons = (row: Element) => Array.from(row.querySelectorAll('button'))
/** antd inputs react to Enter once per key press, so both halves are sent. */
const pressEnter = (input: HTMLElement) => {
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 })
  fireEvent.keyUp(input, { key: 'Enter', keyCode: 13 })
}
const footerButtons = () =>
  Array.from(screen.getByTestId('help').parentElement!.querySelectorAll('button')) as HTMLButtonElement[]

describe('API key list popup', () => {
  it('shows the keys of the provider, masked and without duplicates', () => {
    hoisted.provider = provider(
      'sk-aaaaaaaaaaaaaaaaaaaaaaaaaaaa1，sk-bbbbbbbbbb2\nsk-aaaaaaaaaaaaaaaaaaaaaaaaaaaa1,short'
    )
    open()
    expect(listedKeys()).toMatchSnapshot('masked keys')
    expect(domShape(document.querySelector('.ant-modal-content'))).toMatchSnapshot()
  })

  it('uses the default title and says when there is no key', () => {
    hoisted.provider = provider('')
    open({ title: undefined })
    expect(document.querySelector('.ant-modal-title')?.textContent).toBe('settings.provider.api.key.list.title')
    expect(screen.getByText('error.no_api_key')).toBeInTheDocument()
    const add = footerButtons().at(-1)!
    expect(add.textContent).toBe('common.add')
  })

  it('resolves with null and hides itself once closed', async () => {
    hoisted.provider = provider('k1')
    const { result } = open()
    fireEvent.click(document.querySelector('.ant-modal-close')!)
    await waitFor(() => expect(hoisted.hidden).toEqual(['ApiKeyListPopup']), { timeout: 3000 })
    await expect(result).resolves.toBeNull()
  })

  it('adds a key, refusing empty and duplicate ones', async () => {
    hoisted.provider = provider('k1,k2')
    open()
    const add = footerButtons().at(-1)!
    fireEvent.click(add)
    expect(add.disabled).toBe(true)
    const input = document.querySelector('.ant-list-item input') as HTMLInputElement
    expect(document.activeElement).toBe(input)
    expect(input.placeholder).toBe('settings.provider.api.key.new_key.placeholder')

    pressEnter(input)
    expect(toast.warning).toHaveBeenLastCalledWith('settings.provider.api.key.error.empty')
    fireEvent.change(input, { target: { value: ' k2 ' } })
    pressEnter(input)
    expect(toast.warning).toHaveBeenLastCalledWith('settings.provider.api.key.error.duplicate')
    fireEvent.change(input, { target: { value: '  k3 ' } })
    pressEnter(input)
    expect(hoisted.updates).toEqual([{ apiKey: 'k1,k2,k3' }])
    await waitFor(() => expect(listedKeys()).toEqual(['k1', 'k2', 'k3']))
    expect(footerButtons().at(-1)!.disabled).toBe(false)
  })

  it('drops a new row that is cancelled', () => {
    hoisted.provider = provider('k1')
    open()
    fireEvent.click(footerButtons().at(-1)!)
    expect(rows()).toHaveLength(2)
    const [, cancel] = rowButtons(rows()[1])
    fireEvent.click(cancel)
    expect(rows()).toHaveLength(1)
    expect(hoisted.updates).toEqual([])
  })

  it('edits a key in place', async () => {
    hoisted.provider = provider('k1,k2')
    open()
    const [, edit] = rowButtons(rows()[0])
    fireEvent.click(edit)
    const input = rows()[0].querySelector('input') as HTMLInputElement
    expect(input.value).toBe('k1')
    const [save] = rowButtons(rows()[0])
    expect(save.className).not.toContain('ant-btn-primary')
    fireEvent.change(input, { target: { value: 'k2' } })
    expect(rowButtons(rows()[0])[0].className).toContain('ant-btn-primary')
    fireEvent.click(rowButtons(rows()[0])[0])
    expect(toast.warning).toHaveBeenLastCalledWith('settings.provider.api.key.error.duplicate')
    fireEvent.change(input, { target: { value: ' k9 ' } })
    fireEvent.click(rowButtons(rows()[0])[0])
    expect(hoisted.updates).toEqual([{ apiKey: 'k9,k2' }])
    await waitFor(() => expect(listedKeys()).toEqual(['k9', 'k2']))
  })

  it('restores a key whose edit is cancelled', () => {
    hoisted.provider = provider('k1')
    open()
    fireEvent.click(rowButtons(rows()[0])[1])
    const input = rows()[0].querySelector('input') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'zzz' } })
    fireEvent.click(rowButtons(rows()[0])[1])
    expect(listedKeys()).toEqual(['k1'])
    expect(hoisted.updates).toEqual([])
  })

  it('deletes a key after confirmation', async () => {
    hoisted.provider = provider('k1,k2')
    open()
    fireEvent.click(rowButtons(rows()[1])[2])
    fireEvent.click(await screen.findByText('common.confirm'))
    expect(hoisted.updates).toEqual([{ apiKey: 'k1' }])
  })

  it('checks one key against a model the user picks', async () => {
    hoisted.provider = provider('k1,k2')
    open()
    await act(async () => void fireEvent.click(rowButtons(rows()[1])[0]))
    expect(hoisted.pickModel).toHaveBeenCalledWith({ provider: expect.objectContaining({ id: 'openai' }) })
    expect(hoisted.checkApi).toHaveBeenCalledTimes(1)
    const [checkedProvider, model] = hoisted.checkApi.mock.calls[0]
    expect(checkedProvider.apiKey).toBe('k2')
    expect(checkedProvider.id).toBe('openai')
    expect(model).toBe(chat)
    await waitFor(() => expect(rows()[1].querySelector('[data-testid], svg[fill]')).not.toBeNull())
    expect(domShape(rows()[1])).toMatchSnapshot()
  })

  it('marks a failed key and removes failed keys on request', async () => {
    hoisted.provider = provider('k1,k2,k3')
    hoisted.checkApi = vi.fn(async (p: Provider) => {
      if (p.apiKey === 'k2') throw new Error('401 bad key')
    })
    open()
    const [removeInvalid, checkAll] = footerButtons()
    await act(async () => void fireEvent.click(checkAll))
    expect(hoisted.pickModel).toHaveBeenCalledTimes(1)
    expect(hoisted.checkApi.mock.calls.map((call: any[]) => call[0].apiKey)).toEqual(['k1', 'k2', 'k3'])
    expect(domShape(rows()[1])).toMatchSnapshot('failed key')
    fireEvent.click(removeInvalid)
    fireEvent.click(await screen.findByText('common.confirm'))
    expect(hoisted.updates).toEqual([{ apiKey: 'k1,k3' }])
  })

  it('does not check without a model to check with', async () => {
    hoisted.provider = provider('k1,k2', { models: [embedding] })
    open()
    await act(async () => void fireEvent.click(footerButtons()[1]))
    expect(toast.error).toHaveBeenCalledWith({ title: 'settings.provider.no_models_for_check', timeout: 5000 })
    expect(hoisted.pickModel).not.toHaveBeenCalled()

    hoisted.provider = provider('k1,k2')
    hoisted.pickModel = vi.fn(async () => undefined)
    await act(async () => void fireEvent.click(footerButtons()[1]))
    expect(hoisted.checkApi).not.toHaveBeenCalled()
  })

  it('hides the bulk actions with a single key', () => {
    hoisted.provider = provider('k1')
    open()
    expect(footerButtons()).toHaveLength(1)
  })
})

describe('health status indicator', () => {
  const ok = { status: HealthStatus.SUCCESS, latency: 1234, label: 'GPT X' }
  const failed = { status: HealthStatus.FAILED, error: { name: 'Error', message: '401', stack: null }, label: 'k2' }
  const unchecked = { status: HealthStatus.NOT_CHECKED }

  it('shows nothing until something was checked', () => {
    const view = render(<HealthStatusIndicator results={[unchecked]} />)
    expect(view.container.innerHTML).toBe('')
    view.rerender(<HealthStatusIndicator results={[]} />)
    expect(view.container.innerHTML).toBe('')
  })

  it('shows a spinner while checking', () => {
    const view = render(<HealthStatusIndicator results={[ok]} loading />)
    expect(domShape(view.container.firstElementChild)).toMatchSnapshot()
  })

  it('shows success, failure and mixed results, with the latency on request', async () => {
    const shapes: string[] = []
    for (const results of [[ok], [failed], [ok, failed]]) {
      const view = render(<HealthStatusIndicator results={results as any} showLatency />)
      shapes.push(domShape(view.container.firstElementChild))
      fireEvent.mouseEnter(view.container.querySelector('svg')!.parentElement!)
      const tip = await screen.findByRole('tooltip')
      shapes.push(domShape(tip))
      view.unmount()
      document.body.innerHTML = ''
    }
    expect(shapes).toMatchSnapshot()
  })

  it('reports a click on a failed result', () => {
    const onErrorClick = vi.fn()
    const view = render(<HealthStatusIndicator results={[ok, failed] as any} onErrorClick={onErrorClick} />)
    fireEvent.click(view.container.querySelector('svg')!.parentElement!)
    expect(onErrorClick).toHaveBeenCalledWith(failed)
    view.rerender(<HealthStatusIndicator results={[ok] as any} onErrorClick={onErrorClick} />)
    fireEvent.click(view.container.querySelector('svg')!.parentElement!)
    expect(onErrorClick).toHaveBeenCalledTimes(1)
  })
})
