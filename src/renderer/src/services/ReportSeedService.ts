/**
 * 把一段文字交给一秒报告助手作为起点（填进输入框，由用户确认后发送）。
 * 用 localStorage 跨窗口传递：科研Claw 小窗写入，主窗口的报告页读取后删除。
 */
import { loggerService } from '@logger'

const logger = loggerService.withContext('ReportSeedService')

const REPORT_SEED_STORAGE_PREFIX = 'easyidea:report-seed:'
export const REPORT_SEED_EVENT = 'easyidea:report-seed'
const REPORT_SEED_MAX_AGE_MS = 10 * 60 * 1000

export function queueReportAssistantSeed(projectId: string, text: string): void {
  try {
    window.localStorage.setItem(
      `${REPORT_SEED_STORAGE_PREFIX}${projectId}`,
      JSON.stringify({ text, createdAt: Date.now() })
    )
    window.dispatchEvent(new CustomEvent(REPORT_SEED_EVENT, { detail: { projectId } }))
  } catch (error) {
    logger.warn('Failed to queue report seed', error as Error)
  }
}

export function consumeReportAssistantSeed(projectId: string): string | null {
  const key = `${REPORT_SEED_STORAGE_PREFIX}${projectId}`
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return null
    window.localStorage.removeItem(key)
    const parsed = JSON.parse(raw) as { text?: unknown; createdAt?: unknown }
    if (typeof parsed.text !== 'string' || !parsed.text.trim()) return null
    if (typeof parsed.createdAt === 'number' && Date.now() - parsed.createdAt > REPORT_SEED_MAX_AGE_MS) return null
    return parsed.text
  } catch {
    return null
  }
}

export function isReportSeedStorageKey(key: string | null, projectId: string): boolean {
  return key === `${REPORT_SEED_STORAGE_PREFIX}${projectId}`
}

/** 打开项目的一秒报告，并把 text 填进报告助手输入框 */
export async function openReportWithSeed(projectId: string, text: string): Promise<boolean> {
  queueReportAssistantSeed(projectId, text)
  try {
    return Boolean(await window.api.researchClaw.navigateMainWindow(`/project/${projectId}/report`, { focus: true }))
  } catch (error) {
    logger.warn('Failed to open report module', error as Error)
    return false
  }
}
