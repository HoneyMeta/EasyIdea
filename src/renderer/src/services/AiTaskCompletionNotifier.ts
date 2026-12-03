/**
 * AI 长任务结束提醒：一轮 AI 对话常要跑 5–30 分钟，用户多半切去干别的。
 * 这一轮结束（成功或出错）时，如果窗口不在前台、或用户正在看别的模块，就弹一条系统通知；
 * 点通知会把窗口拉到前台，并跳回发起任务的模块。设置 → 常规 → “AI 任务完成提醒”可关闭。
 */
import { loggerService } from '@logger'
import i18n from '@renderer/i18n'
import { NotificationService } from '@renderer/services/NotificationService'
import store from '@renderer/store'
import type { Notification } from '@renderer/types/notification'
import { uuid } from '@renderer/utils/uuid'
import { isFocused } from '@renderer/utils/window'
import type { EasyIdeaDomainSessionContext } from '@shared/easyideaDomainMcp'

const logger = loggerService.withContext('AiTaskCompletionNotifier')

/** 短于这个时长的回复用户一般会等着看，不打扰 */
export const AI_TASK_NOTIFY_MIN_DURATION_MS = 60_000
export const AI_TASK_OPEN_MODULE_ACTION = 'ai-task.open-module'

const NOTIFIED_SURFACES = new Set(['module-chat', 'research-claw', 'researchclaw'])

export type AiTaskCompletion = {
  context?: EasyIdeaDomainSessionContext
  durationMs: number
  status: 'success' | 'error'
  /** 成功时的最终回复文本；出错时的错误信息 */
  text?: string
}

function currentRoutePath(): string {
  const hash = window.location.hash || ''
  return hash.startsWith('#') ? hash.slice(1) || '/' : hash || '/'
}

export function buildModuleRoutePath(context?: EasyIdeaDomainSessionContext): string | null {
  const projectId = context?.projectId?.trim()
  const moduleKey = context?.moduleKey?.trim()
  if (context?.surface !== 'module-chat' || !projectId || projectId === '-1' || !moduleKey) {
    return null
  }
  return `/project/${projectId}/${moduleKey}`
}

export function shouldNotifyAiTaskCompletion(input: {
  context?: EasyIdeaDomainSessionContext
  durationMs: number
  windowFocused: boolean
  routePath: string
  enabled: boolean
}): boolean {
  if (!input.enabled || input.durationMs < AI_TASK_NOTIFY_MIN_DURATION_MS) return false
  if (!NOTIFIED_SURFACES.has(String(input.context?.surface || ''))) return false
  if (!input.windowFocused) return true
  // 窗口在前台：只有用户已经切到别的页面（不在发起任务的模块）时才提醒
  const modulePath = buildModuleRoutePath(input.context)
  return Boolean(modulePath && input.routePath !== modulePath && !input.routePath.startsWith(`${modulePath}/`))
}

function resolveModuleName(context?: EasyIdeaDomainSessionContext): string {
  const surface = String(context?.surface || '')
  if (surface === 'research-claw' || surface === 'researchclaw') {
    return i18n.t('projects.modules.research')
  }
  const moduleKey = context?.moduleKey?.trim()
  if (!moduleKey) {
    return i18n.t('notification.ai_task.fallback_module')
  }
  // 模块名沿用项目导航里的叫法（projects.modules.*），未知模块直接显示 key
  const moduleNames = i18n.t('projects.modules', { returnObjects: true }) as Record<string, string> | string
  return (typeof moduleNames === 'object' && moduleNames?.[moduleKey]) || moduleKey
}

function toPlainSnippet(text: string, max = 60): string {
  const plain = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`~[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain
}

export function buildAiTaskNotification(completion: AiTaskCompletion): Notification {
  const moduleName = resolveModuleName(completion.context)
  const minutes = Math.max(1, Math.round(completion.durationMs / 60_000))
  const snippet = toPlainSnippet(completion.text || '')
  const isError = completion.status === 'error'
  const path = buildModuleRoutePath(completion.context)

  return {
    id: uuid(),
    type: 'action',
    title: isError
      ? i18n.t('notification.ai_task.error_title', { module: moduleName })
      : i18n.t('notification.ai_task.done_title', { module: moduleName }),
    message:
      snippet ||
      (isError
        ? i18n.t('notification.ai_task.error_body', { minutes })
        : i18n.t('notification.ai_task.done_body', { minutes })),
    timestamp: Date.now(),
    actionKey: AI_TASK_OPEN_MODULE_ACTION,
    meta: path ? { path } : undefined,
    silent: false,
    channel: 'system',
    source: 'aiTask'
  }
}

export function isAiTaskNotificationEnabled(): boolean {
  return store.getState().settings.notification?.aiTask ?? true
}

export function notifyAiTaskCompletion(completion: AiTaskCompletion): void {
  try {
    const shouldNotify = shouldNotifyAiTaskCompletion({
      context: completion.context,
      durationMs: completion.durationMs,
      windowFocused: isFocused(),
      routePath: currentRoutePath(),
      enabled: isAiTaskNotificationEnabled()
    })
    if (!shouldNotify || !window.api?.notification?.send) return

    // 确保本窗口注册了通知点击处理（跳回模块）
    NotificationService.getInstance()
    void window.api.notification.send(buildAiTaskNotification(completion)).catch((error: unknown) => {
      logger.warn('Failed to send AI task completion notification', error as Error)
    })
  } catch (error) {
    logger.warn('Failed to prepare AI task completion notification', error as Error)
  }
}
