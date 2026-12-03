/**
 * A vertical list that only mounts the rows in view, measuring each row as it renders (TanStack
 * Virtual). Rows the caller marks with `isSticky` act as group headers: the last one above the
 * visible range stays pinned to the top of the list.
 */
import type { Range, ScrollToOptions } from '@tanstack/react-virtual'
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual'
import type { CSSProperties, ReactElement, ReactNode, Ref } from 'react'
import { memo, useCallback, useImperativeHandle, useMemo, useRef } from 'react'
import styled from 'styled-components'

export type DynamicVirtualListRef = {
  /** Forgets the measured row sizes, e.g. after the list became visible. */
  measure(): void
  scrollToIndex(index: number, options?: ScrollToOptions): void
}

export type DynamicVirtualListProps<T> = {
  ref?: Ref<DynamicVirtualListRef>
  list: T[]
  children(item: T, index: number): ReactNode
  /** Height of the scroller (number: px); fills its parent by default. */
  size?: string | number
  /** First guess of a row's height, before it is measured. */
  estimateSize(index: number): number
  /** Rows rendered beyond the visible ones. */
  overscan?: number
  /** Group header rows. */
  isSticky?(index: number): boolean
  itemContainerStyle?: CSSProperties
  scrollerStyle?: CSSProperties
} & {
  /** `data-*` attributes go on the scroller. */
  [data: `data-${string}`]: string | undefined
}

/** Group rows z-order above plain rows; the pinned one above both. */
const Z_PINNED = 1100
const Z_GROUP = 999

/** Where a row goes: pinned at the top, or absolutely at its offset. */
function placementOf(start: number, isPinned: boolean, isGroup: boolean): CSSProperties {
  if (isPinned) return { position: 'sticky', top: 0, zIndex: Z_PINNED, backgroundColor: 'var(--color-background)' }
  return { position: 'absolute', top: 0, zIndex: isGroup ? Z_GROUP : 0, transform: `translateY(${start}px)` }
}

function VirtualList<T>(props: DynamicVirtualListProps<T>) {
  const { ref, list, children, size, estimateSize, overscan, isSticky, itemContainerStyle, scrollerStyle } = props
  const scroller = useRef<HTMLDivElement>(null)
  const groups = useMemo(() => list.flatMap((_, index) => (isSticky?.(index) ? [index] : [])), [list, isSticky])
  // the group rows pinned for the range last handed out (at most one)
  const pinned = useRef<number[]>([])

  const withPinnedGroup = useCallback(
    (range: Range) => {
      const above = groups.findLast((index) => index < range.startIndex)
      pinned.current = above === undefined ? [] : [above]
      return Array.from(new Set([...pinned.current, ...defaultRangeExtractor(range)])).sort((a, b) => a - b)
    },
    [groups]
  )

  const virtual = useVirtualizer({
    count: list.length,
    getScrollElement: () => scroller.current,
    estimateSize,
    overscan,
    rangeExtractor: isSticky ? withPinnedGroup : undefined
  })

  useImperativeHandle(ref, () => ({ measure: virtual.measure, scrollToIndex: virtual.scrollToIndex }), [virtual])

  const pinnedHeight = pinned.current.reduce((sum, index) => sum + estimateSize(index), 0)
  const dataAttributes = Object.fromEntries(Object.entries(props).filter(([name]) => name.startsWith('data-')))

  return (
    <Scroller
      {...dataAttributes}
      ref={scroller}
      className="dynamic-virtual-list"
      role="region"
      aria-hidden={false}
      style={{ overflow: 'auto', height: size ?? '100%', ...scrollerStyle }}>
      <div style={{ position: 'relative', width: '100%', height: `${virtual.getTotalSize()}px` }}>
        {virtual.getVirtualItems().map(({ index, key, start }) => {
          const isPinned = pinned.current.includes(index)
          // a row sliding under the pinned header must not take its clicks
          const pointerEvents = !isPinned && start < pinnedHeight ? 'none' : 'auto'
          const placement = placementOf(start, isPinned, groups.includes(index))
          return (
            <div
              key={key}
              data-index={index}
              ref={virtual.measureElement}
              style={{ ...itemContainerStyle, ...placement, left: 0, width: '100%', pointerEvents }}>
              {children(list[index], index)}
            </div>
          )
        })}
      </div>
    </Scroller>
  )
}

const Scroller = styled.div`
  &::-webkit-scrollbar-thumb { background: var(--color-scrollbar-thumb); transition: background 0.3s ease-in-out; }
  &::-webkit-scrollbar-thumb { will-change: background; }
  &::-webkit-scrollbar-thumb:hover { background: var(--color-scrollbar-thumb-hover); }
`

const DynamicVirtualList = memo(VirtualList) as <T>(props: DynamicVirtualListProps<T>) => ReactElement

export default DynamicVirtualList
