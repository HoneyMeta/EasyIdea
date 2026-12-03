/**
 * The names of EasyIdea's own tools in a chat step (为会话命名, 汇报 · save html slide ...) were
 * Chinese in every UI language. Outside the Chinese UI they are now English.
 */
import i18n from '@renderer/i18n'
import { afterAll, describe, expect, it } from 'vitest'

import { formatEasyIdeaDomainToolName } from '../utils'

afterAll(async () => {
  await i18n.changeLanguage('zh-CN')
})

describe('EasyIdea tool names in the English UI', () => {
  it('use the English labels', async () => {
    await i18n.changeLanguage('en-US')
    expect(formatEasyIdeaDomainToolName('EasyideaDomainSessionRename')).toBe('Name the conversation')
    expect(formatEasyIdeaDomainToolName('easyidea-domain_project_todo_add')).toBe('Add project todo')
    expect(formatEasyIdeaDomainToolName('EasyideaDomainReportSaveHtmlSlide')).toBe('Report · save html slide')
    expect(formatEasyIdeaDomainToolName('easyidea-domain_something_new')).toBe('EasyIdea · something new')
  })

  it('stay Chinese in the Chinese UI', async () => {
    await i18n.changeLanguage('zh-CN')
    expect(formatEasyIdeaDomainToolName('EasyideaDomainSessionRename')).toBe('为会话命名')
    expect(formatEasyIdeaDomainToolName('EasyideaDomainReportSaveHtmlSlide')).toBe('汇报 · save html slide')
  })
})
