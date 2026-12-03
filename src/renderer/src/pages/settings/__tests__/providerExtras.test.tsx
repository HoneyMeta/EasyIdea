/**
 * Provider settings: the provider-specific panels (GitHub Copilot sign-in, OVMS runtime, Vertex AI,
 * AWS Bedrock, LM Studio, GPUStack, DMXAPI), the EasyIdea and enterprise provider pages, the
 * add-provider dialog with a logo and the model chooser of the wizard. Recorded on the code as it
 * was before the rewrite.
 */
import type * as ApiServiceModule from '@renderer/services/ApiService'
import { initialState as llmDefaults } from '@renderer/store/llm'
import type { Provider } from '@renderer/types'
import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

// a whole screen per test: slower than the default 5 s when the full run keeps every core busy
vi.setConfig({ testTimeout: 30_000 })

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
  fetchModels: async () => []
}))

import AddProviderPopup from '../ProviderSettings/AddProviderPopup'
import ProviderSetting from '../ProviderSettings/ProviderSetting'
import SelectProviderModelPopup from '../ProviderSettings/SelectProviderModelPopup'
import { onApi } from './harness/env'
import { settingsTable } from './harness/mocks'
import { outline } from './harness/outline'
import { clearRecords, dialogOutline, recorded, renderScreen, screenOutline, settle } from './harness/render'

function stored(changes: Record<string, Partial<Provider>> = {}): Provider[] {
  return llmDefaults.providers.map((provider) => ({ ...provider, ...changes[provider.id] }))
}

async function open(
  id: string,
  options: { changes?: Record<string, Partial<Provider>>; setup?: () => void; state?: object } = {}
) {
  const view = renderScreen(<ProviderSetting providerId={id} />, {
    state: { llm: { providers: stored(options.changes) }, ...options.state } as never,
    setup: options.setup
  })
  await settle()
  return view
}

const field = (placeholder: string) => {
  const all = [...document.querySelectorAll('[placeholder]')].filter(
    (el) => el.getAttribute('placeholder') === placeholder
  )
  if (all.length === 0) throw new Error(`no field ${placeholder}`)
  return all.at(-1) as HTMLInputElement
}
const typeAndLeave = (placeholder: string, value: string) => {
  fireEvent.change(field(placeholder), { target: { value } })
  fireEvent.blur(field(placeholder))
}
const head = (count = 60) => screenOutline().slice(0, count)

describe('GitHub Copilot sign-in', () => {
  it('runs the device-code flow and signs out again', async () => {
    const { store } = await open('copilot', {
      setup: () => {
        onApi('copilot.getAuthMessage', async () => ({
          device_code: 'dev-1',
          user_code: 'ABCD-1234',
          verification_uri: 'https://github.com/login/device'
        }))
        onApi('copilot.getCopilotToken', async () => ({ access_token: 'gho_x' }))
        onApi('copilot.getToken', async () => ({ token: 'tid=copilot' }))
        onApi('copilot.getUser', async () => ({ login: 'octo', avatar: 'https://avatars/octo.png' }))
      }
    })
    expect(head()).toMatchSnapshot('start')
    fireEvent.click(screen.getByText('settings.provider.copilot.start_auth'))
    await settle()
    expect(head()).toMatchSnapshot('code')
    fireEvent.click(screen.getByText('settings.provider.copilot.open_verification_page'))
    await settle()
    fireEvent.click(screen.getByText('settings.provider.copilot.connect'))
    await settle(4)
    const copilot = store.getState().llm.providers.find((provider: Provider) => provider.id === 'copilot')
    expect({
      apiKey: copilot?.apiKey,
      isAuthed: copilot?.isAuthed,
      user: store.getState().copilot,
      api: recorded().api,
      ui: recorded().ui
    }).toMatchSnapshot('signed in')
    expect(head()).toMatchSnapshot('signed in outline')
    clearRecords()
    fireEvent.click(screen.getByText('settings.provider.copilot.logout'))
    await settle()
    expect({ actions: recorded().actions, api: recorded().api, ui: recorded().ui }).toMatchSnapshot('signed out')
  })

  it('reports a code that cannot be fetched', async () => {
    await open('copilot', {
      setup: () =>
        onApi('copilot.getAuthMessage', async () => {
          throw new Error('offline')
        })
    })
    fireEvent.click(screen.getByText('settings.provider.copilot.start_auth'))
    await settle()
    expect(recorded().ui).toMatchSnapshot()
  })
})

describe('OVMS runtime panel', () => {
  it.each(['not-installed', 'not-running', 'running'])('shows the %s state', async (status) => {
    await open('ovms', { setup: () => onApi('ovms.getStatus', async () => status) })
    expect(head(20)).toMatchSnapshot()
  })

  it('installs, runs and stops the server, and explains install errors', async () => {
    let status = 'not-installed'
    await open('ovms', { setup: () => onApi('ovms.getStatus', async () => status) })
    onApi('installOvmsBinary', async () => {
      throw new Error('failed with code 103')
    })
    fireEvent.click(screen.getByText('ovms.action.install'))
    await settle()
    onApi('installOvmsBinary', async () => {
      status = 'not-running'
    })
    fireEvent.click(screen.getByText('ovms.action.install'))
    await settle()
    onApi('ovms.runOvms', async () => {
      status = 'running'
    })
    fireEvent.click(screen.getByText('ovms.action.run'))
    await settle()
    onApi('ovms.stopOvms', async () => {
      throw new Error('busy')
    })
    fireEvent.click(screen.getByText('ovms.action.stop'))
    await settle()
    expect({ api: recorded().api.map(([name]) => name), ui: recorded().ui }).toMatchSnapshot()
  })
})

describe('cloud credentials panels', () => {
  it('stores Vertex AI service account, project and location', async () => {
    const { store } = await open('vertexai')
    typeAndLeave(
      'settings.provider.vertex_ai.service_account.client_email_placeholder',
      'sa@proj.iam.gserviceaccount.com'
    )
    typeAndLeave('settings.provider.vertex_ai.service_account.private_key_placeholder', '-----BEGIN KEY-----')
    typeAndLeave('settings.provider.vertex_ai.project_id_placeholder', 'proj-1')
    typeAndLeave('us-central1', 'europe-west4')
    await settle()
    expect(store.getState().llm.settings.vertexai).toMatchSnapshot()
  })

  it('stores AWS Bedrock IAM keys or an API key, and the region', async () => {
    const { store } = await open('aws-bedrock')
    typeAndLeave('settings.provider.aws-bedrock.access_key_id', 'AKIA1')
    typeAndLeave('settings.provider.aws-bedrock.secret_access_key', 'secret')
    typeAndLeave('us-east-1', 'eu-central-1')
    fireEvent.click(screen.getByText('settings.provider.aws-bedrock.auth_type_api_key'))
    await settle()
    expect(head(40)).toMatchSnapshot('api key form')
    typeAndLeave('settings.provider.aws-bedrock.api_key', 'bedrock-key')
    await settle()
    expect(store.getState().llm.settings.awsBedrock).toMatchSnapshot('stored')
  })

  it('stores the keep-alive time of LM Studio and GPUStack', async () => {
    const lm = await open('lmstudio')
    const spin = () => document.querySelector('input[role="spinbutton"]') as HTMLInputElement
    fireEvent.change(spin(), { target: { value: '12.7' } })
    fireEvent.blur(spin())
    await settle()
    const gpu = await open('gpustack')
    fireEvent.change(spin(), { target: { value: '30' } })
    fireEvent.blur(spin())
    await settle()
    expect({
      lmstudio: lm.store.getState().llm.settings.lmstudio,
      gpustack: gpu.store.getState().llm.settings.gpustack
    }).toMatchSnapshot()
  })

  it('switches the DMXAPI platform', async () => {
    const { store } = await open('dmxapi')
    fireEvent.click(screen.getByText('settings.provider.dmxapi.platform_international'))
    await settle()
    fireEvent.click(screen.getByText('settings.provider.dmxapi.platform_enterprise'))
    await settle()
    expect(
      store.getState().llm.providers.find((provider: Provider) => provider.id === 'dmxapi')?.apiHost
    ).toMatchSnapshot()
  })
})

describe('EasyIdea provider pages', () => {
  it('shows the personal provider signed out and signed in', async () => {
    await open('easyidea')
    expect(head(80)).toMatchSnapshot('signed out')
    await open('easyidea', { state: { auth: { isLoggedIn: true } } })
    expect(head(80)).toMatchSnapshot('signed in')
  })

  it('shows the enterprise provider', async () => {
    await open('easyidea-enterprise')
    expect(head(80)).toMatchSnapshot()
  })
})

describe('dialogs used outside the provider page', () => {
  it('edits a provider with its stored logo', async () => {
    renderScreen(<div />)
    settingsTable.set('image://provider-custom-9', 'data:image/png;base64,QUJD')
    const result = AddProviderPopup.show({ id: 'custom-9', name: 'Nine', type: 'gemini' } as Provider)
    await settle()
    expect(dialogOutline()).toMatchSnapshot('dialog')
    fireEvent.mouseDown(document.querySelector('.ant-modal-content .ant-select-selector') as HTMLElement)
    await settle()
    expect(outline(document.querySelector('.ant-select-dropdown') as Element)).toMatchSnapshot('types')
    fireEvent.click(screen.getAllByText('settings.provider.add.type_option.anthropic').at(-1) as HTMLElement)
    fireEvent.keyDown(field('settings.provider.add.name.placeholder'), { key: 'Enter' })
    expect(await result).toMatchSnapshot('result')
  })

  it('resolves an empty name when the dialog is cancelled', async () => {
    renderScreen(<div />)
    const result = AddProviderPopup.show()
    await settle()
    fireEvent.click(screen.getAllByText('Cancel').at(-1) as HTMLElement)
    expect(await result).toMatchSnapshot()
  })

  it('chooses a model of a provider', async () => {
    renderScreen(<div />)
    const provider = {
      id: 'p',
      name: 'P',
      type: 'openai',
      models: [
        { id: 'rerank-1', name: 'Rerank', provider: 'p', group: 'r' },
        { id: 'chat-1', name: 'Chat', provider: 'p', group: 'c' },
        { id: 'chat-2', name: 'Chat 2', provider: 'p', group: 'c' }
      ]
    } as unknown as Provider
    const chosen = SelectProviderModelPopup.show({ provider })
    await settle()
    expect(dialogOutline()).toMatchSnapshot('dialog')
    fireEvent.change(screen.getByTestId('model-selector'), {
      target: { value: JSON.stringify({ id: 'chat-2', provider: 'p' }) }
    })
    fireEvent.click(screen.getAllByText('OK').at(-1) as HTMLElement)
    expect(await chosen).toMatchSnapshot('chosen')
  })
})
