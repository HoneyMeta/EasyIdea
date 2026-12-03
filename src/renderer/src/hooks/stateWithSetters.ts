import type { ActionCreatorsMapObject } from '@reduxjs/toolkit'
import { bindActionCreators } from '@reduxjs/toolkit'
import { type RootState, useAppDispatch, useAppSelector } from '@renderer/store'
import { useMemo } from 'react'

/**
 * A hook for a settings slice that pages read and edit as one object: it returns the selected
 * state spread out, plus the given action creators bound to dispatch (under the names given).
 */
export function stateWithSetters<State extends object, Setters extends ActionCreatorsMapObject>(
  select: (state: RootState) => State,
  setters: Setters
) {
  return function useStateWithSetters(): State & Setters {
    const store = useAppDispatch()
    const bound = useMemo(() => bindActionCreators(setters, store), [store])
    return { ...useAppSelector(select), ...bound }
  }
}
