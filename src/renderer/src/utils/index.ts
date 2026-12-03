/**
 * General helpers, plus re-exports of the most used util modules so callers
 * can import them from `@renderer/utils`.
 */
import type { Model, ModelType } from '@renderer/types'
import type { ModalFuncProps } from 'antd'
import { isEqual } from 'lodash'
import { v4 as uuidv4 } from 'uuid'

/** Awaits `fn` (sync or async); errors propagate to the caller. */
export const runAsyncFunction = async (fn: () => void): Promise<void> => {
  await fn()
}

/** Resolves (with `true`) after `seconds`. */
export const delay = (seconds: number): Promise<any> =>
  new Promise((resolve) => {
    setTimeout(() => resolve(true), seconds * 1000)
  })

export const uuid = () => uuidv4()

/** A proxy URL only needs a scheme separator; the main process validates the rest. */
export const isValidProxyUrl = (url: string): boolean => url.includes('://')

/** antd confirm dialog as a promise: true on OK, false on cancel. */
export const modalConfirm = (params: ModalFuncProps): Promise<boolean> =>
  new Promise((resolve) => {
    window.modal.confirm({ centered: true, ...params, onOk: () => resolve(true), onCancel: () => resolve(false) })
  })

/** Whether the user set capability `type` on the model by hand (undefined when it was never set). */
export const isUserSelectedModelType = (model: Model, type: ModelType): boolean | undefined =>
  model.capabilities?.find((capability) => capability.type === type)?.isUserSelected

/** Removes deep-equal duplicates, keeping first occurrences. */
export const uniqueObjectArray = <T>(array: T[]): T[] =>
  array.filter((item, index) => array.findIndex((other) => isEqual(other, item)) === index)

export * from './api'
export * from './collection'
export * from './dataLimit'
export * from './dom'
export * from './file'
export * from './image'
export * from './json'
export * from './match'
export * from './naming'
export * from './style'
