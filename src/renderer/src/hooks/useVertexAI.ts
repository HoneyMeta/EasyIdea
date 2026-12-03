import store from '@renderer/store'
import * as llm from '@renderer/store/llm'
import type { Provider, VertexProvider } from '@renderer/types'

import { stateWithSetters } from './stateWithSetters'

/** Vertex AI is configured once for the app (llm.settings.vertexai), not per provider. */
const vertexSettings = () => store.getState().llm.settings.vertexai

/** The Vertex AI settings with setters, for the provider settings page. */
export const useVertexAISettings = stateWithSetters((state) => state.llm.settings.vertexai, {
  setProjectId: llm.setVertexAIProjectId,
  setLocation: llm.setVertexAILocation,
  setServiceAccountPrivateKey: llm.setVertexAIServiceAccountPrivateKey,
  setServiceAccountClientEmail: llm.setVertexAIServiceAccountClientEmail
})

/** `base` completed with the app's Vertex AI project, region and service account. */
export function createVertexProvider(base: Provider): VertexProvider {
  const { serviceAccount, projectId, location } = vertexSettings()
  return {
    ...base,
    type: 'vertexai',
    googleCredentials: { clientEmail: serviceAccount.clientEmail, privateKey: serviceAccount.privateKey },
    project: projectId,
    location
  }
}

/** True once the service account, project and region are all filled in. */
export function isVertexAIConfigured() {
  const { serviceAccount, projectId, location } = vertexSettings()
  return [serviceAccount.clientEmail, serviceAccount.privateKey, projectId, location].every(Boolean)
}
