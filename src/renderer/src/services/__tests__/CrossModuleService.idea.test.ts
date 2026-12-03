import { db } from '@renderer/databases'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('plotly.js-dist-min', () => ({
  default: {}
}))

import { CrossModuleService } from '../CrossModuleService'

describe('CrossModuleService idea mutation tools', () => {
  let maps = new Map<string, any>()
  let projects = new Map<string, any>()

  beforeEach(() => {
    maps = new Map<string, any>()
    projects = new Map<string, any>()
    vi.restoreAllMocks()

    vi.spyOn(db.idea_maps, 'get').mockImplementation((async (id) => maps.get(id as string)) as any)
    vi.spyOn(db.idea_maps, 'add').mockImplementation((async (value) => {
      maps.set((value as any).id, value)
      return (value as any).id
    }) as any)
    vi.spyOn(db.idea_maps, 'delete').mockImplementation((async (id) => {
      maps.delete(id as string)
    }) as any)
    vi.spyOn(db.idea_maps, 'where').mockImplementation(((field: string) => ({
      equals: (value: string) => ({
        toArray: async () =>
          Array.from(maps.values()).filter((map) => (field === 'projectId' ? map.projectId === value : false))
      })
    })) as any)
    vi.spyOn(db.projects, 'get').mockImplementation((async (id) => projects.get(id as string)) as any)
    vi.spyOn(db.idea_maps, 'update').mockImplementation((async (id, changes) => {
      const current = maps.get(id as string)
      if (!current) return 0
      maps.set(id as string, { ...current, ...(changes as Record<string, unknown>) })
      return 1
    }) as any)

    ;(window as any).api = {
      ...(window as any).api,
      ideamap: {
        create: vi.fn().mockResolvedValue(undefined),
        delete: vi.fn().mockResolvedValue(undefined),
        update: vi.fn().mockResolvedValue(undefined)
      }
    }
  })

  it('creates a default mind map for the project', async () => {
    projects.set('project-create', { id: 'project-create', name: 'Test Project' })

    const created = await CrossModuleService.ideaCreateMap('project-create')

    expect(created).toMatchObject({
      title: 'Map 1',
      mode: 'mindmap',
      rootNodeId: 'root',
      totalNodes: 1
    })
    expect(maps.get(created.id)).toBeTruthy()
    expect(JSON.parse(maps.get(created.id).nodesJson)).toEqual([
      expect.objectContaining({ id: 'root', data: expect.objectContaining({ label: 'Test Project' }) })
    ])
  })

  it('sets and clears the main branch on a real map', async () => {
    maps.set('map-main-branch', {
      id: 'map-main-branch',
      projectId: 'project-main-branch',
      nodesJson: JSON.stringify([
        { id: 'root', type: 'rootNode', position: { x: 400, y: 50 }, data: { label: 'root' } },
        { id: 'main', type: 'mindMapNode', position: { x: 0, y: 0 }, data: { label: 'main' } },
        { id: 'child', type: 'mindMapNode', position: { x: 0, y: 0 }, data: { label: 'child' } }
      ]),
      edgesJson: JSON.stringify([
        { id: 'e-root-main', source: 'root', target: 'main' },
        { id: 'e-main-child', source: 'main', target: 'child' }
      ]),
      mode: 'mindmap'
    })

    expect(await CrossModuleService.ideaSetMainBranch('map-main-branch', 'main')).toBe(true)

    const branchNodes = JSON.parse(maps.get('map-main-branch').nodesJson)
    expect(branchNodes.find((node: any) => node.id === 'root').data.isMainBranch).toBe(true)
    expect(branchNodes.find((node: any) => node.id === 'main').data.isMainBranch).toBe(true)
    expect(branchNodes.find((node: any) => node.id === 'child').data.isMainBranch).toBe(true)

    expect(await CrossModuleService.ideaSetMainBranch('map-main-branch', null)).toBe(true)

    const clearedNodes = JSON.parse(maps.get('map-main-branch').nodesJson)
    expect(clearedNodes.every((node: any) => node.data.isMainBranch === false)).toBe(true)
  })

  it('deletes a node together with its descendants', async () => {
    maps.set('map-1', {
      id: 'map-1',
      nodesJson: JSON.stringify([
        { id: 'root', data: { label: 'root' } },
        { id: 'child-1', data: { label: 'child-1' } },
        { id: 'child-2', data: { label: 'child-2' } },
        { id: 'grandchild-1', data: { label: 'grandchild-1' } }
      ]),
      edgesJson: JSON.stringify([
        { id: 'e-root-child-1', source: 'root', target: 'child-1' },
        { id: 'e-root-child-2', source: 'root', target: 'child-2' },
        { id: 'e-child-1-grandchild-1', source: 'child-1', target: 'grandchild-1' }
      ])
    })

    const ok = await CrossModuleService.ideaDeleteNode('map-1', 'child-1')

    expect(ok).toBe(true)
    const updated = maps.get('map-1')
    const nodes = JSON.parse(updated.nodesJson)
    const edges = JSON.parse(updated.edgesJson)
    expect(nodes.map((node: any) => node.id)).toEqual(['root', 'child-2'])
    expect(edges).toEqual([{ id: 'e-root-child-2', source: 'root', target: 'child-2' }])
  })

  it('refuses to delete the root node', async () => {
    maps.set('map-2', {
      id: 'map-2',
      nodesJson: JSON.stringify([{ id: 'root', data: { label: 'root' } }]),
      edgesJson: JSON.stringify([])
    })

    const ok = await CrossModuleService.ideaDeleteNode('map-2', 'root')

    expect(ok).toBe(false)
  })

  it('re-layouts sibling nodes after AI appends them', async () => {
    maps.set('map-3', {
      id: 'map-3',
      nodesJson: JSON.stringify([
        { id: 'root', type: 'rootNode', position: { x: 400, y: 50 }, data: { label: 'root' } },
        { id: 'main', type: 'mindMapNode', position: { x: 0, y: 0 }, data: { label: 'main' } }
      ]),
      edgesJson: JSON.stringify([{ id: 'e-root-main', source: 'root', target: 'main' }])
    })

    const childA = await CrossModuleService.ideaAddNode('map-3', 'main', { label: 'child-a' })
    const childB = await CrossModuleService.ideaAddNode('map-3', 'main', { label: 'child-b' })

    expect(childA).toBeTruthy()
    expect(childB).toBeTruthy()

    const updated = maps.get('map-3')
    const nodes = JSON.parse(updated.nodesJson)
    const edges = JSON.parse(updated.edgesJson)
    const firstChild = nodes.find((node: any) => node.id === childA)
    const secondChild = nodes.find((node: any) => node.id === childB)

    expect(firstChild).toBeTruthy()
    expect(secondChild).toBeTruthy()
    expect(firstChild.position).not.toEqual(secondChild.position)
    expect(
      [firstChild, secondChild].every((node) => Number.isFinite(node.position.x) && Number.isFinite(node.position.y))
    ).toBe(true)
    expect(edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: 'main', target: childA }),
        expect.objectContaining({ source: 'main', target: childB })
      ])
    )
  })

  it('does not create empty idea nodes', async () => {
    maps.set('map-empty-node', {
      id: 'map-empty-node',
      nodesJson: JSON.stringify([
        { id: 'root', type: 'rootNode', position: { x: 400, y: 50 }, data: { label: 'root' } }
      ]),
      edgesJson: JSON.stringify([])
    })

    const childId = await CrossModuleService.ideaAddNode('map-empty-node', 'root', {
      label: '',
      description: '',
      blocks: []
    })

    expect(childId).toBeNull()
    expect(JSON.parse(maps.get('map-empty-node').nodesJson)).toHaveLength(1)
    expect(JSON.parse(maps.get('map-empty-node').edgesJson)).toEqual([])
    expect(window.api.ideamap.update).not.toHaveBeenCalled()
  })

  it('normalizes escaped line breaks when adding and editing idea nodes', async () => {
    maps.set('map-normalize', {
      id: 'map-normalize',
      nodesJson: JSON.stringify([
        { id: 'root', type: 'rootNode', position: { x: 400, y: 50 }, data: { label: 'root' } }
      ]),
      edgesJson: JSON.stringify([])
    })

    const childId = await CrossModuleService.ideaAddNode('map-normalize', 'root', {
      label: '研究方向\\nA',
      description: '摘要：第一段\\n\\n代表依据：$\\nabla f(x)$'
    })

    expect(childId).toBeTruthy()

    let nodes = JSON.parse(maps.get('map-normalize').nodesJson)
    const child = nodes.find((node: any) => node.id === childId)
    expect(child.data.label).toBe('研究方向\nA')
    expect(child.data.description).toBe('摘要：第一段\n\n代表依据：$\\nabla f(x)$')

    await CrossModuleService.ideaEditNode('map-normalize', childId!, {
      description: '更新说明\\n- 要点一',
      annotation: '批注一\\n批注二'
    })

    nodes = JSON.parse(maps.get('map-normalize').nodesJson)
    const editedChild = nodes.find((node: any) => node.id === childId)
    expect(editedChild.data.description).toBe('更新说明\n- 要点一')
    expect(editedChild.data.annotation).toBe('批注一\n批注二')
  })

  it('serializes concurrent add_node mutations so no sibling is lost', async () => {
    maps.set('map-3b', {
      id: 'map-3b',
      nodesJson: JSON.stringify([
        { id: 'root', type: 'rootNode', position: { x: 400, y: 50 }, data: { label: 'root' } },
        { id: 'main', type: 'mindMapNode', position: { x: 0, y: 0 }, data: { label: 'main' } }
      ]),
      edgesJson: JSON.stringify([{ id: 'e-root-main', source: 'root', target: 'main' }])
    })

    const [childA, childB, childC] = await Promise.all([
      CrossModuleService.ideaAddNode('map-3b', 'main', { label: 'child-a' }),
      CrossModuleService.ideaAddNode('map-3b', 'main', { label: 'child-b' }),
      CrossModuleService.ideaAddNode('map-3b', 'main', { label: 'child-c' })
    ])

    expect(childA).toBeTruthy()
    expect(childB).toBeTruthy()
    expect(childC).toBeTruthy()

    const updated = maps.get('map-3b')
    const nodes = JSON.parse(updated.nodesJson)
    const edges = JSON.parse(updated.edgesJson)
    const childIds = [childA, childB, childC]

    expect(
      nodes
        .filter((node: any) => childIds.includes(node.id))
        .map((node: any) => node.id)
        .sort()
    ).toEqual([...childIds].sort())
    expect(
      edges
        .filter((edge: any) => edge.source === 'main')
        .map((edge: any) => edge.target)
        .sort()
    ).toEqual([...childIds].sort())
  })

  it('keeps root node in all-node summaries and sorts it first', async () => {
    maps.set('map-4', {
      id: 'map-4',
      projectId: 'project-4',
      nodesJson: JSON.stringify([
        { id: 'child-1', data: { label: 'child-1' } },
        { id: 'root', data: { label: 'root' } },
        { id: 'child-2', data: { label: 'child-2' } }
      ]),
      edgesJson: JSON.stringify([
        { id: 'e-root-child-1', source: 'root', target: 'child-1' },
        { id: 'e-root-child-2', source: 'root', target: 'child-2' }
      ])
    })

    const nodes = await CrossModuleService.ideaGetAllNodes('map-4')

    expect(nodes[0]).toMatchObject({ id: 'root', level: 0 })
    expect(nodes.map((node: any) => node.id)).toEqual(['root', 'child-1', 'child-2'])
  })

  it('synthesizes root for legacy maps and prepends it to main branch output', async () => {
    projects.set('project-5', { id: 'project-5', name: 'Legacy Root Project' })
    maps.set('map-5', {
      id: 'map-5',
      projectId: 'project-5',
      title: 'Legacy Map',
      nodesJson: JSON.stringify([{ id: 'branch-1', data: { label: 'branch-1', isMainBranch: true } }]),
      edgesJson: JSON.stringify([])
    })

    const branch = await CrossModuleService.ideaGetMainBranch('map-5')

    expect(branch[0]).toMatchObject({ id: 'root', label: 'Legacy Root Project' })
    expect(branch[1]).toMatchObject({ id: 'branch-1' })
  })

  it('reports stale main branch IDs without hiding aggregate nodes', async () => {
    maps.set('map-stale-main', {
      id: 'map-stale-main',
      projectId: 'project-stale-main',
      mainBranchNodeId: 'deleted-main',
      nodesJson: JSON.stringify([
        { id: 'root', type: 'rootNode', position: { x: 400, y: 50 }, data: { label: 'root' } },
        {
          id: 'aggregate-a',
          type: 'mindMapNode',
          position: { x: 0, y: 0 },
          data: {
            label: '聚合方向 A',
            blocks: [{ id: 'method', title: '核心方法', summary: '频带级方案' }],
            viewMode: 'detail'
          }
        },
        {
          id: 'aggregate-b',
          type: 'mindMapNode',
          position: { x: 0, y: 0 },
          data: {
            label: '聚合方向 B',
            blocks: [{ id: 'risk', title: '风险', summary: '部署约束' }],
            viewMode: 'detail'
          }
        }
      ]),
      edgesJson: JSON.stringify([
        { id: 'e-root-aggregate-a', source: 'root', target: 'aggregate-a' },
        { id: 'e-root-aggregate-b', source: 'root', target: 'aggregate-b' }
      ]),
      mode: 'mindmap'
    })

    const branch = await CrossModuleService.ideaGetMainBranch('map-stale-main')
    const status = await CrossModuleService.ideaGetMainBranchStatus('map-stale-main')

    expect(branch.map((node: any) => node.id)).toEqual(['root'])
    expect(status).toMatchObject({
      totalNodes: 3,
      nonRootNodeCount: 2,
      hasRootNode: true,
      hasMainBranch: false,
      rootOnly: false,
      mainBranchNodeId: 'deleted-main',
      mainBranchNodeExists: false,
      staleMainBranchNodeId: true,
      mainBranchState: 'stale'
    })
    expect(status.availableNodes.map((node: any) => node.id)).toEqual(['aggregate-a', 'aggregate-b'])
    expect(status.availableNodes[0].blocks).toEqual([
      expect.objectContaining({ id: 'method', title: '核心方法', summary: '频带级方案' })
    ])
    expect(status.message).toContain('主支路节点ID已失效')
    expect(await CrossModuleService.ideaHasMainBranch('map-stale-main')).toBe(false)
  })

  it('persists blocks through add/edit and exposes block detail', async () => {
    maps.set('map-blocks', {
      id: 'map-blocks',
      nodesJson: JSON.stringify([
        { id: 'root', type: 'rootNode', position: { x: 400, y: 50 }, data: { label: 'root' } }
      ]),
      edgesJson: JSON.stringify([])
    })

    const newNodeId = await CrossModuleService.ideaAddNode('map-blocks', 'root', {
      label: 'PA-Proto',
      description: '摘要：复合节点',
      blocks: [
        {
          id: 'method',
          title: '方法结构',
          summary: '两阶段训练',
          detail: '先源域预训练，再目标域校准。',
          children: [{ id: 'loss', title: '损失函数', summary: '对齐损失' }]
        }
      ]
    })

    expect(newNodeId).toBeTruthy()

    const nodeDetail = await CrossModuleService.ideaGetNodeDetail('map-blocks', newNodeId as string)
    expect(nodeDetail?.blocks).toHaveLength(1)
    expect(nodeDetail?.blocks?.[0]).toMatchObject({
      id: 'method',
      title: '方法结构',
      summary: '两阶段训练'
    })

    const blockDetail = await CrossModuleService.ideaGetBlockDetail('map-blocks', newNodeId as string, 'method')
    expect(blockDetail).toMatchObject({
      mapId: 'map-blocks',
      nodeId: newNodeId,
      nodeLabel: 'PA-Proto',
      blockId: 'method',
      blockNestingRule: expect.stringContaining('只允许一层')
    })
    expect(blockDetail?.blockPath?.map((item: any) => item.title)).toEqual(['方法结构'])
    expect(blockDetail?.block.detail).toContain('损失函数')

    await CrossModuleService.ideaEditNode('map-blocks', newNodeId as string, {
      blocks: [
        {
          id: 'method',
          title: '方法结构',
          summary: '更新概要',
          detail: '更新详情'
        }
      ]
    })

    const storedAfterEdit = JSON.parse(maps.get('map-blocks').nodesJson)
    expect(storedAfterEdit.find((node: any) => node.id === newNodeId).data.viewMode).toBe('detail')
    expect(storedAfterEdit.find((node: any) => node.id === newNodeId).data.blocks[0]).toMatchObject({
      summary: '更新概要',
      detail: '更新详情'
    })
  })

  it('merges edited blocks by id and preserves existing content for untouched placeholders', async () => {
    maps.set('map-block-merge', {
      id: 'map-block-merge',
      nodesJson: JSON.stringify([
        {
          id: 'root',
          type: 'rootNode',
          position: { x: 400, y: 50 },
          data: { label: 'root' }
        },
        {
          id: 'aggregate',
          type: 'mindMapNode',
          position: { x: 0, y: 0 },
          data: {
            label: 'A1',
            viewMode: 'detail',
            blocks: [
              { id: 'bg', title: '问题背景', summary: '旧背景概要', detail: '旧背景详情', color: '#111111' },
              { id: 'method', title: '核心方法', summary: '旧方法概要', detail: '旧方法详情', color: '#222222' },
              { id: 'data', title: '数据', summary: '旧数据概要', detail: '旧数据详情', color: '#333333' },
              { id: 'baseline', title: 'Baseline', summary: '旧基线概要', detail: '旧基线详情', color: '#444444' },
              { id: 'improvement', title: '改进点', summary: '旧改进概要', detail: '旧改进详情', color: '#555555' },
              { id: 'risk', title: '风险', summary: '旧风险概要', detail: '旧风险详情', color: '#666666' }
            ]
          }
        }
      ]),
      edgesJson: JSON.stringify([{ id: 'e-root-aggregate', source: 'root', target: 'aggregate' }])
    })

    await CrossModuleService.ideaEditNode('map-block-merge', 'aggregate', {
      blocks: [
        { id: 'bg', title: '问题背景', summary: '新背景概要', detail: '新背景详情' },
        { id: 'method', title: '核心方法', summary: '新方法概要', detail: '新方法详情' },
        { id: 'data', title: '数据', summary: '新数据概要', detail: '新数据详情' },
        { id: 'baseline', title: 'Baseline' },
        { id: 'improvement', title: '改进点', summary: '', detail: '' },
        { id: 'risk', title: '风险', summary: '', detail: '' }
      ]
    })

    const storedNodes = JSON.parse(maps.get('map-block-merge').nodesJson)
    const storedBlocks = storedNodes.find((node: any) => node.id === 'aggregate').data.blocks

    expect(storedBlocks).toHaveLength(6)
    expect(storedBlocks.find((block: any) => block.id === 'bg')).toMatchObject({
      summary: '新背景概要',
      detail: '新背景详情'
    })
    expect(storedBlocks.find((block: any) => block.id === 'method')).toMatchObject({
      summary: '新方法概要',
      detail: '新方法详情'
    })
    expect(storedBlocks.find((block: any) => block.id === 'data')).toMatchObject({
      summary: '新数据概要',
      detail: '新数据详情'
    })
    expect(storedBlocks.find((block: any) => block.id === 'baseline')).toMatchObject({
      summary: '旧基线概要',
      detail: '旧基线详情',
      color: '#444444'
    })
    expect(storedBlocks.find((block: any) => block.id === 'improvement')).toMatchObject({
      summary: '旧改进概要',
      detail: '旧改进详情',
      color: '#555555'
    })
    expect(storedBlocks.find((block: any) => block.id === 'risk')).toMatchObject({
      summary: '旧风险概要',
      detail: '旧风险详情',
      color: '#666666'
    })
  })

  it('splits a persisted block into real nodes and rewires block-handle edges', async () => {
    maps.set('map-split', {
      id: 'map-split',
      nodesJson: JSON.stringify([
        { id: 'root', type: 'rootNode', position: { x: 400, y: 50 }, data: { label: 'root' } },
        {
          id: 'paper',
          type: 'mindMapNode',
          position: { x: 0, y: 0 },
          data: {
            label: 'PA-Proto',
            blocks: [
              { id: 'method', title: '方法结构', detail: '完整方法', children: [{ id: 'loss', title: '损失函数' }] }
            ]
          }
        },
        { id: 'other', type: 'mindMapNode', position: { x: 0, y: 0 }, data: { label: 'other' } }
      ]),
      edgesJson: JSON.stringify([
        { id: 'e-root-paper', source: 'root', target: 'paper' },
        {
          id: 'e-paper-other',
          source: 'paper',
          target: 'other',
          sourceHandle: 'idea-block:method:source'
        }
      ])
    })

    const result = await CrossModuleService.ideaSplitBlock('map-split', 'paper', 'method')

    expect(result).toMatchObject({ success: true })
    expect(result.newNodeId).toBeTruthy()

    const storedNodes = JSON.parse(maps.get('map-split').nodesJson)
    const storedEdges = JSON.parse(maps.get('map-split').edgesJson)
    const splitNode = storedNodes.find((node: any) => node.id === result.newNodeId)

    expect(splitNode).toBeTruthy()
    expect(splitNode.data.label).toBe('方法结构')
    expect(splitNode.data.description).toContain('完整方法')
    expect(splitNode.data.description).toContain('损失函数')
    expect(storedNodes.find((node: any) => node.id === 'paper').data.blocks).toBeUndefined()
    expect(storedEdges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: 'root', target: 'paper' }),
        expect.objectContaining({ source: result.newNodeId, target: 'other' })
      ])
    )
  })
})
