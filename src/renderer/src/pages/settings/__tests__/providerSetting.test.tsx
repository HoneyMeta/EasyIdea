/**
 * Provider settings: the form of one provider (API key, key check, hosts, API version, options and
 * headers dialogs, the enabled switch) for each kind of provider. Recorded on the code as it was
 * before the rewrite.
 */
import type * as ApiServiceModule from '@renderer/services/ApiService'
import { initialState as llmDefaults } from '@renderer/store/llm'
import type { Model, Provider } from '@renderer/types'
import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// a whole screen per test: slower than the default 5 s when the full run keeps every core busy
vi.setConfig({ testTimeout: 30_000 })

const api = vi.hoisted(() => ({
  check: null as null | ((provider: unknown, model: unknown) => Promise<void>),
  checks: [] as unknown[],
  keyLists: [] as unknown[]
}))

vi.mock('react-i18next', async () => (await import('./harness/mocks')).reactI18next)
vi.mock('@renderer/i18n', async () => (await import('./harness/mocks')).rendererI18n)
vi.mock('i18next', async () => (await import('./harness/mocks')).i18next)
vi.mock('@renderer/store', async () => (await import('./harness/storeModule')).storeModule)
vi.mock('@renderer/components/TopView', async () => (await import('./harness/mocks')).topView)
vi.mock('@renderer/components/VirtualList', async () => (await import('./harness/mocks')).virtualList)
vi.mock('@renderer/components/CodeEditor', async () => (await import('./harness/mocks')).codeEditor)
vi.mock('@renderer/components/ModelSelector', async () => (await import('./harness/mocks')).modelSelector)
vi.mock('@renderer/databases', async () => (await import('./harness/mocks')).databases)
vi.mock('@renderer/components/Popups/ApiKeyListPopup', () => ({
  ApiKeyListPopup: { show: async (options: unknown) => void api.keyLists.push(options) }
}))
vi.mock('@renderer/services/ApiService', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiServiceModule>()),
  checkApi: async (provider: unknown, model: unknown) => {
    api.checks.push({ provider, model })
    await api.check?.(provider, model)
  },
  fetchModels: async () => []
}))

import ProviderSetting from '../ProviderSettings/ProviderSetting'
import { dialogOutline, recorded, renderScreen, screenOutline, settle } from './harness/render'

const model = (id: string, group: string, extra: Partial<Model> = {}): Model =>
  ({ id, name: id.toUpperCase(), group, provider: 'x', ...extra }) as Model

const custom: Provider = {
  id: 'custom-1',
  name: 'My Gateway',
  type: 'openai',
  apiKey: '',
  apiHost: 'https://gw.example.com/v1',
  models: [model('chat-a', 'A', { provider: 'custom-1' }), model('chat-b', 'A', { provider: 'custom-1' })],
  enabled: false,
  isSystem: false
}

/** The stored providers: the system list with some of them changed, plus `extra`. */
function providers(changes: Record<string, Partial<Provider>> = {}, extra: Provider[] = []): Provider[] {
  return [...llmDefaults.providers.map((provider) => ({ ...provider, ...changes[provider.id] })), ...extra]
}

async function open(id: string, list = providers({}, [custom]), llm: Record<string, unknown> = {}) {
  const view = renderScreen(<ProviderSetting providerId={id} />, {
    state: { llm: { providers: list, ...llm } as never }
  })
  await settle()
  return view
}

const fieldWithPlaceholder = (placeholder: string) => {
  const found = [...document.querySelectorAll('[placeholder]')].find(
    (el) => el.getAttribute('placeholder') === placeholder
  )
  if (!found) throw new Error(`no field ${placeholder}`)
  return found as HTMLInputElement
}

/** The last button of the closest block around `text` that has buttons (icon buttons have no text of their own). */
function buttonNear(text: string): HTMLElement {
  let element: HTMLElement | null = screen.getAllByText(text)[0]
  while (element && !element.querySelector('button')) element = element.parentElement
  const buttons = element ? [...element.querySelectorAll('button')] : []
  if (buttons.length === 0) throw new Error(`no button near ${text}`)
  return buttons.at(-1) as HTMLElement
}

const providerIn = (store: { getState: () => any }, id: string) =>
  store.getState().llm.providers.find((provider: Provider) => provider.id === id)

beforeEach(() => {
  api.check = null
  api.checks.length = 0
  api.keyLists.length = 0
})

describe('provider form per kind of provider', () => {
  it.each([
    'custom-1',
    'openai',
    'azure-openai',
    'deepseek',
    'gemini',
    'anthropic',
    'ollama',
    'vertexai',
    'aws-bedrock',
    'lmstudio',
    'gpustack',
    'copilot',
    'dmxapi',
    'nvidia',
    'new-api',
    'gateway',
    'silicon'
  ])('%s', async (id) => {
    await open(id)
    expect(screenOutline()).toMatchSnapshot()
  })
})

describe('provider API key', () => {
  it('stores the formatted key after a short pause and turns a fresh provider on', async () => {
    const { store } = await open('custom-1')
    fireEvent.change(fieldWithPlaceholder('settings.provider.api_key.label'), { target: { value: ' sk-one，sk-two ' } })
    await new Promise((resolve) => setTimeout(resolve, 250))
    await settle()
    expect(recorded().actions).toMatchSnapshot('actions')
    expect(
      store
        .getState()
        .llm.providers.map((provider: Provider) => provider.id)
        .slice(0, 3)
    ).toMatchSnapshot('order')
  })

  it('does not choose default models again when they are set', async () => {
    const chosen = model('kept', 'K', { provider: 'openai' })
    await open('custom-1', providers({}, [custom]), {
      defaultModel: chosen,
      quickModel: chosen,
      translateModel: chosen,
      imageModel: chosen
    })
    fireEvent.change(fieldWithPlaceholder('settings.provider.api_key.label'), { target: { value: 'sk-1' } })
    await new Promise((resolve) => setTimeout(resolve, 250))
    await settle()
    expect(recorded().actions.map((action: { type: string }) => action.type)).toMatchSnapshot()
  })

  it('checks a single key with the chosen model', async () => {
    await open('custom-1', providers({}, [{ ...custom, apiKey: 'sk-1', enabled: true }]))
    fireEvent.click(screen.getByText('settings.provider.check'))
    await settle()
    expect(dialogOutline()).toMatchSnapshot('model chooser')
    fireEvent.click(screen.getAllByText('OK').at(-1) as HTMLElement)
    await settle(5)
    expect({ checks: api.checks, ui: recorded().ui }).toMatchSnapshot('passed')
    expect(screenOutline().filter((line) => line.includes('button'))).toMatchSnapshot('check button after success')
  })

  it('shows the failure of a key check', async () => {
    api.check = async () => {
      throw new Error('401 bad key')
    }
    await open('custom-1', providers({}, [{ ...custom, apiKey: 'sk-1', enabled: true }]))
    fireEvent.click(screen.getByText('settings.provider.check'))
    await settle()
    fireEvent.click(screen.getAllByText('OK').at(-1) as HTMLElement)
    await settle(5)
    expect({ ui: recorded().ui, outline: screenOutline().slice(0, 30) }).toMatchSnapshot()
  })

  it('opens the key list for several keys and refuses a provider without models', async () => {
    await open('custom-1', providers({}, [{ ...custom, apiKey: 'sk-1,sk-2', enabled: true }]))
    fireEvent.click(screen.getByText('settings.provider.check'))
    await settle()
    expect(api.keyLists).toMatchSnapshot('key list')

    await open('custom-1', providers({}, [{ ...custom, apiKey: 'sk-1', models: [] }]))
    fireEvent.click(screen.getByText('settings.provider.check'))
    await settle()
    expect(recorded().ui).toMatchSnapshot('no models')
  })
})

describe('provider hosts and version', () => {
  it('saves a valid API host, refuses an invalid one and resets to the default', async () => {
    const { store } = await open('deepseek', providers({ deepseek: { apiHost: 'https://proxy.example.com' } }))
    const host = () => fieldWithPlaceholder('settings.provider.api_host')
    fireEvent.change(host(), { target: { value: 'not a url' } })
    fireEvent.blur(host())
    await settle()
    expect({ ui: recorded().ui, value: host().value }).toMatchSnapshot('invalid')
    fireEvent.change(host(), { target: { value: 'https://other.example.com/' } })
    fireEvent.blur(host())
    await settle()
    expect(providerIn(store, 'deepseek').apiHost).toMatchSnapshot('saved')
    fireEvent.click(screen.getByText('settings.provider.api.url.reset'))
    await settle()
    expect({ stored: providerIn(store, 'deepseek').apiHost, shown: host().value }).toMatchSnapshot('reset')
  })

  it('switches to the Anthropic host of an Anthropic-compatible provider', async () => {
    const { store } = await open('deepseek')
    fireEvent.mouseDown(document.querySelector('.ant-select-selector') as HTMLElement)
    await settle()
    fireEvent.click(screen.getAllByText('settings.provider.anthropic_api_host').at(-1) as HTMLElement)
    await settle()
    expect(screenOutline().slice(0, 40)).toMatchSnapshot('anthropic host shown')
    const field = fieldWithPlaceholder('settings.provider.anthropic_api_host')
    fireEvent.change(field, { target: { value: '  https://api.deepseek.com/anthropic  ' } })
    fireEvent.blur(field)
    await settle()
    expect(providerIn(store, 'deepseek').anthropicApiHost).toMatchSnapshot('saved')
    fireEvent.change(field, { target: { value: '   ' } })
    fireEvent.blur(field)
    await settle()
    expect(providerIn(store, 'deepseek').anthropicApiHost).toBeUndefined()
  })

  it('saves the Azure API version on blur', async () => {
    const { store } = await open('azure-openai')
    const field = fieldWithPlaceholder('2024-xx-xx-preview')
    fireEvent.change(field, { target: { value: 'preview' } })
    fireEvent.blur(field)
    await settle()
    expect(providerIn(store, 'azure-openai').apiVersion).toBe('preview')
    expect(screenOutline().find((line) => line.includes('api_host_preview'))).toMatchSnapshot()
  })
})

describe('provider switch and dialogs', () => {
  it('turns a provider on and moves it to the top', async () => {
    const { store } = await open('silicon')
    fireEvent.click(screen.getAllByRole('switch')[0])
    await settle()
    expect(recorded().actions.map((action: { type: string }) => action.type)).toMatchSnapshot('actions')
    expect(store.getState().llm.providers[0]).toMatchObject({ id: 'silicon', enabled: true })
  })

  it('edits the API options of a custom provider', async () => {
    const { store } = await open('custom-1')
    fireEvent.click(buttonNear('My Gateway'))
    await settle()
    expect(dialogOutline()).toMatchSnapshot('dialog')
    const switches = () => [...document.querySelectorAll('.ant-modal-content [role="switch"]')] as HTMLElement[]
    for (const index of [0, 1, 2, 3, 4, 5]) {
      fireEvent.click(switches()[index])
      await settle(1)
    }
    expect(providerIn(store, 'custom-1').apiOptions).toMatchSnapshot('options')
  })

  it('edits the prompt cache of an Anthropic provider', async () => {
    const anthropicCustom = { ...custom, id: 'custom-a', type: 'anthropic' as const }
    const { store } = await open('custom-a', providers({}, [anthropicCustom]))
    fireEvent.click(buttonNear('My Gateway'))
    await settle()
    const numbers = () =>
      [...document.querySelectorAll('.ant-modal-content input[role="spinbutton"]')] as HTMLInputElement[]
    fireEvent.change(numbers()[0], { target: { value: '2048' } })
    await settle()
    expect(dialogOutline()).toMatchSnapshot('cache dialog')
    fireEvent.change(numbers()[1], { target: { value: '3' } })
    await settle()
    expect(providerIn(store, 'custom-a').anthropicCacheControl).toMatchSnapshot('cache')
  })

  it('saves custom headers as JSON and refuses invalid JSON', async () => {
    const { store } = await open('custom-1', providers({}, [{ ...custom, extra_headers: { 'X-Old': '1' } }]))
    const gear = () => buttonNear('settings.provider.api_host')
    fireEvent.click(gear())
    await settle()
    expect(dialogOutline()).toMatchSnapshot('dialog')
    fireEvent.change(screen.getByTestId('text-editor'), { target: { value: '{"X-New": "2"}' } })
    fireEvent.click(screen.getAllByText('OK').at(-1) as HTMLElement)
    await settle()
    expect({ headers: providerIn(store, 'custom-1').extra_headers, ui: recorded().ui }).toMatchSnapshot('saved')

    fireEvent.click(gear())
    await settle()
    fireEvent.change(screen.getByTestId('text-editor'), { target: { value: '{broken' } })
    fireEvent.click(screen.getAllByText('OK').at(-1) as HTMLElement)
    await settle()
    expect(recorded().ui.slice(-1)).toMatchSnapshot('invalid')
  })

  it('keeps Copilot headers in the copilot slice', async () => {
    const { store } = await open('copilot')
    fireEvent.click(buttonNear('settings.provider.api_host'))
    await settle()
    fireEvent.change(screen.getByTestId('text-editor'), { target: { value: '{"Editor-Version": "vscode/1"}' } })
    fireEvent.click(screen.getAllByText('OK').at(-1) as HTMLElement)
    await settle()
    expect(store.getState().copilot.defaultHeaders).toMatchSnapshot()
  })
})
