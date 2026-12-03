/**
 * <workdir>/.claude/plugins.json: the list of skills, agents and commands found under .claude,
 * rebuilt from disk whenever it is missing or unreadable.
 *
 * Sources scanned: .claude/agents/*.md, .claude/commands/*.md, .claude/skills/** (folders with
 * SKILL.md) and plugin packages in .claude/plugins/<name> (with .claude-plugin/plugin.json), whose
 * components are tagged with the package name and version.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'

import { loggerService } from '@logger'
import { directoryExists, fileExists, isPathInside, pathExists, writeWithLock } from '@main/utils/file'
import {
  findAllSkillDirectories,
  findSkillMdPath,
  parsePluginMetadata,
  parseSkillMetadata
} from '@main/utils/markdownParser'
import type { CachedPluginsData, InstalledPlugin, PluginManifest, PluginType } from '@types'
import { CachedPluginsDataSchema, PluginManifestSchema } from '@types'

import { claudeDirOf, folderForType, typeDirOf } from './skillLayout'

const log = loggerService.withContext('PluginCacheStore')

const CACHE_FILE = 'plugins.json'
const CACHE_VERSION = 1
const MARKDOWN_EXTENSIONS = ['.md', '.markdown']

type PackageTag = { packageName: string; packageVersion?: string }

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const isMarkdown = (name: string) => MARKDOWN_EXTENSIONS.includes(path.extname(name).toLowerCase())

async function readable(dir: string): Promise<boolean> {
  return fs.promises.access(dir, fs.constants.R_OK).then(
    () => true,
    () => false
  )
}

async function readCache(claudeDir: string): Promise<CachedPluginsData | null> {
  const file = path.join(claudeDir, CACHE_FILE)
  try {
    return CachedPluginsDataSchema.parse(JSON.parse(await fs.promises.readFile(file, 'utf-8')))
  } catch (error) {
    log.warn(`Failed to read cache file at ${file}`, { error: messageOf(error) })
    return null
  }
}

async function writeCache(claudeDir: string, plugins: InstalledPlugin[], version = CACHE_VERSION): Promise<void> {
  const data: CachedPluginsData = { version, lastUpdated: Date.now(), plugins }
  await writeWithLock(path.join(claudeDir, CACHE_FILE), JSON.stringify(data, null, 2), {
    atomic: true,
    encoding: 'utf-8'
  })
}

// ------------------------------------------------------------------ scanning

/** .claude/agents or .claude/commands: one markdown file per entry. */
async function scanFileComponents(workdir: string, type: 'agent' | 'command'): Promise<InstalledPlugin[]> {
  const dir = typeDirOf(workdir, type)
  if (!(await readable(dir))) {
    log.debug(`${type} directory not found or not accessible`, { directory: dir })
    return []
  }

  const found: InstalledPlugin[] = []
  const folder = folderForType(type)
  for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !isMarkdown(entry.name)) continue
    try {
      const metadata = await parsePluginMetadata(
        path.join(dir, entry.name),
        path.join(folder, entry.name),
        folder,
        type
      )
      found.push({ filename: entry.name, type, metadata })
    } catch (error) {
      log.warn(`Failed to parse ${type} plugin: ${entry.name}`, { error: messageOf(error) })
    }
  }
  return found
}

async function scanSkills(workdir: string): Promise<InstalledPlugin[]> {
  const dir = typeDirOf(workdir, 'skill')
  if (!(await readable(dir))) {
    log.debug('Skills directory not found or not accessible', { skillsPath: dir })
    return []
  }

  const found: InstalledPlugin[] = []
  for (const { folderPath, sourcePath } of await findAllSkillDirectories(dir, claudeDirOf(workdir))) {
    try {
      const metadata = await parseSkillMetadata(folderPath, sourcePath, 'skills')
      found.push({ filename: metadata.filename, type: 'skill', metadata })
    } catch (error) {
      log.warn(`Failed to parse skill plugin: ${sourcePath}`, { error: messageOf(error) })
    }
  }
  return found
}

/** One folder of a package: skill sub-folders, or agent/command markdown files. */
async function scanPackageFolder(dir: string, type: PluginType, tag: PackageTag): Promise<InstalledPlugin[]> {
  const found: InstalledPlugin[] = []
  let entries: fs.Dirent[]
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true })
  } catch (error) {
    log.warn('Failed to scan plugin package directory while rebuilding cache', {
      dirPath: dir,
      error: messageOf(error)
    })
    return found
  }

  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name)
    try {
      if (type === 'skill') {
        if (!entry.isDirectory() || !(await findSkillMdPath(entryPath))) continue
        const metadata = await parseSkillMetadata(entryPath, entry.name, 'plugins')
        found.push({ filename: metadata.filename, type, metadata: { ...metadata, ...tag } })
      } else if (entry.isFile() && isMarkdown(entry.name)) {
        const metadata = await parsePluginMetadata(entryPath, entry.name, 'plugins', type)
        found.push({ filename: metadata.filename, type, metadata: { ...metadata, ...tag } })
      }
    } catch (error) {
      log.warn('Failed to parse plugin component while rebuilding cache', {
        path: entryPath,
        type,
        error: messageOf(error)
      })
    }
  }
  return found
}

/** A component kind of a package: its default folder plus any extra folders the manifest names. */
async function scanPackageComponents(
  packageDir: string,
  defaultFolder: string,
  extra: string | string[] | undefined,
  type: PluginType,
  tag: PackageTag
): Promise<InstalledPlugin[]> {
  const seen = new Set<string>()
  const folders: string[] = []

  const standard = path.join(packageDir, defaultFolder)
  if (await directoryExists(standard)) {
    seen.add(standard)
    folders.push(standard)
  }
  for (const relative of extra === undefined ? [] : Array.isArray(extra) ? extra : [extra]) {
    const full = path.resolve(packageDir, relative)
    if (!isPathInside(full, packageDir)) {
      log.warn('Skipping custom path with path traversal while rebuilding cache', {
        customPath: relative,
        pluginDir: packageDir
      })
      continue
    }
    if (!seen.has(full) && (await pathExists(full))) {
      seen.add(full)
      folders.push(full)
    }
  }

  const found: InstalledPlugin[] = []
  for (const folder of folders) found.push(...(await scanPackageFolder(folder, type, tag)))
  return found
}

async function scanPackages(workdir: string): Promise<InstalledPlugin[]> {
  const root = path.join(claudeDirOf(workdir), 'plugins')
  if (!(await directoryExists(root))) return []

  const found: InstalledPlugin[] = []
  for (const entry of await fs.promises.readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue

    const packageDir = path.join(root, entry.name)
    const manifestFile = path.join(packageDir, '.claude-plugin', 'plugin.json')
    if (!(await fileExists(manifestFile))) {
      log.debug('Plugin manifest not found while rebuilding cache', { pluginDir: packageDir })
      continue
    }

    let manifest: PluginManifest
    try {
      manifest = PluginManifestSchema.parse(JSON.parse(await fs.promises.readFile(manifestFile, 'utf-8')))
    } catch (error) {
      log.warn('Failed to parse plugin manifest while rebuilding cache', {
        manifestPath: manifestFile,
        error: messageOf(error)
      })
      continue
    }

    const tag: PackageTag = { packageName: manifest.name, packageVersion: manifest.version }
    const parts = await Promise.all([
      scanPackageComponents(packageDir, 'skills', manifest.skills, 'skill', tag),
      scanPackageComponents(packageDir, 'agents', manifest.agents, 'agent', tag),
      scanPackageComponents(packageDir, 'commands', manifest.commands, 'command', tag)
    ])
    found.push(...parts.flat())
  }
  return found
}

// -------------------------------------------------------------------- public

/** Scan .claude and rewrite plugins.json (a write failure is logged; the scan result is returned). */
export async function rebuildPluginsCache(workdir: string): Promise<InstalledPlugin[]> {
  log.info('Rebuilding plugin cache from filesystem', { workdir })
  const claudeDir = claudeDirOf(workdir)
  if (!(await readable(claudeDir))) {
    log.warn('.claude directory not found, returning empty plugin list', { claudePath: claudeDir })
    return []
  }

  const groups = await Promise.all([
    scanFileComponents(workdir, 'agent'),
    scanFileComponents(workdir, 'command'),
    scanSkills(workdir),
    scanPackages(workdir)
  ])
  const plugins = groups.flat()

  try {
    await writeCache(claudeDir, plugins)
    log.info(`Rebuilt cache with ${plugins.length} plugins`, { workdir })
  } catch (error) {
    log.error('Failed to write cache file after rebuild', { error: messageOf(error) })
  }
  return plugins
}

export async function listCachedPlugins(workdir: string): Promise<InstalledPlugin[]> {
  const cached = await readCache(claudeDirOf(workdir))
  if (cached) {
    log.debug(`Loaded ${cached.plugins.length} plugins from cache`, { workdir })
    return cached.plugins
  }
  log.info('Cache read failed, rebuilding from filesystem', { workdir })
  return rebuildPluginsCache(workdir)
}

/** Apply `change` to the current list (rebuilt first if needed) and save it. */
async function updateCache(workdir: string, change: (plugins: InstalledPlugin[]) => InstalledPlugin[]) {
  const claudeDir = claudeDirOf(workdir)
  const cached = await readCache(claudeDir)
  const plugins = cached ? cached.plugins : await rebuildPluginsCache(workdir)
  await fs.promises.mkdir(claudeDir, { recursive: true })
  await writeCache(claudeDir, change(plugins), cached?.version ?? CACHE_VERSION)
}

const samePlugin = (a: InstalledPlugin, filename: string, type: PluginType) =>
  a.filename === filename && a.type === type

/** Add or replace an entry (matched by file name and type); installedAt defaults to now. */
export function recordPlugin(workdir: string, plugin: InstalledPlugin): Promise<void> {
  const entry: InstalledPlugin = {
    ...plugin,
    metadata: { ...plugin.metadata, installedAt: plugin.metadata.installedAt ?? Date.now() }
  }
  return updateCache(workdir, (plugins) => {
    const at = plugins.findIndex((existing) => samePlugin(existing, entry.filename, entry.type))
    if (at >= 0) plugins[at] = entry
    else plugins.push(entry)
    return plugins
  })
}

export function forgetPlugin(workdir: string, filename: string, type: PluginType): Promise<void> {
  return updateCache(workdir, (plugins) => plugins.filter((existing) => !samePlugin(existing, filename, type)))
}
