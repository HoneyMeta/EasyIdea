import pako from 'pako'
import { describe, expect, it } from 'vitest'

import {
  buildCanvasEdgeStyle,
  buildCanvasShapeStyle,
  CANVAS_SHAPE_NAMES,
  canvasAddEdge,
  canvasAddImage,
  canvasAddShape,
  canvasAlign,
  canvasAudit,
  canvasClear,
  canvasDistribute,
  canvasInspect,
  canvasLabelToPlainLines,
  canvasUpdateCell,
  canvasZOrder,
  withCanvasLock
} from '../datahubCanvasModel'

describe('datahubCanvasModel', () => {
  it('adds shapes with ported style mapping and inspects them', () => {
    const step1 = canvasAddShape('', {
      id: 'node_a',
      label: '输入层',
      shape: 'rounded',
      x: 40,
      y: 40,
      width: 160,
      height: 60
    })
    expect(step1.cell).toMatchObject({ id: 'node_a', type: 'vertex', label: '输入层' })
    expect(step1.cell.style).toContain('rounded=1')
    expect(step1.cell.style).toContain('fillColor=#dae8fc')

    const step2 = canvasAddShape(step1.xml, {
      id: 'node_b',
      label: 'Encoder',
      shape: 'ellipse',
      x: 300,
      y: 40,
      width: 140,
      height: 70,
      fill_color: '#ffe6cc',
      stroke_width: 2
    })
    expect(step2.cell.style).toContain('ellipse')
    expect(step2.cell.style).toContain('fillColor=#ffe6cc')
    expect(step2.cell.style).toContain('strokeWidth=2')

    const inspected = canvasInspect(step2.xml)
    expect(inspected.total).toBe(2)
    expect(inspected.cells.map((cell) => cell.id)).toEqual(['node_a', 'node_b'])
  })

  it('rejects duplicate ids and edges with missing endpoints', () => {
    const base = canvasAddShape('', { id: 'n1', x: 0, y: 0, width: 100, height: 40 })
    expect(() => canvasAddShape(base.xml, { id: 'n1', x: 10, y: 10, width: 50, height: 30 })).toThrow(/already exists/)
    expect(() => canvasAddEdge(base.xml, { id: 'e1', source: 'n1', target: 'missing' })).toThrow(
      /Missing edge endpoint: missing/
    )
  })

  it('adds edges with waypoints and updates cells in place', () => {
    let xml = canvasAddShape('', { id: 'n1', x: 0, y: 0, width: 100, height: 40 }).xml
    xml = canvasAddShape(xml, { id: 'n2', x: 240, y: 0, width: 100, height: 40 }).xml

    const withEdge = canvasAddEdge(xml, {
      id: 'e1',
      source: 'n1',
      target: 'n2',
      label: '数据流',
      dashed: true,
      waypoints: [{ x: 170, y: 90 }]
    })
    expect(withEdge.cell).toMatchObject({ id: 'e1', type: 'edge', source: 'n1', target: 'n2' })
    expect(withEdge.cell.style).toContain('dashed=1')
    expect(withEdge.xml).toContain('mxPoint')

    const updated = canvasUpdateCell(withEdge.xml, { id: 'n1', label: '改名', x: 20, width: 120 })
    expect(updated.cell.label).toBe('改名')
    expect(updated.cell.geometry).toMatchObject({ x: 20, width: 120 })

    const inspected = canvasInspect(updated.xml)
    expect(inspected.cells.find((cell) => cell.id === 'e1')?.type).toBe('edge')
  })

  it('adds image cells and truncates embedded image data in summaries', () => {
    const longDataUri = `data:image/svg+xml,${'%3Csvg%3E'.repeat(5000)}`
    const withImage = canvasAddImage('', {
      id: 'img_flower',
      x: 40,
      y: 40,
      width: 120,
      height: 90,
      imageSource: longDataUri
    })
    expect(withImage.cell).toMatchObject({ id: 'img_flower', type: 'vertex' })
    // 必须保持图片自身宽高比（imageAspect=0 会拉伸变形）
    expect(withImage.cell.style).toContain('imageAspect=1')
    // 摘要中的内嵌图片数据必须被截断，避免撑爆模型上下文
    expect(withImage.cell.style).toContain('image=<embedded-image-data>')
    expect(withImage.cell.style.length).toBeLessThan(300)
    // 但画布 XML 内必须保留完整图片数据
    expect(withImage.xml).toContain('%3Csvg%3E')

    const inspected = canvasInspect(withImage.xml)
    expect(inspected.cells[0].style).toContain('image=<embedded-image-data>')

    // 图片图元可与形状/连线共存，且可被 update 移动
    const moved = canvasUpdateCell(withImage.xml, { id: 'img_flower', x: 200, width: 150 })
    expect(moved.cell.geometry).toMatchObject({ x: 200, width: 150 })

    expect(() =>
      canvasAddImage(withImage.xml, { id: 'img_flower', x: 0, y: 0, width: 10, height: 10, imageSource: 'x' })
    ).toThrow(/already exists/)
    expect(() => canvasAddImage('', { id: 'img_2', x: 0, y: 0, width: 10, height: 10, imageSource: '' })).toThrow(
      /imageSource/
    )
  })

  it('transparently decompresses legacy compressed diagrams and writes back uncompressed', () => {
    const innerXml =
      '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>' +
      '<mxCell id="legacy" vertex="1" parent="1" style="rounded=1;" value="旧图元">' +
      '<mxGeometry x="10" y="10" width="80" height="40" as="geometry"/></mxCell></root></mxGraphModel>'
    const deflated = pako.deflateRaw(new TextEncoder().encode(encodeURIComponent(innerXml)))
    const compressed = btoa(String.fromCharCode(...deflated))
    const xml = `<mxfile><diagram id="p1" name="Page-1">${compressed}</diagram></mxfile>`

    // 旧图表压缩存储的画布必须能被读取，而不是抛"无法读取图元清单"
    const inspected = canvasInspect(xml)
    expect(inspected.total).toBe(1)
    expect(inspected.cells[0].id).toBe('legacy')

    // 增量绘制保留旧图元，且写回的是未压缩 XML（等于永久规范化）
    const added = canvasAddShape(xml, { id: 'n_new', x: 120, y: 10, width: 80, height: 40 })
    expect(added.xml).toContain('legacy')
    expect(added.xml).toContain('n_new')
    expect(added.xml).toContain('<mxGraphModel>')
    expect(added.xml).not.toContain(compressed)
  })

  it('clears content cells while keeping the canvas structure valid', () => {
    let xml = canvasAddShape('', { id: 'n1', x: 0, y: 0, width: 100, height: 40 }).xml
    xml = canvasAddShape(xml, { id: 'n2', x: 200, y: 0, width: 100, height: 40 }).xml

    const cleared = canvasClear(xml)
    expect(cleared.removed).toBe(2)
    expect(canvasInspect(cleared.xml).total).toBe(0)

    // 清空后仍可继续绘制
    const again = canvasAddShape(cleared.xml, { id: 'n3', x: 0, y: 0, width: 80, height: 40 })
    expect(again.cell.id).toBe('n3')
  })

  it('builds edge styles with anchors and arrows', () => {
    const style = buildCanvasEdgeStyle({
      id: 'e',
      source: 'a',
      target: 'b',
      color: '#ff0000',
      start_arrow: 'oval',
      exit_x: 1,
      entry_x: 0
    })
    expect(style).toContain('strokeColor=#ff0000')
    expect(style).toContain('startArrow=oval')
    expect(style).toContain('exitX=1')
    expect(style).toContain('entryX=0')

    const textStyle = buildCanvasShapeStyle({ id: 't', shape: 'text', x: 0, y: 0, width: 10, height: 10 })
    expect(textStyle).toContain('text;strokeColor=none')
  })

  it('rejects unknown shape names with the list of supported shapes instead of drawing a rounded rect', () => {
    expect(() => canvasAddShape('', { id: 'n_star', shape: 'starburst', x: 0, y: 0, width: 80, height: 40 })).toThrow(
      /Unknown shape "starburst".*supported shapes: .*rectangle.*swimlane/
    )
    // 未传 shape 仍默认圆角矩形；传完整 style 时不校验形状名
    expect(canvasAddShape('', { id: 'n_default', x: 0, y: 0, width: 80, height: 40 }).cell.style).toContain('rounded=1')
    expect(
      canvasAddShape('', {
        id: 'n_custom',
        shape: 'whatever',
        style: 'shape=mxgraph.basic.star;',
        x: 0,
        y: 0,
        width: 40,
        height: 40
      }).cell.style
    ).toContain('mxgraph.basic.star')
    // 新增的内置形状可用；原型链上的名字不能被当成形状
    for (const shape of ['trapezoid', 'document', 'note']) {
      expect(CANVAS_SHAPE_NAMES).toContain(shape)
      expect(() => canvasAddShape('', { id: `n_${shape}`, shape, x: 0, y: 0, width: 80, height: 40 })).not.toThrow()
    }
    expect(() => canvasAddShape('', { id: 'n_proto', shape: 'toString', x: 0, y: 0, width: 80, height: 40 })).toThrow(
      /Unknown shape/
    )
  })

  it('serializes read-modify-write tasks on the same canvas so parallel draws do not lose shapes', async () => {
    let stored = ''
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    const drawOne = (id: string, x: number) =>
      withCanvasLock('canvas:item-1', async () => {
        const snapshot = stored // 读一次 XML
        await sleep(5) // 模拟逐步绘制的延迟
        stored = canvasAddShape(snapshot, { id, x, y: 0, width: 60, height: 30 }).xml
        return id
      })

    const results = await Promise.all([drawOne('a', 0), drawOne('b', 100), drawOne('c', 200)])
    expect(results).toEqual(['a', 'b', 'c'])
    expect(canvasInspect(stored).cells.map((cell) => cell.id)).toEqual(['a', 'b', 'c'])

    // 前一个任务失败不会卡死队列，不同画布互不阻塞
    const failed = withCanvasLock('canvas:item-1', async () => {
      throw new Error('boom')
    })
    await expect(failed).rejects.toThrow('boom')
    await expect(withCanvasLock('canvas:item-1', async () => 'after-failure')).resolves.toBe('after-failure')
    await expect(withCanvasLock('canvas:item-2', async () => 'other-canvas')).resolves.toBe('other-canvas')
  })

  it('aligns, distributes and re-stacks cells exactly', () => {
    let xml = canvasAddShape('', { id: 'a', x: 10, y: 5, width: 40, height: 20 }).xml
    xml = canvasAddShape(xml, { id: 'b', x: 70, y: 18, width: 60, height: 30 }).xml
    xml = canvasAddShape(xml, { id: 'c', x: 300, y: 2, width: 40, height: 20 }).xml

    const geometryOf = (source: string) =>
      Object.fromEntries(canvasInspect(source).cells.map((cell) => [cell.id, cell.geometry]))

    const top = geometryOf(canvasAlign(xml, { ids: ['a', 'b', 'c'], align: 'top' }).xml)
    expect([top.a?.y, top.b?.y, top.c?.y]).toEqual([2, 2, 2])
    const middle = geometryOf(canvasAlign(xml, { ids: ['a', 'b'], align: 'middle' }).xml)
    // 外接框 y∈[5,48]，中线 26.5
    expect(middle.a?.y).toBe(16.5)
    expect(middle.b?.y).toBe(11.5)

    const spread = geometryOf(canvasDistribute(xml, { ids: ['c', 'a', 'b'], axis: 'horizontal' }).xml)
    // 首尾不动，总跨度 10..340，宽度和 140，两个间隙各 95
    expect([spread.a?.x, spread.b?.x, spread.c?.x]).toEqual([10, 145, 300])

    expect(() => canvasAlign(xml, { ids: ['a'], align: 'left' })).toThrow(/至少 2 个/)
    expect(() => canvasDistribute(xml, { ids: ['a', 'missing', 'b'], axis: 'vertical' })).toThrow(/Cell not found/)

    const order = (source: string) => canvasInspect(source).cells.map((cell) => cell.id)
    expect(order(canvasZOrder(xml, { id: 'a', action: 'front' }).xml)).toEqual(['b', 'c', 'a'])
    expect(order(canvasZOrder(xml, { id: 'c', action: 'back' }).xml)).toEqual(['c', 'a', 'b'])
    expect(order(canvasZOrder(xml, { id: 'a', action: 'forward' }).xml)).toEqual(['b', 'a', 'c'])
    expect(order(canvasZOrder(xml, { id: 'b', action: 'backward' }).xml)).toEqual(['b', 'a', 'c'])
    expect(() => canvasZOrder(xml, { id: 'a', action: 'sideways' as never })).toThrow(/Unsupported z_order/)
  })

  it('audit passes a clean figure and only checks page bounds when they are known', () => {
    let xml = canvasAddShape('', { id: 'n1', label: 'Input', x: 20, y: 20, width: 120, height: 50 }).xml
    xml = canvasAddShape(xml, { id: 'n2', label: 'Output', x: 260, y: 20, width: 120, height: 50 }).xml
    xml = canvasAddEdge(xml, { id: 'e1', source: 'n1', target: 'n2', style: 'endArrow=block;html=1;' }).xml

    const audit = canvasAudit(xml)
    expect(audit.passed).toBe(true)
    expect(audit.findings).toEqual([])
    expect(audit.checked).toMatchObject({ vertices: 2, edges: 1, pageBounds: null })
    expect(audit.notes.join('\n')).toContain('跳过越界检查')

    const bounded = canvasAudit(xml, { pageBounds: { width: 300, height: 200 } })
    expect(bounded.passed).toBe(false)
    expect(bounded.findings).toEqual([
      expect.objectContaining({ category: 'off_page', severity: 'hard', objects: ['n2'] })
    ])
  })

  it('audit flags text that cannot fit its cell', () => {
    const xml = canvasAddShape('', {
      id: 'tight',
      label: '多尺度时空注意力融合模块（含残差与归一化）',
      x: 0,
      y: 0,
      width: 60,
      height: 24,
      font_size: 14
    }).xml
    const audit = canvasAudit(xml)
    expect(audit.findings).toEqual([
      expect.objectContaining({ category: 'text_overflow', severity: 'hard', objects: ['tight'] })
    ])

    const roomy = canvasAddShape('', { id: 'roomy', label: 'Encoder', x: 0, y: 0, width: 120, height: 40 }).xml
    expect(canvasAudit(roomy).findings).toEqual([])
    expect(canvasLabelToPlainLines('A<br>B&nbsp;&amp;&nbsp;C<div>D</div>', true)).toEqual(['A', 'B & C', 'D'])
  })

  it('audit flags straight connectors crossing unrelated shapes and arrowheads landing inside them', () => {
    let xml = canvasAddShape('', { id: 'src', label: 'A', x: 0, y: 0, width: 80, height: 40 }).xml
    xml = canvasAddShape(xml, { id: 'dst', label: 'B', x: 400, y: 0, width: 80, height: 40 }).xml
    xml = canvasAddShape(xml, { id: 'blocker', label: 'C', x: 200, y: 0, width: 80, height: 40 }).xml
    // 包住全部节点的背景面板不算"无关图形"
    xml = canvasAddShape(xml, { id: 'panel', shape: 'rectangle', x: -20, y: -20, width: 540, height: 200 }).xml
    xml = canvasAddEdge(xml, { id: 'e_straight', source: 'src', target: 'dst', style: 'endArrow=block;html=1;' }).xml

    const crossing = canvasAudit(xml)
    expect(crossing.findings).toEqual([
      expect.objectContaining({ category: 'connector_crossing', severity: 'hard', objects: ['e_straight', 'blocker'] })
    ])

    // 默认正交连线无拐点 → 近似路由，只报 warning
    let ortho = canvasAddShape('', { id: 'src', x: 0, y: 0, width: 80, height: 40 }).xml
    ortho = canvasAddShape(ortho, { id: 'dst', x: 400, y: 200, width: 80, height: 40 }).xml
    ortho = canvasAddShape(ortho, { id: 'mid', x: 200, y: 90, width: 80, height: 60 }).xml
    ortho = canvasAddEdge(ortho, { id: 'e_ortho', source: 'src', target: 'dst' }).xml
    const approx = canvasAudit(ortho)
    expect(approx.passed).toBe(true)
    expect(approx.findings).toEqual([
      expect.objectContaining({ category: 'connector_crossing', severity: 'warning', objects: ['e_ortho', 'mid'] })
    ])
    expect(approx.notes.join('\n')).toContain('近似路由')

    // 箭头终点用 entry 锚点扎进了叠在目标上的无关图形
    let intrusion = canvasAddShape('', { id: 'src', x: 0, y: 100, width: 80, height: 40 }).xml
    intrusion = canvasAddShape(intrusion, { id: 'dst', x: 300, y: 100, width: 100, height: 40 }).xml
    intrusion = canvasAddShape(intrusion, { id: 'badge', label: 'x', x: 290, y: 105, width: 30, height: 30 }).xml
    intrusion = canvasAddEdge(intrusion, {
      id: 'e_in',
      source: 'src',
      target: 'dst',
      style: 'endArrow=block;html=1;',
      entry_x: 0.1,
      entry_y: 0.5
    }).xml
    const intruded = canvasAudit(intrusion)
    expect(intruded.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ category: 'arrowhead_intrusion', severity: 'hard', objects: ['e_in', 'badge'] })
      ])
    )
    expect(intruded.passed).toBe(false)
  })
})
