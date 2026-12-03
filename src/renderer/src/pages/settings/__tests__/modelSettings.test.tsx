/**
 * Default model settings: the work, translation and image model pickers with the image mode
 * switch, and the default assistant dialog (prompt and model parameters). Recorded on the code as
 * it was before the rewrite.
 */
import { initialState as llmDefaults } from '@renderer/store/llm'
import type { Model, Provider } from '@renderer/types'
import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

// a whole screen per test: slower than the default 5 s when the full run keeps every core busy
vi.setConfig({ testTimeout: 30_000 })

vi.mock('react-i18next', async () => (await import('./harness/mocks')).reactI18next)
vi.mock('@renderer/i18n', async () => (await import('./harness/mocks')).rendererI18n)
vi.mock('i18next', async () => (await import('./harness/mocks')).i18next)
vi.mock('@renderer/store', async () => (await import('./harness/storeModule')).storeModule)
vi.mock('@renderer/components/TopView', async () => (await import('./harness/mocks')).topView)
vi.mock('@renderer/components/ModelSelector', async () => (await import('./harness/mocks')).modelSelector)
vi.mock('@renderer/databases', async () => (await import('./harness/mocks')).databases)

import DefaultAssistantSettings from '../ModelSettings/DefaultAssistantSettings'
import ModelSettings from '../ModelSettings/ModelSettings'
import { answerConfirmWith } from './harness/env'
import { clearRecords, dialogOutline, recorded, renderScreen, screenOutline, settle } from './harness/render'

const model = (id: string, name = id): Model => ({ id, name, provider: 'openai', group: 'OpenAI' }) as Model
const MODELS = [model('gpt-4o'), model('gpt-4o-mini'), model('dall-e-3'), model('text-embedding-3-small')]
const value = (id: string) => JSON.stringify({ id, provider: 'openai' })

function providers(): Provider[] {
  return llmDefaults.providers.map((provider) =>
    provider.id === 'openai' ? { ...provider, apiKey: 'sk-test', enabled: true, models: MODELS } : provider
  )
}

async function open(llm: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  const view = renderScreen(<ModelSettings />, {
    state: { llm: { providers: providers(), defaultModel: MODELS[0], ...llm }, ...extra } as never
  })
  await settle()
  return view
}

/** The default assistant always carries a fresh default topic (new id and time); it is left out. */
const steady = <T,>(value: T): T =>
  JSON.parse(JSON.stringify(value, (key, item) => (key === 'topics' ? '<default topic>' : item)))

const selectors = () => screen.getAllByTestId('model-selector') as HTMLSelectElement[]
const notices = () => [...document.querySelectorAll('.ant-message-notice')].map((node) => node.textContent)

describe('default models', () => {
  it('lists the models each picker offers', async () => {
    await open()
    expect(screenOutline()).toMatchSnapshot()
  })

  it('warns when no work model is set up', async () => {
    await open({ defaultModel: model('gone') })
    expect(screenOutline().slice(0, 6)).toMatchSnapshot()
  })

  it('sets the work model as the default and quick model', async () => {
    await open()
    clearRecords()
    fireEvent.change(selectors()[0], { target: { value: value('gpt-4o-mini') } })
    await settle()
    expect(recorded().actions).toMatchSnapshot()
  })

  it('sets the translation model', async () => {
    await open()
    clearRecords()
    fireEvent.change(selectors()[1], { target: { value: value('gpt-4o') } })
    await settle()
    expect(recorded().actions).toMatchSnapshot()
  })

  it('sets the image model, turns image mode on and says it costs quota', async () => {
    await open()
    clearRecords()
    fireEvent.change(selectors()[2], { target: { value: value('dall-e-3') } })
    await settle()
    expect({ actions: recorded().actions, notices: notices() }).toMatchSnapshot()
    expect(screenOutline().slice(-12)).toMatchSnapshot('switch on')
  })

  it('switches image mode off and on with a ready image model', async () => {
    const { store } = await open({ imageModel: { ...MODELS[2], endpoint_type: 'image-generation' } })
    clearRecords()
    const toggle = () => fireEvent.click(document.querySelectorAll('button[role="switch"]')[0])
    toggle()
    await settle()
    const first = store.getState().datahubAi.imageModeEnabled
    toggle()
    await settle()
    expect({ first, actions: recorded().actions, notices: notices() }).toMatchSnapshot()
  })

  it('opens the default assistant settings', async () => {
    await open()
    const gear = screen.getAllByRole('button').find((button) => !button.getAttribute('role'))
    fireEvent.click(gear!)
    await settle()
    expect(dialogOutline()).toMatchSnapshot()
  })
})

describe('default assistant dialog', () => {
  async function dialog(settings: Record<string, unknown> = {}) {
    const view = renderScreen(<div />, {
      state: {
        llm: { providers: providers() },
        assistants: {
          defaultAssistant: { ...llmDefaultsAssistant(), settings: { ...llmDefaultsAssistant().settings, ...settings } }
        }
      } as never
    })
    void DefaultAssistantSettings.show()
    await settle()
    return view
  }

  it('shows the prompt and the parameters', async () => {
    await dialog()
    expect(dialogOutline()).toMatchSnapshot('defaults')
  })

  it('stores the prompt and each parameter', async () => {
    await dialog({ enableTemperature: true, enableTopP: true })
    expect(dialogOutline()).toMatchSnapshot('with sliders')
    clearRecords()
    fireEvent.change(document.querySelector('.ant-modal-content textarea')!, { target: { value: 'Be brief.' } })
    const numbers = () => [...document.querySelectorAll('.ant-modal-content input.ant-input-number-input')]
    fireEvent.change(numbers()[0], { target: { value: '1.2' } })
    fireEvent.blur(numbers()[0])
    fireEvent.change(numbers()[1], { target: { value: '0.8' } })
    fireEvent.blur(numbers()[1])
    fireEvent.change(numbers()[2], { target: { value: '12' } })
    fireEvent.blur(numbers()[2])
    await settle()
    expect(steady(recorded().actions)).toMatchSnapshot('changes')
  })

  it('asks before limiting the output length and keeps it off when declined', async () => {
    await dialog()
    const switches = () => [...document.querySelectorAll('.ant-modal-content button[role="switch"]')]
    answerConfirmWith('cancel')
    clearRecords()
    fireEvent.click(switches()[2])
    await settle()
    const declined = recorded()
    answerConfirmWith('ok')
    clearRecords()
    fireEvent.click(switches()[2])
    await settle()
    const accepted = recorded()
    expect(steady({ declined, accepted, outline: dialogOutline().slice(-8) })).toMatchSnapshot()
  })

  it('switches temperature and top-p on and resets everything', async () => {
    await dialog()
    const switches = () => [...document.querySelectorAll('.ant-modal-content button[role="switch"]')]
    clearRecords()
    fireEvent.click(switches()[0])
    fireEvent.click(switches()[1])
    await settle()
    const turnedOn = recorded().actions
    clearRecords()
    const reset = [...document.querySelectorAll('.ant-modal-content button')].find((button) =>
      button.closest('.ant-modal-body')
    )
    fireEvent.click(reset!)
    await settle()
    expect(steady({ turnedOn, reset: recorded().actions, outline: dialogOutline() })).toMatchSnapshot()
  })
})

function llmDefaultsAssistant() {
  return {
    id: 'default',
    name: 'Default Assistant',
    emoji: '😀',
    prompt: '',
    topics: [],
    messages: [],
    type: 'assistant',
    regularPhrases: [],
    settings: { temperature: 0.7, contextCount: 5, enableMaxTokens: false, maxTokens: 0, streamOutput: true }
  }
}
