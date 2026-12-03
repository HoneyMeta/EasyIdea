/**
 * The API keys of one provider as an editable list: the provider stores them as one comma-separated
 * string, the list works on the distinct keys and keeps a connectivity result per key (not saved).
 */
import { loggerService } from '@logger'
import { isEmbeddingModel, isRerankModel } from '@renderer/config/models'
import SelectProviderModelPopup from '@renderer/pages/settings/ProviderSettings/SelectProviderModelPopup'
import { checkApi } from '@renderer/services/ApiService'
import type { Model, Provider } from '@renderer/types'
import type { ApiKeyConnectivity, ApiKeyWithStatus } from '@renderer/types/healthCheck'
import { HealthStatus } from '@renderer/types/healthCheck'
import { formatApiKeys, splitApiKeyString } from '@renderer/utils/api'
import { serializeHealthCheckError } from '@renderer/utils/error'
import type { TFunction } from 'i18next'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

const log = loggerService.withContext('ApiKeyListPopup')

/** Whether an edit can be saved, and why not. */
export type KeyEditResult = { isValid: true; error?: never } | { isValid: false; error: string }

const UNCHECKED: ApiKeyConnectivity = { status: HealthStatus.NOT_CHECKED, checking: false }
const ACCEPTED: KeyEditResult = { isValid: true }
const refused = (error: string): KeyEditResult => ({ isValid: false, error })

/** The model to check keys with, picked by the user; null when there is none or the pick was dropped. */
async function pickCheckModel(provider: Provider, t: TFunction): Promise<Model | null> {
  const usable = provider.models.filter((model) => !isEmbeddingModel(model) && !isRerankModel(model))
  if (usable.length === 0) {
    window.toast.error({ title: t('settings.provider.no_models_for_check'), timeout: 5000 })
    return null
  }
  try {
    return (await SelectProviderModelPopup.show({ provider })) || null
  } catch (error) {
    log.error('failed to select model', error as Error)
    return null
  }
}

export function useApiKeys(provider: Provider, updateProvider: (patch: Partial<Provider>) => void) {
  const { t } = useTranslation()
  const [results, setResults] = useState<Record<string, ApiKeyConnectivity>>({})

  const keys = useMemo(
    () => (provider.apiKey ? [...new Set(splitApiKeyString(formatApiKeys(provider.apiKey)))] : []),
    [provider.apiKey]
  )

  const save = useCallback(
    (next: string[]) => updateProvider({ apiKey: formatApiKeys(next.filter((key) => key.trim()).join(',')) }),
    [updateProvider]
  )

  const record = (key: string, patch: Partial<ApiKeyConnectivity>) =>
    setResults((now) => ({ ...now, [key]: { ...UNCHECKED, ...now[key], ...patch } }))
  const forget = (...gone: string[]) =>
    setResults((now) => Object.fromEntries(Object.entries(now).filter(([key]) => !gone.includes(key))))

  /** Checks a candidate key against the other keys; returns the reason it is refused, if any. */
  const refusal = (candidate: string, others: string[]): string | null => {
    if (!candidate) return t('settings.provider.api.key.error.empty')
    if (others.includes(candidate)) return t('settings.provider.api.key.error.duplicate')
    return null
  }

  const addKey = (key: string): KeyEditResult => {
    const added = key.trim()
    const problem = refusal(added, keys)
    if (problem) return refused(problem)
    save([...keys, added])
    return ACCEPTED
  }

  const updateKey = (index: number, key: string): KeyEditResult => {
    if (!(index in keys)) {
      log.error('invalid key index', { index })
      return refused('Invalid index')
    }
    const replacement = key.trim()
    const problem = refusal(
      replacement,
      keys.filter((_, at) => at !== index)
    )
    if (problem) return refused(problem)
    if (keys[index] !== replacement) forget(keys[index])
    save(keys.map((old, at) => (at === index ? replacement : old)))
    return ACCEPTED
  }

  const removeKey = (index: number) => {
    if (!(index in keys)) return
    forget(keys[index])
    save(keys.filter((_, at) => at !== index))
  }

  const withStatus: ApiKeyWithStatus[] = keys.map((key) => ({ key, ...(results[key] ?? UNCHECKED) }))

  const removeFailed = () => {
    const failed = withStatus.filter((entry) => entry.status === HealthStatus.FAILED).map((entry) => entry.key)
    forget(...failed)
    save(keys.filter((key) => !failed.includes(key)))
  }

  /** Sends a test request with one key and records the outcome. */
  const check = async (key: string, model: Model) => {
    if (results[key]?.checking) return
    record(key, { checking: true })
    const startedAt = Date.now()
    try {
      await checkApi({ ...provider, apiKey: key }, model)
      record(key, {
        checking: false,
        status: HealthStatus.SUCCESS,
        model,
        latency: Date.now() - startedAt,
        error: undefined
      })
    } catch (error) {
      const failure = { checking: false, status: HealthStatus.FAILED, error: serializeHealthCheckError(error) }
      record(key, { ...failure, model: undefined, latency: undefined })
      log.error('failed to validate the connectivity of the api key', error as Error)
    }
  }

  const checkKey = async (index: number) => {
    if (!(index in keys) || results[keys[index]]?.checking) return
    const model = await pickCheckModel(provider, t)
    if (model) await check(keys[index], model)
  }

  const checkAll = async () => {
    if (keys.length === 0) return
    const model = await pickCheckModel(provider, t)
    if (model) await Promise.allSettled(keys.map((key) => check(key, model)))
  }

  return {
    keys: withStatus,
    addKey,
    updateKey,
    removeKey,
    removeFailed,
    checkKey,
    checkAll,
    isChecking: Object.values(results).some((result) => result.checking)
  }
}
