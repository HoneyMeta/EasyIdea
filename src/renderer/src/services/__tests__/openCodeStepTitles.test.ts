/**
 * The step rows of an AI answer (步骤开始, 工具步骤已提交, 步骤结束 ...) were Chinese in every UI
 * language. They now follow the UI language.
 */
import i18n from '@renderer/i18n'
import { afterAll, describe, expect, it } from 'vitest'

import { projectOpenCodeSessionMessages } from '../OpenCodeMessageProjectionService'

function stepTitles() {
  const [message] = projectOpenCodeSessionMessages([
    {
      info: { id: 'msg_1', role: 'assistant', sessionID: 'ses_1', time: { created: 1, completed: 2 }, finish: 'stop' },
      parts: [
        { id: 'prt_0', type: 'step-start' },
        { id: 'prt_1', type: 'step-finish', reason: 'tool-calls', tokens: { total: 10 } },
        { id: 'prt_2', type: 'step-start' },
        { id: 'prt_3', type: 'text', text: 'Done.' },
        { id: 'prt_4', type: 'step-finish', reason: 'stop', tokens: { total: 12 } }
      ]
    }
  ])
  return message.openCodeParts.filter((part) => part.type === 'status').map((part: any) => part.title)
}

afterAll(async () => {
  await i18n.changeLanguage('zh-CN')
})

describe('the step rows of an AI answer', () => {
  it('are English in the English UI', async () => {
    await i18n.changeLanguage('en-US')
    expect(stepTitles()).toEqual(['Step started', 'Tool step submitted', 'Step started', 'Step finished'])
  })

  it('stay Chinese in the Chinese UI', async () => {
    await i18n.changeLanguage('zh-CN')
    expect(stepTitles()).toEqual(['步骤开始', '工具步骤已提交', '步骤开始', '步骤结束'])
  })
})
