import type { OpenCodeConversationError } from './OpenCodeConversationBridge'

const DAILY_TRIAL_QUOTA_EXCEEDED = 'DAILY_TRIAL_QUOTA_EXCEEDED'
const QUOTA_EXCEEDED = 'QUOTA_EXCEEDED'
const DAILY_QUOTA_RESET_ALREADY_USED = 'DAILY_QUOTA_RESET_ALREADY_USED'
const DEFAULT_QUOTA_MESSAGE = '今日额度已用完，可购置日卡继续使用；日卡额度 24 小时后失效，并可与当前套餐累加。'
const NO_VALID_MODEL_CONFIGURED = 'No valid model configured. Please configure a model in Settings.'
const DAY_CARD_BILLING_URL = '/settings/provider?id=easyidea&billing=day-card'
const EASYIDEA_QUOTA_ERROR_CODES = new Set([DAILY_TRIAL_QUOTA_EXCEEDED, QUOTA_EXCEEDED, DAILY_QUOTA_RESET_ALREADY_USED])

type UiHandledError = Error & {
  uiHandled?: boolean
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }

  return value as Record<string, unknown>
}

function resolveResponseJson(error: unknown): Record<string, unknown> | undefined {
  if (!(error instanceof Error)) {
    return undefined
  }

  return asRecord((error as OpenCodeConversationError).responseJson)
}

function resolveQuotaMessage(error: unknown): string {
  if (error instanceof Error) {
    const userMessage = (error as OpenCodeConversationError).userMessage
    if (typeof userMessage === 'string' && userMessage.trim()) {
      return userMessage.trim()
    }
  }

  const responseJson = resolveResponseJson(error)
  if (typeof responseJson?.message === 'string' && responseJson.message.trim()) {
    return responseJson.message.trim()
  }

  return DEFAULT_QUOTA_MESSAGE
}

function hasLocalAuthSession(): boolean {
  try {
    return Boolean(
      localStorage.getItem('auth_access_token') ||
        localStorage.getItem('auth_refresh_token') ||
        localStorage.getItem('auth_user')
    )
  } catch {
    return false
  }
}

function resolveNoValidModelMessage(): string {
  const isLoggedIn = hasLocalAuthSession()
  if (!isLoggedIn) {
    return '当前没有可用模型。你已退出 EasyIdea 账号，托管默认模型不可用。请查看套餐情况，或前往设置配置自定义模型后再试。'
  }

  return '当前没有可用模型。请查看套餐情况，或前往设置配置自定义模型后再试。'
}

export function isEasyIdeaErrorUiHandled(error: unknown): boolean {
  return error instanceof Error && Boolean((error as UiHandledError).uiHandled)
}

export function isEasyIdeaTrialQuotaExceededError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false
  }

  const typedError = error as OpenCodeConversationError
  if (typedError.errorCode && EASYIDEA_QUOTA_ERROR_CODES.has(typedError.errorCode)) {
    return true
  }

  const responseJson = resolveResponseJson(error)
  if (typeof responseJson?.error === 'string' && EASYIDEA_QUOTA_ERROR_CODES.has(responseJson.error)) {
    return true
  }

  return (
    [...EASYIDEA_QUOTA_ERROR_CODES].some((code) => error.message.includes(code)) ||
    error.message.includes(DEFAULT_QUOTA_MESSAGE) ||
    error.message.includes('今日额度已用完') ||
    error.message.includes('今日免费试用额度已用完') ||
    error.message.includes('今日重置次数已用完') ||
    Boolean(
      typedError.statusCode === 402 &&
        (typedError.userMessage?.includes('额度') || typedError.userMessage?.includes('日卡'))
    )
  )
}

export function isEasyIdeaNoValidModelConfiguredError(error: unknown): boolean {
  return error instanceof Error && error.message.includes(NO_VALID_MODEL_CONFIGURED)
}

export async function showEasyIdeaNoValidModelConfiguredDialog(error: unknown): Promise<boolean> {
  if (!isEasyIdeaNoValidModelConfiguredError(error)) {
    return false
  }

  if (isEasyIdeaErrorUiHandled(error)) {
    return true
  }

  if (!(error instanceof Error) || !window.modal?.confirm) {
    return false
  }

  ;(error as UiHandledError).uiHandled = true

  await new Promise<void>((resolve) => {
    window.modal.confirm({
      centered: true,
      closable: false,
      content: resolveNoValidModelMessage(),
      keyboard: false,
      maskClosable: false,
      okText: '查看套餐情况',
      cancelText: '配置自定义模型',
      title: '没有可用模型',
      onOk: () => {
        window.navigate?.('/settings/provider?id=easyidea')
      },
      onCancel: () => {
        window.navigate?.('/settings/model')
      },
      afterClose: resolve
    })
  })

  return true
}

export async function showEasyIdeaTrialQuotaExceededDialog(error: unknown): Promise<boolean> {
  if (!isEasyIdeaTrialQuotaExceededError(error)) {
    return false
  }

  if (isEasyIdeaErrorUiHandled(error)) {
    return true
  }

  if (!window.modal?.confirm || !(error instanceof Error)) {
    return false
  }

  ;(error as UiHandledError).uiHandled = true

  await new Promise<void>((resolve) => {
    window.modal.confirm({
      centered: true,
      closable: false,
      content: resolveQuotaMessage(error),
      keyboard: false,
      maskClosable: false,
      okText: '购买日卡',
      cancelText: '取消',
      title: 'EasyIdea 额度已用完',
      onOk: () => {
        window.navigate?.(DAY_CARD_BILLING_URL)
      },
      afterClose: resolve
    })
  })

  return true
}
