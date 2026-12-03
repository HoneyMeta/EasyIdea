/**
 * A vertically scrolling box whose scrollbar thumb only shows while it scrolls (and fades 1.5 s
 * after the last scroll) or while hovered.
 */
import { throttle } from 'lodash'
import type { HTMLAttributes, Ref } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import styled from 'styled-components'

export type ScrollbarProps = Omit<HTMLAttributes<HTMLDivElement>, 'onScroll'> & {
  ref?: Ref<HTMLDivElement | null>
  /** Called on every scroll. */
  onScroll?: () => void
}

const FADE_AFTER_MS = 1500
const BOTH_EDGES = { leading: true, trailing: true }

function useScrollingFlag() {
  const [scrolling, setScrolling] = useState(false)
  const fade = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mark = useMemo(
    () =>
      throttle(
        () => {
          setScrolling(true)
          if (fade.current) clearTimeout(fade.current)
          fade.current = setTimeout(() => setScrolling(false), FADE_AFTER_MS)
        },
        100,
        BOTH_EDGES
      ),
    []
  )
  useEffect(
    () => () => {
      mark.cancel()
      if (fade.current) clearTimeout(fade.current)
    },
    [mark]
  )
  return [scrolling, mark] as const
}

function Scrollbar({ ref, children, onScroll, ...attributes }: ScrollbarProps) {
  const [scrolling, markScrolling] = useScrollingFlag()
  return (
    <Box
      {...attributes}
      ref={ref}
      $thumb={scrolling}
      onScroll={() => {
        markScrolling()
        onScroll?.()
      }}>
      {children}
    </Box>
  )
}

const thumb = (shown: boolean) => (shown ? 'var(--color-scrollbar-thumb)' : 'transparent')

const Box = styled.div<{ $thumb: boolean }>`
  overflow-y: auto;
  &::-webkit-scrollbar-thumb { background: ${({ $thumb }) => thumb($thumb)}; transition: background 2s ease; }
  &::-webkit-scrollbar-thumb:hover { background: var(--color-scrollbar-thumb-hover); }
`

export default Scrollbar
