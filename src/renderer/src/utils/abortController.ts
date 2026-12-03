/**
 * Abort handles for running requests, keyed by an id (usually the message
 * id). An abort requested before any handle is registered is remembered and
 * applied as soon as one is.
 */
import { loggerService } from '@logger'

const log = loggerService.withContext('AbortController')

type AbortCallback = () => void

/** id -> abort callbacks currently registered for it. */
export const abortMap: Map<string, AbortCallback[]> = new Map()
/** ids whose abort was requested while nothing was registered. */
export const pendingAbortIds = new Set<string>()

/** Registers an abort callback; runs it at once if an abort for `id` is already pending. */
export const addAbortController = (key: string, onAbort: AbortCallback) => {
  if (pendingAbortIds.delete(key)) {
    abortMap.delete(key)
    onAbort()
    return
  }
  abortMap.set(key, [...(abortMap.get(key) ?? []), onAbort])
}

/** Unregisters one callback (or, without a callback, every callback of `id`). */
export const removeAbortController = (key: string, onAbort: AbortCallback) => {
  const callbacks = abortMap.get(key)
  if (!onAbort || !callbacks) {
    abortMap.delete(key)
    return
  }
  const at = callbacks.indexOf(onAbort)
  if (at !== -1) callbacks.splice(at, 1)
  if (callbacks.length === 0) abortMap.delete(key)
}

/** Calls and unregisters every callback of `id`; false when there were none. */
function runAborts(id: string): boolean {
  const callbacks = abortMap.get(id)
  if (!callbacks?.length) return false
  for (const callback of [...callbacks]) {
    callback()
    removeAbortController(id, callback)
  }
  return true
}

/** Aborts `id` now, or as soon as something registers for it. */
export const abortCompletion = (key: string) => {
  if (!runAborts(key)) pendingAbortIds.add(key)
}

/** Aborts `id` only if something is registered; reports whether it did. */
export const abortCompletionIfExists = (id: string) => runAborts(id)

const abortError = () => new DOMException('Operation aborted', 'AbortError')

/**
 * A promise that rejects with an AbortError when `signal` aborts (at once if
 * it already has). The listener is removed once `finallyPromise` settles.
 */
export const createAbortPromise = <T>(abortSignal: AbortSignal, finallyPromise: Promise<T>) =>
  new Promise<T>((_never, reject) => {
    if (abortSignal.aborted) {
      reject(abortError())
      return
    }
    const onAbort = (event: Event) => {
      log.debug('abortHandler', event)
      reject(abortError())
    }
    const detach = () => abortSignal.removeEventListener('abort', onAbort)
    abortSignal.addEventListener('abort', onAbort, { once: true })
    finallyPromise.then(detach, detach)
  })

/** A fresh AbortSignal that `abortCompletion(key)` will abort. */
export const readyToAbort = (key: string): AbortSignal => {
  const handle = new AbortController()
  addAbortController(key, () => handle.abort())
  return handle.signal
}
