import { createHash } from 'node:crypto'
import type { Dirent } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import * as path from 'node:path'

import { loggerService } from '@logger'
import type { PluginError, PluginMetadata } from '@types'
import matter from 'gray-matter'
import { parse as parseYaml } from 'yaml'

import { getDirectorySize } from './fileOperations'

const log = loggerService.withContext('Utils:MarkdownParser')

// Front matter comes from downloaded skills and plugins, so YAML is read with the failsafe schema:
// only strings, lists and maps, nothing that could construct objects.
const readYaml = (text: string): unknown => parseYaml(text, { schema: 'failsafe' })

const SKILL_FILE_NAMES = ['SKILL.md', 'skill.md']

/** Path of the SKILL.md (or skill.md) directly inside `dirPath`, or null. */
export async function findSkillMdPath(folder: string) {
  for (const name of SKILL_FILE_NAMES) {
    const candidate = path.join(folder, name)
    const found = await stat(candidate).then(
      () => true,
      () => false
    )
    if (found) return candidate
  }
  return null
}

// ---------------------------------------------------------------------------------------------
// Front matter

/**
 * Line-based fallback for front matter that strict YAML rejects, typically a description such as
 * `Use this when example: user: "hi"`. Each `key:` line starts a field; following lines that are
 * not keys belong to the previous field. Values still go through YAML when they can.
 */
function salvageFrontmatter(content: string): Record<string, unknown> {
  const rows = content.split(/\r?\n/)
  if (rows[0]?.trim() !== '---') return {}
  const close = rows.findIndex((line, index) => index > 0 && line.trim() === '---')
  if (close < 0) return {}

  const fields: Record<string, unknown> = {}
  let pendingKey: string | undefined
  let pendingLines: string[] = []

  const toValue = (raw: string): unknown => {
    if (raw === '') return ''
    try {
      return readYaml(raw) ?? raw
    } catch {
      return raw
    }
  }
  const settlePending = () => {
    if (pendingKey !== undefined) fields[pendingKey] = toValue(pendingLines.join('\n').trim())
    pendingKey = undefined
    pendingLines = []
  }

  for (const line of rows.slice(1, close)) {
    const field = /^([A-Za-z0-9_-]+)\s*:(.*)$/.exec(line)
    if (!field) {
      if (pendingKey !== undefined) pendingLines.push(line)
      continue
    }
    settlePending()
    const inline = field[2].trimStart()
    if (inline) {
      fields[field[1]] = toValue(inline)
    } else {
      pendingKey = field[1]
    }
  }
  settlePending()
  return fields
}

/** Front matter as a plain record; falls back to {@link salvageFrontmatter} when YAML parsing fails. */
function readFrontmatter(content: string, where: Record<string, string>): Record<string, unknown> {
  try {
    const { data } = matter(content, { engines: { yaml: (text) => readYaml(text) as object } })
    return (data ?? {}) as Record<string, unknown>
  } catch (error) {
    log.warn('Front matter is not valid YAML, falling back to line parsing', {
      ...where,
      error: (error as Error)?.message ?? String(error)
    })
    const fields = salvageFrontmatter(content)
    log.warn('Front matter salvaged line by line', { ...where, keys: Object.keys(fields) })
    return fields
  }
}

const textOf = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

/** Accepts either a YAML list or a comma-separated string. */
function listOf(value: unknown): string[] | undefined {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string')
  const text = textOf(value)
  return text === undefined ? undefined : text.split(',').flatMap((item) => (item.trim() ? [item.trim()] : []))
}

const trimmedOrUndefined = (value: unknown): string | undefined => textOf(value)?.trim() || undefined

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

// ---------------------------------------------------------------------------------------------
// Metadata

/** Metadata of a single-file plugin (an agent or command markdown file). */
export async function parsePluginMetadata(
  filePath: string,
  sourcePath: string,
  category: string,
  kind: 'agent' | 'command'
) {
  const content = await readFile(filePath, 'utf8')
  const { size } = await stat(filePath)
  const meta = readFrontmatter(content, { filePath })
  const baseName = path.basename(filePath)

  const metadata: PluginMetadata = {
    sourcePath,
    filename: baseName,
    name: textOf(meta.name) ?? baseName.replace(/\.md$/, ''),
    description: textOf(meta.description),
    allowed_tools: listOf(meta['allowed-tools'] ?? meta.allowed_tools),
    tools: listOf(meta.tools),
    category,
    type: kind,
    tags: listOf(meta.tags),
    triggers: listOf(meta.triggers),
    version: textOf(meta.version),
    author: textOf(meta.author),
    size,
    contentHash: sha256(content)
  }
  return metadata
}

async function pointsToDirectory(entry: Dirent, parent: string): Promise<boolean> {
  if (entry.isDirectory()) return true
  if (!entry.isSymbolicLink()) return false
  try {
    return (await stat(path.join(parent, entry.name))).isDirectory()
  } catch {
    return false // dangling link or no permission
  }
}

/**
 * Finds skill folders (folders holding SKILL.md) below `dirPath`, following symlinked folders.
 * A skill folder is not searched further. When two skills share a folder name, the first one found wins.
 * `sourcePath` is relative to `basePath`.
 */
type SkillFolder = { folderPath: string; sourcePath: string }

export async function findAllSkillDirectories(
  folder: string,
  basePath: string,
  maxDepth = 10,
  currentDepth = 0,
  seen = new Set<string>()
): Promise<SkillFolder[]> {
  if (currentDepth > maxDepth) return []

  if (await findSkillMdPath(folder)) {
    const id = path.basename(folder)
    if (seen.has(id)) return []
    seen.add(id)
    return [{ folderPath: folder, sourcePath: path.relative(basePath, folder) }]
  }

  const found: SkillFolder[] = []
  try {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (await pointsToDirectory(entry, folder)) {
        const child = path.join(folder, entry.name)
        found.push(...(await findAllSkillDirectories(child, basePath, maxDepth, currentDepth + 1, seen)))
      }
    }
  } catch (error) {
    log.debug('Skipped unreadable folder while looking for skills', { folder, error: (error as Error).message })
  }
  return found
}

/**
 * Metadata of a skill folder. `filename` is the folder name, `size` the whole folder, and `contentHash`
 * covers SKILL.md only, so edits to other files in the skill do not invalidate caches.
 * Throws a {@link PluginError} object when the folder is not absolute, has no SKILL.md, or cannot be read.
 */
export async function parseSkillMetadata(folder: string, sourcePath: string, category: string) {
  const skillFolderPath = folder
  if (!folder || !path.isAbsolute(folder)) {
    const problem: PluginError = {
      type: 'INVALID_METADATA',
      reason: 'Skill folder path must be absolute',
      path: skillFolderPath
    }
    throw problem
  }

  const skillFile = await findSkillMdPath(skillFolderPath)
  if (!skillFile) {
    log.error('Skill folder has no SKILL.md', { skillFolderPath })
    // `message` is not part of the PluginError type but callers show it, so it travels along
    throw {
      type: 'FILE_NOT_FOUND',
      path: path.join(skillFolderPath, 'SKILL.md'),
      message: 'SKILL.md or skill.md not found in skill folder'
    } as PluginError
  }

  let content: string
  try {
    content = await readFile(skillFile, 'utf8')
  } catch (error) {
    log.error('Could not read SKILL.md', { skillFile, error })
    const problem: PluginError = {
      type: 'READ_FAILED',
      path: skillFile,
      reason: (error as Error).message || 'Unknown error'
    }
    throw problem
  }

  const meta = readFrontmatter(content, { skillMdPath: skillFile })
  const folderBase = path.basename(skillFolderPath)
  const size = await getDirectorySize(skillFolderPath).catch((error) => {
    log.error('Could not measure skill folder, reporting size 0', { skillFolderPath, error })
    return 0
  })

  const metadata: PluginMetadata = {
    sourcePath,
    filename: folderBase,
    name: trimmedOrUndefined(meta.name) ?? folderBase,
    description: trimmedOrUndefined(meta.description),
    tools: listOf(meta.tools),
    category,
    type: 'skill',
    tags: listOf(meta.tags),
    triggers: listOf(meta.triggers),
    version: textOf(meta.version),
    author: textOf(meta.author),
    size,
    contentHash: sha256(content)
  }
  return metadata
}
