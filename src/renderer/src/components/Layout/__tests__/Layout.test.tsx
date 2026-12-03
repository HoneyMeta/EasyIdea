/**
 * The layout boxes, with the props their callers pass (gap, alignItems, justifyContent, mt, mb, p,
 * style): the computed CSS, and the layout props kept off the DOM element.
 */
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { Box, Center, HStack, VStack } from '..'

afterEach(() => cleanup())

const css = (element: Element | null) => window.getComputedStyle(element!)

describe('layout boxes', () => {
  it('Box defaults to an auto-sized, non-flexing, borderless box', () => {
    const box = render(<Box />).container.firstElementChild
    const style = css(box)
    const { width, height, flex, opacity, boxSizing, gap } = style
    expect({ width, height, flex, opacity, boxSizing, gap }).toEqual({
      width: 'auto',
      height: 'auto',
      flex: '0 0 auto',
      opacity: '1',
      boxSizing: 'border-box',
      gap: '0'
    })
  })

  it('Box turns numbers and bare numbers into px and keeps other units', () => {
    const box = render(<Box w={40} h="50%" gap="6" mt="12" mb={4} p="2px 4px" borderRadius="8" left="auto" />).container
      .firstElementChild
    const style = css(box)
    expect([
      style.width,
      style.height,
      style.gap,
      style.marginTop,
      style.marginBottom,
      style.padding,
      style.borderRadius
    ]).toEqual(['40px', '50%', '6px', '12px', '4px', '2px 4px', '8px'])
  })

  it('HStack and VStack are flex rows and columns aligned to the start', () => {
    const row = css(render(<HStack gap={6} />).container.firstElementChild)
    const column = css(render(<VStack />).container.firstElementChild)
    expect([row.display, row.flexDirection, row.justifyContent, row.alignItems, row.gap]).toEqual([
      'flex',
      'row',
      'flex-start',
      'flex-start',
      '6px'
    ])
    expect(column.flexDirection).toBe('column')
  })

  it('aligns as asked, and Center centres both ways', () => {
    const row = css(render(<HStack alignItems="center" justifyContent="space-between" />).container.firstElementChild)
    expect([row.alignItems, row.justifyContent]).toEqual(['center', 'space-between'])
    const centre = css(render(<Center />).container.firstElementChild)
    expect([centre.alignItems, centre.justifyContent]).toEqual(['center', 'center'])
  })

  it('keeps the layout props off the element but passes the rest on', () => {
    const element = render(
      <HStack alignItems="center" gap={4} mt={2} style={{ color: 'red' }} data-x="1" className="row">
        x
      </HStack>
    ).container.firstElementChild as HTMLElement
    expect(element.getAttribute('alignitems')).toBeNull()
    expect(element.getAttribute('gap')).toBeNull()
    expect(element.dataset.x).toBe('1')
    expect(element.className).toContain('row')
    expect(element.style.color).toBe('red')
  })
})
