/**
 * Provider API host and key handling.
 *
 * Host convention: a host ending in `#` is used exactly as typed (no `/v1`
 * is appended), and `<base>/<endpoint>#` names a full endpoint URL.
 */
import store from '@renderer/store'
import type { VertexProvider } from '@renderer/types'
import { trim } from 'lodash'

/** Normalises a pasted key list: full-width commas and line breaks become commas. */
export const formatApiKeys = (value: string): string => value.replaceAll('，', ',').replaceAll('\n', ',')

/** `/v1`, `/v2beta`, `/v3alpha` ... as a whole path segment. */
const VERSION_SEGMENT = /\/v\d+(?:alpha|beta)?(?=\/|$)/i

/** Does the path of `host` (a URL, or a bare path) contain a version segment? */
export const hasAPIVersion = (hostOrPath?: string): boolean => {
  if (!hostOrPath) return false
  let path = hostOrPath
  try {
    path = new URL(hostOrPath).pathname
  } catch {
    // not a full URL: check the string as a path
  }
  return VERSION_SEGMENT.test(path)
}

export const withoutTrailingSlash = <T extends string>(url: T): T => url.replace(/\/$/, '') as T

export const isWithTrailingSharp = <T extends string>(url: T): boolean => url.endsWith('#')

export const withoutTrailingSharp = <T extends string>(url: T): T => url.replace(/#$/, '') as T

/**
 * Trims the host and drops one trailing slash, then appends `/<apiVersion>`
 * unless the host ends with `#` (taken literally, `#` removed), versions are
 * not supported, or the path already has a version segment.
 */
export const formatApiHost = (rawHost?: string, supportApiVersion = true, apiVersion = 'v1'): string => {
  const base = withoutTrailingSlash(trim(rawHost))
  if (!base) return ''
  const keepAsIs = isWithTrailingSharp(base) || !supportApiVersion || hasAPIVersion(base)
  return keepAsIs ? withoutTrailingSharp(base) : `${base}/${apiVersion}`
}

/** Strips each of the given trailing segments once, in order. */
const stripTail = (host: string, segments: string[]) =>
  segments.reduce(
    (current, segment) => (current.endsWith(`/${segment}`) ? current.slice(0, -segment.length - 1) : current),
    host
  )

/** Ollama's native API lives under `/api`; a pasted `/v1`, `/api` or `/chat` suffix is replaced by it. */
export const formatOllamaApiHost = (host: string): string =>
  formatApiHost(`${stripTail(withoutTrailingSlash(host), ['v1', 'api', 'chat'])}/api`, false)

/** Azure OpenAI hosts end in `/openai`; the AI SDK adds the version itself. */
export const formatAzureOpenAIApiHost = (host: string): string =>
  formatApiHost(`${stripTail(withoutTrailingSlash(host), ['v1', 'openai'])}/openai`, false)

/**
 * Vertex AI: an empty host or Google's own domain becomes the regional (or
 * global) endpoint with the configured project and location; any other host
 * is used like a normal API host.
 */
export const formatVertexApiHost = ({ apiHost }: VertexProvider): string => {
  const custom = withoutTrailingSlash(trim(apiHost))
  if (custom && !custom.endsWith('aiplatform.googleapis.com')) return formatApiHost(custom)
  const { projectId, location } = store.getState().llm.settings.vertexai
  const origin =
    location == 'global' ? 'https://aiplatform.googleapis.com' : `https://${location}-aiplatform.googleapis.com`
  return `${formatApiHost(origin)}/projects/${projectId}/locations/${location}`
}

/** Image endpoints the chat can call directly. */
export const SUPPORTED_IMAGE_ENDPOINT_LIST = ['images/generations', 'images/edits', 'predict'] as const

/** Endpoints recognised in a `<base>/<endpoint>#` host, checked in this order. */
const CHAT_ENDPOINTS = [
  'chat/completions',
  'responses',
  'messages',
  'generateContent',
  'streamGenerateContent'
] as const
const KNOWN_ENDPOINTS = [...CHAT_ENDPOINTS, ...SUPPORTED_IMAGE_ENDPOINT_LIST]

/**
 * Splits a `<base>/<endpoint>#` host into base URL and endpoint. Hosts
 * without `#`, or with an unknown endpoint, come back as the base URL with
 * an empty endpoint. A `:` before the endpoint (Gemini's `model:predict`)
 * is dropped from the base.
 */
export const routeToEndpoint = (configured: string): { baseURL: string; endpoint: string } => {
  const host = trim(configured)
  if (!isWithTrailingSharp(host)) return { baseURL: host, endpoint: '' }
  const literal = withoutTrailingSharp(host)
  const endpoint = KNOWN_ENDPOINTS.find((candidate) => literal.endsWith(candidate))
  if (!endpoint) return { baseURL: withoutTrailingSlash(literal), endpoint: '' }
  const base = withoutTrailingSlash(literal.slice(0, literal.length - endpoint.length)).replace(/:$/, '')
  return { baseURL: base, endpoint }
}

/** Empty hosts are allowed; anything else must be an http(s) URL. */
export const validateApiHost = (candidate: string): boolean => {
  const host = trim(candidate)
  if (!host) return true
  try {
    return ['http:', 'https:'].includes(new URL(host).protocol)
  } catch {
    return false
  }
}

/**
 * Hides the middle of a key: 8 characters kept on each side for keys over
 * 24 characters, 4 over 16, 2 over 8; shorter keys are shown as they are.
 */
export const maskApiKey = (secret: string): string => {
  if (!secret) return ''
  const keep = secret.length > 24 ? 8 : secret.length > 16 ? 4 : secret.length > 8 ? 2 : 0
  return keep ? `${secret.slice(0, keep)}****${secret.slice(-keep)}` : secret
}

/** Splits a comma-separated key list; `\,` is a literal comma inside a key. Blank entries are dropped. */
export const splitApiKeyString = (keyStr: string): string[] =>
  keyStr
    .split(/(?<!\\),/)
    .map((key) => key.trim().replace(/\\,/g, ','))
    .filter(Boolean)
