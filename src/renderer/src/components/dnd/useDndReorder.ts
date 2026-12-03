import type { Key } from 'react'
import { useCallback } from 'react'

interface Options<T> {
  /** Every item, in the stored order. */
  originalList: T[]
  /** The items the list shows (a filtered subset, in the same order). */
  filteredList: T[]
  /** Receives the full list in its new order. */
  onUpdate: (reordered: T[]) => void
  itemKey: ((item: T) => Key) | keyof T
}

/**
 * Turns a drop in a filtered list into a reorder of the full list: the dragged item moves to the
 * full-list position of the item it was dropped on. Pass the returned `onSortEnd` to Sortable.
 */
export function useDndReorder<T>({ originalList, filteredList, onUpdate, itemKey }: Options<T>) {
  /** Where the item shown at `shownAt` sits in the full list (the shown position when it is not there). */
  const fullIndexOf = useCallback(
    (shownAt: number): number => {
      if (shownAt < 0 || shownAt >= filteredList.length) return shownAt
      const idOf = (item: T) => (typeof itemKey === 'function' ? itemKey(item) : item[itemKey])
      const id = idOf(filteredList[shownAt])
      const found = originalList.findIndex((candidate) => idOf(candidate) === id)
      return found < 0 ? shownAt : found
    },
    [filteredList, originalList, itemKey]
  )

  const reorder = useCallback(
    (move: { oldIndex: number; newIndex: number }) => {
      const from = fullIndexOf(move.oldIndex)
      const to = fullIndexOf(move.newIndex)
      if (from === to) return
      const reordered = originalList.slice()
      reordered.splice(to, 0, ...reordered.splice(from, 1))
      onUpdate(reordered)
    },
    [fullIndexOf, originalList, onUpdate]
  )

  return { onSortEnd: reorder }
}
