/**
 * 内置示例课题：从应用资源复制课题文件，按项目备份恢复数据库记录（新的项目 id），并初始化存档。
 * 全局只保留一个示例课题（Project.isSample），重复安装时返回已有的那个。
 */
import { db } from '@renderer/databases'
import { loggerService } from '@renderer/services/LoggerService'
import type { Project } from '@renderer/types/easyidea'

import { importProjectFromDirectory, type ProjectBackupData } from './ProjectExportService'
import { ProjectService } from './ProjectService'
import { buildReferenceReaderSourceHash } from './ReferenceReaderService'
import {
  joinNativePath,
  resolveSampleBundleDir,
  rewriteSampleBackup,
  SAMPLE_PROJECT_BACKUP_FILE,
  SAMPLE_PROJECT_ENTRIES,
  SAMPLE_PROJECT_FILES_DIR,
  SAMPLE_PROJECT_FOLDER_NAME
} from './sampleProjectBundle'

const logger = loggerService.withContext('SampleProjectService')

export const SAMPLE_PROJECT_OFFERED_STORAGE_KEY = 'easyidea.sampleProject.offered'

let installInFlight: Promise<Project> | null = null

export async function findSampleProject(): Promise<Project | undefined> {
  return db.projects.filter((project) => project.isSample === true).first()
}

async function buildAvailableTargetDir(projectsBaseDir: string): Promise<string> {
  const preferred = joinNativePath(projectsBaseDir, SAMPLE_PROJECT_FOLDER_NAME)
  if (!(await window.api.file.exists(preferred))) return preferred
  for (let index = 2; index < 100; index += 1) {
    const candidate = `${preferred}-${index}`
    if (!(await window.api.file.exists(candidate))) return candidate
  }
  return `${preferred}-${Date.now()}`
}

/**
 * 精读结果的 sourceHash 依赖 PDF/Markdown 的绝对路径，换了目录就会被当成过期而重建；
 * 安装时按新路径重新计算并写回，保留示例里已经生成好的精读笔记。
 */
async function refreshReaderSourceHashes(backup: ProjectBackupData): Promise<void> {
  for (const reference of backup.references) {
    if (!reference.readerArtifactsPath) continue
    try {
      const markdownPath = reference.parsedMarkdownPath || reference.parsedTextPath || ''
      const markdownText = markdownPath ? await window.api.fs.readText(markdownPath).catch(() => '') : ''
      const sourceHash = buildReferenceReaderSourceHash(reference, markdownText)
      const artifacts = JSON.parse(await window.api.fs.readText(reference.readerArtifactsPath))
      artifacts.sourceHash = sourceHash
      await window.api.file.write(reference.readerArtifactsPath, JSON.stringify(artifacts))
      reference.readerSourceHash = sourceHash
    } catch (error) {
      logger.warn('Failed to refresh sample reader source hash', error as Error, { referenceId: reference.id })
    }
  }
}

async function installFromBundle(projectsBaseDir: string): Promise<Project> {
  const appInfo = await window.api.getAppInfo()
  const bundleDir = resolveSampleBundleDir(appInfo.resourcesPath)
  const backupText = await window.api.fs.readText(joinNativePath(bundleDir, SAMPLE_PROJECT_BACKUP_FILE))
  const backup = JSON.parse(backupText) as ProjectBackupData

  const targetDir = await buildAvailableTargetDir(projectsBaseDir)
  await window.api.file.mkdir(targetDir)
  await window.api.file.copyExternalEntries(
    SAMPLE_PROJECT_ENTRIES.map((entry) => joinNativePath(bundleDir, SAMPLE_PROJECT_FILES_DIR, entry)),
    targetDir,
    'overwrite'
  )

  const rewritten = rewriteSampleBackup(backup, targetDir)
  await refreshReaderSourceHashes(rewritten)
  await window.api.file.mkdir(joinNativePath(targetDir, '.easyidea'))
  await window.api.file.write(
    joinNativePath(targetDir, '.easyidea', SAMPLE_PROJECT_BACKUP_FILE),
    JSON.stringify(rewritten, null, 2)
  )

  // 走普通的「导入 EasyIdea 项目」流程：换新 id、写库、导出备份、初始化存档
  const project = await importProjectFromDirectory(targetDir)
  logger.info('Installed sample project', { projectId: project.id, targetDir })
  return project
}

export interface InstallSampleProjectResult {
  project: Project
  /** false 表示示例课题已存在，返回的是已有的那个 */
  created: boolean
}

export async function installSampleProject(projectsBaseDir: string): Promise<InstallSampleProjectResult> {
  const existing = await findSampleProject()
  if (existing) return { project: existing, created: false }
  if (!projectsBaseDir) throw new Error('无法确定课题保存目录')

  if (!installInFlight) {
    installInFlight = installFromBundle(projectsBaseDir).finally(() => {
      installInFlight = null
    })
  }
  return { project: await installInFlight, created: true }
}

/** 删除示例课题（连同课题文件夹）后重新安装，恢复到初始内容 */
export async function resetSampleProject(projectsBaseDir: string): Promise<Project> {
  const existing = await findSampleProject()
  if (existing) {
    await ProjectService.remove(existing.id, { deleteSourceFiles: true })
  }
  const { project } = await installSampleProject(projectsBaseDir)
  return project
}
