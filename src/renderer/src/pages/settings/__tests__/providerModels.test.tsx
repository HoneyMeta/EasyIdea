/**
 * Provider settings: the model list of a provider, editing a model, the add-model dialogs (plain,
 * New API and batch), the "manage models" dialog with fetched models, and the OVMS download dialog.
 * Recorded on the code as it was before the rewrite.
 */
import type * as ApiServiceModule from '@renderer/services/ApiService'
import { initialState as llmDefaults } from '@renderer/store/llm'
import type { Model, Provider } from '@renderer/types'
import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// a whole screen per test: slower than the default 5 s when the full run keeps every core busy
vi.setConfig({ testTimeout: 30_000 })

const remote = vi.hoisted(() => ({ models: [] as unknown[], fetches: 0, fail: false }))

vi.mock('react-i18next', async () => (await import('./harness/mocks')).reactI18next)
vi.mock('@renderer/i18n', async () => (await import('./harness/mocks')).rendererI18n)
vi.mock('i18next', async () => (await import('./harness/mocks')).i18next)
vi.mock('@renderer/store', async () => (await import('./harness/storeModule')).storeModule)
vi.mock('@renderer/components/TopView', async () => (await import('./harness/mocks')).topView)
vi.mock('@renderer/components/VirtualList', async () => (await import('./harness/mocks')).virtualList)
vi.mock('@renderer/components/CodeEditor', async () => (await import('./harness/mocks')).codeEditor)
vi.mock('@renderer/components/ModelSelector', async () => (await import('./harness/mocks')).modelSelector)
vi.mock('@renderer/databases', async () => (await import('./harness/mocks')).databases)
vi.mock('@renderer/services/ApiService', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiServiceModule>()),
  checkApi: async () => undefined,
  fetchModels: async () => {
    remote.fetches++
    if (remote.fail) throw new Error('models endpoint down')
    return remote.models
  }
}))

import ProviderSetting from '../ProviderSettings/ProviderSetting'
import { onApi } from './harness/env'
import { outline } from './harness/outline'
import { clearRecords, dialogOutline, recorded, renderScreen, screenOutline, settle } from './harness/render'

const model = (id: string, provider: string, group: string, extra: Partial<Model> = {}): Model =>
  ({ id, name: id.toUpperCase(), provider, group, ...extra }) as Model

const gpt = model('gpt-4o', 'custom-1', 'GPT', {
  pricing: { input_per_million_tokens: 2.5, output_per_million_tokens: 10, currencySymbol: '$' }
})
const custom: Provider = {
  id: 'custom-1',
  name: 'My Gateway',
  type: 'openai',
  apiKey: 'sk-1',
  apiHost: 'https://gw.example.com/v1',
  models: [gpt, model('gpt-4o-mini', 'custom-1', 'GPT'), model('text-embedding-3-small', 'custom-1', 'Embedding')],
  enabled: true,
  isSystem: false
}
const newApi: Provider = {
  ...custom,
  id: 'new-1',
  name: 'New API Hub',
  type: 'new-api',
  models: [model('claude-x', 'new-1', 'Claude', { endpoint_type: 'anthropic' })]
}

function stored(extra: Provider[] = [custom, newApi]): Provider[] {
  return [...llmDefaults.providers, ...extra]
}

async function open(id: string, state: Record<string, unknown> = {}) {
  const view = renderScreen(<ProviderSetting providerId={id} />, {
    state: { llm: { providers: stored(), ...state } as never } as never,
    setup: () => {
      onApi('ovms.getStatus', async () => 'running')
    }
  })
  await settle()
  return view
}

const providerIn = (store: { getState: () => any }, id: string) =>
  store.getState().llm.providers.find((provider: Provider) => provider.id === id)

/** The last button of the closest block around `text` that has buttons. */
function buttonsNear(text: string): HTMLElement[] {
  let element: HTMLElement | null = screen.getAllByText(text)[0]
  while (element && !element.querySelector('button')) element = element.parentElement
  return element ? ([...element.querySelectorAll('button')] as HTMLElement[]) : []
}

const field = (placeholder: string) => {
  const all = [...document.querySelectorAll('[placeholder]')].filter(
    (el) => el.getAttribute('placeholder') === placeholder
  )
  if (all.length === 0) throw new Error(`no field ${placeholder}`)
  return all.at(-1) as HTMLInputElement
}
const type = (placeholder: string, value: string) => fireEvent.change(field(placeholder), { target: { value } })
const ovmsId = () => document.querySelector('.ant-modal-content .ant-select-auto-complete input') as HTMLInputElement
const clickLast = (text: string) => fireEvent.click(screen.getAllByText(text).at(-1) as HTMLElement)

beforeEach(() => {
  remote.models = []
  remote.fetches = 0
  remote.fail = false
})

describe('model list', () => {
  it('groups the models and links the provider documentation', async () => {
    await open('deepseek', { providers: stored().map((p) => (p.id === 'deepseek' ? { ...p, apiKey: 'k' } : p)) })
    expect(screenOutline().slice(-12)).toMatchSnapshot()
  })

  it('removes one model and a whole group', async () => {
    const { store } = await open('custom-1')
    clearRecords()
    const [, remove] = buttonsNear('GPT-4O-MINI')
    fireEvent.click(remove)
    await settle()
    const groupButton = buttonsNear('Embedding')[0]
    fireEvent.click(groupButton)
    await settle()
    expect({
      actions: recorded().actions,
      left: providerIn(store, 'custom-1').models.map((m: Model) => m.id)
    }).toMatchSnapshot()
  })
})

describe('model editor', () => {
  it('shows the model and saves name and group to the provider, assistants and default models', async () => {
    const assistant = { id: 'a1', name: 'A', prompt: '', topics: [], type: 'assistant', model: gpt, defaultModel: gpt }
    const { store } = await open('custom-1', { defaultModel: gpt, quickModel: gpt })
    store.dispatch({ type: 'assistants/updateAssistants', payload: [assistant] })
    const [edit] = buttonsNear('GPT-4O')
    fireEvent.click(edit)
    await settle()
    expect(dialogOutline()).toMatchSnapshot('dialog')
    type('settings.models.add.model_name.placeholder', 'GPT 4o')
    fireEvent.change(field('settings.models.add.group_name.placeholder'), { target: { value: 'OpenAI' } })
    clearRecords()
    fireEvent.click(screen.getByText('common.save'))
    await settle()
    expect(recorded().actions).toMatchSnapshot('saved')
  })

  it('changes capabilities, streaming and prices from the extra settings', async () => {
    const { store } = await open('custom-1')
    fireEvent.click(buttonsNear('GPT-4O')[0])
    await settle()
    fireEvent.click(screen.getByText('settings.moresetting.label'))
    await settle()
    expect(dialogOutline()).toMatchSnapshot('more settings')
    clearRecords()
    clickLast('models.type.vision')
    await settle()
    clickLast('models.type.function_calling')
    await settle()
    const switches = [...document.querySelectorAll('.ant-modal-content [role="switch"]')] as HTMLElement[]
    fireEvent.click(switches.at(-1) as HTMLElement)
    await settle()
    const prices = [...document.querySelectorAll('.ant-modal-content input[role="spinbutton"]')] as HTMLInputElement[]
    fireEvent.change(prices.at(-2) as HTMLElement, { target: { value: '3' } })
    await settle()
    const saved = providerIn(store, 'custom-1').models[0]
    expect({
      capabilities: saved.capabilities,
      text_delta: saved.supported_text_delta,
      pricing: saved.pricing
    }).toMatchSnapshot('saved')
    expect(dialogOutline()).toMatchSnapshot('after changes')
  })

  it('switches to a custom currency symbol', async () => {
    const { store } = await open('custom-1')
    fireEvent.click(buttonsNear('GPT-4O')[0])
    await settle()
    fireEvent.click(screen.getByText('settings.moresetting.label'))
    await settle()
    const currency = [...document.querySelectorAll('.ant-modal-content .ant-select-selector')].at(-1) as HTMLElement
    fireEvent.mouseDown(currency)
    await settle()
    clickLast('models.price.custom')
    await settle()
    type('models.price.custom_currency_placeholder', 'CHF')
    await settle()
    expect(providerIn(store, 'custom-1').models[0].pricing).toMatchSnapshot()
  })
})

describe('adding models', () => {
  it('adds one model with name, group, endpoint and context window', async () => {
    const { store } = await open('custom-1')
    fireEvent.click(screen.getByText('settings.models.actions.add_new'))
    await settle()
    expect(dialogOutline()).toMatchSnapshot('dialog')
    type('settings.models.add.model_id.placeholder', ' my-model ')
    await settle()
    type('settings.models.add.model_name.placeholder', 'Mine')
    clearRecords()
    clickLast('settings.models.add.add_model')
    await settle()
    expect({ actions: recorded().actions, models: providerIn(store, 'custom-1').models.length }).toMatchSnapshot(
      'added'
    )
  })

  it('adds several ids at once, and refuses an id that is there', async () => {
    await open('custom-1')
    fireEvent.click(screen.getByText('settings.models.actions.add_new'))
    await settle()
    type('settings.models.add.model_id.placeholder', 'a-1，b-2')
    clearRecords()
    clickLast('settings.models.add.add_model')
    await settle()
    expect(recorded().actions).toMatchSnapshot('several')

    fireEvent.click(screen.getByText('settings.models.actions.add_new'))
    await settle()
    type('settings.models.add.model_id.placeholder', 'gpt-4o')
    clearRecords()
    clickLast('settings.models.add.add_model')
    await settle()
    expect(recorded()).toMatchSnapshot('taken')
  })

  it('asks a New API provider for the endpoint type', async () => {
    const { store } = await open('new-1')
    fireEvent.click(screen.getByText('settings.models.actions.add_new'))
    await settle()
    expect(dialogOutline()).toMatchSnapshot('dialog')
    type('settings.models.add.model_id.placeholder', 'gemini-pro')
    clickLast('settings.models.add.add_model')
    await settle()
    expect(providerIn(store, 'new-1').models.at(-1)).toMatchSnapshot('added')
  })
})

describe('manage models dialog', () => {
  const fetched = [
    model('gpt-4o', 'custom-1', 'GPT'),
    model('gpt-5', 'custom-1', 'GPT', { description: 'Newest' }),
    model('o3-mini', 'custom-1', 'o3'),
    model('', 'custom-1', 'skip', { name: '' })
  ]

  it('lists fetched and added models by group, searches and adds or removes', async () => {
    remote.models = fetched
    const { store } = await open('custom-1')
    fireEvent.click(screen.getByText('settings.models.actions.manage_all'))
    await settle(4)
    expect(dialogOutline()).toMatchSnapshot('dialog')
    fireEvent.change(field('settings.provider.search_placeholder'), { target: { value: 'o3' } })
    await new Promise((resolve) => setTimeout(resolve, 400))
    await settle()
    expect(dialogOutline()).toMatchSnapshot('searched')
    clearRecords()
    const plus = [...document.querySelectorAll('.ant-modal-content button')].at(-1) as HTMLElement
    fireEvent.click(plus)
    await settle()
    expect(recorded().actions).toMatchSnapshot('added one')
    fireEvent.change(field('settings.provider.search_placeholder'), { target: { value: '' } })
    await new Promise((resolve) => setTimeout(resolve, 400))
    await settle()
    expect(providerIn(store, 'custom-1').models.map((m: Model) => m.id)).toMatchSnapshot('provider models')
  })

  it('adds all listed models after confirmation and removes a whole group', async () => {
    remote.models = fetched
    const { store } = await open('custom-1')
    fireEvent.click(screen.getByText('settings.models.actions.manage_all'))
    await settle(4)
    const tools = [...document.querySelectorAll('.ant-modal-content .ant-btn-lg')] as HTMLElement[]
    clearRecords()
    fireEvent.click(tools[0])
    await settle()
    expect({ ui: recorded().ui, models: providerIn(store, 'custom-1').models.map((m: Model) => m.id) }).toMatchSnapshot(
      'all added'
    )
    clearRecords()
    fireEvent.click(buttonsNear('GPT').at(-1) as HTMLElement)
    await settle()
    expect(providerIn(store, 'custom-1').models.map((m: Model) => m.id)).toMatchSnapshot('group removed')
  })

  it('fetches again on demand and reports a failed fetch', async () => {
    remote.fail = true
    await open('custom-1')
    fireEvent.click(screen.getByText('settings.models.actions.manage_all'))
    await settle(4)
    expect(recorded().ui).toMatchSnapshot('failed')
    remote.fail = false
    remote.models = fetched
    const tools = [...document.querySelectorAll('.ant-modal-content .ant-btn-lg')] as HTMLElement[]
    fireEvent.click(tools[1])
    await settle(4)
    expect({ fetches: remote.fetches, dialog: dialogOutline().length > 5 }).toMatchSnapshot('refetched')
  })

  it('asks for the endpoint type when a New API model lacks one', async () => {
    remote.models = [
      model('gemini-pro', 'new-1', 'Gemini'),
      model('claude-y', 'new-1', 'Claude', { supported_endpoint_types: ['anthropic'] })
    ]
    const { store } = await open('new-1')
    fireEvent.click(screen.getByText('settings.models.actions.manage_all'))
    await settle(4)
    clearRecords()
    const claudeRow = screen.getAllByText('CLAUDE-Y').find((node) => node.closest('.ant-modal-content')) as HTMLElement
    let row: HTMLElement | null = claudeRow
    while (row && !row.querySelector('button')) row = row.parentElement
    fireEvent.click(row?.querySelector('button') as HTMLElement)
    await settle()
    expect(providerIn(store, 'new-1').models.map((m: Model) => [m.id, m.endpoint_type])).toMatchSnapshot(
      'typed one added'
    )
    const tools = [...document.querySelectorAll('.ant-modal-content .ant-btn-lg')] as HTMLElement[]
    fireEvent.click(tools[0])
    await settle()
    expect(
      outline(document.body).filter((line) => line.includes('batch_add_models') || line.includes('endpoint_type'))
    ).toMatchSnapshot('batch dialog')
    clickLast('settings.models.add.add_model')
    await settle()
    expect(providerIn(store, 'new-1').models.map((m: Model) => [m.id, m.endpoint_type])).toMatchSnapshot('batch added')
  })

  it('groups Qwen models of DashScope by family', async () => {
    remote.models = [
      model('qwen-max', 'dashscope', 'qwen'),
      model('qwen2.5-72b-instruct', 'dashscope', 'qwen'),
      model('deepseek-r1', 'dashscope', 'deepseek')
    ]
    await open('dashscope', {
      providers: stored().map((p) => (p.id === 'dashscope' ? { ...p, apiKey: 'k', models: [] } : p))
    })
    fireEvent.click(screen.getByText('settings.models.actions.manage_all'))
    await settle(4)
    expect(dialogOutline().filter((line) => !line.startsWith('['))).toMatchSnapshot()
  })
})

describe('OVMS model download', () => {
  it('offers presets and downloads the chosen model', async () => {
    await open('ovms')
    fireEvent.click(screen.getByText('settings.models.actions.download_model'))
    await settle()
    expect(dialogOutline()).toMatchSnapshot('dialog')
    fireEvent.change(ovmsId(), { target: { value: 'OpenVINO/Qwen3-8B-int4-ov' } })
    await settle()
    expect((field('ovms.download.model_name.placeholder') as HTMLInputElement).value).toBe('Qwen3-8B-int4-ov')
    onApi('ovms.addModel', async () => ({ success: true }))
    clickLast('ovms.download.button')
    await settle(4)
    expect({
      api: recorded().api.filter(([name]) => name === 'ovms.addModel'),
      body: outline(document.body).filter((l) => l.includes('ovms.download.success'))
    }).toMatchSnapshot('done')
  })

  it('checks the model id and shows a failed download', async () => {
    await open('ovms')
    fireEvent.click(screen.getByText('settings.models.actions.download_model'))
    await settle()
    fireEvent.change(ovmsId(), { target: { value: 'someone/else' } })
    clickLast('ovms.download.button')
    await settle()
    expect(dialogOutline().filter((line) => line.includes('ovms.download.model_id'))).toMatchSnapshot('pattern')
    fireEvent.change(ovmsId(), { target: { value: 'OpenVINO/x-ov' } })
    onApi('ovms.addModel', async () => ({ success: false, message: 'disk <b>full</b>' }))
    clickLast('ovms.download.button')
    await settle(4)
    expect(
      outline(document.body).filter((l) => l.includes('ovms.download.error') || l.includes('disk'))
    ).toMatchSnapshot('failed')
  })
})
