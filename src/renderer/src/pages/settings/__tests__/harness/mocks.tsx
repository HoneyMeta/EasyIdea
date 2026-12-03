/**
 * Test doubles for the settings suites. A suite wires each one it needs with
 *   vi.mock('<module>', async () => (await import('./harness/mocks')).<export>)
 * so what gets recorded depends on the settings screens only, not on i18n resources, layout
 * measurements or CodeMirror.
 */
import type { Model, Provider } from '@renderer/types'
import { sortBy } from 'lodash'
import type { FC, ReactNode, Ref } from 'react'
import { useImperativeHandle, useSyncExternalStore } from 'react'
import { vi } from 'vitest'

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

/** t(): the key, followed by the interpolation values when there are any (defaultValue is ignored). */
export function translate(key: string | string[], options?: unknown): string {
  const first = Array.isArray(key) ? key[0] : key
  if (options && typeof options === 'object') {
    const values = { ...(options as Record<string, unknown>) }
    delete values.defaultValue
    if (Object.keys(values).length > 0) return `${first} ${safeJson(values)}`
  }
  return first
}

export const i18nInstance = {
  language: 'en-US',
  resolvedLanguage: 'en-US',
  t: translate,
  changeLanguage: vi.fn(async () => translate),
  exists: () => true,
  on: () => undefined,
  off: () => undefined
}

export const reactI18next = {
  useTranslation: () => ({ t: translate, i18n: i18nInstance, ready: true }),
  Trans: ({ i18nKey, children }: { i18nKey?: string; children?: ReactNode }) => <>{i18nKey ?? children}</>,
  I18nextProvider: ({ children }: { children?: ReactNode }) => <>{children}</>,
  initReactI18next: { type: '3rdParty', init: () => undefined }
}

export const rendererI18n = {
  default: i18nInstance,
  getLanguage: () => 'en-US',
  setDayjsLocale: () => undefined
}

export const i18next = { default: i18nInstance, t: translate }

// ---- TopView: popups are listed here and drawn by <TopViewHost/> ----

type TopViewEntry = { id: string; element: ReactNode | FC }
let topViewEntries: TopViewEntry[] = []
const topViewListeners = new Set<() => void>()
const publishTopView = (next: TopViewEntry[]) => {
  topViewEntries = next
  topViewListeners.forEach((listener) => listener())
}

export const topView = {
  TopView: {
    show: (element: ReactNode | FC, id: string) => {
      if (!topViewEntries.some((entry) => entry.id === id)) publishTopView([...topViewEntries, { element, id }])
    },
    hide: (id: string) => publishTopView(topViewEntries.filter((entry) => entry.id !== id)),
    clear: () => publishTopView([]),
    pop: () => publishTopView(topViewEntries.slice(0, -1))
  },
  default: ({ children }: { children?: ReactNode }) => <>{children}</>
}

export function TopViewHost() {
  const entries = useSyncExternalStore(
    (listener) => {
      topViewListeners.add(listener)
      return () => topViewListeners.delete(listener)
    },
    () => topViewEntries
  )
  return (
    <>
      {entries.map(({ id, element: Element }) => (
        <div key={id}>{typeof Element === 'function' ? <Element /> : Element}</div>
      ))}
    </>
  )
}

export const openTopViews = () => topViewEntries.map((entry) => entry.id)
export const resetTopView = () => publishTopView([])

// ---- DynamicVirtualList: every row is rendered (jsdom has no layout to virtualise against) ----

type ListProps = {
  ref?: Ref<unknown>
  list: unknown[]
  children: (item: unknown, index: number) => ReactNode
  [key: string]: unknown
}

function PlainList({ ref, list, children, ...rest }: ListProps) {
  useImperativeHandle(ref, () => ({
    measure: () => undefined,
    scrollElement: () => null,
    scrollToOffset: () => undefined,
    scrollToIndex: () => undefined,
    resizeItem: () => undefined,
    getTotalSize: () => 0,
    getVirtualItems: () => [],
    getVirtualIndexes: () => []
  }))
  const dataProps = Object.fromEntries(Object.entries(rest).filter(([key]) => key.startsWith('data-')))
  return (
    <div {...dataProps}>
      {list.map((item, index) => (
        <div key={index}>{children(item, index)}</div>
      ))}
    </div>
  )
}

export const virtualList = { DynamicVirtualList: PlainList }

// ---- editors: a plain textarea carries the value both ways ----

type EditorProps = { value?: string; placeholder?: string; onChange?: (value: string) => void }

const TextEditor = ({ value, placeholder, onChange }: EditorProps) => (
  <textarea
    data-testid="text-editor"
    value={value ?? ''}
    placeholder={placeholder}
    onChange={(event) => onChange?.(event.target.value)}
  />
)

export const codeEditor = { default: TextEditor }
export const markdownEditor = { default: TextEditor }

// ---- ModelSelector: a native select listing the models the predicate lets through ----

/** Same value format as ModelService.getModelUniqId (kept local so this module imports no app code). */
const modelValue = (model: Model) => JSON.stringify({ id: model.id, provider: model.provider })

type SelectorProps = {
  providers?: Provider[]
  predicate?: (model: Model) => boolean
  value?: string
  defaultValue?: string
  placeholder?: string
  onChange?: (value: string) => void
}

const ModelSelectorDouble = ({
  providers = [],
  predicate,
  value,
  defaultValue,
  placeholder,
  onChange
}: SelectorProps) => {
  const ids = providers.flatMap((provider) =>
    sortBy(provider.models, 'name')
      .filter((model) => predicate?.(model) ?? true)
      .map((model) => modelValue(model))
  )
  return (
    <select
      data-testid="model-selector"
      value={value ?? defaultValue ?? ''}
      onChange={(event) => onChange?.(event.target.value)}>
      <option value="">{placeholder}</option>
      {ids.map((id) => (
        <option key={id} value={id}>
          {id}
        </option>
      ))}
    </select>
  )
}

export const modelSelector = { default: ModelSelectorDouble, modelSelectFilter: () => true }

// ---- Dexie: an in-memory `settings` table ----

export const settingsTable = new Map<string, unknown>()

const table = {
  get: async (id: string) => (settingsTable.has(id) ? { id, value: settingsTable.get(id) } : undefined),
  put: async (row: { id: string; value: unknown }) => void settingsTable.set(row.id, row.value),
  add: async (row: { id: string; value: unknown }) => void settingsTable.set(row.id, row.value),
  update: async (id: string, changes: { value: unknown }) => void settingsTable.set(id, changes.value),
  delete: async (id: string) => void settingsTable.delete(id)
}

export const databases = { default: { settings: table } }
