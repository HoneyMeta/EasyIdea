/**
 * 打开文献阅读页并定位到某个原文块（文献库问答的出处、阅读笔记的原文链接共用）。
 * 主窗口和科研Claw 小窗都走主进程，由主窗口导航到阅读页后再定位。
 */
import { loggerService } from '@logger'
import { db } from '@renderer/databases'

const logger = loggerService.withContext('ReferenceCitationNavigation')

export const REFERENCE_FOCUS_BLOCK_STORAGE_PREFIX = 'easyidea:reference-focus-block:'
export const REFERENCE_FOCUS_BLOCK_EVENT = 'easyidea:reference-focus-block'

export interface ReferenceCitationTarget {
  projectId?: string
  referenceId: string
  blockId?: string
}

export async function openReferenceCitation(target: ReferenceCitationTarget): Promise<boolean> {
  const referenceId = String(target.referenceId || '').trim()
  if (!referenceId) return false

  let projectId = String(target.projectId || '').trim()
  if (!projectId) {
    projectId = (await db.references.get(referenceId))?.projectId || ''
  }
  if (!projectId) {
    logger.warn('Cannot open reference citation without projectId', { referenceId })
    return false
  }

  try {
    return Boolean(
      await window.api.readingNote.requestWorkspaceFocus({
        noteId: '',
        projectId,
        referenceId,
        blockId: target.blockId
      })
    )
  } catch (error) {
    logger.warn('Failed to open reference citation', error as Error)
    return false
  }
}
