import i18n from '@renderer/i18n'
import { afterAll, describe, expect, it } from 'vitest'

import { bubbleTitle } from '../bubbleTitle'

describe('bubbleTitle', () => {
  afterAll(async () => {
    await i18n.changeLanguage('zh-CN')
  })

  it('keeps the Chinese tooltip in the Chinese UI', async () => {
    await i18n.changeLanguage('zh-CN')
    expect(bubbleTitle('idle')).toBe('左键打开科研Claw，右键换肤/设置')
    expect(bubbleTitle('running', '一秒写作')).toBe('左键打开科研Claw，当前停留：一秒写作，AI 正在干活')
    expect(bubbleTitle('waiting')).toBe('左键打开科研Claw，右键换肤/设置，AI 在等你确认！')
  })

  it('writes the tooltip in English in the English UI', async () => {
    await i18n.changeLanguage('en-US')
    for (const state of ['idle', 'running', 'review', 'waiting', 'failed', 'jumping'] as const) {
      expect(bubbleTitle(state)).not.toMatch(/[一-鿿]/)
      expect(bubbleTitle(state, 'Writing')).not.toMatch(/[一-鿿]/)
    }
    expect(bubbleTitle('failed', 'Writing')).toBe(
      'Left-click to open ResearchClaw. Current place: Writing. The last task failed'
    )
  })
})
