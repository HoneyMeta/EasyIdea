import i18n from '@renderer/i18n'
import { beforeAll, describe, expect, it } from 'vitest'

import { formatEasyIdeaDomainToolName } from '../utils'

// the Chinese labels; the English ones are covered in formatEasyIdeaDomainToolName.language.test.ts
beforeAll(async () => {
  await i18n.changeLanguage('zh-CN')
})

describe('formatEasyIdeaDomainToolName', () => {
  it('turns projected EasyIdea domain tool names into readable labels', () => {
    expect(formatEasyIdeaDomainToolName('EasyideaDomainSessionRename')).toBe('为会话命名')
    expect(formatEasyIdeaDomainToolName('easyidea-domain_project_todo_add')).toBe('添加课题待办')
    expect(formatEasyIdeaDomainToolName('easyidea-domain_datahub_image_generate')).toBe('AI 生图')
  })

  it('falls back to "module · tool" for tools without a dedicated label', () => {
    expect(formatEasyIdeaDomainToolName('EasyideaDomainDatahubCanvasDraw')).toBe('图表 · canvas draw')
    expect(formatEasyIdeaDomainToolName('easyidea-domain_something_new')).toBe('EasyIdea · something new')
  })

  it('leaves other tools alone', () => {
    expect(formatEasyIdeaDomainToolName('Bash')).toBeNull()
    expect(formatEasyIdeaDomainToolName('mcp_fetch')).toBeNull()
  })
})
