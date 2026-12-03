import fs from 'node:fs'
import path from 'node:path'

import { loggerService } from '@logger'
import { findSkillMdPath } from '@main/utils/markdownParser'

import { skillCatalogService } from './SkillCatalogService'
import type { LoadedSkill, SkillCatalogContext, SkillIndexEntry } from './types'

const logger = loggerService.withContext('SkillContentService')

const normalizeTerm = (value?: string | null) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '')

function resolveCandidate(entry: SkillIndexEntry, name: string): number {
  const target = normalizeTerm(name)
  if (!target) {
    return -1
  }

  const exactTerms = [entry.name, entry.displayName, path.basename(entry.skillPath)].map((value) =>
    normalizeTerm(value)
  )
  if (exactTerms.some((term) => term === target)) {
    return 1000
  }

  const containsTerms = [
    entry.name,
    entry.displayName,
    entry.description,
    ...(entry.tags ?? []),
    ...(entry.triggers ?? [])
  ].map((value) => normalizeTerm(value))
  if (containsTerms.some((term) => term && term.includes(target))) {
    return 500
  }

  return -1
}

export class SkillContentService {
  private static instance: SkillContentService | null = null

  static getInstance(): SkillContentService {
    if (!this.instance) {
      this.instance = new SkillContentService()
    }
    return this.instance
  }

  async loadByName(name: string, context: SkillCatalogContext): Promise<LoadedSkill> {
    const entries = await skillCatalogService.listForSession(context)
    const matched = entries
      .map((entry) => ({ entry, score: resolveCandidate(entry, name) }))
      .filter((item) => item.score >= 0)
      .sort((left, right) => right.score - left.score)[0]?.entry

    if (!matched) {
      throw new Error(`Skill not found: ${name}`)
    }

    const skillMdPath = await findSkillMdPath(matched.skillPath)
    if (!skillMdPath) {
      throw new Error(`SKILL.md not found for skill: ${matched.displayName}`)
    }

    try {
      const content = await fs.promises.readFile(skillMdPath, 'utf8')
      return { entry: matched, content }
    } catch (error) {
      logger.warn('Failed to load skill content', {
        name,
        skillPath: skillMdPath,
        error: error instanceof Error ? error.message : String(error)
      })
      throw error
    }
  }
}

export const skillContentService = SkillContentService.getInstance()
