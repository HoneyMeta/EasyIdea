/**
 * What a suite's `vi.mock('@renderer/store', ...)` returns. It imports no app code (the slices
 * would import modules that import `@renderer/store` again), so the real store is plugged in later
 * by ./store when a test starts.
 */
import { useDispatch, useSelector } from 'react-redux'

type StoreLike = {
  getState: () => any
  dispatch: (action: any) => any
  subscribe: (listener: () => void) => () => void
}

let current: StoreLike | null = null

export function plugStore(store: StoreLike) {
  current = store
}

/** `import store from '@renderer/store'`: always the store of the running test. */
export const storeFacade: StoreLike = {
  getState: () => current?.getState() ?? {},
  dispatch: (action) => current?.dispatch(action),
  subscribe: (listener) => current?.subscribe(listener) ?? (() => undefined)
}

export const storeModule = {
  default: storeFacade,
  useAppDispatch: useDispatch,
  useAppSelector: useSelector,
  persistor: { flush: async () => undefined },
  handleSaveData: async () => undefined
}
