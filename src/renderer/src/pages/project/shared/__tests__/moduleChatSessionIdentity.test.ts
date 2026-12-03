import { describe, expect, it } from 'vitest'

import {
  buildModuleChatProjectSessionTitlePrefix,
  buildRenamedModuleChatSessionTitle,
  extractModuleChatSessionDisplayTitle,
  parseModuleChatSessionTitle
} from '../moduleChatSessionIdentity'

const projectId = '35227f0c-3cbc-4987-8b9c-caefd4a37209'

describe('parseModuleChatSessionTitle', () => {
  it('parses module, scope and display title', () => {
    expect(
      parseModuleChatSessionTitle(`EasyIdea · module-chat · ${projectId} · datahub::datahub-item:abc · 配色调整`)
    ).toEqual({ displayTitle: '配色调整', moduleType: 'datahub', projectId, scopeKey: 'datahub-item:abc' })
  })

  it('handles legacy vibe/plan and model-scoped titles', () => {
    expect(
      parseModuleChatSessionTitle(`EasyIdea · module-chat · ${projectId} · writing::vibe::default · 摘要`)
    ).toMatchObject({ moduleType: 'writing', scopeKey: 'default', displayTitle: '摘要' })
    expect(
      parseModuleChatSessionTitle(`EasyIdea · module-chat · ${projectId} · writing::default::model:easyidea-top-model`)
    ).toMatchObject({ moduleType: 'writing', scopeKey: 'default', displayTitle: '' })
  })

  it('keeps " · " inside the display title', () => {
    expect(
      parseModuleChatSessionTitle(`EasyIdea · module-chat · ${projectId} · coding::default · 会话 · 10月11日`)
        ?.displayTitle
    ).toBe('会话 · 10月11日')
  })

  it('rejects titles of other surfaces', () => {
    expect(parseModuleChatSessionTitle('EasyIdea · researchclaw · researchclaw-shared · default · 新会话')).toBeNull()
    expect(parseModuleChatSessionTitle('random title')).toBeNull()
  })
})

describe('project-level module chat history', () => {
  it('builds a prefix shared by every module of the project', () => {
    const prefix = buildModuleChatProjectSessionTitlePrefix(projectId)
    expect(`EasyIdea · module-chat · ${projectId} · writing::default · A`.startsWith(prefix)).toBe(true)
    expect(`EasyIdea · module-chat · ${projectId}x · writing::default · A`.startsWith(prefix)).toBe(false)
  })

  it('shows only the display name for a session from another module', () => {
    expect(
      extractModuleChatSessionDisplayTitle(
        `EasyIdea · module-chat · ${projectId} · datahub::default · 混淆矩阵配色`,
        projectId,
        'writing'
      )
    ).toBe('混淆矩阵配色')
  })

  it('keeps the original module when renaming a session opened from another module', () => {
    expect(
      buildRenamedModuleChatSessionTitle(
        `EasyIdea · module-chat · ${projectId} · datahub::datahub-item:abc · 旧名`,
        '新名',
        projectId,
        'writing'
      )
    ).toBe(`EasyIdea · module-chat · ${projectId} · datahub::datahub-item:abc · 新名`)
  })

  it('uses the current module for its own sessions', () => {
    expect(
      buildRenamedModuleChatSessionTitle(
        `EasyIdea · module-chat · ${projectId} · writing::default · 旧名`,
        '新名',
        projectId,
        'writing'
      )
    ).toBe(`EasyIdea · module-chat · ${projectId} · writing::default · 新名`)
  })
})
