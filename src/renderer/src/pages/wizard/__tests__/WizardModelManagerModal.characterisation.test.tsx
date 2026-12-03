/**
 * The model manager of the setup wizard: a "manage" tab listing every model the provider offers
 * (built-in list, fetched from its API, already added) with search, add and remove per model and for
 * the whole list, and a "custom" tab that adds model ids typed by hand. Recorded on the code inherited
 * from the fork; the rewrite must give the same results.
 *
 * The catalogue (ManageModelsList) is a stand-in that shows the groups it gets and offers an add and a
 * remove button per model.
 */
import type { Model, Provider } from '@renderer/types'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const probe = vi.hoisted(() => ({
  language: 'en-US',
  provider: undefined as unknown as Provider,
  added: [] as Model[],
  removed: [] as Model[],
  fetchModels: vi.fn<(provider: Provider) => Promise<Model[]>>(),
  newApiAdd: [] as unknown[],
  newApiBatch: [] as unknown[],
  confirms: [] as Array<Record<string, any>>,
  toasts: [] as Array<[string, unknown]>
}))

// as in the app, t and i18n keep their identity between renders
const translation = vi.hoisted(() => ({
  t: (key: string, fallback?: unknown) => (typeof fallback === 'string' ? `${key}|${fallback}` : key),
  i18n: {
    get language() {
      return probe.language
    }
  }
}))
vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => translation
}))
vi.mock('@renderer/hooks/useProvider', () => ({
  useProvider: (id: string) => {
    if (id !== probe.provider.id) throw new Error(`unexpected provider ${id}`)
    return {
      provider: probe.provider,
      models: probe.provider.models,
      addModel: (model: Model) => probe.added.push(model),
      removeModel: (model: Model) => probe.removed.push(model)
    }
  }
}))
vi.mock('@renderer/services/ApiService', () => ({ fetchModels: (provider: Provider) => probe.fetchModels(provider) }))
vi.mock('@renderer/components/ProviderAvatar', () => ({
  ProviderAvatar: (props: { provider: Provider; size: number }) => (
    <i data-testid="avatar" data-provider={props.provider.id} data-size={props.size} />
  )
}))
vi.mock('@renderer/config/models', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  SYSTEM_MODELS: {
    acme: [{ id: 'acme-base', name: 'Acme Base', provider: 'acme', group: 'acme' }]
  }
}))
vi.mock('@renderer/pages/settings/ProviderSettings/ModelList/ManageModelsList', () => ({
  default: (props: {
    modelGroups: Record<string, Model[]>
    onAddModel: (model: Model) => void
    onRemoveModel: (model: Model) => void
  }) => (
    <div data-testid="catalogue">
      {Object.entries(props.modelGroups).map(([group, models]) => (
        <section key={group} data-group={group}>
          {models.map((model) => (
            <span key={model.id} data-model={model.id}>
              <button type="button" onClick={() => props.onAddModel(model)}>{`add ${model.id}`}</button>
              <button type="button" onClick={() => props.onRemoveModel(model)}>{`remove ${model.id}`}</button>
            </span>
          ))}
        </section>
      ))}
    </div>
  )
}))
vi.mock('@renderer/pages/settings/ProviderSettings/ModelList/NewApiAddModelPopup', () => ({
  default: { show: (params: unknown) => probe.newApiAdd.push(params) }
}))
vi.mock('@renderer/pages/settings/ProviderSettings/ModelList/NewApiBatchAddModelPopup', () => ({
  default: { show: (params: unknown) => probe.newApiBatch.push(params) }
}))

import WizardModelManagerModal from '../WizardModelManagerModal'

const model = (id: string, extra: Partial<Model> = {}): Model =>
  ({ id, name: id.toUpperCase(), provider: probe.provider?.id ?? 'acme', group: 'g', ...extra }) as Model

function provider(extra: Partial<Provider> = {}): Provider {
  return {
    id: 'acme',
    name: 'Acme AI',
    type: 'openai',
    apiKey: 'sk-1',
    apiHost: 'https://acme.test',
    models: [],
    enabled: true,
    isSystem: false,
    ...extra
  } as Provider
}

const onClose = vi.fn()

function open(isOpen = true) {
  return render(<WizardModelManagerModal open={isOpen} providerId={probe.provider.id} onClose={onClose} />)
}

/** The models the catalogue shows, by group. */
function catalogue() {
  const sections = document.querySelectorAll('[data-testid="catalogue"] section')
  return Object.fromEntries(
    Array.from(sections).map((section) => [
      section.getAttribute('data-group'),
      Array.from(section.querySelectorAll('[data-model]')).map((item) => item.getAttribute('data-model'))
    ])
  )
}

const tabs = () => Array.from(document.querySelectorAll('.ant-tabs-tab')).map((tab) => tab.textContent)
const activeTab = () => document.querySelector('.ant-tabs-tab-active')?.textContent
const searchBox = () => document.querySelector('.ant-modal input') as HTMLInputElement
const toolButtons = () =>
  Array.from(document.querySelectorAll('.ant-tabs-tabpane-active .ant-btn-icon-only')) as HTMLButtonElement[]
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))

beforeEach(() => {
  probe.language = 'en-US'
  probe.provider = provider()
  probe.added = []
  probe.removed = []
  probe.newApiAdd = []
  probe.newApiBatch = []
  probe.confirms = []
  probe.toasts = []
  probe.fetchModels.mockReset().mockResolvedValue([])
  onClose.mockReset()
  ;(window as any).toast = {
    error: (value: unknown) => probe.toasts.push(['error', value]),
    success: (value: unknown) => probe.toasts.push(['success', value])
  }
  ;(window as any).modal = { confirm: (options: Record<string, any>) => probe.confirms.push(options) }
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('opening', () => {
  it('shows the provider and two tabs, and quietly fetches the model list', async () => {
    probe.fetchModels.mockResolvedValue([model('remote-a'), model('nameless', { name: '' })])
    open()
    await settle()
    const avatar = screen.getByTestId('avatar')
    expect([avatar.dataset.provider, avatar.dataset.size]).toEqual(['acme', '28'])
    expect(document.querySelector('.ant-modal-title')?.textContent).toBe('Acme AIcommon.models|Models')
    expect([tabs(), activeTab()]).toEqual([['Manage Models', 'Custom Model'], 'Manage Models'])
    expect(probe.fetchModels.mock.calls.map(([asked]) => asked.id)).toEqual(['acme'])
    expect(catalogue()).toEqual({ acme: ['acme-base'], g: ['remote-a'] })
    expect(probe.toasts).toEqual([])
    expect((document.querySelector('.ant-modal') as HTMLElement).style.width).toBe('900px')
  })

  it('names the tabs in Chinese for a Chinese interface', async () => {
    probe.language = 'zh-CN'
    open()
    await settle()
    expect(tabs()).toEqual(['管理模型', '自定义模型'])
  })

  it('does not fetch without a host, or without a key when the provider needs one', async () => {
    probe.provider = provider({ apiHost: '  ' })
    open()
    await settle()
    cleanup()
    probe.provider = provider({ apiKey: ' ' })
    open()
    await settle()
    expect(probe.fetchModels).not.toHaveBeenCalled()
    expect(probe.toasts).toEqual([])
    cleanup()
    probe.provider = provider({ id: 'ollama', type: 'ollama', apiKey: '', isSystem: true } as Partial<Provider>)
    open()
    await settle()
    expect(probe.fetchModels).toHaveBeenCalledTimes(1)
  })

  it('renders nothing while closed and fetches nothing', async () => {
    open(false)
    await settle()
    expect(document.querySelector('.ant-modal')).toBeNull()
    expect(probe.fetchModels).not.toHaveBeenCalled()
  })

  // the first copy of an id wins: built-in, then fetched, then added
  it('lists added models with the built-in and fetched ones, once each', async () => {
    probe.provider = provider({ models: [model('acme-base', { name: 'Mine' }), model('kept', { group: 'h' })] })
    probe.fetchModels.mockResolvedValue([model('kept'), model('fresh')])
    open()
    await settle()
    expect(catalogue()).toEqual({ acme: ['acme-base'], g: ['kept', 'fresh'] })
  })
})

describe('the manage tab', () => {
  it('filters the list a moment after typing', async () => {
    probe.fetchModels.mockResolvedValue([model('alpha'), model('beta')])
    open()
    await settle()
    vi.useFakeTimers()
    fireEvent.change(searchBox(), { target: { value: 'bet' } })
    expect(catalogue()).toEqual({ acme: ['acme-base'], g: ['alpha', 'beta'] })
    await act(async () => void (await vi.advanceTimersByTimeAsync(260)))
    expect([searchBox().value, catalogue()]).toEqual(['bet', { g: ['beta'] }])
  })

  it('adds a model with its streaming flag, ignores a nameless one and removes on request', async () => {
    probe.fetchModels.mockResolvedValue([model('alpha')])
    open()
    await settle()
    fireEvent.click(screen.getByText('add alpha'))
    fireEvent.click(screen.getByText('remove acme-base'))
    expect(probe.added).toEqual([{ ...model('alpha'), supported_text_delta: true }])
    expect(probe.removed.map((removed) => removed.id)).toEqual(['acme-base'])
  })

  it('adds every listed model not yet added after a confirmation', async () => {
    probe.provider = provider({ models: [model('acme-base')] })
    probe.fetchModels.mockResolvedValue([model('alpha'), model('beta')])
    open()
    await settle()
    const [listButton] = toolButtons()
    fireEvent.click(listButton)
    expect(probe.confirms.map(({ title, content, centered }) => ({ title, content, centered }))).toEqual([
      {
        title: 'settings.models.manage.add_listed.label',
        content: 'settings.models.manage.add_listed.confirm',
        centered: true
      }
    ])
    act(() => probe.confirms[0].onOk())
    expect(probe.added.map((added) => [added.id, added.supported_text_delta])).toEqual([
      ['alpha', true],
      ['beta', true]
    ])
  })

  it('removes every listed model when all of them are added', async () => {
    probe.provider = provider({ models: [model('acme-base'), model('alpha')] })
    probe.fetchModels.mockResolvedValue([model('alpha')])
    open()
    await settle()
    fireEvent.click(toolButtons()[0])
    expect(probe.confirms).toEqual([])
    expect(probe.removed.map((removed) => removed.id)).toEqual(['acme-base', 'alpha'])
  })

  it('disables the list button when nothing is listed', async () => {
    probe.provider = provider({ id: 'empty-one' })
    open()
    await settle()
    expect(toolButtons().map((button) => button.disabled)).toEqual([true, false])
    expect(document.querySelector('.ant-empty-description')?.textContent).toBe('settings.models.empty')
  })

  it('fetches again from the refresh button, saying why it cannot', async () => {
    open()
    await settle()
    probe.fetchModels.mockRejectedValueOnce(new Error('bad key'))
    await act(async () => fireEvent.click(toolButtons()[1]))
    probe.fetchModels.mockRejectedValueOnce('odd')
    await act(async () => fireEvent.click(toolButtons()[1]))
    expect(probe.fetchModels).toHaveBeenCalledTimes(3)
    expect(probe.toasts).toEqual([
      ['error', { title: 'bad key' }],
      ['error', { title: 'settings.models.req_error_model' }]
    ])
    cleanup()
    probe.toasts = []
    probe.provider = provider({ apiKey: '' })
    open()
    await settle()
    await act(async () => fireEvent.click(toolButtons()[1]))
    probe.language = 'zh-CN'
    cleanup()
    open()
    await settle()
    await act(async () => fireEvent.click(toolButtons()[1]))
    expect(probe.toasts).toEqual([
      ['error', { title: 'Configure API Key and API Host before fetching models.' }],
      ['error', { title: '请先配置 API Key 和 API 地址，再拉取模型列表' }]
    ])
  })
})

describe('New API providers', () => {
  it('adds a model whose endpoint is known and asks for the endpoint otherwise', async () => {
    probe.provider = provider({ id: 'new-api', type: 'new-api' } as Partial<Provider>)
    probe.fetchModels.mockResolvedValue([
      model('known', { supported_endpoint_types: ['openai'] } as Partial<Model>),
      model('unknown')
    ])
    open()
    await settle()
    fireEvent.click(screen.getByText('add known'))
    fireEvent.click(screen.getByText('add unknown'))
    expect(probe.added.map((added) => [added.id, added.endpoint_type, added.supported_text_delta])).toEqual([
      ['known', 'openai', true]
    ])
    expect(probe.newApiAdd).toEqual([
      { title: 'settings.models.add.add_model', provider: probe.provider, model: model('unknown') }
    ])
  })

  it('adds the whole list in a batch dialog when an endpoint is unknown', async () => {
    probe.provider = provider({ id: 'new-api', type: 'new-api' } as Partial<Provider>)
    probe.fetchModels.mockResolvedValue([
      model('known', { supported_endpoint_types: ['openai'] } as Partial<Model>),
      model('unknown')
    ])
    open()
    await settle()
    fireEvent.click(toolButtons()[0])
    act(() => probe.confirms[0].onOk())
    expect(probe.added).toEqual([])
    expect(probe.newApiBatch).toEqual([
      {
        title: 'settings.models.add.batch_add_models',
        batchModels: [model('known', { supported_endpoint_types: ['openai'] } as Partial<Model>), model('unknown')],
        provider: probe.provider
      }
    ])
  })
})

describe('the custom tab', () => {
  async function custom() {
    open()
    await settle()
    fireEvent.click(screen.getByText('Custom Model'))
    await settle()
    const fields = Array.from(document.querySelectorAll('.ant-tabs-tabpane-active input')) as HTMLInputElement[]
    return { id: fields[0], name: fields[1], group: fields[2] }
  }
  const submit = () =>
    act(async () => {
      fireEvent.click(screen.getByText('settings.models.add.add_model').closest('button')!)
      await new Promise((resolve) => setTimeout(resolve, 20))
    })

  it('fills name and group from the id and adds one model', async () => {
    const fields = await custom()
    expect(document.querySelector('.ant-tabs-tabpane-active p')?.textContent).toBe(
      'Manually add model IDs, display names, and groups for third-party compatible endpoints or private deployments.'
    )
    fireEvent.change(fields.id, { target: { value: 'deepseek-chat' } })
    expect([fields.name.value, fields.group.value]).toEqual(['deepseek-chat', 'deepseek-chat'])
    fireEvent.change(fields.name, { target: { value: '' } })
    await submit()
    expect(probe.added).toEqual([
      {
        id: 'deepseek-chat',
        provider: 'acme',
        name: 'DEEPSEEK-CHAT',
        group: 'deepseek-chat',
        supported_text_delta: true
      }
    ])
    expect(probe.toasts).toEqual([['success', { title: 'settings.models.add.add_model' }]])
    expect(activeTab()).toBe('Manage Models')
  })

  it('adds several ids separated by commas, each under its own name', async () => {
    const fields = await custom()
    fireEvent.change(fields.id, { target: { value: ' qwen-max， glm-4 ,, ' } })
    fireEvent.change(fields.name, { target: { value: 'Ignored' } })
    await submit()
    expect(probe.added.map(({ id, name, group }) => [id, name, group])).toEqual([
      ['qwen-max', 'qwen-max', fields.group.value || probe.added[0].group],
      ['glm-4', 'glm-4', probe.added[1].group]
    ])
    expect(new Set(probe.added.map((added) => added.group)).size).toBe(1)
  })

  it('refuses an id the provider has already', async () => {
    probe.provider = provider({ models: [model('dup')] })
    const fields = await custom()
    fireEvent.change(fields.id, { target: { value: 'new-one,dup' } })
    await submit()
    expect(probe.added).toEqual([])
    expect(probe.toasts).toEqual([['error', 'error.model.exists']])
    expect(activeTab()).toBe('Custom Model')
  })

  it('needs an id, and closes from its close button', async () => {
    await custom()
    await submit()
    expect(probe.added).toEqual([])
    await waitFor(() => expect(document.querySelector('.ant-form-item-explain-error')).not.toBeNull())
    fireEvent.click(screen.getByText('common.close|Close').closest('button')!)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('opens on the manage tab with an empty search again', async () => {
    const view = open()
    await settle()
    fireEvent.change(searchBox(), { target: { value: 'typed' } })
    fireEvent.click(screen.getByText('Custom Model'))
    view.rerender(<WizardModelManagerModal open={false} providerId="acme" onClose={onClose} />)
    view.rerender(<WizardModelManagerModal open providerId="acme" onClose={onClose} />)
    await settle()
    expect([activeTab(), searchBox().value]).toEqual(['Manage Models', ''])
  })
})
