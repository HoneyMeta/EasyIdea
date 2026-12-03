/**
 * Which details the error modal lists for an AI SDK error, in display order. Each entry checks the
 * error's kind (several kinds share fields, and some errors match more than one kind) and returns
 * the value to show, or undefined to leave the field out.
 */
import type { SerializedAiSdkErrorUnion } from '@renderer/types/error'
import * as is from '@renderer/types/error'
import { safeToString } from '@renderer/utils/error'

/** text: shown as is; code: a JSON viewer; large: a JSON viewer, truncated when it is very large. */
export type FieldKind = 'text' | 'code' | 'large'

export interface ErrorField {
  /** i18n key of the label. */
  label: string
  kind: FieldKind
  /** The value, or undefined when the error has none to show; `none` is the "none" label. */
  read: (error: SerializedAiSdkErrorUnion, none: string) => string | number | undefined
}

/** The value when it is set (truthy), else nothing. */
const when = <V>(value: V): V | undefined => (value ? value : undefined)

const text = (label: string, read: ErrorField['read']): ErrorField => ({ label, kind: 'text', read })

export const AI_SDK_FIELDS: ErrorField[] = [
  text('error.requestUrl', (e) =>
    is.isSerializedAiSdkAPICallError(e) || is.isSerializedAiSdkDownloadError(e) ? when(e.url) : undefined
  ),
  {
    label: 'error.responseBody',
    kind: 'large',
    read: (e) => (is.isSerializedAiSdkAPICallError(e) ? when(e.responseBody ?? undefined) : undefined)
  },
  text('error.statusCode', (e) =>
    is.isSerializedAiSdkAPICallError(e) || is.isSerializedAiSdkDownloadError(e)
      ? when(e.statusCode ?? undefined)
      : undefined
  ),
  {
    label: 'error.responseHeaders',
    kind: 'code',
    read: (e) =>
      is.isSerializedAiSdkAPICallError(e) && e.responseHeaders ? JSON.stringify(e.responseHeaders, null, 2) : undefined
  },
  {
    label: 'error.requestBodyValues',
    kind: 'large',
    read: (e) =>
      is.isSerializedAiSdkAPICallError(e) && e.requestBodyValues ? safeToString(e.requestBodyValues) : undefined
  },
  {
    label: 'error.data',
    kind: 'large',
    read: (e) => (is.isSerializedAiSdkAPICallError(e) && e.data ? safeToString(e.data) : undefined)
  },
  text('error.statusText', (e) => (is.isSerializedAiSdkDownloadError(e) ? when(e.statusText ?? undefined) : undefined)),
  text('error.parameter', (e) => (is.isSerializedAiSdkInvalidArgumentError(e) ? when(e.parameter) : undefined)),
  text('error.value', (e) =>
    (is.isSerializedAiSdkInvalidArgumentError(e) || is.isSerializedAiSdkTypeValidationError(e)) && e.value
      ? safeToString(e.value)
      : undefined
  ),
  text('error.content', (e) => (is.isSerializedAiSdkInvalidDataContentError(e) ? safeToString(e.content) : undefined)),
  text('error.role', (e) => (is.isSerializedAiSdkInvalidMessageRoleError(e) ? e.role : undefined)),
  text('error.prompt', (e) => (is.isSerializedAiSdkInvalidPromptError(e) ? safeToString(e.prompt) : undefined)),
  text('error.toolName', (e) => (is.isSerializedAiSdkInvalidToolInputError(e) ? when(e.toolName) : undefined)),
  text('error.toolInput', (e) => (is.isSerializedAiSdkInvalidToolInputError(e) ? when(e.toolInput) : undefined)),
  text('error.text', (e) =>
    is.isSerializedAiSdkJSONParseError(e) || is.isSerializedAiSdkNoObjectGeneratedError(e)
      ? when(e.text ?? undefined)
      : undefined
  ),
  text('error.originalMessage', (e) =>
    is.isSerializedAiSdkMessageConversionError(e) ? safeToString(e.originalMessage) : undefined
  ),
  text('error.responses', (e) =>
    is.isSerializedAiSdkNoSpeechGeneratedError(e) && e.responses ? e.responses.join(', ') : undefined
  ),
  text('error.response', (e) =>
    is.isSerializedAiSdkNoObjectGeneratedError(e) && e.response ? safeToString(e.response) : undefined
  ),
  text('error.usage', (e) =>
    is.isSerializedAiSdkNoObjectGeneratedError(e) && e.usage ? safeToString(e.usage) : undefined
  ),
  text('error.finishReason', (e) =>
    is.isSerializedAiSdkNoObjectGeneratedError(e) ? when(e.finishReason ?? undefined) : undefined
  ),
  text('error.modelId', (e) =>
    is.isSerializedAiSdkNoSuchModelError(e) ||
    is.isSerializedAiSdkNoSuchProviderError(e) ||
    is.isSerializedAiSdkTooManyEmbeddingValuesForCallError(e)
      ? when(e.modelId)
      : undefined
  ),
  text('error.modelType', (e) =>
    is.isSerializedAiSdkNoSuchModelError(e) || is.isSerializedAiSdkNoSuchProviderError(e)
      ? when(e.modelType)
      : undefined
  ),
  text('error.providerId', (e) => (is.isSerializedAiSdkNoSuchProviderError(e) ? e.providerId : undefined)),
  text('error.availableProviders', (e) =>
    is.isSerializedAiSdkNoSuchProviderError(e) ? e.availableProviders.join(', ') : undefined
  ),
  text('error.toolName', (e) => (is.isSerializedAiSdkNoSuchToolError(e) ? e.toolName : undefined)),
  text('error.availableTools', (e, none) =>
    is.isSerializedAiSdkNoSuchToolError(e) && e.availableTools ? e.availableTools.join(', ') || none : undefined
  ),
  text('error.reason', (e) => (is.isSerializedAiSdkRetryError(e) ? when(e.reason) : undefined)),
  text('error.lastError', (e) =>
    is.isSerializedAiSdkRetryError(e) && e.lastError ? safeToString(e.lastError) : undefined
  ),
  text('error.errors', (e) =>
    is.isSerializedAiSdkRetryError(e) && e.errors?.length
      ? e.errors.map((each) => safeToString(each)).join('\n\n')
      : undefined
  ),
  text('error.provider', (e) =>
    is.isSerializedAiSdkTooManyEmbeddingValuesForCallError(e) ? when(e.provider) : undefined
  ),
  text('error.maxEmbeddingsPerCall', (e) =>
    is.isSerializedAiSdkTooManyEmbeddingValuesForCallError(e) ? when(e.maxEmbeddingsPerCall) : undefined
  ),
  text('error.values', (e) =>
    is.isSerializedAiSdkTooManyEmbeddingValuesForCallError(e) && e.values ? safeToString(e.values) : undefined
  ),
  text('error.originalError', (e) =>
    is.isSerializedAiSdkToolCallRepairError(e) ? safeToString(e.originalError) : undefined
  ),
  text('error.functionality', (e) =>
    is.isSerializedAiSdkUnsupportedFunctionalityError(e) ? e.functionality : undefined
  )
]

/** Data URLs and very long values are cut down before they are shown. */
export const LARGE_VALUE_LIMIT = 100_000
