import { db } from '@renderer/databases'
import { loggerService } from '@renderer/services/LoggerService'
import store from '@renderer/store'
import type { Project, ReportItem, WritingItem } from '@renderer/types/easyidea'
import { DEFAULT_OPENCODE_MEMORY_PROJECT_CONFIG, normalizeOpenCodeMemoryProjectConfig } from '@shared/openCodeMemory'
import { v4 as uuid } from 'uuid'

import { exportProjectData } from './ProjectExportService'
import { ensureProjectInitialArchive } from './ProjectGitArchiveService'
import {
  buildMainWritingItem,
  getDefaultMainWritingFolderPath,
  initializeMainWritingFolder
} from './WritingItemService'

const logger = loggerService.withContext('ProjectService')

export type RemoveProjectOptions = {
  deleteSourceFiles?: boolean
}

export type RemoveProjectResult = {
  sourceFilesDeletionAttempted: boolean
  sourceFilesDeleted: boolean
}

type ProjectCreateInput = Pick<Project, 'name' | 'description' | 'dataPath'> &
  Partial<Project> & {
    adoptExisting?: boolean
    deferInitialArchive?: boolean
  }

function resolveInitialMemoryConfig(data: Partial<Project>) {
  if (data.memoryConfig) {
    return normalizeOpenCodeMemoryProjectConfig(data.memoryConfig)
  }

  const globalMemoryConfig = store.getState().settings.openCodeMemory
  return normalizeOpenCodeMemoryProjectConfig({
    ...DEFAULT_OPENCODE_MEMORY_PROJECT_CONFIG,
    autoCaptureEnabled: Boolean(globalMemoryConfig?.autoCaptureProjectMemoryDefault)
  })
}

// 项目骨干目录结构
const PROJECT_DIRECTORIES = [
  'codes', // 代码文件
  'codes/src', // 源代码
  'codes/data', // 数据文件
  'codes/models', // 模型文件
  'codes/outputs', // 输出结果
  'codes/_others', // 项目无关/待确认文件
  'papers', // 论文LaTeX文件
  'papers/main', // 主论文
  'papers/figures', // 图片
  'papers/tables', // 表格
  'references', // 参考文献PDF
  'reports', // 报告/PPT
  'reports/slides', // 幻灯片HTML
  'reports/pptx', // 生成的PPTX
  'datahub', // 数据Hub存储
  'datahub/charts', // 图表HTML
  'datahub/images', // 截图/图片
  '.easyidea' // 项目配置
]

function formatProjectFolderTimestamp(value: Date): string {
  const year = value.getFullYear()
  const month = String(value.getMonth() + 1).padStart(2, '0')
  const day = String(value.getDate()).padStart(2, '0')
  const hour = String(value.getHours()).padStart(2, '0')
  const minute = String(value.getMinutes()).padStart(2, '0')
  const second = String(value.getSeconds()).padStart(2, '0')
  return `${year}${month}${day}${hour}${minute}${second}`
}

export function buildProjectFolderName(projectName: string, now = new Date()): string {
  const normalizedPrefix = String(projectName || '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/[^0-9A-Za-z\u4E00-\u9FFF]/g, '')
    .slice(0, 10)

  const prefix = normalizedPrefix || 'project'
  return `${prefix}_${formatProjectFolderTimestamp(now)}`
}

// 确保项目标准骨干目录存在（幂等）
async function ensureProjectDirectories(projectPath: string): Promise<void> {
  const sep = projectPath.includes('\\') ? '\\' : '/'
  for (const dir of PROJECT_DIRECTORIES) {
    const fullPath = `${projectPath}${sep}${dir.replace(/\//g, sep)}`
    try {
      await window.api.file.mkdir(fullPath)
    } catch (error) {
      logger.warn('Failed to create directory while scaffolding project', {
        fullPath,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }
}

// 就地登记：把一个「已经整理好的现有文件夹」直接作为项目根目录，不再新建时间戳子目录
async function adoptExistingProjectFolder(projectPath: string): Promise<string> {
  // 只补齐缺失的标准子目录，绝不移动/覆盖用户已有文件
  await ensureProjectDirectories(projectPath)
  return projectPath
}

// 创建项目骨干目录结构
async function createProjectStructure(basePath: string, projectName: string): Promise<string> {
  // 规范化路径分隔符
  const sep = basePath.includes('\\') ? '\\' : '/'
  const projectPath = `${basePath}${sep}${buildProjectFolderName(projectName)}`

  // 创建所有目录
  await ensureProjectDirectories(projectPath)

  // 创建README.md
  try {
    const readmePath = `${projectPath}${sep}README.md`
    const readmeContent = `# ${projectName}\n\nCreated with EasyIdea\n\n## Project Structure\n\n- \`codes/\` - Source code, data, and other files\n- \`papers/\` - LaTeX documents\n- \`references/\` - Reference PDFs\n- \`reports/\` - Presentations and reports\n- \`datahub/\` - Charts and figures\n`
    await window.api.file.write(readmePath, readmeContent)
  } catch (error) {
    logger.warn('Failed to create project README', error as Error)
  }

  return projectPath
}

export interface EnsureProjectGitResult {
  initialized: boolean
  stagedInitialFiles: boolean
  repoPath: string | null
  initialCommitCreated?: boolean
}

const projectGitEnsureInFlight = new Map<string, Promise<EnsureProjectGitResult>>()

function normalizeProjectGitPath(value: string): string {
  return value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

async function markProjectGitInitialized(projectId: string): Promise<void> {
  await db.projects.update(projectId, { gitInitialized: true })
}

async function prepareProjectForInitialArchive(project: Pick<Project, 'id' | 'dataPath'>): Promise<void> {
  await markProjectGitInitialized(project.id)
  await exportProjectData(project.id)
}

async function ensureProjectGitRepository(project: Pick<Project, 'id' | 'dataPath'>): Promise<EnsureProjectGitResult> {
  const projectDataPath = project.dataPath?.trim()
  if (!project.id || !projectDataPath) {
    return { initialized: false, stagedInitialFiles: false, repoPath: null }
  }

  const key = normalizeProjectGitPath(projectDataPath)
  const existing = projectGitEnsureInFlight.get(key)
  if (existing) {
    return existing
  }

  const task = (async (): Promise<EnsureProjectGitResult> => {
    try {
      let repoInfo = await window.api.git.getRepoInfo(projectDataPath)
      const initialized = !repoInfo?.isRepo
      if (repoInfo?.isRepo) {
        const archiveResult = await ensureProjectInitialArchive(project, {
          beforeInitialCommit: () => prepareProjectForInitialArchive(project)
        })
        await markProjectGitInitialized(project.id)
        return {
          initialized: false,
          stagedInitialFiles: archiveResult.committed,
          repoPath: archiveResult.repoPath || repoInfo.rootPath || projectDataPath,
          initialCommitCreated: archiveResult.committed
        }
      }

      await ensureProjectInitialArchive(project, {
        beforeInitialCommit: () => prepareProjectForInitialArchive(project)
      })
      repoInfo = await window.api.git.getRepoInfo(projectDataPath)
      const repoPath = repoInfo?.rootPath || projectDataPath
      await markProjectGitInitialized(project.id)
      const latestLog = await window.api.git.log(repoPath, 1).catch(() => [])
      const initialCommitCreated = Array.isArray(latestLog) && latestLog.length > 0
      return { initialized, stagedInitialFiles: initialCommitCreated, repoPath, initialCommitCreated }
    } catch (error) {
      logger.warn('Failed to ensure project Git repository', error as Error, {
        projectId: project.id,
        projectDataPath
      })
      throw error
    }
  })()

  projectGitEnsureInFlight.set(key, task)
  void task.then(
    () => {
      if (projectGitEnsureInFlight.get(key) === task) {
        projectGitEnsureInFlight.delete(key)
      }
    },
    () => {
      if (projectGitEnsureInFlight.get(key) === task) {
        projectGitEnsureInFlight.delete(key)
      }
    }
  )

  return task
}

export const ProjectService = {
  async list(): Promise<Project[]> {
    return db.projects.orderBy('updatedAt').reverse().toArray()
  },

  async getById(id: string): Promise<Project | undefined> {
    return db.projects.get(id)
  },

  async create(data: ProjectCreateInput): Promise<Project> {
    const now = new Date().toISOString()
    const projectId = uuid()

    // 创建项目目录结构
    let projectPath = data.dataPath
    if (data.dataPath) {
      try {
        projectPath = data.adoptExisting
          ? // 就地登记：dataPath 本身就是已整理好的项目根目录，直接采用，不新建子目录
            await adoptExistingProjectFolder(data.dataPath)
          : await createProjectStructure(data.dataPath, data.name)
      } catch (error) {
        logger.error('Failed to create project structure', error as Error)
        // 继续使用原始路径
      }
    }

    const project: Project = {
      id: projectId,
      name: data.name,
      description: data.description || '',
      major: typeof data.major === 'string' ? data.major.trim() : '',
      researchDirection: typeof data.researchDirection === 'string' ? data.researchDirection.trim() : '',
      template: data.template || 'ieee',
      language: data.language || 'zh',
      memoryConfig: resolveInitialMemoryConfig(data),
      targetJournal: data.targetJournal || '',
      dataPath: projectPath,
      gitInitialized: false,
      source: data.source,
      createdAt: now,
      updatedAt: now
    }

    const mainWritingItem: WritingItem | null = projectPath
      ? buildMainWritingItem({
          projectId,
          filePath: getDefaultMainWritingFolderPath(projectPath),
          orderIndex: 0
        })
      : null

    if (mainWritingItem?.filePath) {
      await initializeMainWritingFolder(mainWritingItem.filePath, mainWritingItem.templateId)
    }

    // 使用事务创建项目及其默认子项
    await db.transaction('rw', [db.projects, db.report_items, db.writing_items], async () => {
      await db.projects.add(project)

      if (mainWritingItem) {
        await db.writing_items.add(mainWritingItem)
      }

      // 创建默认的Report子项 (Main)
      const mainReportItem: ReportItem = {
        id: uuid(),
        projectId: projectId,
        itemType: 'main',
        title: 'Main Presentation',
        createdAt: now
      }
      await db.report_items.add(mainReportItem)
    })

    // 创建项目后立即导出备份
    if (projectPath) {
      try {
        await exportProjectData(projectId)
      } catch (error) {
        logger.warn('Failed to export initial project backup', error as Error)
      }

      if (!data.deferInitialArchive) {
        try {
          const gitResult = await ensureProjectGitRepository(project)
          if (gitResult.repoPath) {
            project.gitInitialized = true
          }
        } catch {
          // Git initialization must not block project creation.
        }
      }
    }

    return project
  },

  async ensureGitReady(project: Pick<Project, 'id' | 'dataPath'>): Promise<EnsureProjectGitResult> {
    return ensureProjectGitRepository(project)
  },

  async ensureStructure(project: Pick<Project, 'dataPath'>): Promise<void> {
    const projectPath = project.dataPath?.trim()
    if (!projectPath) {
      return
    }
    await ensureProjectDirectories(projectPath)
  },

  async update(id: string, data: Partial<Project>): Promise<void> {
    await db.projects.update(id, {
      ...data,
      updatedAt: new Date().toISOString()
    })
  },

  async remove(id: string, options: RemoveProjectOptions = {}): Promise<RemoveProjectResult> {
    const project = await db.projects.get(id)

    await db.transaction(
      'rw',
      [
        db.projects,
        db.idea_maps,
        db.idea_annotations,
        db.idea_snapshots,
        db.writing_items,
        db.writing_snapshots,
        db.report_items,
        db.report_releases,
        db.datahub_items,
        db.references,
        db.authors,
        db.research_workflow_runs,
        db.skill_bindings
      ],
      async () => {
        // Delete all related data
        const maps = await db.idea_maps.where('projectId').equals(id).toArray()
        for (const map of maps) {
          await db.idea_annotations.where('mapId').equals(map.id).delete()
          await db.idea_snapshots.where('mapId').equals(map.id).delete()
        }
        await db.idea_maps.where('projectId').equals(id).delete()

        const writingItems = await db.writing_items.where('projectId').equals(id).toArray()
        for (const item of writingItems) {
          await db.writing_snapshots.where('itemId').equals(item.id).delete()
        }
        await db.writing_items.where('projectId').equals(id).delete()

        const reportItems = await db.report_items.where('projectId').equals(id).toArray()
        for (const item of reportItems) {
          await db.report_releases.where('itemId').equals(item.id).delete()
        }
        await db.report_items.where('projectId').equals(id).delete()

        await db.datahub_items.where('projectId').equals(id).delete()
        await db.references.where('projectId').equals(id).delete()
        await db.authors.where('projectId').equals(id).delete()
        await db.research_workflow_runs.where('projectId').equals(id).delete()
        await db.skill_bindings.where('projectId').equals(id).delete()
        await db.projects.delete(id)
      }
    )

    const projectDataPath = project?.dataPath
    const shouldDeleteSourceFiles = Boolean(options.deleteSourceFiles && projectDataPath)

    if (!shouldDeleteSourceFiles) {
      return {
        sourceFilesDeletionAttempted: false,
        sourceFilesDeleted: false
      }
    }

    if (!projectDataPath) {
      return {
        sourceFilesDeletionAttempted: false,
        sourceFilesDeleted: false
      }
    }

    try {
      await window.api.file.deleteExternalDir(projectDataPath)

      return {
        sourceFilesDeletionAttempted: true,
        sourceFilesDeleted: true
      }
    } catch (error) {
      logger.warn('Failed to delete project source files', {
        projectId: id,
        dataPath: projectDataPath,
        error: error instanceof Error ? error.message : String(error)
      })

      return {
        sourceFilesDeletionAttempted: true,
        sourceFilesDeleted: false
      }
    }
  }
}
