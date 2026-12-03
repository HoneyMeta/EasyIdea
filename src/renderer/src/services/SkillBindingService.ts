import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import type { ProjectModuleKey, SkillBinding, SkillScope } from '@renderer/types'

const logger = loggerService.withContext('SkillBindingService')

export function buildSkillBindingId(scope: SkillScope, filename: string, projectId?: string): string {
  return scope === 'global' ? `global:${filename}` : `project:${projectId}:${filename}`
}

function normalizeModuleKeys(moduleKeys: ProjectModuleKey[]): ProjectModuleKey[] {
  if (!moduleKeys.length) {
    return ['all']
  }

  if (moduleKeys.includes('all')) {
    return ['all']
  }

  return Array.from(new Set(moduleKeys))
}

export const SkillBindingService = {
  async listProjectBindings(projectId: string): Promise<SkillBinding[]> {
    return db.skill_bindings.where('projectId').equals(projectId).toArray()
  },

  async listGlobalBindings(): Promise<SkillBinding[]> {
    return db.skill_bindings.where('scope').equals('global').toArray()
  },

  async getBinding(scope: SkillScope, filename: string, projectId?: string): Promise<SkillBinding | undefined> {
    return db.skill_bindings.get(buildSkillBindingId(scope, filename, projectId))
  },

  async upsert(binding: Omit<SkillBinding, 'id' | 'createdAt' | 'updatedAt'>): Promise<SkillBinding> {
    const now = new Date().toISOString()
    const id = buildSkillBindingId(binding.scope, binding.filename, binding.projectId)
    const existing = await db.skill_bindings.get(id)
    const record: SkillBinding = {
      id,
      scope: binding.scope,
      projectId: binding.scope === 'project' ? binding.projectId : undefined,
      filename: binding.filename,
      provider: binding.provider,
      enabled: binding.enabled,
      moduleKeys: normalizeModuleKeys(binding.moduleKeys),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    }

    await db.skill_bindings.put(record)
    return record
  },

  async ensureDefaultBinding(params: {
    scope: SkillScope
    projectId?: string
    filename: string
    provider: string
  }): Promise<SkillBinding> {
    const existing = await this.getBinding(params.scope, params.filename, params.projectId)

    return this.upsert({
      scope: params.scope,
      projectId: params.projectId,
      filename: params.filename,
      provider: existing?.provider ?? params.provider,
      enabled: existing?.enabled ?? true,
      moduleKeys: existing?.moduleKeys ?? ['all']
    })
  },

  async remove(scope: SkillScope, filename: string, projectId?: string): Promise<void> {
    const id = buildSkillBindingId(scope, filename, projectId)
    await db.skill_bindings.delete(id)
  },

  async removeProjectBindings(projectId: string): Promise<void> {
    await db.skill_bindings.where('projectId').equals(projectId).delete()
  },

  async getEffectiveBindings(projectId: string, moduleKey: ProjectModuleKey): Promise<SkillBinding[]> {
    const [projectBindings, globalBindings] = await Promise.all([
      this.listProjectBindings(projectId),
      this.listGlobalBindings()
    ])

    const visible = [...projectBindings, ...globalBindings].filter(
      (binding) =>
        binding.enabled &&
        (moduleKey === 'all' || binding.moduleKeys.includes('all') || binding.moduleKeys.includes(moduleKey))
    )

    const deduped = new Map<string, SkillBinding>()
    for (const binding of visible.sort((left, right) => {
      if (left.scope === right.scope) return 0
      return left.scope === 'project' ? -1 : 1
    })) {
      if (!deduped.has(binding.filename)) {
        deduped.set(binding.filename, binding)
      }
    }

    const result = Array.from(deduped.values())
    logger.debug('Resolved effective skill bindings', { projectId, moduleKey, count: result.length })
    return result
  }
}
