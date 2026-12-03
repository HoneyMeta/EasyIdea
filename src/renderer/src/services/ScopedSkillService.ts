import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import type {
  ScopedInstalledSkill,
  ScopedSkillCreateOptions,
  ScopedSkillInstallOptions,
  ScopedSkillReadOptions,
  ScopedSkillResult,
  ScopedSkillUninstallOptions,
  SkillScope
} from '@renderer/types'

const logger = loggerService.withContext('ScopedSkillService')

type RendererScopedSkillOptions = {
  scope: SkillScope
  projectId?: string
  forceRebuild?: boolean
}

async function resolveProjectWorkdir(projectId?: string): Promise<string> {
  if (!projectId) {
    throw new Error('Project scope requires a projectId')
  }

  const project = await db.projects.get(projectId)
  if (!project?.dataPath) {
    throw new Error(`Project ${projectId} not found or missing dataPath`)
  }

  return project.dataPath
}

async function unwrapResult<T>(promise: Promise<ScopedSkillResult<T>>): Promise<T> {
  const result = await promise
  if (result.success) {
    return result.data
  }

  const reason = 'reason' in result.error ? result.error.reason : 'Unknown scoped skill error'
  throw new Error(reason)
}

async function buildOptions<T extends { scope: SkillScope; workdir?: string }>(
  options: RendererScopedSkillOptions,
  payload?: Omit<T, 'scope' | 'workdir'>
): Promise<T> {
  const workdir = options.scope === 'project' ? await resolveProjectWorkdir(options.projectId) : undefined
  return {
    scope: options.scope,
    workdir,
    ...payload
  } as T
}

export const ScopedSkillService = {
  async listInstalled(options: RendererScopedSkillOptions): Promise<ScopedInstalledSkill[]> {
    logger.debug('Listing scoped skills', options)
    const built = await buildOptions(options)
    return unwrapResult(window.api.scopedSkill.listInstalled({ ...built, forceRebuild: options.forceRebuild }))
  },

  async install(
    options: RendererScopedSkillOptions & Pick<ScopedSkillInstallOptions, 'sourcePath'>
  ): Promise<ScopedInstalledSkill['metadata']> {
    logger.info('Installing scoped skill', {
      scope: options.scope,
      projectId: options.projectId,
      sourcePath: options.sourcePath
    })
    return unwrapResult(
      window.api.scopedSkill.install(
        await buildOptions<ScopedSkillInstallOptions>(options, { sourcePath: options.sourcePath })
      )
    )
  },

  async createLocal(
    options: RendererScopedSkillOptions &
      Pick<
        ScopedSkillCreateOptions,
        'filename' | 'name' | 'description' | 'content' | 'sourcePath' | 'resourceDir' | 'useResourceSkillMd'
      >
  ): Promise<ScopedInstalledSkill['metadata']> {
    logger.info('Creating local scoped skill', {
      scope: options.scope,
      projectId: options.projectId,
      filename: options.filename
    })
    return unwrapResult(
      window.api.scopedSkill.create(
        await buildOptions<ScopedSkillCreateOptions>(options, {
          filename: options.filename,
          name: options.name,
          description: options.description,
          content: options.content,
          sourcePath: options.sourcePath,
          resourceDir: options.resourceDir,
          useResourceSkillMd: options.useResourceSkillMd
        })
      )
    )
  },

  async uninstall(options: RendererScopedSkillOptions & Pick<ScopedSkillUninstallOptions, 'filename'>): Promise<void> {
    logger.info('Uninstalling scoped skill', {
      scope: options.scope,
      projectId: options.projectId,
      filename: options.filename
    })
    await unwrapResult(
      window.api.scopedSkill.uninstall(
        await buildOptions<ScopedSkillUninstallOptions>(options, { filename: options.filename })
      )
    )
  },

  async readContent(options: RendererScopedSkillOptions & Pick<ScopedSkillReadOptions, 'filename'>): Promise<string> {
    return unwrapResult(
      window.api.scopedSkill.readContent(
        await buildOptions<ScopedSkillReadOptions>(options, { filename: options.filename })
      )
    )
  }
}
