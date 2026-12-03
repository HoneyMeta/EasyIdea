/**
 * Errors flattened to JSON so they can live in an error message block and be
 * shown later in the error detail dialog.
 *
 * `SerializedError` is the stored shape. For each AI SDK error class the
 * registry below lists the extra fields serializeError() keeps; the record types
 * and `isSerialized*` guards the app uses are derived from it.
 * Guards can only look at which fields a stored record has.
 */
import type * as Ai from 'ai'

import type { ProviderSpecificError } from './provider-specific-error'
import type { Serializable } from './serialize'

export interface SerializedError {
  name: string | null
  message: string | null
  stack: string | null
  [key: string]: Serializable
}

/** Every serialised AI SDK error carries `cause` (possibly null). */
export type SerializedAiSdkError = SerializedError & { readonly cause: string | null }

/** Class-specific fields per AI SDK error kind. */
interface AiSdkFields {
  APICall: {
    url: string
    requestBodyValues: Serializable
    statusCode: number | null
    responseHeaders: Record<string, string> | null
    responseBody: string | null
    isRetryable: boolean
    data: Serializable | null
  }
  Download: { url: string; statusCode: number | null; statusText: string | null }
  InvalidArgument: { parameter: string; value: Serializable }
  InvalidDataContent: { content: Serializable }
  InvalidMessageRole: { role: string }
  InvalidPrompt: { prompt: Serializable }
  InvalidToolInput: { toolName: string; toolInput: string }
  JSONParse: { text: string }
  MessageConversion: { originalMessage: Serializable }
  /** Not exported by the AI SDK itself (vercel/ai#8466). */
  NoSpeechGenerated: { responses: string[] }
  NoObjectGenerated: {
    text: string | null
    response: Serializable
    usage: Serializable
    finishReason: Ai.FinishReason | null
  }
  NoSuchModel: { modelId: string; modelType: Ai.NoSuchModelError['modelType'] }
  NoSuchProvider: AiSdkFields['NoSuchModel'] & { providerId: string; availableProviders: string[] }
  NoSuchTool: { toolName: string; availableTools: string[] | null }
  ProviderSpecific: { provider: string }
  Retry: { reason: string; lastError: Serializable; errors: Serializable[] }
  /** Not exported by the AI SDK itself (vercel/ai#8464). */
  TooManyEmbeddingValuesForCall: {
    provider: string
    modelId: string
    maxEmbeddingsPerCall: number
    values: Serializable[]
  }
  ToolCallRepair: { originalError: AiSdkRecord<'NoSuchTool'> | AiSdkRecord<'InvalidToolInput'> }
  TypeValidation: { value: Serializable }
  UnsupportedFunctionality: { functionality: string }
}

type Kind = keyof AiSdkFields
type AiSdkRecord<K extends Kind> = SerializedAiSdkError & Readonly<AiSdkFields[K]>

export type SerializedAiSdkInvalidToolInputError = AiSdkRecord<'InvalidToolInput'>
export type SerializedAiSdkNoSuchToolError = AiSdkRecord<'NoSuchTool'>

/** Kinds that are not part of the union type below. */
type OutsideUnion = 'TooManyEmbeddingValuesForCall'
export type SerializedAiSdkErrorUnion = { [K in Exclude<Kind, OutsideUnion>]: AiSdkRecord<K> }[Exclude<
  Kind,
  OutsideUnion
>]

/** Every AI SDK error class serializeError() accepts. */
export type AiSdkErrorUnion =
  | Ai.AISDKError
  | Ai.APICallError
  | Ai.DownloadError
  | Ai.InvalidArgumentError
  | Ai.InvalidDataContentError
  | Ai.InvalidMessageRoleError
  | Ai.InvalidPromptError
  | Ai.InvalidToolInputError
  | Ai.JSONParseError
  | Ai.MessageConversionError
  | Ai.NoObjectGeneratedError
  | Ai.NoSuchModelError
  | Ai.NoSuchProviderError
  | Ai.NoSuchToolError
  | ProviderSpecificError
  | Ai.RetryError
  | Ai.ToolCallRepairError
  | Ai.TypeValidationError
  | Ai.UnsupportedFunctionalityError

// ---------------------------------------------------------------------------
// guards
// ---------------------------------------------------------------------------

const hasFields = (record: object, fields: readonly string[]) => fields.every((field) => field in record)

export const isSerializedError = (error: Record<string, unknown>): error is SerializedError =>
  hasFields(error, ['name', 'message', 'stack'])

export const isSerializedAiSdkError = (error: SerializedError): error is SerializedAiSdkError => 'cause' in error

/** Fields whose presence identifies each kind. */
const IDENTIFYING_FIELDS: { [K in Kind]: ReadonlyArray<keyof AiSdkFields[K] & string> } = {
  APICall: ['url', 'requestBodyValues', 'statusCode', 'responseHeaders', 'responseBody', 'isRetryable', 'data'],
  Download: ['url', 'statusCode', 'statusText'],
  InvalidArgument: [],
  InvalidDataContent: ['content'],
  InvalidMessageRole: ['role'],
  InvalidPrompt: ['prompt'],
  InvalidToolInput: ['toolName', 'toolInput'],
  JSONParse: ['text'],
  MessageConversion: ['originalMessage'],
  NoSpeechGenerated: ['responses'],
  NoObjectGenerated: ['text', 'response', 'usage', 'finishReason'],
  NoSuchModel: ['modelId', 'modelType'],
  NoSuchProvider: ['modelId', 'modelType', 'providerId', 'availableProviders'],
  NoSuchTool: ['toolName', 'availableTools'],
  ProviderSpecific: ['provider'],
  Retry: ['reason', 'lastError', 'errors'],
  TooManyEmbeddingValuesForCall: ['provider', 'modelId', 'maxEmbeddingsPerCall', 'values'],
  ToolCallRepair: ['originalError'],
  TypeValidation: ['value'],
  UnsupportedFunctionality: ['functionality']
}

/** Extra conditions beyond field presence: invalid-argument and type-validation records both carry `value`. */
const EXTRA_CHECKS: { [K in Kind]?: (error: SerializedError) => boolean } = {
  InvalidArgument: (error) => 'message' in error && error.name === 'AI_InvalidArgumentError',
  TypeValidation: (error) => !('parameter' in error)
}

type Guard<K extends Kind> = (error: SerializedError) => error is AiSdkRecord<K>

const guardFor =
  <K extends Kind>(kind: K): Guard<K> =>
  (error): error is AiSdkRecord<K> =>
    isSerializedAiSdkError(error) && hasFields(error, IDENTIFYING_FIELDS[kind]) && (EXTRA_CHECKS[kind]?.(error) ?? true)

export const isSerializedAiSdkAPICallError = guardFor('APICall')
export const isSerializedAiSdkDownloadError = guardFor('Download')
export const isSerializedAiSdkInvalidArgumentError = guardFor('InvalidArgument')
export const isSerializedAiSdkInvalidDataContentError = guardFor('InvalidDataContent')
export const isSerializedAiSdkInvalidMessageRoleError = guardFor('InvalidMessageRole')
export const isSerializedAiSdkInvalidPromptError = guardFor('InvalidPrompt')
export const isSerializedAiSdkInvalidToolInputError = guardFor('InvalidToolInput')
export const isSerializedAiSdkJSONParseError = guardFor('JSONParse')
export const isSerializedAiSdkMessageConversionError = guardFor('MessageConversion')
export const isSerializedAiSdkNoSpeechGeneratedError = guardFor('NoSpeechGenerated')
export const isSerializedAiSdkNoObjectGeneratedError = guardFor('NoObjectGenerated')
export const isSerializedAiSdkNoSuchModelError = guardFor('NoSuchModel')
export const isSerializedAiSdkNoSuchProviderError = guardFor('NoSuchProvider')
export const isSerializedAiSdkNoSuchToolError = guardFor('NoSuchTool')
export const isSerializedAiSdkRetryError = guardFor('Retry')
export const isSerializedAiSdkTooManyEmbeddingValuesForCallError = guardFor('TooManyEmbeddingValuesForCall')
export const isSerializedAiSdkToolCallRepairError = guardFor('ToolCallRepair')
export const isSerializedAiSdkTypeValidationError = guardFor('TypeValidation')
export const isSerializedAiSdkUnsupportedFunctionalityError = guardFor('UnsupportedFunctionality')

/** Kinds checked by the union guard; no-speech and too-many-embeddings records are left out of it. */
const UNION_KINDS = (Object.keys(IDENTIFYING_FIELDS) as Kind[]).filter(
  (kind) => kind !== 'NoSpeechGenerated' && kind !== 'TooManyEmbeddingValuesForCall'
)

export const isSerializedAiSdkErrorUnion = (error: SerializedError): error is SerializedAiSdkErrorUnion =>
  UNION_KINDS.some((kind) => guardFor(kind)(error))
