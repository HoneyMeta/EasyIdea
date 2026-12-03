/**
 * Provider settings: the provider list beside the selected provider's form, its search, the deep
 * links (?id=, ?addProviderData=) and the add / edit / notes / delete actions. Recorded on the code
 * as it was before the rewrite.
 */
import type * as ApiServiceModule from '@renderer/services/ApiService'
import { initialState as llmDefaults } from '@renderer/store/llm'
import type { Provider } from '@renderer/types'
import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// a whole screen per test: slower than the default 5 s when the full run keeps every core busy
vi.setConfig({ testTimeout: 30_000 })

const ids = vi.hoisted(() => ({ next: 0 }))

vi.mock('react-i18next', async () => (await import('./harness/mocks')).reactI18next)
vi.mock('@renderer/i18n', async () => (await import('./harness/mocks')).rendererI18n)
vi.mock('i18next', async () => (await import('./harness/mocks')).i18next)
vi.mock('@renderer/store', async () => (await import('./harness/storeModule')).storeModule)
vi.mock('@renderer/components/TopView', async () => (await import('./harness/mocks')).topView)
vi.mock('@renderer/components/VirtualList', async () => (await import('./harness/mocks')).virtualList)
vi.mock('@renderer/components/CodeEditor', async () => (await import('./harness/mocks')).codeEditor)
vi.mock('@renderer/components/MarkdownEditor', async () => (await import('./harness/mocks')).markdownEditor)
vi.mock('@renderer/components/ModelSelector', async () => (await import('./harness/mocks')).modelSelector)
vi.mock('@renderer/databases', async () => (await import('./harness/mocks')).databases)
vi.mock('@renderer/utils/uuid', () => ({ uuid: () => `uuid-${++ids.next}` }))
vi.mock('@renderer/services/ApiService', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiServiceModule>()),
  checkApi: async () => undefined,
  fetchModels: async () => []
}))

import { ProviderList } from '../ProviderSettings'
import { onApi } from './harness/env'
import { settingsTable } from './harness/mocks'
import { outline } from './harness/outline'
import { clearRecords, dialogOutline, recorded, renderScreen, settle } from './harness/render'

const custom: Provider = {
  id: 'custom-1',
  name: 'My Gateway',
  type: 'openai',
  apiKey: 'sk-custom',
  apiHost: 'https://gw.example.com/v1',
  models: [{ id: 'special-chat', name: 'Special Chat', provider: 'custom-1', group: 'S' }],
  enabled: true,
  isSystem: false,
  notes: 'old notes'
}

function providers(changes: Record<string, Partial<Provider>> = {}): Provider[] {
  return [...llmDefaults.providers.map((provider) => ({ ...provider, ...changes[provider.id] })), custom]
}

async function open(route = '/settings/provider', options: { ovms?: boolean; list?: Provider[] } = {}) {
  const view = renderScreen(<ProviderList />, {
    route,
    path: '/settings/provider',
    state: {
      llm: { providers: options.list ?? providers({ deepseek: { enabled: true, apiKey: 'sk-deep' } }) } as never
    },
    setup: () => onApi('ovms.isSupported', async () => options.ovms ?? false)
  })
  await settle(4)
  return view
}

const deepseekHost = llmDefaults.providers.find((provider) => provider.id === 'deepseek')?.apiHost

const listOutline = () => outline(document.querySelector('[data-tour="provider-list"]') as Element)
/** The name shown at the top of the selected provider's form. */
const selectedTitle = () => outline(document.body).slice(0, 2)
const itemOf = (name: string) =>
  screen.getAllByText(name).find((node) => node.closest('[data-tour="provider-list"]')) as HTMLElement

async function contextMenu(name: string, entry: string) {
  fireEvent.contextMenu(itemOf(name))
  await settle(1)
  fireEvent.click(screen.getAllByText(entry).at(-1) as HTMLElement)
  await settle()
}

const providerIn = (store: { getState: () => any }, id: string) =>
  store.getState().llm.providers.find((provider: Provider) => provider.id === id)

beforeEach(() => {
  ids.next = 0
})

describe('provider list', () => {
  it('lists enabled providers first and opens the first one', async () => {
    await open()
    expect(listOutline()).toMatchSnapshot('list')
    expect(selectedTitle()).toMatchSnapshot('selected')
  })

  it('lists OVMS only where it is supported', async () => {
    await open('/settings/provider', { ovms: true })
    expect(listOutline().filter((line) => line.includes('OpenVINO'))).toMatchSnapshot()
  })

  it('searches provider names and model names, Escape clears', async () => {
    await open()
    const search = screen.getByPlaceholderText('settings.provider.search')
    fireEvent.change(search, { target: { value: 'deep' } })
    await settle()
    expect(listOutline()).toMatchSnapshot('by name')
    fireEvent.change(search, { target: { value: 'special' } })
    await settle()
    expect(listOutline()).toMatchSnapshot('by model')
    fireEvent.keyDown(search, { key: 'Escape' })
    await settle()
    expect((search as HTMLInputElement).value).toBe('')
  })

  it('selects a provider by click and by ?id=, then drops the parameter', async () => {
    await open()
    fireEvent.click(itemOf('My Gateway'))
    await settle()
    expect(selectedTitle()).toMatchSnapshot('clicked')
    await open('/settings/provider?id=deepseek')
    expect({ title: selectedTitle(), locations: recorded().locations }).toMatchSnapshot('by id')
    await open('/settings/provider?id=nope')
    expect(selectedTitle()).toMatchSnapshot('unknown id')
  })
})

describe('provider key links', () => {
  const link = (data: unknown) => `/settings/provider?addProviderData=${encodeURIComponent(JSON.stringify(data))}`

  it('adds a key to a known provider after confirmation', async () => {
    const { store } = await open(link({ id: 'deepseek', apiKey: 'sk-new', baseUrl: 'https://api.deepseek.com' }))
    expect(dialogOutline()).toMatchSnapshot('dialog')
    clearRecords()
    fireEvent.click(screen.getByText('common.add'))
    await settle()
    const { actions, ui } = recorded()
    expect({ actions, ui, provider: providerIn(store, 'deepseek').apiKey }).toMatchSnapshot('added')
  })

  it('creates a provider unknown so far', async () => {
    const { store } = await open(
      link({ id: 'fresh', apiKey: 'sk-f', baseUrl: 'https://fresh.example/v1', name: 'Fresh', type: 'anthropic' })
    )
    expect(dialogOutline()).toMatchSnapshot('dialog')
    fireEvent.click(screen.getByText('common.add'))
    await settle()
    expect(providerIn(store, 'fresh')).toMatchSnapshot('created')
  })

  it('only offers to confirm a key that is already there, and changes the host if it differs', async () => {
    await open(link({ id: 'deepseek', apiKey: 'sk-deep', baseUrl: deepseekHost }))
    expect(dialogOutline()).toMatchSnapshot('same key and host')
    const { store } = await open(link({ id: 'deepseek', apiKey: 'sk-deep', baseUrl: 'https://mirror.example' }))
    fireEvent.click(screen.getByText('common.confirm'))
    await settle()
    expect(providerIn(store, 'deepseek').apiHost).toMatchSnapshot('host changed')
  })

  it('changes nothing when cancelled and rejects broken links', async () => {
    await open(link({ id: 'deepseek', apiKey: 'sk-other', baseUrl: deepseekHost }))
    clearRecords()
    fireEvent.click(screen.getByText('common.cancel'))
    await settle()
    expect(recorded()).toMatchSnapshot('cancelled')
    await open('/settings/provider?addProviderData=%7Bbroken')
    expect(recorded().ui).toMatchSnapshot('broken')
    await open(link({ id: 'deepseek', apiKey: '' }))
    expect(recorded().ui).toMatchSnapshot('missing fields')
  })
})

describe('provider actions', () => {
  it('adds a provider with the add button', async () => {
    const { store } = await open()
    fireEvent.click(screen.getByText('button.add'))
    await settle()
    expect(dialogOutline()).toMatchSnapshot('dialog')
    fireEvent.change(screen.getByPlaceholderText('settings.provider.add.name.placeholder'), {
      target: { value: '  Local LLM ' }
    })
    await settle()
    fireEvent.click(screen.getAllByText('OK').at(-1) as HTMLElement)
    await settle()
    expect({ added: providerIn(store, 'uuid-1'), title: selectedTitle() }).toMatchSnapshot('added')
  })

  it('adds nothing when the dialog is cancelled', async () => {
    await open()
    fireEvent.click(screen.getByText('button.add'))
    await settle()
    clearRecords()
    fireEvent.click(screen.getAllByText('Cancel').at(-1) as HTMLElement)
    await settle()
    expect(recorded().actions).toEqual([])
  })

  it('offers only notes for a system provider', async () => {
    await open()
    fireEvent.contextMenu(itemOf('provider.deepseek'))
    await settle(1)
    expect(outline(document.querySelector('.ant-dropdown') as Element)).toMatchSnapshot()
  })

  it('edits name and type of a custom provider', async () => {
    const { store } = await open()
    await contextMenu('My Gateway', 'common.edit')
    expect(dialogOutline()).toMatchSnapshot('dialog')
    fireEvent.change(screen.getByPlaceholderText('settings.provider.add.name.placeholder'), {
      target: { value: 'Renamed' }
    })
    fireEvent.click(screen.getAllByText('OK').at(-1) as HTMLElement)
    await settle()
    const { name, type } = providerIn(store, 'custom-1')
    expect({ name, type }).toMatchSnapshot('saved')
  })

  it('saves provider notes', async () => {
    const { store } = await open()
    await contextMenu('My Gateway', 'settings.provider.notes.title')
    expect(dialogOutline()).toMatchSnapshot('dialog')
    fireEvent.change(screen.getAllByTestId('text-editor').at(-1) as HTMLElement, { target: { value: 'new notes' } })
    fireEvent.click(screen.getAllByText('OK').at(-1) as HTMLElement)
    await settle()
    expect(providerIn(store, 'custom-1').notes).toBe('new notes')
  })

  it('deletes a custom provider and its logo after confirmation', async () => {
    const { store } = await open()
    settingsTable.set('image://provider-custom-1', 'data:image/png;base64,AAAA')
    await contextMenu('My Gateway', 'common.delete')
    expect({
      ui: recorded().ui.slice(-1),
      gone: providerIn(store, 'custom-1') === undefined,
      logo: settingsTable.has('image://provider-custom-1'),
      title: selectedTitle()
    }).toMatchSnapshot()
  })
})
