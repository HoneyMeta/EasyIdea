import { describe, expect, it } from 'vitest'

import type { ActionTool } from '../index'
import { byPosition, slot } from '../index'

describe('slot', () => {
  it('gives the group and position of a tool', () => {
    expect(slot('copy')).toEqual({ id: 'copy', type: 'core', order: 11 })
    expect(slot('split-view')).toEqual({ id: 'split-view', type: 'quick', order: 10 })
    expect(slot('view-source')).toEqual({ id: 'view-source', type: 'core', order: 12 })
  })
})

describe('byPosition', () => {
  it('orders tools from the highest order to the lowest without changing the list it got', () => {
    const tools = (['download', 'expand', 'copy', 'view-source'] as const).map(
      (id) => ({ ...slot(id), icon: null }) as ActionTool
    )
    expect(byPosition(tools).map((tool) => tool.id)).toEqual(['expand', 'view-source', 'copy', 'download'])
    expect(tools.map((tool) => tool.id)).toEqual(['download', 'expand', 'copy', 'view-source'])
  })
})
