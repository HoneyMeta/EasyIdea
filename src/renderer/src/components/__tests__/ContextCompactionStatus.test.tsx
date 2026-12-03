import i18n from '@renderer/i18n'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import ContextCompactionStatus, {
  CONTEXT_COMPACTION_DISABLED_TOOLTIP,
  CONTEXT_COMPACTION_SUCCESS_TOAST,
  CONTEXT_COMPACTION_TOOLTIP,
  getContextCompactionErrorToast
} from '../ContextCompactionStatus'

describe('context compaction texts', () => {
  let previousLanguage: string

  beforeAll(() => {
    previousLanguage = i18n.language
  })

  afterEach(() => cleanup())

  afterAll(async () => {
    await i18n.changeLanguage(previousLanguage)
  })

  it('are in English in the English UI', async () => {
    await act(async () => void (await i18n.changeLanguage('en-US')))
    render(<ContextCompactionStatus />)
    expect(screen.getByRole('status')).toHaveTextContent(
      'Compacting contextCondensing the earlier conversation so that later replies keep the key information.'
    )
    expect(i18n.t(CONTEXT_COMPACTION_TOOLTIP)).toBe(
      "Compact this conversation's context: earlier content is condensed to free up context space."
    )
    expect(i18n.t(CONTEXT_COMPACTION_DISABLED_TOOLTIP)).toBe('Start a conversation first to compact its context')
    expect(i18n.t(CONTEXT_COMPACTION_SUCCESS_TOAST)).toBe('Context compaction requested.')
    expect(getContextCompactionErrorToast(new Error('OpenCode session not found'))).toBe(
      'Could not compact the context.'
    )
    // a message of its own is shown as it is
    expect(getContextCompactionErrorToast(new Error('disk full'))).toBe('disk full')
  })

  it('keep their wording in the Chinese UI', async () => {
    await act(async () => void (await i18n.changeLanguage('zh-CN')))
    render(<ContextCompactionStatus />)
    expect(screen.getByText('正在压缩上下文')).toBeInTheDocument()
    expect(i18n.t(CONTEXT_COMPACTION_TOOLTIP)).toBe('压缩当前会话的上下文，整理较早内容以释放上下文空间。')
    expect(getContextCompactionErrorToast(undefined)).toBe('压缩上下文失败。')
  })
})
