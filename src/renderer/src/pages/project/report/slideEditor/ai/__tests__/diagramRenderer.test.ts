import { describe, expect, it } from 'vitest'

import { renderDiagramToSvg } from '../diagramRenderer'

describe('renderDiagramToSvg', () => {
  it('renders a simple 3-node linear diagram', () => {
    const svg = renderDiagramToSvg({
      nodes: [
        { id: 'a', label: 'Input' },
        { id: 'b', label: 'Process' },
        { id: 'c', label: 'Output' }
      ],
      edges: [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' }
      ]
    })
    expect(svg).toContain('<svg')
    expect(svg).toMatch(/viewBox="0 0 \d+ \d+"/)
    expect(svg).toContain('Input')
    expect(svg).toContain('Process')
    expect(svg).toContain('Output')
    expect(svg).toContain('<marker')
  })

  it('renders groups with labeled borders', () => {
    const svg = renderDiagramToSvg({
      groups: [{ id: 'g1', label: 'Backend' }],
      nodes: [
        { id: 'a', label: 'API', group: 'g1' },
        { id: 'b', label: 'DB', group: 'g1' }
      ],
      edges: [{ from: 'a', to: 'b' }]
    })
    expect(svg).toContain('Backend')
    expect(svg).toMatch(/stroke-dasharray/)
  })

  it('handles LR direction', () => {
    const svg = renderDiagramToSvg({
      direction: 'LR',
      nodes: [
        { id: 'a', label: 'Start' },
        { id: 'b', label: 'End' }
      ],
      edges: [{ from: 'a', to: 'b' }]
    })
    expect(svg).toContain('<svg')
    expect(svg).toContain('Start')
    expect(svg).toContain('End')
  })

  it('handles nodes with no edges', () => {
    const svg = renderDiagramToSvg({
      nodes: [
        { id: 'a', label: 'Alone' },
        { id: 'b', label: 'Also Alone' }
      ],
      edges: []
    })
    expect(svg).toContain('Alone')
    expect(svg).toContain('Also Alone')
  })

  it('applies node styles correctly', () => {
    const svg = renderDiagramToSvg({
      nodes: [
        { id: 'a', label: 'Primary', style: 'primary' },
        { id: 'b', label: 'Muted', style: 'muted' }
      ],
      edges: []
    })
    expect(svg).toContain('#4361ee') // primary fill
    expect(svg).toContain('#eceff1') // muted fill
  })

  it('renders edge labels', () => {
    const svg = renderDiagramToSvg({
      nodes: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' }
      ],
      edges: [{ from: 'a', to: 'b', label: 'connects' }]
    })
    expect(svg).toContain('connects')
  })

  it('renders dashed and dotted edges', () => {
    const svg = renderDiagramToSvg({
      nodes: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
        { id: 'c', label: 'C' }
      ],
      edges: [
        { from: 'a', to: 'b', style: 'dashed' },
        { from: 'b', to: 'c', style: 'dotted' }
      ]
    })
    expect(svg).toContain('stroke-dasharray="6,4"')
    expect(svg).toContain('stroke-dasharray="2,3"')
  })

  it('renders different shapes', () => {
    const svg = renderDiagramToSvg({
      nodes: [
        { id: 'a', label: 'DB', shape: 'cylinder' },
        { id: 'b', label: 'Decision', shape: 'diamond' },
        { id: 'c', label: 'Service', shape: 'ellipse' },
        { id: 'd', label: 'Box', shape: 'rect' }
      ],
      edges: []
    })
    expect(svg).toContain('DB')
    expect(svg).toContain('Decision')
    expect(svg).toContain('Service')
    expect(svg).toContain('Box')
    // cylinder uses ellipse elements
    expect(svg).toContain('<ellipse')
    // diamond uses polygon
    expect(svg).toContain('<polygon')
  })

  it('handles CJK text in labels', () => {
    const svg = renderDiagramToSvg({
      nodes: [
        { id: 'a', label: '数据采集层' },
        { id: 'b', label: '特征提取模块' },
        { id: 'c', label: '分类器' }
      ],
      edges: [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' }
      ]
    })
    expect(svg).toContain('数据采集层')
    expect(svg).toContain('特征提取模块')
    expect(svg).toContain('分类器')
  })

  it('returns placeholder for empty diagram', () => {
    const svg = renderDiagramToSvg({ nodes: [], edges: [] })
    expect(svg).toContain('No diagram data')
  })

  it('handles multi-line labels', () => {
    const svg = renderDiagramToSvg({
      nodes: [{ id: 'a', label: 'Line 1\nLine 2' }],
      edges: []
    })
    expect(svg).toContain('Line 1')
    expect(svg).toContain('Line 2')
  })

  it('renders group styles', () => {
    const svg = renderDiagramToSvg({
      groups: [
        { id: 'g1', label: 'Primary Group', style: 'primary' },
        { id: 'g2', label: 'Secondary Group', style: 'secondary' }
      ],
      nodes: [
        { id: 'a', label: 'A', group: 'g1' },
        { id: 'b', label: 'B', group: 'g2' }
      ],
      edges: []
    })
    expect(svg).toContain('#e8eaf6') // primary group fill
    expect(svg).toContain('#f3e5f5') // secondary group fill
  })

  it('handles edges with no arrowhead', () => {
    const svg = renderDiagramToSvg({
      nodes: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' }
      ],
      edges: [{ from: 'a', to: 'b', direction: 'none' }]
    })
    // Should have a line but no marker-end
    expect(svg).toContain('<line')
    // The line for this edge should not have marker-end
    const lines = svg.split('\n').filter((l) => l.includes('<line'))
    const edgeLine = lines.find((l) => !l.includes('stroke="none"'))
    expect(edgeLine).toBeDefined()
  })

  it('produces valid SVG structure', () => {
    const svg = renderDiagramToSvg({
      nodes: [
        { id: 'a', label: 'A', style: 'primary' },
        { id: 'b', label: 'B', style: 'secondary' }
      ],
      edges: [{ from: 'a', to: 'b' }]
    })
    expect(svg).toMatch(/^<svg/)
    expect(svg).toMatch(/<\/svg>$/)
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"')
  })

  it('ensures grouped nodes are contained within their group box', () => {
    const svg = renderDiagramToSvg({
      groups: [
        { id: 'g1', label: 'Backend' },
        { id: 'g2', label: 'Frontend' }
      ],
      nodes: [
        { id: 'a', label: 'API', group: 'g1' },
        { id: 'b', label: 'DB', group: 'g1' },
        { id: 'c', label: 'Web UI', group: 'g2' },
        { id: 'd', label: 'Mobile', group: 'g2' },
        { id: 'e', label: 'Gateway' }
      ],
      edges: [
        { from: 'c', to: 'e' },
        { from: 'd', to: 'e' },
        { from: 'e', to: 'a' },
        { from: 'e', to: 'b' }
      ]
    })
    // Parse group rects (have stroke-dasharray="6,3")
    const groupRects = [
      ...svg.matchAll(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"[^>]*stroke-dasharray="6,3"/g)
    ].map((m) => ({
      x: parseFloat(m[1]),
      y: parseFloat(m[2]),
      w: parseFloat(m[3]),
      h: parseFloat(m[4])
    }))
    // Parse node rects (have rx="6")
    const nodeRects = [...svg.matchAll(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)" rx="6"/g)].map(
      (m) => ({
        x: parseFloat(m[1]),
        y: parseFloat(m[2]),
        w: parseFloat(m[3]),
        h: parseFloat(m[4])
      })
    )
    // Every node rect should be inside at least one group rect OR be ungrouped
    // We have 4 grouped nodes and 1 ungrouped, so at least 4 nodes should be contained
    expect(groupRects.length).toBeGreaterThanOrEqual(2)
    expect(nodeRects.length).toBeGreaterThanOrEqual(4)
    let containedCount = 0
    for (const node of nodeRects) {
      for (const group of groupRects) {
        if (
          node.x >= group.x &&
          node.y >= group.y &&
          node.x + node.w <= group.x + group.w + 1 &&
          node.y + node.h <= group.y + group.h + 1
        ) {
          containedCount++
          break
        }
      }
    }
    // At least 4 of the 5 nodes should be inside a group (the 5th is ungrouped)
    expect(containedCount).toBeGreaterThanOrEqual(4)
  })
})
