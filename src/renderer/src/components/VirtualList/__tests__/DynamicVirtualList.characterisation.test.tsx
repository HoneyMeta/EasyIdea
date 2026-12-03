/**
 * Characterisation of DynamicVirtualList against a scripted virtualizer, for the props its callers
 * pass (list, estimateSize, size, overscan, isSticky, scrollerStyle, itemContainerStyle, a ref used
 * for measure and scrollToIndex): what it asks TanStack Virtual for, how it lays out the rows the
 * virtualizer returns, and how group rows are pinned. Recorded on the code inherited from the fork.
 *
 * Like TanStack Virtual, the fake runs the range extractor on the visible range when the rows are
 * read, and places row i at i * 30 px.
 */
import { cleanup, render } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Range = { startIndex: number; endIndex: number; overscan: number; count: number }

const fake = vi.hoisted(() => ({
  range: null as null | { startIndex: number; endIndex: number; overscan: number; count: number },
  options: null as any,
  calls: [] as string[]
}))

const defaultRange = vi.hoisted(() => (range: Range) => {
  const start = Math.max(range.startIndex - range.overscan, 0)
  const end = Math.min(range.endIndex + range.overscan, range.count - 1)
  return Array.from({ length: end - start + 1 }, (_, i) => start + i)
})

vi.mock('@tanstack/react-virtual', () => ({
  defaultRangeExtractor: defaultRange,
  useVirtualizer: (options: any) => {
    fake.options = options
    return {
      isScrolling: false,
      getVirtualItems: () => {
        const range = fake.range ?? { startIndex: 0, endIndex: 3, overscan: 0, count: options.count }
        const indexes = (options.rangeExtractor ?? defaultRange)(range)
        return indexes.map((index: number) => ({
          index,
          key: `k${index}`,
          start: index * 30,
          size: 30,
          end: index * 30 + 30
        }))
      },
      getTotalSize: () => options.count * 30,
      measure: () => fake.calls.push('measure'),
      scrollToIndex: (index: number, opts?: unknown) =>
        fake.calls.push(`scrollToIndex ${index} ${JSON.stringify(opts)}`),
      measureElement: () => undefined
    }
  }
}))

import { DynamicVirtualList, type DynamicVirtualListRef } from '..'

const list = Array.from({ length: 10 }, (_, i) => ({ id: i, kind: i % 4 === 0 ? 'group' : 'row', name: `Row ${i}` }))
const isGroup = (index: number) => list[index].kind === 'group'

const rendered = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[data-index]')).map((el) => Number((el as HTMLElement).dataset.index))
/** Inline style declarations, sorted, so the order they were written in does not matter. */
const declarations = (style: string | null | undefined) =>
  (style ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .sort()
    .join('; ')
const styleOf = (element: Element | null) => (element ? declarations(element.getAttribute('style')) : undefined)
const rowStyle = (container: HTMLElement, index: number) => styleOf(container.querySelector(`[data-index="${index}"]`))
/** The list as the model and provider lists use it: rows with group headers. */
const renderGroups = () =>
  render(
    <DynamicVirtualList list={list} estimateSize={() => 30} isSticky={isGroup}>
      {(item) => item.name}
    </DynamicVirtualList>
  )

beforeEach(() => {
  fake.range = null
  fake.options = null
  fake.calls = []
})

afterEach(() => cleanup())

describe('DynamicVirtualList', () => {
  it('asks the virtualizer for the whole list with the caller overscan', () => {
    const estimate = vi.fn(() => 30)
    render(
      <DynamicVirtualList list={list} estimateSize={estimate} overscan={5}>
        {(item) => <span>{item.name}</span>}
      </DynamicVirtualList>
    )
    expect(fake.options.count).toBe(10)
    expect(fake.options.estimateSize).toBe(estimate)
    expect(fake.options.overscan).toBe(5)
    expect(fake.options.rangeExtractor).toBeUndefined()
    expect(fake.options.getScrollElement()).toBe(document.querySelector('.dynamic-virtual-list'))
    expect(() => fake.options.onChange?.({ isScrolling: true }, true)).not.toThrow()
  })

  it('renders the rows the virtualizer returns, offset by their start', () => {
    const view = render(
      <DynamicVirtualList list={list} estimateSize={() => 30} itemContainerStyle={{ padding: '4px 0' }}>
        {(item, index) => (
          <span data-testid="row">
            {index}:{item.name}
          </span>
        )}
      </DynamicVirtualList>
    )
    const scroller = view.container.firstElementChild as HTMLElement
    expect(scroller.className).toContain('dynamic-virtual-list')
    expect(scroller.getAttribute('role')).toBe('region')
    expect(scroller.getAttribute('aria-hidden')).toBe('false')
    expect(styleOf(scroller)).toBe(declarations('overflow: auto; height: 100%;'))
    const inner = scroller.firstElementChild as HTMLElement
    expect(styleOf(inner)).toBe(declarations('position: relative; width: 100%; height: 300px;'))
    expect(Array.from(view.container.querySelectorAll('[data-testid="row"]')).map((el) => el.textContent)).toEqual([
      '0:Row 0',
      '1:Row 1',
      '2:Row 2',
      '3:Row 3'
    ])
    expect(rowStyle(view.container, 2)).toMatchSnapshot()
  })

  it('sizes and styles the scroller', () => {
    const view = render(
      <DynamicVirtualList
        list={list}
        estimateSize={() => 30}
        size={240}
        scrollerStyle={{ padding: 8, maxHeight: '420px', pointerEvents: 'none' }}>
        {(item) => item.name}
      </DynamicVirtualList>
    )
    expect(styleOf(view.container.firstElementChild)).toBe(
      declarations('overflow: auto; height: 240px; padding: 8px; max-height: 420px; pointer-events: none;')
    )
    view.rerender(
      <DynamicVirtualList list={list} estimateSize={() => 30} size="100%" scrollerStyle={{ overflow: 'hidden' }}>
        {(item) => item.name}
      </DynamicVirtualList>
    )
    expect(styleOf(view.container.firstElementChild)).toBe(declarations('overflow: hidden; height: 100%;'))
  })

  it('adds the last group row above the visible range', () => {
    const extracted = (range: Range) => {
      fake.range = range
      const view = renderGroups()
      const indexes = rendered(view.container)
      view.unmount()
      return indexes
    }
    expect(extracted({ startIndex: 6, endIndex: 7, overscan: 0, count: 10 })).toEqual([4, 6, 7])
    expect(extracted({ startIndex: 2, endIndex: 3, overscan: 1, count: 10 })).toEqual([0, 1, 2, 3, 4])
    expect(extracted({ startIndex: 0, endIndex: 1, overscan: 0, count: 10 })).toEqual([0, 1])
    expect(extracted({ startIndex: 9, endIndex: 9, overscan: 0, count: 10 })).toEqual([8, 9])
  })

  it('pins that group row and lays out the rest', () => {
    fake.range = { startIndex: 5, endIndex: 7, overscan: 0, count: 10 }
    const view = renderGroups()
    expect(rendered(view.container)).toEqual([4, 5, 6, 7])
    expect(rowStyle(view.container, 4)).toMatchSnapshot('pinned group row')
    expect(rowStyle(view.container, 5)).toMatchSnapshot('row after the pinned group')
  })

  it('lets clicks through only below the pinned rows', () => {
    // scrolled just past group 0: rows 1-3 are visible, group 0 is pinned over them
    fake.range = { startIndex: 1, endIndex: 3, overscan: 0, count: 10 }
    const view = renderGroups()
    expect(rendered(view.container)).toEqual([0, 1, 2, 3])
    expect(rowStyle(view.container, 0)).toMatchSnapshot('pinned first group')
    expect(rowStyle(view.container, 1)).toMatchSnapshot('first row')
  })

  it('marks group rows that are not pinned', () => {
    const view = renderGroups()
    expect(rowStyle(view.container, 0)).toMatchSnapshot()
    expect(rowStyle(view.container, 1)).toMatchSnapshot()
  })

  it('lets its ref measure and scroll', () => {
    // eslint-disable-next-line @eslint-react/no-create-ref -- the test holds the ref outside any component
    const ref = createRef<DynamicVirtualListRef>()
    render(
      <DynamicVirtualList ref={ref} list={list} estimateSize={() => 30}>
        {(item) => item.name}
      </DynamicVirtualList>
    )
    ref.current!.measure()
    ref.current!.scrollToIndex(3, { align: 'center' })
    ref.current!.scrollToIndex(5, { align: 'auto' })
    expect(fake.calls).toEqual(['measure', 'scrollToIndex 3 {"align":"center"}', 'scrollToIndex 5 {"align":"auto"}'])
  })
})
