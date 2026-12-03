import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  isEasyIdeaErrorUiHandled,
  isEasyIdeaNoValidModelConfiguredError,
  isEasyIdeaTrialQuotaExceededError,
  showEasyIdeaNoValidModelConfiguredDialog,
  showEasyIdeaTrialQuotaExceededDialog
} from '../EasyIdeaAiQuotaDialogService'

describe('EasyIdeaAiQuotaDialogService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Object.assign(window, {
      navigate: vi.fn()
    })
  })

  it('shows an actionable day-card dialog for daily trial quota errors and marks them handled', async () => {
    const confirm = vi.fn((config: { afterClose?: () => void; onOk?: () => void }) => {
      config.afterClose?.()
      return { destroy: vi.fn(), update: vi.fn() }
    })

    Object.assign(window, {
      modal: {
        confirm,
        error: vi.fn()
      }
    })

    const error = Object.assign(
      new Error(
        'Payment Required: 今日免费试用额度已用完，请明天再试或立即订阅。\nstatus: 402\nresponse: {"error":"DAILY_TRIAL_QUOTA_EXCEEDED","message":"今日免费试用额度已用完，请明天再试或立即订阅。"}'
      ),
      {
        errorCode: 'DAILY_TRIAL_QUOTA_EXCEEDED',
        statusCode: 402,
        userMessage: '今日免费试用额度已用完，请明天再试或立即订阅。'
      }
    )

    await expect(showEasyIdeaTrialQuotaExceededDialog(error)).resolves.toBe(true)

    expect(isEasyIdeaTrialQuotaExceededError(error)).toBe(true)
    expect(isEasyIdeaErrorUiHandled(error)).toBe(true)
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        closable: false,
        content: '今日免费试用额度已用完，请明天再试或立即订阅。',
        keyboard: false,
        maskClosable: false,
        okText: '购买日卡',
        cancelText: '取消',
        title: 'EasyIdea 额度已用完'
      })
    )

    const modalConfig = confirm.mock.calls[0]?.[0]
    modalConfig?.onOk?.()
    expect(window.navigate).toHaveBeenLastCalledWith('/settings/provider?id=easyidea&billing=day-card')
  })

  it.each([
    ['QUOTA_EXCEEDED', '今日额度已用完，可购置日卡继续使用；日卡额度 24 小时后失效，并可与当前套餐累加。'],
    ['DAILY_QUOTA_RESET_ALREADY_USED', '今日重置次数已用完，可购置日卡。']
  ])('recognizes %s as a day-card purchase prompt', async (errorCode, userMessage) => {
    const confirm = vi.fn((config: { afterClose?: () => void; onOk?: () => void }) => {
      config.afterClose?.()
      return { destroy: vi.fn(), update: vi.fn() }
    })

    Object.assign(window, {
      modal: {
        confirm,
        error: vi.fn(),
        warning: vi.fn()
      }
    })

    const error = Object.assign(new Error(`Payment Required: ${userMessage}`), {
      errorCode,
      statusCode: 402,
      userMessage
    })

    await expect(showEasyIdeaTrialQuotaExceededDialog(error)).resolves.toBe(true)

    expect(isEasyIdeaTrialQuotaExceededError(error)).toBe(true)
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        content: userMessage,
        okText: '购买日卡',
        cancelText: '取消',
        title: 'EasyIdea 额度已用完'
      })
    )

    const modalConfig = confirm.mock.calls[0]?.[0]
    modalConfig?.onOk?.()
    expect(window.navigate).toHaveBeenLastCalledWith('/settings/provider?id=easyidea&billing=day-card')
  })

  it('shows an actionable dialog for missing managed model configuration and marks it handled', async () => {
    const confirm = vi.fn((config: { afterClose?: () => void; onCancel?: () => void; onOk?: () => void }) => {
      config.afterClose?.()
      return { destroy: vi.fn(), update: vi.fn() }
    })

    Object.assign(window, {
      modal: {
        confirm,
        error: vi.fn(),
        warning: vi.fn()
      }
    })

    const error = new Error('No valid model configured. Please configure a model in Settings.')

    await expect(showEasyIdeaNoValidModelConfiguredDialog(error)).resolves.toBe(true)

    expect(isEasyIdeaNoValidModelConfiguredError(error)).toBe(true)
    expect(isEasyIdeaErrorUiHandled(error)).toBe(true)
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        cancelText: '配置自定义模型',
        content:
          '当前没有可用模型。你已退出 EasyIdea 账号，托管默认模型不可用。请查看套餐情况，或前往设置配置自定义模型后再试。',
        closable: false,
        keyboard: false,
        maskClosable: false,
        okText: '查看套餐情况',
        title: '没有可用模型'
      })
    )

    const modalConfig = confirm.mock.calls[0]?.[0]
    modalConfig?.onOk?.()
    expect(window.navigate).toHaveBeenLastCalledWith('/settings/provider?id=easyidea')
    modalConfig?.onCancel?.()
    expect(window.navigate).toHaveBeenLastCalledWith('/settings/model')
  })
})
