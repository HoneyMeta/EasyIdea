/**
 * Providers, their models, the default models per purpose and per-vendor connection options.
 * Persisted under `llm`.
 */
import type { PayloadAction } from '@reduxjs/toolkit'
import { createSlice } from '@reduxjs/toolkit'
import { isLocalAi } from '@renderer/config/env'
import { EMPTY_MODEL } from '@renderer/config/models'
import { SYSTEM_PROVIDERS } from '@renderer/config/providers'
import type { AwsBedrockAuthType, Model, Provider } from '@renderer/types'
import { uniqBy } from 'lodash'

/** OpenCode reasoning effort: `default` follows the model; the rest map to OpenCode model variants. */
type OpenCodeReasoningEffort = 'default' | 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/** Seconds a local server keeps a model loaded. */
type KeepAlive = { keepAliveTime: number }

type LlmSettings = Record<'ollama' | 'lmstudio' | 'gpustack', KeepAlive> & {
  vertexai: {
    serviceAccount: Record<'privateKey' | 'clientEmail', string>
    projectId: string
    location: string
  }
  awsBedrock: { authType: AwsBedrockAuthType } & Record<'accessKeyId' | 'secretAccessKey' | 'apiKey' | 'region', string>
  openCodeReasoningEffort?: OpenCodeReasoningEffort
}

/** The models picked for each purpose. `topicNamingModel` is deprecated. */
type ModelChoices = Record<'defaultModel' | 'topicNamingModel' | 'quickModel' | 'translateModel' | 'imageModel', Model>

export interface LlmState extends ModelChoices {
  providers: Array<Provider>
  /** Assistant of the removed quick-assistant window; still stored. */
  quickAssistantId: string
  settings: LlmSettings
}

const keepAlive = (seconds: number): KeepAlive => ({ keepAliveTime: seconds })

const noModelChosen: ModelChoices = {
  defaultModel: EMPTY_MODEL,
  topicNamingModel: EMPTY_MODEL,
  quickModel: EMPTY_MODEL,
  translateModel: EMPTY_MODEL,
  imageModel: EMPTY_MODEL
}

export const initialState: LlmState = {
  ...noModelChosen,
  ...{ quickAssistantId: '', providers: SYSTEM_PROVIDERS },
  settings: {
    ollama: keepAlive(0),
    lmstudio: keepAlive(0),
    gpustack: keepAlive(0),
    vertexai: { serviceAccount: { privateKey: '', clientEmail: '' }, projectId: '', location: '' },
    awsBedrock: { authType: 'iam', accessKeyId: '', secretAccessKey: '', apiKey: '', region: '' },
    openCodeReasoningEffort: 'default'
  }
}

/**
 * The state of a build with one bundled local model (`VITE_RENDERER_INTEGRATED_MODEL`), served by
 * Ollama on port 15537. No current build sets `isLocalAi`.
 */
function bundledModelState(): LlmState {
  const model: Model = JSON.parse(import.meta.env.VITE_RENDERER_INTEGRATED_MODEL)
  const bundledOllama = {
    id: 'ollama',
    name: 'Ollama',
    apiKey: 'ollama',
    apiHost: 'http://localhost:15537/v1/',
    models: [model],
    isSystem: true,
    enabled: true
  }
  const hour = keepAlive(3600)
  return {
    ...{ defaultModel: model, quickModel: model, translateModel: model, imageModel: EMPTY_MODEL },
    providers: [bundledOllama],
    settings: { ollama: hour, lmstudio: { ...hour }, gpustack: { ...hour } }
  } as LlmState
}

type ModelRef = { providerId: string; model: Model }

/** Replaces the provider `providerId` by `change(provider)`. */
function mapProvider(state: LlmState, providerId: string, change: (provider: Provider) => Provider) {
  state.providers = state.providers.map((provider) => (provider.id === providerId ? change(provider) : provider))
}

const pickModel =
  (purpose: Exclude<keyof ModelChoices, 'topicNamingModel'>) =>
  (state: LlmState, { payload }: PayloadAction<{ model: Model }>) => {
    state[purpose] = payload.model
  }

const setKeepAlive =
  (server: 'ollama' | 'lmstudio' | 'gpustack') =>
  (state: LlmState, { payload }: PayloadAction<number>) => {
    state.settings[server].keepAliveTime = payload
  }

type BedrockField = 'accessKeyId' | 'secretAccessKey' | 'apiKey' | 'region'

const setBedrock =
  (field: BedrockField) =>
  (state: LlmState, { payload }: PayloadAction<string>) => {
    state.settings.awsBedrock[field] = payload
  }

const setVertex =
  (field: 'projectId' | 'location') =>
  (state: LlmState, { payload }: PayloadAction<string>) => {
    state.settings.vertexai[field] = payload
  }

const setVertexAccount =
  (field: 'privateKey' | 'clientEmail') =>
  (state: LlmState, { payload }: PayloadAction<string>) => {
    state.settings.vertexai.serviceAccount[field] = payload
  }

const llmSlice = createSlice({
  name: 'llm',
  initialState: isLocalAi ? bundledModelState() : initialState,
  reducers: {
    // providers
    /** Merges the given fields into the provider with that id. */
    updateProvider: (state, { payload }: PayloadAction<Partial<Provider> & { id: string }>) => {
      const provider = state.providers.find(({ id }) => id === payload.id)
      if (provider) Object.assign(provider, payload)
    },
    updateProviders: (state, { payload }: PayloadAction<Provider[]>) => {
      state.providers = payload
    },
    addProvider: (state, { payload }: PayloadAction<Provider>) => {
      state.providers.unshift(payload)
    },
    removeProvider: (state, { payload }: PayloadAction<Provider>) => {
      const at = state.providers.findIndex(({ id }) => id === payload.id)
      if (at !== -1) state.providers.splice(at, 1)
    },

    // models of a provider
    /** Adds the model (once per id) and enables its provider. */
    addModel: (state, { payload }: PayloadAction<ModelRef>) => {
      mapProvider(state, payload.providerId, (provider) => ({
        ...provider,
        models: uniqBy([...provider.models, payload.model], 'id'),
        enabled: true
      }))
    },
    removeModel: (state, { payload }: PayloadAction<ModelRef>) => {
      mapProvider(state, payload.providerId, (provider) => ({
        ...provider,
        models: provider.models.filter(({ id }) => id !== payload.model.id)
      }))
    },
    /** Replaces a model the provider already has. */
    updateModel: (state, { payload }: PayloadAction<ModelRef>) => {
      const models = state.providers.find(({ id }) => id === payload.providerId)?.models
      const at = models?.findIndex(({ id }) => id === payload.model.id) ?? -1
      if (models && at !== -1) models[at] = payload.model
    },

    // default models
    setDefaultModel: pickModel('defaultModel'),
    setQuickModel: pickModel('quickModel'),
    setTranslateModel: pickModel('translateModel'),
    setImageModel: pickModel('imageModel'),

    // vendor options
    setOllamaKeepAliveTime: setKeepAlive('ollama'),
    setLMStudioKeepAliveTime: setKeepAlive('lmstudio'),
    setGPUStackKeepAliveTime: setKeepAlive('gpustack'),
    setVertexAIProjectId: setVertex('projectId'),
    setVertexAILocation: setVertex('location'),
    setVertexAIServiceAccountPrivateKey: setVertexAccount('privateKey'),
    setVertexAIServiceAccountClientEmail: setVertexAccount('clientEmail'),
    setAwsBedrockAuthType: (state, { payload }: PayloadAction<AwsBedrockAuthType>) => {
      state.settings.awsBedrock.authType = payload
    },
    setAwsBedrockAccessKeyId: setBedrock('accessKeyId'),
    setAwsBedrockSecretAccessKey: setBedrock('secretAccessKey'),
    setAwsBedrockApiKey: setBedrock('apiKey'),
    setAwsBedrockRegion: setBedrock('region'),
    setOpenCodeReasoningEffort: (state, { payload }: PayloadAction<OpenCodeReasoningEffort>) => {
      state.settings.openCodeReasoningEffort = payload
    }
  }
})

const { actions } = llmSlice
export const { updateProvider, updateProviders, addProvider, removeProvider } = actions
export const { addModel, removeModel, updateModel } = actions
export const { setDefaultModel, setQuickModel, setTranslateModel, setImageModel } = actions
export const { setOllamaKeepAliveTime, setLMStudioKeepAliveTime, setGPUStackKeepAliveTime } = actions
export const { setVertexAIProjectId, setVertexAILocation } = actions
export const { setVertexAIServiceAccountPrivateKey, setVertexAIServiceAccountClientEmail } = actions
export const { setAwsBedrockAuthType, setAwsBedrockAccessKeyId, setAwsBedrockSecretAccessKey } = actions
export const { setAwsBedrockApiKey, setAwsBedrockRegion, setOpenCodeReasoningEffort } = actions

export default llmSlice.reducer
