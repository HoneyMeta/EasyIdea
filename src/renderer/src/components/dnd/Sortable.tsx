/**
 * A list whose items can be dragged into a new order (dnd-kit): with the mouse after 8 px of
 * movement, by touch after a short hold, or with the keyboard. While dragging, a copy of the item
 * follows the pointer in an overlay and the item itself is hidden (or shown faded as a ghost).
 */
import * as Kit from '@dnd-kit/core'
import * as Bounds from '@dnd-kit/modifiers'
import * as Sorting from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { CSSProperties, ReactNode } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import styled from 'styled-components'

import { PopupSafePointerSensor } from './sensors'

type ItemId = string | number

/** How every item is drawn, shared by the list entries and the drag overlay. */
interface Look<T> {
  renderItem: (item: T, state: { dragging: boolean }) => ReactNode
  /** Drag a copy in an overlay (default); without it the item itself moves. */
  useDragOverlay: boolean
  /** With the overlay, leave the dragged item faded in place instead of hiding it. */
  showGhost: boolean
  itemStyle?: CSSProperties
}

type SortableProps<T> = Partial<Omit<Look<T>, 'renderItem'>> &
  Pick<Look<T>, 'renderItem'> & {
    items: T[]
    /** The id of an item: one of its fields, or a function of it. */
    itemKey: keyof T | ((item: T) => ItemId)
    /** Called after a drop that changed an item's position. */
    onSortEnd: (move: { oldIndex: number; newIndex: number }) => void
    layout?: 'list'
    horizontal?: boolean
    className?: string
    listStyle?: CSSProperties
    gap?: string | number
    /** Keep the dragged item inside the nearest scrolling container. */
    restrictions?: { scrollableAncestor?: boolean }
  }

const classes = (flags: Record<string, boolean>) =>
  Object.keys(flags)
    .filter((name) => flags[name])
    .join(' ')

export default function Sortable<T>(props: SortableProps<T>) {
  const { items, itemKey, onSortEnd, horizontal = false, restrictions } = props
  const look: Look<T> = {
    renderItem: props.renderItem,
    useDragOverlay: props.useDragOverlay ?? true,
    showGhost: props.showGhost ?? false,
    itemStyle: props.itemStyle
  }

  const sensors = Kit.useSensors(
    Kit.useSensor(PopupSafePointerSensor, { activationConstraint: { distance: 8 } }),
    Kit.useSensor(Kit.TouchSensor, { activationConstraint: { delay: 100, tolerance: 5 } }),
    Kit.useSensor(Kit.KeyboardSensor, { coordinateGetter: Sorting.sortableKeyboardCoordinates })
  )
  const idOf = (item: T): ItemId => (typeof itemKey === 'function' ? itemKey(item) : (item[itemKey] as ItemId))
  const ids = items.map(idOf)
  const [dragged, setDragged] = useState<Kit.UniqueIdentifier | null>(null)
  const draggedItem = dragged === null ? undefined : items[ids.indexOf(dragged)]

  const keepInScroller = Boolean(restrictions?.scrollableAncestor)
  const axis = horizontal ? Bounds.restrictToHorizontalAxis : Bounds.restrictToVerticalAxis
  const bounds = useMemo(
    () => (keepInScroller ? [axis, Bounds.restrictToFirstScrollableAncestor] : [axis]),
    [axis, keepInScroller]
  )
  const ghostOpacity = look.showGhost ? '0.25' : '0'
  const drop = useMemo(
    () => ({ sideEffects: Kit.defaultDropAnimationSideEffects({ styles: { active: { opacity: ghostOpacity } } }) }),
    [ghostOpacity]
  )

  const finishDrag = ({ over }: Kit.DragEndEvent) => {
    const from = dragged === null ? -1 : ids.indexOf(dragged)
    setDragged(null)
    if (!over) return
    const to = ids.indexOf(over.id)
    if (from !== to) onSortEnd({ oldIndex: from, newIndex: to })
  }

  return (
    <Kit.DndContext
      sensors={sensors}
      modifiers={bounds}
      onDragStart={({ active }) => active && setDragged(active.id)}
      onDragEnd={finishDrag}
      onDragCancel={() => setDragged(null)}>
      <Sorting.SortableContext
        items={ids}
        strategy={horizontal ? Sorting.horizontalListSortingStrategy : Sorting.verticalListSortingStrategy}>
        <List
          className={props.className}
          data-layout="list"
          data-direction={horizontal ? 'horizontal' : 'vertical'}
          $gap={props.gap}
          style={props.listStyle}>
          {items.map((item, index) => (
            <Entry key={ids[index]} id={ids[index]} index={index} item={item} look={look} />
          ))}
        </List>
      </Sorting.SortableContext>
      {look.useDragOverlay &&
        createPortal(
          <Kit.DragOverlay adjustScale dropAnimation={drop}>
            {draggedItem !== undefined && <OverlayCopy item={draggedItem} look={look} />}
          </Kit.DragOverlay>,
          document.body
        )}
    </Kit.DndContext>
  )
}

/** One item in the list: it moves aside while another item is dragged over it. */
function Entry<T>({ id, index, item, look }: { id: ItemId; index: number; item: T; look: Look<T> }) {
  const sortable = Sorting.useSortable({ id })
  const lifted = !look.useDragOverlay && sortable.isDragging
  const ghost = look.showGhost && look.useDragOverlay && sortable.isDragging
  const motion = { transition: sortable.transition, transform: CSS.Transform.toString(sortable.transform) }
  return (
    <Slot
      ref={sortable.setNodeRef}
      data-index={index}
      className={classes({ dragOverlay: lifted })}
      style={{ ...motion, ...look.itemStyle }}>
      <Handle
        className={classes({ dragging: sortable.isDragging, dragOverlay: lifted, ghost })}
        {...sortable.listeners}
        {...sortable.attributes}>
        {look.renderItem(item, { dragging: sortable.isDragging })}
      </Handle>
    </Slot>
  )
}

/** The copy of the dragged item that follows the pointer; the cursor shows the grab meanwhile. */
function OverlayCopy<T>({ item, look }: { item: T; look: Look<T> }) {
  useEffect(() => {
    const body = document.body.style
    body.setProperty('cursor', 'grabbing')
    return () => void body.removeProperty('cursor')
  }, [])
  return (
    <Slot className="dragOverlay" style={{ transform: CSS.Transform.toString(null), ...look.itemStyle }}>
      <Handle className="dragOverlay">{look.renderItem(item, { dragging: false })}</Handle>
    </Slot>
  )
}

const List = styled.div<{ $gap?: number | string }>`
  display: flex; align-items: center; gap: ${({ $gap }) => $gap};
  &[data-direction='horizontal'] { flex-direction: row; }
  &[data-direction='vertical'] { flex-direction: column; }
`

const Slot = styled.div`
  box-sizing: border-box; transform-origin: 0 0; touch-action: manipulation;
  &.dragOverlay { position: relative; z-index: 999; --scale: 1.02; }
`

const Handle = styled.div`
  position: relative; box-sizing: border-box; touch-action: manipulation;
  transform-origin: 50% 50%; transform: scale(var(--scale, 1)); cursor: pointer;
  &.dragging:not(.dragOverlay) { z-index: 0; opacity: 0; }
  &.dragging.ghost:not(.dragOverlay) { opacity: 0.25; }
  &.dragOverlay {
    opacity: 1; pointer-events: none; cursor: inherit; transform: scale(var(--scale));
    animation: sortable-pop 200ms cubic-bezier(0.18, 0.67, 0.6, 1.22);
  }
  @keyframes sortable-pop { from { transform: scale(1); } to { transform: scale(var(--scale)); } }
`
