/**
 * Hook for history snapshot management
 */
import { useCallback } from 'react'

import { useHistoryStore } from '../historyStore'

export function useHistorySnapshot() {
  const pushSnapshot = useCallback(() => {
    useHistoryStore.getState().pushSnapshot()
  }, [])

  const undo = useCallback(() => {
    useHistoryStore.getState().undo()
  }, [])

  const redo = useCallback(() => {
    useHistoryStore.getState().redo()
  }, [])

  const canUndo = useHistoryStore((s) => s.canUndo)
  const canRedo = useHistoryStore((s) => s.canRedo)

  return { pushSnapshot, undo, redo, canUndo, canRedo }
}
