import { describe, expect, it } from 'vitest'

import type { ElkInput } from '../elk-layout'
import { applyElkLayout } from '../elk-layout'
import { ELK_DEFAULT_LAYOUT_OPTIONS } from '../layout'

const byId = (input: ElkInput) => new Map(input.children.map((c) => [c.id, c]))

describe('applyElkLayout', () => {
  it("lays out a chain top-down with ELK's padding and spacing", async () => {
    const { positioned, issues } = await applyElkLayout({
      id: 'root',
      layoutOptions: ELK_DEFAULT_LAYOUT_OPTIONS,
      children: [
        { id: 'a', width: 100, height: 40 },
        { id: 'b', width: 100, height: 40 },
        { id: 'c', width: 100, height: 40 }
      ],
      edges: [
        { id: 'e1', sources: ['a'], targets: ['b'] },
        { id: 'e2', sources: ['b'], targets: ['c'] }
      ]
    })

    expect(issues).toEqual([])
    expect(positioned.edges).toHaveLength(2)
    const nodes = byId(positioned)
    const [a, b, c] = ['a', 'b', 'c'].map((id) => nodes.get(id)!)
    // top-left corners, offset by the padding [top=40,left=20]
    expect(a.x).toBe(20)
    expect(a.y).toBe(40)
    // layers are 80 apart (nodeNodeBetweenLayers)
    expect(b.y! - (a.y! + a.height!)).toBe(80)
    expect(c.y! - (b.y! + b.height!)).toBe(80)
    expect(b.width).toBe(100)
    expect(b.height).toBe(40)
  })

  it('honours elk.direction RIGHT and fills missing sizes', async () => {
    const { positioned, issues } = await applyElkLayout({
      id: 'root',
      layoutOptions: { ...ELK_DEFAULT_LAYOUT_OPTIONS, 'elk.direction': 'RIGHT' },
      children: [{ id: 'a' }, { id: 'b', width: 50, height: 50 }],
      edges: [{ id: 'e1', sources: ['a'], targets: ['b'] }]
    })

    expect(issues.map((i) => i.category)).toEqual(['elk-missing-dimensions'])
    const nodes = byId(positioned)
    const a = nodes.get('a')!
    const b = nodes.get('b')!
    expect(a.width).toBeGreaterThan(0)
    expect(b.x!).toBeGreaterThanOrEqual(a.x! + a.width!)
  })

  it('keeps unconnected nodes apart and sizes compound nodes to their children', async () => {
    const { positioned } = await applyElkLayout({
      id: 'root',
      layoutOptions: ELK_DEFAULT_LAYOUT_OPTIONS,
      children: [
        { id: 'x', width: 60, height: 30 },
        { id: 'y', width: 60, height: 30 },
        {
          id: 'group',
          width: 10,
          height: 10,
          children: [
            { id: 'g1', width: 100, height: 20 },
            { id: 'g2', width: 100, height: 20 }
          ]
        }
      ],
      edges: [{ id: 'inner', sources: ['g1'], targets: ['g2'] }]
    })

    const nodes = byId(positioned)
    const x = nodes.get('x')!
    const y = nodes.get('y')!
    const overlap =
      x.x! < y.x! + y.width! && y.x! < x.x! + x.width! && x.y! < y.y! + y.height! && y.y! < x.y! + x.height!
    expect(overlap).toBe(false)

    const group = nodes.get('group')!
    const [g1, g2] = group.children!
    expect(g2.y!).toBeGreaterThan(g1.y!)
    expect(group.width!).toBeGreaterThanOrEqual(100)
    expect(group.height!).toBeGreaterThanOrEqual(g2.y! + g2.height!)
  })

  it('drops edges to unknown nodes instead of failing', async () => {
    const { positioned, issues } = await applyElkLayout({
      id: 'root',
      children: [{ id: 'a', width: 10, height: 10 }],
      edges: [{ id: 'e', sources: ['a'], targets: ['missing'] }]
    })

    expect(positioned.children).toHaveLength(1)
    expect(positioned.edges).toHaveLength(0)
    expect(issues.map((i) => i.category)).toContain('elk-orphan-edge')
  })
})
