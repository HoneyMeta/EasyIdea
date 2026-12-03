/**
 * A row that scrolls sideways without a scrollbar. While its content overflows and is not scrolled
 * to the end, hovering shows a round button that scrolls it 200 px further.
 */
import { CaretRight } from '@phosphor-icons/react'
import Scrollbar from '@renderer/components/Scrollbar'
import type { MouseEvent, ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import styled from 'styled-components'

export type HorizontalScrollContainerProps = {
  children: ReactNode
  /** Re-measure when these change (the items, for example). */
  dependencies?: readonly unknown[]
  className?: string
  gap?: string
}

const STEP_PX = 200

/** Whether the row overflows its space, and whether it is scrolled to its end. */
function measure(row: HTMLDivElement) {
  const room = Math.min(row.parentElement?.clientWidth ?? row.clientWidth, row.clientWidth)
  const overflows = row.scrollWidth > room
  const atEnd = overflows && Math.abs(row.scrollLeft + row.clientWidth - row.scrollWidth) <= 1
  return { overflows, atEnd }
}

export default function HorizontalScrollContainer({
  children,
  dependencies = [],
  className,
  gap = '8px'
}: HorizontalScrollContainerProps) {
  const row = useRef<HTMLDivElement>(null)
  const [state, setState] = useState({ overflows: false, atEnd: false })

  useEffect(() => {
    const element = row.current
    if (!element) return
    const update = () => setState(measure(element))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    element.addEventListener('scroll', update)
    window.addEventListener('resize', update)
    return () => {
      observer.disconnect()
      element.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
    // the caller says when the content changed
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, dependencies)

  const scrollOn = (event: MouseEvent) => {
    row.current?.scrollBy({ left: STEP_PX, behavior: 'smooth' })
    event.stopPropagation()
  }

  return (
    <Frame className={className} $hoverShowsButton={!state.atEnd}>
      <Row ref={row} $gap={gap}>
        {children}
      </Row>
      {state.overflows && !state.atEnd && (
        <MoreButton onClick={scrollOn} className="scroll-right-button">
          <CaretRight size={14} />
        </MoreButton>
      )}
    </Frame>
  )
}

const Frame = styled.div<{ $hoverShowsButton: boolean }>`
  position: relative; display: flex; flex: 1 1 auto; align-items: center; min-width: 0; max-width: 100%; cursor: default;
  ${({ $hoverShowsButton }) => ($hoverShowsButton ? '&:hover .scroll-right-button { opacity: 1; }' : '')}
`

const Row = styled(Scrollbar)<{ $gap: string }>`
  display: flex; flex-wrap: nowrap; gap: ${({ $gap }) => $gap}; overflow: auto hidden; white-space: nowrap;
  &::-webkit-scrollbar { display: none; }
`

const MoreButton = styled.div`
  position: absolute; top: 50%; right: 8px; z-index: 1; transform: translateY(-50%);
  display: flex; justify-content: center; align-items: center; width: 24px; height: 24px; border-radius: 50%;
  color: var(--color-text-2); background: var(--color-background); cursor: pointer; opacity: 0; transition: opacity 0.2s ease-in-out;
  box-shadow: 0 6px 16px 0 rgba(0, 0, 0, 0.08), 0 3px 6px -4px rgba(0, 0, 0, 0.12), 0 9px 28px 8px rgba(0, 0, 0, 0.05);
  &:hover { color: var(--color-text); background: var(--color-list-item); }
`
