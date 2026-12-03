/**
 * The connection and model steps of the setup wizard: the API key and host fields of the chosen provider,
 * the host preview and its reset, checking the key against a model, saving the provider before moving on,
 * and finishing with a default model. Recorded on the code inherited from the fork; the rewrite must give
 * the same recordings. Popups, the model picker and the model manager are stand-ins.
 */
import type { Model, Provider } from '@renderer/types'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const probe = vi.hoisted(() => ({
  providers: [] as Provider[],
  updates: [] as unknown[],
  defaults: [] as unknown[],
  toasts: [] as Array<[string, unknown]>,
  keyLists: [] as unknown[],
  picked: [] as unknown[],
  pick: undefined as unknown,
  checkApi: vi.fn(),
  managerOpen: [] as boolean[]
}))
const translation = vi.hoisted(() => ({
  t: (key: string, options?: unknown) =>
    options && typeof options === 'object' ? `${key}${JSON.stringify(options)}` : key,
  i18n: { language: 'en-US' }
}))

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => translation
}))
vi.mock('@renderer/store', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAppSelector: (select: (state: unknown) => unknown) =>
    select({ auth: { isLoggedIn: true, user: { username: 'ada' } } })
}))
vi.mock('@renderer/hooks/useProvider', () => ({
  useAllProviders: () => probe.providers,
  useProviders: () => ({
    providers: probe.providers,
    addProvider: vi.fn(),
    updateProvider: (update: unknown) => probe.updates.push(update)
  })
}))
vi.mock('@renderer/hooks/useAssistant', () => ({
  useDefaultModel: () => ({
    defaultModel: undefined,
    setDefaultModel: (model: Model) => probe.defaults.push(['default', model.id]),
    setQuickModel: (model: Model) => probe.defaults.push(['quick', model.id])
  })
}))
vi.mock('@renderer/components/Popups/ApiKeyListPopup', () => ({
  ApiKeyListPopup: { show: async (params: unknown) => void probe.keyLists.push(params) }
}))
vi.mock('@renderer/pages/settings/ProviderSettings/SelectProviderModelPopup', () => ({
  default: {
    show: async (params: unknown) => {
      probe.picked.push(params)
      return probe.pick
    }
  }
}))
vi.mock('@renderer/pages/settings/ProviderSettings/AddProviderPopup', () => ({ default: { show: vi.fn() } }))
vi.mock('@renderer/components/Auth/LoginModal', () => ({ default: { show: vi.fn() } }))
vi.mock('@renderer/services/ApiService', () => ({ checkApi: (...args: unknown[]) => probe.checkApi(...args) }))
vi.mock('@renderer/services/ImagePreviewService', () => ({ ImagePreviewService: { show: vi.fn() } }))
vi.mock('@renderer/components/WindowControls', () => ({ default: () => null }))
vi.mock('@renderer/components/ProviderAvatar', () => ({ ProviderAvatar: () => <i /> }))
vi.mock('@renderer/components/ModelSelector', () => ({
  default: (props: { value?: string }) => <output data-testid="model-selector">{props.value ?? ''}</output>
}))
vi.mock('../WizardModelManagerModal', () => ({
  default: (props: { open: boolean }) => {
    probe.managerOpen.push(props.open)
    return null
  }
}))

import InitializationWizardPage from '../InitializationWizardPage'

const model = (id: string, provider: string): Model => ({ id, name: id.toUpperCase(), provider, group: 'g' }) as Model

function provider(id: string, extra: Partial<Provider> = {}): Provider {
  return {
    id,
    name: id.toUpperCase(),
    type: 'openai',
    apiKey: '',
    apiHost: `https://${id}.test`,
    models: [model(`${id}-chat`, id)],
    enabled: true,
    isSystem: false,
    ...extra
  } as Provider
}

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>
}

function show() {
  return render(
    <MemoryRouter initialEntries={['/wizard']}>
      <InitializationWizardPage />
      <Where />
    </MemoryRouter>
  )
}

const inputs = () => Array.from(document.querySelectorAll('input')) as HTMLInputElement[]
const keyInput = () => document.querySelector('input[type="password"]') as HTMLInputElement
const hostInput = () => inputs().find((input) => input.type !== 'password' && !input.closest('.ant-select'))!
const preview = () => screen.queryByText(/settings\.provider\.api_host_preview/)?.textContent ?? null
const button = (text: string) => screen.getByText(text).closest('button') as HTMLButtonElement
const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))

beforeEach(() => {
  probe.providers = [
    provider('nvidia', { isSystem: true, enabled: false, apiHost: 'https://integrate.api.nvidia.com' }),
    provider('ollama', { type: 'ollama', isSystem: true, apiHost: 'http://localhost:11434' } as Partial<Provider>),
    provider('claude-proxy', { type: 'anthropic' })
  ]
  probe.updates = []
  probe.defaults = []
  probe.toasts = []
  probe.keyLists = []
  probe.picked = []
  probe.pick = undefined
  probe.managerOpen = []
  probe.checkApi.mockReset().mockResolvedValue(undefined)
  ;(window as any).toast = {
    error: (value: unknown) => probe.toasts.push(['error', value]),
    success: (value: unknown) => probe.toasts.push(['success', value])
  }
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('the connection step', () => {
  it('opens on the default provider with its key and host, and previews the chat endpoint', async () => {
    show()
    await flush()
    expect(screen.getByText('wizard.provider.title')).toBeTruthy()
    expect([keyInput().value, hostInput().value]).toEqual(['', 'https://integrate.api.nvidia.com'])
    expect(button('wizard.next').disabled).toBe(true)
    expect(preview()).toMatchSnapshot('preview')
    fireEvent.change(hostInput(), { target: { value: 'https://proxy.example/v1/' } })
    expect(preview()).toMatchSnapshot('typed host')
  })

  it('offers to reset a host that differs from the provider default', async () => {
    show()
    await flush()
    const reset = () => screen.queryByText('settings.provider.api.url.reset')
    const before = reset() !== null
    fireEvent.change(hostInput(), { target: { value: 'https://elsewhere.test' } })
    const typed = reset() !== null
    if (reset()) fireEvent.click(reset()!.closest('button')!)
    expect({ before, typed, afterReset: hostInput().value }).toMatchSnapshot()
  })

  it('needs a key before checking, and opens the key list for several keys', async () => {
    show()
    await flush()
    fireEvent.click(button('settings.provider.check'))
    await flush()
    expect(probe.toasts).toEqual([['error', { title: 'wizard.api_key_required' }]])
    fireEvent.change(keyInput(), { target: { value: 'k1, k2' } })
    await act(async () => fireEvent.click(button('settings.provider.check')))
    await flush()
    expect({ updates: probe.updates, keyLists: probe.keyLists, picked: probe.picked }).toMatchSnapshot()
  })

  it('checks one key against the picked model and shows the outcome', async () => {
    show()
    await flush()
    fireEvent.change(keyInput(), { target: { value: ' k1 ' } })
    probe.pick = model('nvidia-chat', 'nvidia')
    await act(async () => fireEvent.click(button('settings.provider.check')))
    await flush()
    const passed = {
      checked: probe.checkApi.mock.calls,
      toasts: [...probe.toasts],
      tag: document.querySelector('.ant-tag')?.textContent
    }
    probe.checkApi.mockRejectedValueOnce(new Error('401 unauthorized'))
    probe.toasts = []
    await act(async () => fireEvent.click(document.querySelector('.ant-space-compact button:last-child')!))
    await flush()
    expect({
      passed,
      picked: probe.picked,
      failedToasts: probe.toasts,
      failedTag: document.querySelector('.ant-tag-error')?.textContent
    }).toMatchSnapshot()
  })

  it('checks nothing when no model is picked, or the provider has none', async () => {
    show()
    await flush()
    fireEvent.change(keyInput(), { target: { value: 'k1' } })
    await act(async () => fireEvent.click(button('settings.provider.check')))
    await flush()
    expect(probe.checkApi).not.toHaveBeenCalled()
    cleanup()
    probe.providers[0] = provider('nvidia', { isSystem: true, models: [] })
    probe.picked = []
    show()
    await flush()
    fireEvent.change(keyInput(), { target: { value: 'k1' } })
    await act(async () => fireEvent.click(button('settings.provider.check')))
    await flush()
    expect({ picked: probe.picked.length, toasts: probe.toasts }).toMatchSnapshot()
  })

  it('refuses a malformed host and saves the provider before moving on', async () => {
    show()
    await flush()
    fireEvent.change(keyInput(), { target: { value: 'k1' } })
    fireEvent.change(hostInput(), { target: { value: 'not a url' } })
    const disabledForBadHost = button('wizard.next').disabled
    fireEvent.change(hostInput(), { target: { value: 'https://nv.proxy.test/' } })
    await act(async () => {
      fireEvent.click(button('wizard.next'))
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
    })
    await flush()
    expect({
      disabledForBadHost,
      updates: probe.updates,
      step: screen.queryByText('wizard.model.title') !== null
    }).toMatchSnapshot()
  })

  it('asks for no key when the provider needs none', async () => {
    show()
    await flush()
    probe.providers = [probe.providers[1], probe.providers[2]]
    cleanup()
    show()
    await flush()
    expect({
      description: screen.getByText(/wizard\.api\.key\.(description|optional)/).textContent,
      notRequired: screen.queryByText('wizard.api.key.not_required') !== null,
      keyField: keyInput() !== null,
      next: button('wizard.next').disabled
    }).toMatchSnapshot()
  })

  it('opens the model manager after saving the provider', async () => {
    show()
    await flush()
    fireEvent.change(keyInput(), { target: { value: 'k9' } })
    fireEvent.click(screen.getAllByText('settings.models.add.add_model')[0].closest('button')!)
    await flush()
    expect({ updates: probe.updates, open: probe.managerOpen.at(-1) }).toMatchSnapshot()
  })
})

describe('the model step', () => {
  it('picks the provider model and finishes with it as the default', async () => {
    show()
    await flush()
    fireEvent.change(keyInput(), { target: { value: 'k1' } })
    await act(async () => {
      fireEvent.click(button('wizard.next'))
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
    })
    await flush()
    await flush()
    const picked = screen.getByTestId('model-selector').textContent
    fireEvent.click(button('wizard.finish'))
    expect({ picked, defaults: probe.defaults, where: screen.getByTestId('where').textContent }).toMatchSnapshot()
  })
})
