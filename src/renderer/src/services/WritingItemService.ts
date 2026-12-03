import { db } from '@renderer/databases'
import { LATEX_TEMPLATES } from '@renderer/pages/project/writing/latexTemplates'
import type { Project, WritingItem } from '@renderer/types/easyidea'
import { v4 as uuid } from 'uuid'

export const DEFAULT_MAIN_WRITING_TEMPLATE_ID = 'ieee'
export const DEFAULT_MAIN_WRITING_FOLDER_NAME = 'main'

const DEFAULT_REFERENCES_BIB_CONTENT = '% Bibliography file\n'

function normalizePath(value?: string | null): string {
  return String(value || '')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/\/$/, '')
}

/** db.settings key of the writing item a project's writing page opens first. */
export function getPrimaryWritingItemSettingKey(projectId: string): string {
  return `writing:primaryItemId:${projectId}`
}

export function getDefaultMainWritingFolderPath(projectDataPath: string): string {
  const normalizedProjectPath = normalizePath(projectDataPath)
  return normalizedProjectPath
    ? `${normalizedProjectPath}/papers/${DEFAULT_MAIN_WRITING_FOLDER_NAME}`
    : `papers/${DEFAULT_MAIN_WRITING_FOLDER_NAME}`
}

export function getLatexTemplateContent(templateId: string = DEFAULT_MAIN_WRITING_TEMPLATE_ID): string {
  return LATEX_TEMPLATES[templateId]?.content || LATEX_TEMPLATES.plain.content
}

async function ensureTextFile(filePath: string, content: string): Promise<boolean> {
  try {
    const existingContent = await window.api.fs.readText(filePath)
    if (existingContent.trim()) {
      return false
    }
  } catch {
    // File does not exist or is unreadable; recreate it with starter content.
  }

  await window.api.file.write(filePath, content)
  return true
}

export async function initializeMainWritingFolder(
  folderPath: string,
  templateId: string = DEFAULT_MAIN_WRITING_TEMPLATE_ID
): Promise<{ folderPath: string; didWriteMainTex: boolean }> {
  const normalizedFolderPath = normalizePath(folderPath)
  if (!normalizedFolderPath) {
    throw new Error('Writing folder path is required')
  }

  await window.api.file.mkdir(normalizedFolderPath).catch(() => undefined)

  const didWriteMainTex = await ensureTextFile(`${normalizedFolderPath}/main.tex`, getLatexTemplateContent(templateId))

  await ensureTextFile(`${normalizedFolderPath}/references.bib`, DEFAULT_REFERENCES_BIB_CONTENT)

  return {
    folderPath: normalizedFolderPath,
    didWriteMainTex
  }
}

export function buildMainWritingItem(params: {
  projectId: string
  filePath: string
  orderIndex?: number
  templateId?: string
}): WritingItem {
  return {
    id: uuid(),
    projectId: params.projectId,
    itemType: 'main',
    templateId: params.templateId || DEFAULT_MAIN_WRITING_TEMPLATE_ID,
    filePath: normalizePath(params.filePath),
    orderIndex: params.orderIndex ?? 0
  }
}

export async function ensureProjectMainWritingItem(project: Project): Promise<WritingItem> {
  const existingItems = await db.writing_items.where('projectId').equals(project.id).toArray()
  const existingMainItem = existingItems.find((item) => item.itemType === 'main')
  const fallbackTemplateId = existingMainItem?.templateId || DEFAULT_MAIN_WRITING_TEMPLATE_ID
  const targetFolderPath = normalizePath(
    existingMainItem?.filePath || getDefaultMainWritingFolderPath(project.dataPath)
  )

  const { didWriteMainTex } = await initializeMainWritingFolder(targetFolderPath, fallbackTemplateId)

  if (existingMainItem) {
    const nextTemplateId = didWriteMainTex
      ? DEFAULT_MAIN_WRITING_TEMPLATE_ID
      : existingMainItem.templateId || DEFAULT_MAIN_WRITING_TEMPLATE_ID
    const patch: Partial<WritingItem> = {}

    if (normalizePath(existingMainItem.filePath) !== targetFolderPath) {
      patch.filePath = targetFolderPath
    }
    if (existingMainItem.templateId !== nextTemplateId) {
      patch.templateId = nextTemplateId
    }

    if (Object.keys(patch).length > 0) {
      await db.writing_items.update(existingMainItem.id, patch)
    }

    return {
      ...existingMainItem,
      ...patch
    }
  }

  const nextOrderIndex = existingItems.length ? Math.max(...existingItems.map((item) => item.orderIndex || 0)) + 1 : 0
  const item = buildMainWritingItem({
    projectId: project.id,
    filePath: targetFolderPath,
    orderIndex: nextOrderIndex,
    templateId: DEFAULT_MAIN_WRITING_TEMPLATE_ID
  })

  await db.writing_items.add(item)
  return item
}
