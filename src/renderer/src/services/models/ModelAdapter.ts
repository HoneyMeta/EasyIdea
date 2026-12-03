/**
 * Turns the model lists that providers return into EasyIdea models: id, display name, group,
 * provider, and the optional description, owner, context size and endpoint types. Entries
 * without an id or name, or that fail validation, are dropped (with a warning), as are repeats of
 * an id already taken.
 */
import type { GatewayLanguageModelEntry } from '@ai-sdk/gateway'
import { loggerService } from '@logger'
import { type EndpointType, EndPointTypeSchema, type Model, type Provider } from '@renderer/types'
import type { SdkModel } from '@renderer/types/sdk'
import { getDefaultGroupName } from '@renderer/utils/naming'
import { readPositiveInt } from '@shared/config/modelLimits'
import * as z from 'zod'

const log = loggerService.withContext('ModelAdapter')

type Loose = Record<string, unknown>

const filled = z.string().trim().min(1)
const optionalText = z.string().optional()

/** What a converted entry must look like before it becomes a model. */
const modelShape = z.object({
  id: filled,
  name: filled,
  provider: filled,
  group: filled,
  description: optionalText,
  owned_by: optionalText,
  maxContextTokens: z.number().int().positive().optional(),
  supported_endpoint_types: z.array(EndPointTypeSchema).nonempty().optional()
})

/** Fields the lists use for the context window, in order of preference. */
const CONTEXT_FIELDS = [
  'maxContextTokens',
  'contextWindow',
  'context_window',
  'contextLength',
  'context_length',
  'max_context_tokens'
]

/** Fields worth showing when an entry is reported. */
const REPORTED_FIELDS = [
  'id',
  'name',
  'display_name',
  'displayName',
  'description',
  'owned_by',
  'supported_endpoint_types',
  ...CONTEXT_FIELDS
]

const asLoose = (entry: unknown): Loose => (entry && typeof entry === 'object' ? (entry as Loose) : {})

/** The first of `fields` that holds a non-blank string, trimmed. */
function firstText(entry: Loose, fields: string[]): string | undefined {
  for (const field of fields) {
    const value = entry[field]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return undefined
}

function contextSize(entry: Loose): number | undefined {
  for (const field of CONTEXT_FIELDS) {
    const size = readPositiveInt(entry[field])
    if (size) return size
  }
  return undefined
}

/** An entry reduced to its interesting fields for a log line (non-objects as they are). */
function brief(entry: unknown) {
  if (!entry || typeof entry !== 'object') return entry
  const fields = entry as Loose
  return Object.fromEntries(REPORTED_FIELDS.map((field) => [field, fields[field]]))
}

/** The endpoint types the entry names that EasyIdea knows; unknown ones are reported. */
function endpointTypes(providerId: string, entry: Loose): EndpointType[] | undefined {
  const listed = entry.supported_endpoint_types
  if (!Array.isArray(listed) || listed.length === 0) return undefined

  const known: EndpointType[] = []
  const unknown: unknown[] = []
  for (const value of listed) {
    const check = EndPointTypeSchema.safeParse(value)
    if (check.success) known.push(check.data)
    else unknown.push(value)
  }
  if (unknown.length > 0) {
    log.warn('Pruned unsupported endpoint types', { providerId, values: unknown, modelSnippet: brief(entry) })
  }
  return known.length > 0 ? known : undefined
}

type Draft = z.input<typeof modelShape>

/** The fields every model has; the group follows from the id. */
function draftFor(provider: Provider, id: string, name: string): Draft {
  const group = getDefaultGroupName(id, provider.id)
  return { id, name, provider: provider.id, group }
}

/** Validates a draft; the original entry is only used for the warning. */
function accept(draft: Draft, entry: unknown): Model | null {
  const checked = modelShape.safeParse(draft)
  if (checked.success) return checked.data
  log.warn('Discard invalid model entry', {
    providerId: draft.provider,
    issues: checked.error.issues,
    modelSnippet: brief(entry)
  })
  return null
}

function fromSdkEntry(provider: Provider, entry: SdkModel): Model | null {
  const fields = asLoose(entry)
  const id = firstText(fields, ['id', 'modelId', 'name'])
  const name = firstText(fields, ['display_name', 'displayName', 'name']) ?? id
  if (!id || !name) {
    log.warn('Skip SDK model with missing id or name', { providerId: provider.id, modelSnippet: brief(entry) })
    return null
  }

  const draft = draftFor(provider, id, name)
  draft.description = firstText(fields, ['description', 'summary'])
  draft.owned_by = firstText(fields, ['owned_by', 'publisher'])
  const maxContextTokens = contextSize(fields)
  if (maxContextTokens) draft.maxContextTokens = maxContextTokens
  const types = endpointTypes(provider.id, fields)
  if (types) draft.supported_endpoint_types = types as [EndpointType, ...EndpointType[]]
  return accept(draft, entry)
}

function fromGatewayEntry(provider: Provider, entry: GatewayLanguageModelEntry): Model | null {
  const id = entry?.id?.trim()
  const name = entry?.name?.trim() || id
  if (!id || !name) {
    log.warn('Skip gateway model with missing id or name', { providerId: provider.id, modelSnippet: brief(entry) })
    return null
  }

  const draft = draftFor(provider, id, name)
  draft.description = entry.description ?? undefined
  const maxContextTokens = contextSize(asLoose(entry))
  if (maxContextTokens) draft.maxContextTokens = maxContextTokens
  return accept(draft, entry)
}

/** Converts every entry and keeps the first model of each id. */
function convertAll<T>(entries: T[], convert: (entry: T) => Model | null): Model[] {
  const byId = new Map<string, Model>()
  for (const entry of entries) {
    const model = convert(entry)
    if (model && !byId.has(model.id)) byId.set(model.id, model)
  }
  return [...byId.values()]
}

export function normalizeSdkModels(provider: Provider, models: SdkModel[]): Model[] {
  return convertAll(models, (entry) => fromSdkEntry(provider, entry))
}

export function normalizeGatewayModels(provider: Provider, models: GatewayLanguageModelEntry[]): Model[] {
  return convertAll(models, (entry) => fromGatewayEntry(provider, entry))
}
