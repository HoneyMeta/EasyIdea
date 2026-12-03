import { describe, expect, it } from 'vitest'

import { mergeIdeaBlocksForEdit, normalizeIdeaBlocks } from '../ideaBlocks'

describe('normalizeIdeaBlocks', () => {
  it('parses blocks passed as a JSON string', () => {
    const blocks = normalizeIdeaBlocks(
      '[{"id":"method","title":"方法结构","summary":"两阶段训练","detail":"先源域预训练，再目标域校准。"}]'
    )

    expect(blocks).toEqual([
      expect.objectContaining({
        id: 'method',
        title: '方法结构',
        summary: '两阶段训练',
        detail: '先源域预训练，再目标域校准。'
      })
    ])
  })

  it('merges edit payloads by block id without clearing existing content from empty placeholders', () => {
    const merged = mergeIdeaBlocksForEdit(
      [
        { id: 'bg', title: '问题背景', summary: '旧背景概要', detail: '旧背景详情', color: '#111111' },
        { id: 'method', title: '核心方法', summary: '旧方法概要', detail: '旧方法详情', color: '#222222' },
        { id: 'risk', title: '风险', summary: '旧风险概要', detail: '旧风险详情', color: '#333333' }
      ],
      [
        { id: 'bg', title: '问题背景', summary: '新背景概要', detail: '新背景详情' },
        { id: 'method', title: '核心方法' },
        { id: 'risk', title: '风险', summary: '', detail: '' },
        { id: 'data', title: '数据', summary: '新增数据概要', detail: '新增数据详情' }
      ]
    )

    expect(merged).toHaveLength(4)
    expect(merged?.find((block) => block.id === 'bg')).toMatchObject({
      summary: '新背景概要',
      detail: '新背景详情'
    })
    expect(merged?.find((block) => block.id === 'method')).toMatchObject({
      summary: '旧方法概要',
      detail: '旧方法详情',
      color: '#222222'
    })
    expect(merged?.find((block) => block.id === 'risk')).toMatchObject({
      summary: '旧风险概要',
      detail: '旧风险详情',
      color: '#333333'
    })
    expect(merged?.find((block) => block.id === 'data')).toMatchObject({
      summary: '新增数据概要',
      detail: '新增数据详情'
    })
  })

  it('keeps explicit empty arrays as the clear-blocks signal', () => {
    const merged = mergeIdeaBlocksForEdit(
      [{ id: 'method', title: '核心方法', summary: '旧方法概要', detail: '旧方法详情' }],
      []
    )

    expect(merged).toBeUndefined()
  })
})
