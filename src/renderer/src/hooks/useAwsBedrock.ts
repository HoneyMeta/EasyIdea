import store from '@renderer/store'
import * as llm from '@renderer/store/llm'

import { stateWithSetters } from './stateWithSetters'

/** AWS Bedrock credentials are kept once for the app (llm.settings.awsBedrock): IAM keys or an API key. */
const bedrock = () => store.getState().llm.settings.awsBedrock

/** The Bedrock settings with setters, for the provider settings page. */
export const useAwsBedrockSettings = stateWithSetters((state) => state.llm.settings.awsBedrock, {
  setAuthType: llm.setAwsBedrockAuthType,
  setAccessKeyId: llm.setAwsBedrockAccessKeyId,
  setSecretAccessKey: llm.setAwsBedrockSecretAccessKey,
  setApiKey: llm.setAwsBedrockApiKey,
  setRegion: llm.setAwsBedrockRegion
})

// Read by the AI clients outside React.
export const getAwsBedrockAuthType = () => bedrock().authType
export const getAwsBedrockAccessKeyId = () => bedrock().accessKeyId
export const getAwsBedrockSecretAccessKey = () => bedrock().secretAccessKey
export const getAwsBedrockApiKey = () => bedrock().apiKey
export const getAwsBedrockRegion = () => bedrock().region
