import { bindActionCreators, createSelector } from '@reduxjs/toolkit'
import { EASYIDEA_ENTERPRISE_PROVIDER, EASYIDEA_PROVIDER } from '@renderer/config/providers'
import { getDefaultProvider } from '@renderer/services/AssistantService'
import { type RootState, useAppDispatch, useAppSelector } from '@renderer/store'
import * as llm from '@renderer/store/llm'
import type { Model, Provider } from '@renderer/types'
import { withoutTrailingSlash } from '@renderer/utils/api'
import { useMemo } from 'react'

/*
 * Display order of the provider lists: EasyIdea, Anthropic and OpenAI first, then providers
 * with a free tier, then Chinese providers, each group in the order below; everything else
 * follows in stored order.
 */
const PROVIDER_GROUPS: string[][] = [
  ['easyidea', 'anthropic', 'openai'],
  ['nvidia', 'groq', 'gemini', 'github', 'cerebras', 'silicon', 'openrouter', 'fireworks', 'together', 'hyperbolic'],
  [
    'deepseek',
    'zhipu',
    'dashscope',
    'doubao',
    'moonshot',
    'baichuan',
    'stepfun',
    'minimax',
    'yi',
    'hunyuan',
    'infini',
    'modelscope',
    'xirang',
    'baidu-cloud',
    'tencent-cloud-ti',
    'qiniu',
    'mimo'
  ]
]

/** [group, position in group]; ungrouped providers share the last place. */
function placeOf(id: string): [number, number] {
  for (const [group, ids] of PROVIDER_GROUPS.entries()) {
    const position = ids.indexOf(id)
    if (position >= 0) return [group, position]
  }
  return [PROVIDER_GROUPS.length, 0]
}

function inDisplayOrder<T extends Provider>(providers: T[]): T[] {
  return [...providers].sort((a, b) => {
    const [groupA, positionA] = placeOf(a.id)
    const [groupB, positionB] = placeOf(b.id)
    return groupA - groupB || positionA - positionB
  })
}

/** The EasyIdea providers are always listed, even before they are stored. */
function withBuiltins<T extends Provider>(providers: T[], enabledOnly: boolean): T[] {
  const missing = [EASYIDEA_PROVIDER, EASYIDEA_ENTERPRISE_PROVIDER].filter(
    (builtin) => (!enabledOnly || builtin.enabled) && !providers.some((provider) => provider.id === builtin.id)
  )
  const copies = missing.map(
    (builtin) =>
      ({ ...builtin, models: Array.isArray(builtin.models) ? builtin.models.map((model) => ({ ...model })) : [] }) as T
  )
  return [...providers, ...copies]
}

const isProviderRecord = (value: unknown): value is Provider =>
  !!value && typeof value === 'object' && typeof (value as Provider).id === 'string'

/** API hosts are joined with paths elsewhere, so the trailing slash goes. */
const trimmedHost = <T extends Provider>(provider: T): T => ({
  ...provider,
  apiHost: withoutTrailingSlash(provider.apiHost)
})

const NO_PROVIDERS: Provider[] = []
const stored = (state: RootState): unknown[] =>
  Array.isArray(state.llm?.providers) ? state.llm.providers : NO_PROVIDERS

const selectEnabled = createSelector(stored, (list) =>
  inDisplayOrder(
    withBuiltins(
      list
        .filter(isProviderRecord)
        .filter((provider) => provider.enabled)
        .map(trimmedHost),
      true
    )
  )
)

const selectAll = createSelector(stored, (list) =>
  inDisplayOrder(withBuiltins(list.filter(isProviderRecord), false).map(trimmedHost))
)

/** Enabled providers, with the list-level actions. */
export function useProviders() {
  const dispatch = useAppDispatch()
  const actions = useMemo(
    () =>
      bindActionCreators(
        {
          addProvider: llm.addProvider,
          removeProvider: llm.removeProvider,
          updateProvider: llm.updateProvider,
          updateProviders: llm.updateProviders
        },
        dispatch
      ),
    [dispatch]
  )
  return { providers: useAppSelector(selectEnabled), ...actions }
}

/** Every provider, enabled or not. */
export function useAllProviders() {
  return useAppSelector(selectAll)
}

/** One provider (the default provider when `id` is unknown) and actions on it and its models. */
export function useProvider(id: string) {
  const all = useAppSelector(selectAll)
  const provider = useMemo(() => all.find((candidate) => candidate.id === id) || getDefaultProvider(), [all, id])
  const dispatch = useAppDispatch()
  const onModel = (change: typeof llm.addModel | typeof llm.removeModel | typeof llm.updateModel) => (model: Model) =>
    dispatch(change({ providerId: id, model }))

  return {
    provider,
    models: provider?.models ?? [],
    updateProvider: (changes: Partial<Provider>) => dispatch(llm.updateProvider({ id, ...changes })),
    addModel: onModel(llm.addModel),
    removeModel: onModel(llm.removeModel),
    updateModel: onModel(llm.updateModel)
  }
}
