/**
 * "加入项目" for a document opened with "快速打开".
 *
 * Same behaviour as the writing page's "导入 Word 文档": the file is COPIED into the project's writing
 * folder (the primary writing item's folder, normally <project>/papers/main), auto-renamed to
 * "name (1).docx" on a clash. The original is never moved or modified. A file that already lies inside
 * the chosen project's folder is not copied; it is opened where it is.
 */
import { isWin } from '@renderer/config/constant'
import { db } from '@renderer/databases'
import { isPathInside, matchWritingItemForFile } from '@renderer/services/docxOpen/docxOpenRouting'
import { getDefaultMainWritingFolderPath, getPrimaryWritingItemSettingKey } from '@renderer/services/WritingItemService'
import type { Project, WritingItem } from '@renderer/types/easyidea'

export interface WritingCopyTarget {
  /** '' when the project has no writing item yet (the writing page creates "main" on first open). */
  itemId: string
  folderPath: string
}

export function pickWritingCopyTarget(
  items: ReadonlyArray<Pick<WritingItem, 'id' | 'itemType' | 'filePath'>>,
  primaryItemId: string | null | undefined,
  projectDataPath: string | null | undefined
): WritingCopyTarget | null {
  const withFolder = items.filter((item) => Boolean(item.filePath?.trim()))
  const item =
    withFolder.find((candidate) => candidate.id === primaryItemId) ||
    withFolder.find((candidate) => candidate.itemType === 'main') ||
    withFolder[0]
  if (item?.filePath) return { itemId: item.id, folderPath: item.filePath }
  if (!projectDataPath?.trim()) return null
  return { itemId: '', folderPath: getDefaultMainWritingFolderPath(projectDataPath) }
}

export interface AddDocxToProjectResult {
  itemId: string
  /** Path the project now uses: the copy, or the original when it already was inside the project. */
  projectFilePath: string
  copied: boolean
}

export class AddDocxToProjectError extends Error {
  constructor(readonly reason: 'no-project-folder' | 'copy-failed') {
    super(reason)
    this.name = 'AddDocxToProjectError'
  }
}

export async function addDocxToProject(
  project: Pick<Project, 'id' | 'dataPath'>,
  filePath: string
): Promise<AddDocxToProjectResult> {
  const items = await db.writing_items.where('projectId').equals(project.id).toArray()

  if (project.dataPath && isPathInside(filePath, project.dataPath, isWin)) {
    const item = matchWritingItemForFile(filePath, items, isWin)
    return { itemId: item?.id ?? '', projectFilePath: filePath, copied: false }
  }

  const primary = await db.settings.get(getPrimaryWritingItemSettingKey(project.id))
  const target = pickWritingCopyTarget(
    items,
    typeof primary?.value === 'string' ? primary.value : null,
    project.dataPath
  )
  if (!target) throw new AddDocxToProjectError('no-project-folder')

  const [copiedPath] = await window.api.file.copyExternalEntries([filePath], target.folderPath, 'autoRename')
  if (!copiedPath) throw new AddDocxToProjectError('copy-failed')
  return { itemId: target.itemId, projectFilePath: copiedPath, copied: true }
}
