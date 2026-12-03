/**
 * Characterisation of the sortable list as the tab bar and the MCP server list use it, and of
 * useDndReorder, which maps a reorder of a filtered list back onto the full list. Drags are driven
 * through the handlers Sortable gives dnd-kit. Recorded on the code inherited from the fork.
 */
import type * as DndCore from '@dnd-kit/core'
import { restrictToFirstScrollableAncestor, restrictToHorizontalAxis, restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { domShape } from '../../__tests__/helpers/domShape'

const context = vi.hoisted(() => ({ props: null as any }))

vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof DndCore>()
  return {
    ...actual,
    DndContext: (props: any) => {
      context.props = props
      return <actual.DndContext {...props} />
    }
  }
})

import { Sortable, useDndReorder } from '..'

type Item = { id: string; name: string }
const items: Item[] = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: `Item ${id.toUpperCase()}` }))

afterEach(() => {
  cleanup()
  context.props = null
  document.body.style.removeProperty('cursor')
})

function mountTabsLike(onSortEnd = vi.fn()) {
  const view = render(
    <Sortable
      items={items}
      itemKey="id"
      layout="list"
      horizontal
      gap={'6px'}
      onSortEnd={onSortEnd}
      className="tabs-sortable"
      renderItem={(item) => (
        <div>
          {item.name}
          <span data-no-dnd className="close-button">
            x
          </span>
        </div>
      )}
    />
  )
  return { view, onSortEnd }
}

describe('Sortable', () => {
  it('renders the items in a horizontal list', () => {
    const { view } = mountTabsLike()
    expect(domShape(view.container.firstElementChild)).toMatchSnapshot()
    expect(context.props.modifiers).toEqual([restrictToHorizontalAxis])
  })

  it('renders a vertical list restricted to its scroll container', () => {
    const view = render(
      <Sortable
        items={items}
        itemKey={(item) => item.id}
        onSortEnd={vi.fn()}
        layout="list"
        horizontal={false}
        listStyle={{ display: 'flex', flexDirection: 'column', width: '100%' }}
        itemStyle={{ width: '100%' }}
        gap="12px"
        restrictions={{ scrollableAncestor: true }}
        useDragOverlay
        showGhost
        renderItem={(item) => <article>{item.name}</article>}
      />
    )
    const list = view.container.firstElementChild as HTMLElement
    expect(list.dataset).toMatchObject({ layout: 'list', direction: 'vertical' })
    expect(list.style.flexDirection).toBe('column')
    expect((list.firstElementChild as HTMLElement).style.width).toBe('100%')
    expect(context.props.modifiers).toEqual([restrictToVerticalAxis, restrictToFirstScrollableAncestor])
  })

  it('reports where a dragged item was dropped', () => {
    const { onSortEnd } = mountTabsLike()
    act(() => context.props.onDragStart({ active: { id: 'b' } }))
    act(() => context.props.onDragEnd({ over: { id: 'd' } }))
    expect(onSortEnd).toHaveBeenCalledWith({ oldIndex: 1, newIndex: 3 })

    act(() => context.props.onDragStart({ active: { id: 'c' } }))
    act(() => context.props.onDragEnd({ over: { id: 'c' } }))
    act(() => context.props.onDragStart({ active: { id: 'c' } }))
    act(() => context.props.onDragEnd({ over: null }))
    act(() => context.props.onDragStart({ active: { id: 'a' } }))
    act(() => context.props.onDragCancel())
    expect(onSortEnd).toHaveBeenCalledTimes(1)
  })

  it('does not start a drag on controls marked data-no-dnd or inside popups', () => {
    const { view } = mountTabsLike()
    const pointer = context.props.sensors.find((entry: any) =>
      entry.sensor.activators?.some((activator: any) => activator.eventName === 'onPointerDown')
    )
    expect(pointer.options.activationConstraint).toEqual({ distance: 8 })
    const activate = (target: Element) =>
      pointer.sensor.activators[0].handler({ nativeEvent: { target } }, pointer.options)
    expect(activate(view.container.querySelector('.close-button')!)).toBe(false)
    expect(activate(view.container.querySelector('[data-index="0"]')!.firstElementChild!)).toBe(true)
    for (const popup of ['ant-dropdown', 'ant-select-dropdown', 'ant-popover', 'ant-tooltip', 'ant-modal']) {
      const host = document.createElement('div')
      host.className = popup
      const inner = document.createElement('button')
      host.appendChild(inner)
      document.body.appendChild(host)
      expect(activate(inner)).toBe(false)
    }
    const touch = context.props.sensors.find((entry: any) => entry.options?.activationConstraint?.delay)
    expect(touch.options.activationConstraint).toEqual({ delay: 100, tolerance: 5 })
    expect(context.props.sensors).toHaveLength(3)
  })
})

describe('useDndReorder', () => {
  type Row = { id: string }
  const all: Row[] = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }))

  /** The full-list orders produced by dropping items of `shown`, one per move. */
  function reorders(shown: Row[], moves: Array<[number, number]>, itemKey: 'id' | ((row: Row) => string) = 'id') {
    const updates: string[][] = []
    const hook = renderHook(() =>
      useDndReorder({
        originalList: all,
        filteredList: shown,
        itemKey,
        onUpdate: (rows) => updates.push(rows.map((row) => row.id))
      })
    )
    for (const [oldIndex, newIndex] of moves) hook.result.current.onSortEnd({ oldIndex, newIndex })
    return updates
  }

  it('moves the item within the full list', () => {
    expect(
      reorders(
        [all[1], all[3], all[4]],
        [
          [0, 2],
          [2, 0]
        ]
      )
    ).toEqual([
      ['a', 'c', 'd', 'e', 'b'],
      ['a', 'e', 'b', 'c', 'd']
    ])
  })

  it('does nothing when the item stays put', () => {
    expect(reorders(all, [[2, 2]])).toEqual([])
  })

  it('accepts a key function and falls back to the view index', () => {
    expect(reorders(all.slice(0, 2), [[0, 3]], (row) => row.id)).toEqual([['b', 'c', 'd', 'a', 'e']])
  })
})
