import path from 'node:path'

import { loggerService } from '@logger'
import { scopedSkillService } from '@main/services/skills/ScopedSkillService'
import type { InstalledPlugin } from '@types'
import { app } from 'electron'

import type { SkillCatalogContext, SkillIndexEntry, SkillPromptSlice } from './types'

const logger = loggerService.withContext('SkillCatalogService')
const DEFAULT_MAX_INVENTORY_ITEMS = 12

const normalizeTerm = (value?: string | null) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '')

const sanitizeFolderName = (value: string) => value.replace(/[/\\]/g, '_').replace(/[^a-zA-Z0-9_-]/g, '_')

function resolveSkillPath(scope: 'project' | 'global', workdir: string | undefined, filename: string): string {
  const baseDir = scope === 'global' ? app.getPath('userData') : workdir || app.getPath('userData')
  return path.join(baseDir, '.claude', 'skills', sanitizeFolderName(filename))
}

function scoreSkill(entry: SkillIndexEntry, context: SkillCatalogContext): number {
  let score = 0
  const promptTerm = normalizeTerm(context.prompt)
  const selectedTerms = new Set((context.selectedSkillNames ?? []).map((value) => normalizeTerm(value)))
  const entryTerms = [
    entry.name,
    entry.displayName,
    entry.description,
    ...(entry.tags ?? []),
    ...(entry.triggers ?? [])
  ]
    .map((value) => normalizeTerm(value))
    .filter(Boolean)
  const allowedToolSet = new Set((context.allowedTools ?? []).filter(Boolean))

  if (selectedTerms.has(normalizeTerm(entry.name)) || selectedTerms.has(normalizeTerm(entry.displayName))) {
    score += 1000
  }

  if (promptTerm && entryTerms.some((term) => term && promptTerm.includes(term))) {
    score += 500
  }

  if ((entry.allowedTools ?? []).some((tool) => allowedToolSet.has(tool))) {
    score += 200
  }

  if (entry.scope === 'project') {
    score += 100
  }

  if (entry.packageName) {
    score += 10
  }

  return score
}

function toSkillIndexEntry(installed: InstalledPlugin, scope: 'project' | 'global', workdir?: string): SkillIndexEntry {
  return {
    name: installed.filename,
    displayName: installed.metadata.name || installed.filename,
    description: installed.metadata.description,
    scope,
    sourcePath: installed.metadata.sourcePath,
    skillPath: resolveSkillPath(scope, workdir, installed.filename),
    packageName: installed.metadata.packageName,
    allowedTools: installed.metadata.tools,
    tags: installed.metadata.tags,
    triggers: installed.metadata.triggers
  }
}

export class SkillCatalogService {
  private static instance: SkillCatalogService | null = null

  static getInstance(): SkillCatalogService {
    if (!this.instance) {
      this.instance = new SkillCatalogService()
    }
    return this.instance
  }

  async listForSession(context: SkillCatalogContext): Promise<SkillIndexEntry[]> {
    const [projectSkills, globalSkills] = await Promise.all([
      context.workdir
        ? scopedSkillService.listInstalled({ scope: 'project', workdir: context.workdir }).catch((error) => {
            logger.warn('Failed to list project skills for catalog', {
              workdir: context.workdir,
              error: error instanceof Error ? error.message : String(error)
            })
            return []
          })
        : Promise.resolve([]),
      scopedSkillService.listInstalled({ scope: 'global' }).catch((error) => {
        logger.warn('Failed to list global skills for catalog', {
          error: error instanceof Error ? error.message : String(error)
        })
        return []
      })
    ])

    const deduped = new Map<string, SkillIndexEntry>()

    for (const skill of projectSkills) {
      deduped.set(`project:${skill.filename}`, toSkillIndexEntry(skill, 'project', context.workdir))
    }
    for (const skill of globalSkills) {
      const key = deduped.has(`project:${skill.filename}`) ? `global:${skill.filename}` : `global:${skill.filename}`
      deduped.set(key, toSkillIndexEntry(skill, 'global'))
    }

    return Array.from(deduped.values()).sort((left, right) => {
      const scoreDiff = scoreSkill(right, context) - scoreSkill(left, context)
      if (scoreDiff !== 0) {
        return scoreDiff
      }

      if (left.scope !== right.scope) {
        return left.scope === 'project' ? -1 : 1
      }

      return left.displayName.localeCompare(right.displayName, 'en')
    })
  }

  async listPromptSlices(
    context: SkillCatalogContext
  ): Promise<{ slices: SkillPromptSlice[]; omittedCount: number; entries: SkillIndexEntry[] }> {
    const entries = await this.listForSession(context)
    const maxInventoryItems = Math.max(1, context.maxInventoryItems ?? DEFAULT_MAX_INVENTORY_ITEMS)
    const visibleEntries = entries.slice(0, maxInventoryItems)

    return {
      slices: visibleEntries.map((entry) => ({
        name: entry.name,
        displayName: entry.displayName,
        description: entry.description,
        scope: entry.scope,
        sourcePath: entry.sourcePath,
        packageName: entry.packageName,
        allowedTools: entry.allowedTools,
        tags: entry.tags
      })),
      omittedCount: Math.max(0, entries.length - visibleEntries.length),
      entries
    }
  }
}

export const skillCatalogService = SkillCatalogService.getInstance()
