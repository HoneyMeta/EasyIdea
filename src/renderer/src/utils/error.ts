/**
 * Turning errors into text for the UI and into JSON for error blocks.
 */
import { loggerService } from '@logger'
import type { McpError } from '@modelcontextprotocol/sdk/types.js'
import type { AgentServerError } from '@renderer/types'
import { AgentServerErrorSchema } from '@renderer/types'
import type * as E from '@renderer/types/error'
import { isSerializedAiSdkAPICallError } from '@renderer/types/error'
import type { NoSuchToolError } from 'ai'
import { AISDKError, InvalidToolInputError } from 'ai'
import type { AxiosError } from 'axios'
import { isAxiosError } from 'axios'
import { t } from 'i18next'
import type * as z from 'zod'
import { ZodError } from 'zod'

import { parseJSON } from './json'
import { safeSerialize } from './serialize'

const log = loggerService.withContext('Utils:error')

/**
 * Copies every own property (enumerable or not, e.g. `message`/`stack` of an
 * Error) into a plain object, recursing into nested objects. Functions are
 * skipped, objects already visited are returned as they are and a property
 * whose getter throws becomes `'<Unable to access property>'`.
 */
export const getErrorDetails = (input: any, visited = new WeakSet()): any => {
  if (input === null || typeof input !== 'object' || visited.has(input)) return input
  visited.add(input)
  const copy: Record<string, unknown> = {}
  for (const key of new Set([...Object.getOwnPropertyNames(input), ...Object.keys(input)])) {
    try {
      const value = input[key]
      if (typeof value !== 'function') copy[key] = getErrorDetails(value, visited)
    } catch {
      copy[key] = '<Unable to access property>'
    }
  }
  return copy
}

const errorPrefix = () => t('common.error')

const formatAxiosError = ({ response }: AxiosError) =>
  response
    ? `${errorPrefix()}: ${response.status} ${response.statusText}`
    : `${errorPrefix()}: ${t('error.no_response')}`

export const formatAgentServerError = ({ error }: AgentServerError) =>
  `${errorPrefix()}: ${error.code} ${error.message}`

/** One `path: message` line per Zod issue, optionally under a `title: ` heading. */
export const formatZodError = (failure: z.ZodError, heading?: string) => {
  const lines = failure.issues.map(({ path, message }) => `${path.join('.')}: ${message}`).join('\n')
  return heading ? `${heading}: \n${lines}` : lines
}

export const formatMcpError = (error: McpError) => error.message

/**
 * A one-line, user-facing message for any thrown value: Zod issues, HTTP
 * status for axios errors, code + message for agent-server errors, otherwise
 * the error's `message` or (without one) its properties as indented JSON,
 * minus headers, stack and request id.
 */
export const formatErrorMessage = (thrown: unknown): string => {
  if (thrown instanceof ZodError) return formatZodError(thrown)
  if (isAxiosError(thrown)) return formatAxiosError(thrown)
  const agentError = AgentServerErrorSchema.safeParse(thrown)
  if (agentError.success) return formatAgentServerError(agentError.data)

  const details = getErrorDetails(thrown)
  if (!details) {
    log.warn('Get detailed error failed.')
    return ''
  }
  if (typeof details === 'object') {
    for (const noisy of ['headers', 'stack', 'request_id']) delete details[noisy]
  }
  if (details.message) return details.message
  const indented = JSON.stringify(details, null, 2).replace(/^/gm, '  ')
  return `Error Details:\n${indented}`
}

/** `error.message` for Error instances, a localised "unknown error" otherwise. */
export const getErrorMessage = (error: unknown): string => (error instanceof Error ? error.message : t('error.unknown'))

/** Recognises the different ways a cancelled request surfaces (OpenAI SDK, DOM fetch, AbortSignal). */
export const isAbortError = (candidate: any): boolean => {
  const message = String(candidate?.message || '')
  if (message === 'Request was aborted.') return true
  if (candidate instanceof DOMException && candidate.name === 'AbortError') return true
  return typeof candidate === 'object' && !!candidate && message.includes('signal is aborted without reason')
}

/** JSON-ish text for any value; never throws. null/undefined become `'null'`, cycles `"[Circular]"`. */
export const safeToString = (input: unknown): string => {
  if (input === null || input === undefined) return 'null'
  if (typeof input === 'string') return input
  if (typeof input !== 'object') return String(input)
  const visited = new WeakSet<object>()
  try {
    return JSON.stringify(input, (_key, current: unknown) => {
      if (typeof current !== 'object' || current === null) return current
      if (visited.has(current)) return '[Circular]'
      visited.add(current)
      return current
    })
  } catch (error) {
    return '[Unserializable: ' + error + ']'
  }
}

export const formatError = ({ name, message, stack }: E.SerializedError): string =>
  [`${t('error.name')}: ${name}`, `${t('error.message')}: ${message}`, `${t('error.stack')}: ${stack}`].join('\n')

/** {@link formatError} plus cause and, for API call errors, the request/response details that are present. */
export const formatAiSdkError = (record: E.SerializedAiSdkError): string => {
  const lines = [formatError(record)]
  const add = (label: string, value: unknown) => lines.push(`${t(label)}: ${value}`)
  if (record.cause) add('error.cause', record.cause)
  if (isSerializedAiSdkAPICallError(record)) {
    if (record.statusCode) add('error.statusCode', record.statusCode)
    add('error.requestUrl', record.url)
    add('error.requestBodyValues', safeToString(record.requestBodyValues))
    if (record.responseHeaders) add('error.responseHeaders', JSON.stringify(record.responseHeaders, null, 2))
    if (record.responseBody) add('error.responseBody', record.responseBody)
    if (record.data) add('error.data', safeToString(record.data))
  }
  return lines.join('\n').trim()
}

// ---------------------------------------------------------------------------
// serialisation of AI SDK errors
// ---------------------------------------------------------------------------

type ErrorBase = { name?: string | null; message?: string | null; stack?: string | null; cause?: unknown }

const describeBase = ({ name = null, message = null, stack = null, cause }: ErrorBase) => ({
  name,
  message,
  stack,
  cause: cause ? String(cause) : null
})

/** The error wrapped by a tool-call repair failure. */
function serializeRepairCause(original: InvalidToolInputError | NoSuchToolError) {
  if (InvalidToolInputError.isInstance(original)) {
    return {
      ...describeBase(original),
      toolName: original.toolName,
      toolInput: original.toolInput
    } satisfies E.SerializedAiSdkInvalidToolInputError
  }
  return {
    ...describeBase(original),
    toolName: original.toolName ?? null,
    availableTools: original.availableTools ?? null
  } satisfies E.SerializedAiSdkNoSuchToolError
}

type FieldRule = 'copy' | 'orNull' | 'json'

/**
 * How each class-specific field is stored, in output order: as is, with
 * undefined turned into null, or through {@link safeSerialize}.
 * `responseBody`, `errors` and `originalError` have their own handling.
 */
const FIELD_RULES: Array<[string, FieldRule]> = [
  ['url', 'copy'],
  ['requestBodyValues', 'json'],
  ['statusCode', 'orNull'],
  ['responseBody', 'copy'],
  ['isRetryable', 'copy'],
  ['data', 'json'],
  ['responseHeaders', 'orNull'],
  ['statusText', 'orNull'],
  ['parameter', 'copy'],
  ['value', 'json'],
  ['content', 'json'],
  ['role', 'copy'],
  ['prompt', 'json'],
  ['toolName', 'copy'],
  ['toolInput', 'copy'],
  ['text', 'orNull'],
  ['originalMessage', 'json'],
  ['response', 'orNull'],
  ['usage', 'json'],
  ['finishReason', 'orNull'],
  ['modelId', 'copy'],
  ['modelType', 'copy'],
  ['providerId', 'copy'],
  ['availableProviders', 'copy'],
  ['availableTools', 'orNull'],
  ['reason', 'copy'],
  ['lastError', 'json'],
  ['errors', 'copy'],
  ['originalError', 'copy'],
  ['functionality', 'copy'],
  ['provider', 'copy']
]

/**
 * Stores the response body pretty-printed when it is JSON, and appends the
 * body's own `message`/`msg` to the error message.
 */
function absorbResponseBody(target: E.SerializedError, rawBody: string): void {
  const body = parseJSON(rawBody)
  if (!body) {
    target.responseBody = rawBody
    return
  }
  const inner = body.message || body.msg
  if (inner) target.message = target.message === null ? inner : `${target.message} ${inner}`
  target.responseBody = JSON.stringify(body, null, 2)
}

/** Flattens an AI SDK error into the stored {@link E.SerializedError} shape, keeping only fields the class has. */
export const serializeError = (error: E.AiSdkErrorUnion): E.SerializedError => {
  const source = error as unknown as Record<string, any>
  const { name = null, message = null, stack = null } = source
  const out: E.SerializedError = { name, message, stack, cause: safeSerialize(source.cause) }
  for (const [field, rule] of FIELD_RULES) {
    if (!(field in source)) continue
    const value = source[field]
    if (field === 'responseBody') {
      if (value) absorbResponseBody(out, value)
    } else if (field === 'errors') {
      out.errors = value.map((entry: unknown) => safeSerialize(entry))
    } else if (field === 'originalError') {
      out.originalError = serializeRepairCause(value)
    } else {
      out[field] = rule === 'json' ? safeSerialize(value) : rule === 'orNull' ? (value ?? null) : value
    }
  }
  return out
}

/** For health checks, which may fail with anything: AI SDK errors in full, everything else as a message. */
export function serializeHealthCheckError(error: unknown): E.SerializedError {
  if (AISDKError.isInstance(error)) return serializeError(error)
  return { name: null, message: safeToString(error), stack: null }
}
