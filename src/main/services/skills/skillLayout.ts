/**
 * Where skills live and how their folders are named and replaced.
 *
 * Skills use Claude Code's layout, which OpenCode also reads: <workdir>/.claude/skills/<folder>/SKILL.md
 * (project scope: the project folder; global scope: userData). Agents and commands sit next to
 * them in .claude/agents and .claude/commands, plugin packages in .claude/plugins/<name>.
 */
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import path from 'node:path'

import { loggerService } from '@logger'
import { copyDirectoryRecursive, deleteDirectoryRecursive } from '@main/utils/fileOperations'
import { renameWithRetry } from '@main/utils/renameWithRetry'
import type { PluginError, PluginType } from '@types'

const log = loggerService.withContext('ScopedSkillService')

const FOLDER_BY_TYPE: Record<PluginType, 'agents' | 'commands' | 'skills'> = {
  agent: 'agents',
  command: 'commands',
  skill: 'skills'
}

export const folderForType = (type: PluginType) => FOLDER_BY_TYPE[type]
export const claudeDirOf = (workdir: string) => path.join(workdir, '.claude')
export const typeDirOf = (workdir: string, type: PluginType) => path.join(claudeDirOf(workdir), folderForType(type))
export const skillDirOf = (workdir: string, folder: string) => path.join(typeDirOf(workdir, 'skill'), folder)

/** Typed PluginError value (thrown as-is; the IPC layer passes it to the renderer). */
export function pluginError<T extends PluginError['type']>(
  type: T,
  details: Omit<Extract<PluginError, { type: T }>, 'type'>
): Extract<PluginError, { type: T }> {
  return { type, ...details } as Extract<PluginError, { type: T }>
}

export function isPluginError(value: unknown): value is PluginError {
  return !!value && typeof value === 'object' && typeof (value as { type?: unknown }).type === 'string'
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const LONGEST_FOLDER_NAME = 80
const HASH_SUFFIX_LENGTH = 8

/**
 * Folder name for a skill being created or installed: only [A-Za-z0-9_-]; a name longer than 80
 * characters keeps its start and gets "-<8 hex of sha256>" so different long names stay distinct.
 */
export function toSkillFolderName(requested: string): string {
  const cleaned = requested
    .split('\0')
    .join('')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
  if (cleaned.length <= LONGEST_FOLDER_NAME) return cleaned
  const digest = crypto.createHash('sha256').update(cleaned).digest('hex').slice(0, HASH_SUFFIX_LENGTH)
  const head = cleaned.slice(0, LONGEST_FOLDER_NAME - HASH_SUFFIX_LENGTH - 1).replace(/[-_]+$/, '')
  return `${head}-${digest}`
}

/**
 * An existing folder name as it is on disk. Folders installed by other tools may contain dots
 * (e.g. xxx-v3.2.15c), so the name is not rewritten; only names that would leave the skills
 * folder are refused.
 */
export function existingFolderName(folder: string): string {
  const name = (folder ?? '').trim()
  if (!name || name === '.' || name === '..' || /[/\\]/.test(name) || name.includes('\0')) {
    throw pluginError('INVALID_METADATA', { reason: 'Unsafe skill folder name', path: folder })
  }
  return name
}

/** Install `source` as the folder `target`, replacing what is there; staged in `target.tmp`. */
export async function replaceSkillFolder(owner: string, source: string, target: string): Promise<void> {
  const staging = `${target}.tmp`
  let staged = false
  try {
    if (fs.existsSync(target)) {
      await deleteDirectoryRecursive(target)
      log.info('Removed existing skill folder', { agentId: owner, destPath: target })
    }
    await copyDirectoryRecursive(source, staging)
    staged = true
    await renameWithRetry(staging, target)
    log.info('Skill folder moved to final location', { agentId: owner, destPath: target })
  } catch (error) {
    if (staged) {
      await deleteDirectoryRecursive(staging).catch((cleanupError) =>
        log.error('Failed to rollback temp folder', { targetPath: staging, error: messageOf(cleanupError) })
      )
    }
    throw pluginError('TRANSACTION_FAILED', { operation: 'install-skill', reason: messageOf(error) })
  }
}

/** Delete a skill folder; one that is already gone is fine. */
export async function deleteSkillFolder(owner: string, folder: string, target: string): Promise<void> {
  try {
    await deleteDirectoryRecursive(target)
    log.info('Skill folder deleted', { agentId: owner, folderName: folder, skillPath: target })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw pluginError('TRANSACTION_FAILED', { operation: 'uninstall-skill', reason: messageOf(error) })
    }
    log.warn('Skill folder already deleted', { agentId: owner, folderName: folder, skillPath: target })
  }
}
