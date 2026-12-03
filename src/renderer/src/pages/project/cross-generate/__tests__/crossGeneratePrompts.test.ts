import { buildEasyIdeaUserLanguageInstruction } from '@renderer/services/EasyIdeaLanguagePromptService'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@renderer/services/EasyIdeaDomainToolCatalogService', () => ({
  toOpenCodeMcpToolName: vi.fn((name: string) => `easyidea-domain_${name}`)
}))

import {
  buildCrossGeneratePromptRequest,
  buildCrossGenerateUserPrompt,
  buildCrossGenerateVisiblePrompt,
  getModuleChatSystemPrompt
} from '../crossGeneratePrompts'

describe('crossGeneratePrompts', () => {
  it('uses remote coding workspace guidance when workspace is remote', () => {
    const prompt = getModuleChatSystemPrompt('coding', '当前已选上下文：a.py (/home/easyidea/a.py)', 'C:/project', {
      kind: 'remote',
      name: 'Linux 远端工作区',
      rootPath: '/home/easyidea'
    })

    expect(prompt).toContain('/home/easyidea')
    expect(prompt).toContain('remote workspace')
    expect(prompt).not.toContain('代码文件目录')
  })

  it('keeps direct tool guidance without duplicating the shared registry tool list', () => {
    const prompt = getModuleChatSystemPrompt('idea')

    expect(prompt).toContain('easyidea-domain_idea_get_maps')
    expect(prompt).toContain('easyidea-domain_idea_get_main_branch')
    expect(prompt).not.toContain('easyidea-domain_mcp_list_groups')
  })

  it('keeps idea node writes aligned with the EasyIdea user language', () => {
    const prompt = getModuleChatSystemPrompt('idea', buildEasyIdeaUserLanguageInstruction('en-US'))

    expect(prompt).toContain('Current EasyIdea user language: English')
    expect(prompt).toContain('node labels, descriptions, and annotations in English')
    expect(prompt).toContain('label、description、annotation 必须使用当前 EasyIdea 用户语言')
    expect(prompt).toContain('不要把英文论文 abstract 或检索结果原文直接粘贴进节点描述')
  })

  it('forces coding cross-generate prompts to proactively read source items before asking the user', () => {
    const prompt = buildCrossGenerateUserPrompt('coding', [
      {
        moduleType: 'idea',
        items: [{ id: 'map-1', moduleType: 'idea', name: 'Map 1', type: 'map' }]
      }
    ])

    expect(prompt).toContain('已提供来源模块子项 ID')
    expect(prompt).toContain('不要先要求用户粘贴')
    expect(prompt).toContain('如果来源包含一秒灵感的 Map ID')
    expect(prompt).toContain('必须先通过共享全局能力注册表补齐所需来源工具')
  })

  it('marks cross-module one-click generation as a TodoWrite-worthy complex task', () => {
    const prompt = buildCrossGenerateUserPrompt('report', [
      {
        moduleType: 'idea',
        items: [{ id: 'map-1', moduleType: 'idea', name: 'Map 1', type: 'map' }]
      }
    ])

    expect(prompt).toContain('本轮是一秒生成/跨模块生成')
    expect(prompt).toContain('先用 TodoWrite 建立 2-5 个短任务')
    expect(prompt).toContain('本轮是一秒报告执行任务，不是计划审批流')
    expect(prompt).toContain('report_save_html_slide')
    expect(prompt).toContain('mode="replace"')
    expect(prompt).toContain('mode="append"')
    expect(prompt).toContain('把结果真正写回当前报告项')
  })

  it('builds a short visible cross-generate prompt while keeping IDs in the internal prompt', () => {
    const sources = [
      {
        moduleType: 'idea' as const,
        items: [{ id: 'map-1', moduleType: 'idea' as const, name: 'Map 1', type: 'map' as const }]
      },
      {
        moduleType: 'references' as const,
        items: [{ id: 'ref-9', moduleType: 'references' as const, name: 'Paper A', type: 'reference' as const }]
      }
    ]

    const visiblePrompt = buildCrossGenerateVisiblePrompt('report', sources)
    const request = buildCrossGeneratePromptRequest('report', sources)

    expect(visiblePrompt).toContain('请基于所选内容生成一秒报告')
    expect(visiblePrompt).toContain('来源模块：一秒灵感、核心文献')
    expect(visiblePrompt).toContain('已选择 2 个来源')
    expect(visiblePrompt).not.toContain('ID:')
    expect(request.visiblePrompt).toBe(visiblePrompt)
    expect(request.internalSystemPrompt).toContain('Map 1（ID: map-1）')
    expect(request.internalSystemPrompt).toContain('Paper A（ID: ref-9）')
  })

  it('tells writing module chat to write selected editing tasks back by default', () => {
    const prompt = getModuleChatSystemPrompt(
      'writing',
      '当前已选上下文：main.tex\n当前会话范围：main.tex',
      'D:/project'
    )

    expect(prompt).toContain('写作模块落地规则')
    expect(prompt).toContain('默认把结果写回对应文件或选中范围')
    expect(prompt).toContain('不要只在聊天中输出可替换文本')
    expect(prompt).toContain('至少执行一轮 LaTeX 编译验证')
    expect(prompt).toContain('复杂、多步骤、多工具或跨模块任务先用 TodoWrite')
  })
})
