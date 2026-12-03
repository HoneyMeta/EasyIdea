import i18n from '@renderer/i18n'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  getResearchClawModeText,
  getResearchClawQuickNavModules,
  getResearchClawScopeLabel,
  getResearchClawSkillModeLabel,
  getResearchClawSkillModeOptions,
  getResearchClawStayTooltip,
  getResearchClawWelcomeMessage,
  RESEARCH_CLAW_MODES
} from './researchClawLabels'

const HAN = /\p{Script=Han}/u

/** Every text of the module that does not carry a value from the user. */
function allTexts(): string[] {
  return [
    ...RESEARCH_CLAW_MODES.flatMap((mode) => Object.values(getResearchClawModeText(mode))),
    ...getResearchClawSkillModeOptions().flatMap((option) => [option.label, option.description]),
    ...['global', 'system', 'deleted'].map((scope) => getResearchClawScopeLabel(scope) ?? ''),
    ...getResearchClawQuickNavModules().flatMap((module) => [module.label, module.description]),
    getResearchClawStayTooltip({ scope: 'global', currentStayLabel: '' }),
    getResearchClawStayTooltip({ scope: 'system', currentStayLabel: '' })
  ]
}

describe('Research Claw window texts', () => {
  let previousLanguage: string

  beforeAll(() => {
    previousLanguage = i18n.language
  })

  afterAll(async () => {
    await i18n.changeLanguage(previousLanguage)
  })

  it('are English in the English UI', async () => {
    await i18n.changeLanguage('en-US')
    expect(RESEARCH_CLAW_MODES.map((mode) => getResearchClawModeText(mode).label)).toEqual([
      'Chat',
      'Plan',
      'Full workflow'
    ])
    expect(getResearchClawScopeLabel('global')).toBe('Global')
    expect(getResearchClawScopeLabel('system')).toBe('System')
    expect(getResearchClawSkillModeLabel('none')).toBe('None')
    expect(getResearchClawStayTooltip({ scope: 'system', currentStayLabel: 'Settings' })).toBe(
      [
        'Current location: System',
        'System mode is not tied to an EasyIdea project or page; use it for tasks on files and folders on your computer.',
        'You can switch back to: Settings'
      ].join('\n')
    )
    for (const text of allTexts()) {
      expect(text).toBeTruthy()
      expect(text).not.toMatch(HAN)
    }
  })

  it('keep their wording in the Chinese UI', async () => {
    await i18n.changeLanguage('zh-CN')
    expect(RESEARCH_CLAW_MODES.map((mode) => getResearchClawModeText(mode).label)).toEqual(['直聊', '计划', '全流程'])
    expect(getResearchClawSkillModeOptions().map((option) => option.label)).toEqual(['无', '全流程研究'])
    expect(getResearchClawScopeLabel('deleted')).toBe('已删除项目')
    expect(getResearchClawQuickNavModules().map((module) => module.label)).toEqual([
      '一秒灵感',
      '一秒编程',
      '一秒写作',
      '一秒报告',
      '参考文献',
      '数据图表'
    ])
    expect(
      getResearchClawStayTooltip({
        scope: 'currentStay',
        currentStayLabel: '项目《A》 / 实验代码',
        route: '/project/1/coding'
      })
    ).toBe('当前停留：项目《A》 / 实验代码\n点击后将回到主窗口并关闭当前小窗\n/project/1/coding')
  })

  it('greet in the UI language', async () => {
    const latex = { name: 'MiKTeX', version: '24.1' }
    await i18n.changeLanguage('en-US')
    expect(getResearchClawWelcomeMessage({ name: 'Ada', projects: ['Casting defects', ''], latex })).toBe(
      'Hello Ada. Would you like to change an existing project, start a new one, or explore research directions first? ' +
        'I found your LaTeX compiler: MiKTeX 24.1. Your projects: Casting defects, Untitled project. ' +
        'Or just tell me your idea and I will help you move it forward.'
    )
    expect(getResearchClawWelcomeMessage({ name: '' })).toMatch(/^Hello there\. .* move it forward\.$/)

    await i18n.changeLanguage('zh-CN')
    expect(getResearchClawWelcomeMessage({ name: 'Ada', projects: [], latex: null })).toBe(
      'Ada您好。您今天是想修改已有项目、开始一个新项目，还是先探索研究方向？我看您还没有为我配置 LaTeX 编译器，需要我后面提醒您安装和配置吗？您目前没有已创建的项目。也可以直接告诉我你的想法，我来帮你继续推进。'
    )
  })

  it('leaves project and folder groups to their own names', () => {
    expect(getResearchClawScopeLabel('project')).toBeUndefined()
    expect(getResearchClawScopeLabel('directory')).toBeUndefined()
  })
})
