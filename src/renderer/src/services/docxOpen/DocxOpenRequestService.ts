/**
 * Opens `.docx` files the OS handed to EasyIdea (Explorer double-click / "Open with" / "用 EasyIdea
 * 打开", macOS Finder). Files are handled one at a time, in arrival order; see docxOpenRouting for
 * where each one goes.
 */
import { loggerService } from '@logger'
import { isWin } from '@renderer/config/constant'
import { db } from '@renderer/databases'
import { getDocxEditorSession } from '@renderer/pages/project/writing/writingDocxSessionStore'
import WritingWorkspaceFocusService from '@renderer/services/WritingWorkspaceFocusService'
import store from '@renderer/store'
import { navigateWithNavigationGuard } from '@renderer/utils/navigationGuard'
import type { NavigateFunction } from 'react-router-dom'

import { matchWritingItemForFile, planDocxOpen } from './docxOpenRouting'

const logger = loggerService.withContext('DocxOpenRequest')

/**
 * The writing page keeps one pending focus request; a second file for the same project must wait until
 * the first has an editor, or it would replace the first request before the page applies it.
 */
const PROJECT_OPEN_SETTLE_TIMEOUT_MS = 8000
const PROJECT_OPEN_POLL_MS = 150

type NavigateGetter = () => NavigateFunction | null | undefined

let chain: Promise<void> = Promise.resolve()

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForDocxEditor(filePath: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (getDocxEditorSession(filePath)) return
    await sleep(PROJECT_OPEN_POLL_MS)
  }
}

/** False when a page's navigation guard (unsaved changes) intercepted it; the guard navigates later. */
function openRoute(navigate: NavigateFunction, route: string): boolean {
  return navigateWithNavigationGuard(navigate, route)
}

/** Opens a file in a project's writing page (used for in-project files and after "加入项目"). */
export function openDocxInProjectWriting(
  navigate: NavigateFunction,
  params: { projectId: string; itemId: string; filePath: string }
): boolean {
  WritingWorkspaceFocusService.requestFocus({
    projectId: params.projectId,
    itemId: params.itemId,
    filePath: params.filePath,
    preferCurrentItem: true,
    focusMainWindow: true
  })
  return openRoute(navigate, `/project/${params.projectId}/writing`)
}

async function openOne(filePath: string, getNavigate: NavigateGetter): Promise<void> {
  const navigate = getNavigate()
  if (!navigate) {
    logger.warn('Navigation is not ready; dropping DOCX open request', { filePath })
    return
  }
  const projects = await db.projects.toArray()
  const plan = planDocxOpen({
    filePath,
    tabs: store.getState().tabs.tabs,
    projects,
    caseInsensitive: isWin
  })
  logger.info('Opening DOCX from the system', { filePath, plan: plan.kind })

  if (plan.kind !== 'project') {
    openRoute(navigate, plan.route)
    return
  }

  const items = await db.writing_items.where('projectId').equals(plan.projectId).toArray()
  const item = matchWritingItemForFile(filePath, items, isWin)
  openDocxInProjectWriting(navigate, { projectId: plan.projectId, itemId: item?.id ?? '', filePath })
  await waitForDocxEditor(filePath, PROJECT_OPEN_SETTLE_TIMEOUT_MS)
}

/** Queues files for opening; returns once these files have been handled (for tests and callers). */
export function openDocxFilesFromSystem(paths: readonly string[], getNavigate: NavigateGetter): Promise<void> {
  for (const filePath of paths) {
    if (!filePath) continue
    chain = chain
      .then(() => openOne(filePath, getNavigate))
      .catch((error) => {
        logger.error('Failed to open DOCX from the system', error as Error, { filePath })
      })
  }
  return chain
}
