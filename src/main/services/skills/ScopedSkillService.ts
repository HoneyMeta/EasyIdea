/**
 * Skills scoped to a project (<project>/.claude/skills) or global (userData/.claude/skills):
 * listing, marketplace installs, local creation (including EasyIdea's built-in skills copied from
 * resources/builtin-skills), reading and removal.
 */
import * as fs from 'node:fs'
import path from 'node:path'

import { loggerService } from '@logger'
import { fileExists, isPathInside } from '@main/utils/file'
import { findSkillMdPath, parseSkillMetadata } from '@main/utils/markdownParser'
import type {
  InstalledPlugin,
  PluginMetadata,
  ScopedSkillBaseOptions,
  ScopedSkillCreateOptions,
  ScopedSkillInstallOptions,
  ScopedSkillReadOptions,
  ScopedSkillUninstallOptions
} from '@types'
import { app } from 'electron'

import { forgetPlugin, listCachedPlugins, rebuildPluginsCache, recordPlugin } from './installedPluginsCache'
import { downloadMarketplaceSkill, newDownloadFolder, parseMarketplaceRef } from './marketplaceSkill'
import {
  deleteSkillFolder,
  existingFolderName,
  isPluginError,
  pluginError,
  replaceSkillFolder,
  skillDirOf,
  toSkillFolderName,
  typeDirOf
} from './skillLayout'

const logger = loggerService.withContext('ScopedSkillService')

const BUILTIN_SKILL_RESOURCE_DIRECTORY = path.join('resources', 'builtin-skills')

/** Rules a project .gitignore needs so its installed skills and plugins are committed. */
const SKILL_TRACKING_RULES = [
  '!.claude/',
  '!.claude/skills/',
  '!.claude/skills/**',
  '!.claude/plugins/',
  '!.claude/plugins/**'
]

export class ScopedSkillService {
  private static instance: ScopedSkillService

  static getInstance(): ScopedSkillService {
    ScopedSkillService.instance ??= new ScopedSkillService()
    return ScopedSkillService.instance
  }

  async listInstalled(options: ScopedSkillBaseOptions): Promise<InstalledPlugin[]> {
    const workdir = this.resolveWorkdir(options)
    // forceRebuild：跳过缓存直接扫盘重建。卸载（尤其 AI 删盘）后用它刷新，避免缓存里残留已删技能。
    const installed = options.forceRebuild ? await rebuildPluginsCache(workdir) : await listCachedPlugins(workdir)
    return installed.filter((plugin) => plugin.type === 'skill')
  }

  async install(options: ScopedSkillInstallOptions): Promise<PluginMetadata> {
    const workdir = this.resolveWorkdir(options)
    const ref = parseMarketplaceRef(options.sourcePath)
    if (ref.kind !== 'skill') {
      throw pluginError('INVALID_METADATA', {
        reason: 'Scoped skill installs only support marketplace skill sources',
        path: options.sourcePath
      })
    }

    const download = await newDownloadFolder()
    try {
      const fetched = await downloadMarketplaceSkill(ref, download)
      const parsed = await parseSkillMetadata(fetched, options.sourcePath, 'skills')
      const folder = toSkillFolderName(parsed.filename)

      await fs.promises.mkdir(typeDirOf(workdir, 'skill'), { recursive: true })
      await replaceSkillFolder(`${options.scope}:${workdir}`, fetched, skillDirOf(workdir, folder))
      return await this.register(workdir, options.scope, folder, options.sourcePath, parsed)
    } finally {
      await fs.promises.rm(download, { recursive: true, force: true })
    }
  }

  async createLocal(options: ScopedSkillCreateOptions): Promise<PluginMetadata> {
    if (options.scope !== 'project' && options.scope !== 'global') {
      throw pluginError('INVALID_METADATA', {
        reason: 'Only project-scoped or global-scoped skills can be created locally',
        path: options.filename
      })
    }

    const workdir = this.resolveWorkdir(options)
    const folder = toSkillFolderName(options.filename || options.name)
    const skillDir = skillDirOf(workdir, folder)
    const skillFilePath = path.join(skillDir, 'SKILL.md')
    const sourcePath = options.sourcePath?.trim() || `local:skill:${folder}`

    try {
      await fs.promises.mkdir(skillDir, { recursive: true })
      await this.rejectSymlinkPath(skillDir)
      const resourceDir = options.resourceDir?.trim() ? await this.resolveTrustedResourceDir(options.resourceDir) : null
      if (resourceDir && options.useResourceSkillMd === true) {
        await this.copyResourceSkillMarkdown(resourceDir, skillFilePath)
      } else {
        await fs.promises.writeFile(skillFilePath, this.buildLocalSkillContent(options), 'utf8')
      }
      if (resourceDir) await this.copyLocalSkillResources(resourceDir, skillDir)
    } catch (error) {
      if (isPluginError(error)) throw error
      throw pluginError('WRITE_FAILED', { path: skillFilePath, reason: (error as Error)?.message ?? String(error) })
    }

    return this.register(
      workdir,
      options.scope,
      folder,
      sourcePath,
      await parseSkillMetadata(skillDir, sourcePath, 'skills')
    )
  }

  /** Record a skill that is now on disk and, for projects, make sure git tracks it. */
  private async register(
    workdir: string,
    scope: ScopedSkillBaseOptions['scope'],
    folder: string,
    sourcePath: string,
    parsed: PluginMetadata
  ): Promise<PluginMetadata> {
    const now = Date.now()
    const metadata: PluginMetadata = {
      ...parsed,
      filename: folder,
      sourcePath,
      type: 'skill',
      installedAt: now,
      updatedAt: now
    }
    await recordPlugin(workdir, { filename: folder, type: 'skill', metadata })
    if (scope === 'project') await this.ensureProjectSkillsTracked(workdir)
    return metadata
  }

  async uninstall(options: ScopedSkillUninstallOptions): Promise<void> {
    const workdir = this.resolveWorkdir(options)
    // 用磁盘/缓存里的真实文件夹名，不要再 sanitize：AI 整目录安装的技能文件夹常含点（如 xxx-v3.2.15c），
    // 重新 sanitize 后路径对不上，既删不掉磁盘文件夹、也清不掉缓存条目，导致"卸载后刷新还在"。
    const folder = existingFolderName(options.filename)
    await deleteSkillFolder(`${options.scope}:${workdir}`, folder, skillDirOf(workdir, folder))
    await forgetPlugin(workdir, folder, 'skill')
  }

  async readContent(options: ScopedSkillReadOptions): Promise<string> {
    const workdir = this.resolveWorkdir(options)
    // 同 uninstall：读取已存在的技能用真实文件夹名（可能含点），不要重新 sanitize。
    const skillDir = skillDirOf(workdir, existingFolderName(options.filename))
    const skillMdPath = await findSkillMdPath(skillDir)
    if (!skillMdPath) throw pluginError('FILE_NOT_FOUND', { path: path.join(skillDir, 'SKILL.md') })

    try {
      return await fs.promises.readFile(skillMdPath, 'utf8')
    } catch (error) {
      throw pluginError('READ_FAILED', { path: skillMdPath, reason: (error as Error)?.message ?? String(error) })
    }
  }

  private buildLocalSkillContent(options: ScopedSkillCreateOptions): string {
    const trimmedContent = options.content.trim()
    const normalized = trimmedContent.endsWith('\n') ? trimmedContent : `${trimmedContent}\n`

    if (/^---\r?\n[\s\S]*?\r?\n---/.test(trimmedContent)) {
      return normalized
    }

    const fallbackName = options.name.trim() || options.filename.trim()
    const fallbackDescription = options.description.trim() || fallbackName

    return [
      '---',
      `name: ${JSON.stringify(fallbackName)}`,
      `description: ${JSON.stringify(fallbackDescription)}`,
      '---',
      '',
      normalized.trimEnd(),
      ''
    ].join('\n')
  }

  private async resolveTrustedResourceDir(resourceDir: string): Promise<string> {
    const trimmed = resourceDir.trim()
    if (!trimmed || trimmed.includes('\0')) {
      throw pluginError('INVALID_METADATA', { reason: 'Invalid local skill resource directory', path: resourceDir })
    }

    const roots = this.getTrustedSkillResourceRoots()
    const candidates = path.isAbsolute(trimmed)
      ? [path.resolve(trimmed)]
      : roots.map((root) => path.resolve(root, trimmed))

    for (const resolved of candidates) {
      const trustedRoot = roots.find((root) => isPathInside(resolved, root))
      if (!trustedRoot || path.relative(trustedRoot, resolved) === '') {
        continue
      }

      try {
        const stats = await fs.promises.lstat(resolved)
        if (stats.isDirectory() && !stats.isSymbolicLink()) {
          logger.debug('Resolved local skill resource directory', { resourceDir, candidate: resolved, trustedRoot })
          return resolved
        }
      } catch {
        // Try the next trusted candidate.
      }
    }

    throw pluginError('INVALID_METADATA', {
      reason: 'Local skill resource directory must resolve inside application resources/builtin-skills',
      path: resourceDir
    })
  }

  private async copyResourceSkillMarkdown(sourceDir: string, destSkillFilePath: string): Promise<void> {
    const sourceSkillPath = path.join(sourceDir, 'SKILL.md')
    try {
      const stats = await fs.promises.lstat(sourceSkillPath)
      if (!stats.isFile() || stats.isSymbolicLink()) {
        throw new Error('Resource SKILL.md must be a regular file')
      }
      await fs.promises.copyFile(sourceSkillPath, destSkillFilePath)
    } catch (error) {
      throw pluginError('INVALID_METADATA', {
        reason: `Resource skill directory must include a readable SKILL.md: ${(error as Error)?.message ?? String(error)}`,
        path: sourceSkillPath
      })
    }
  }

  private getTrustedSkillResourceRoots(): string[] {
    const roots = new Set<string>()
    roots.add(path.join(app.getAppPath(), BUILTIN_SKILL_RESOURCE_DIRECTORY))

    if (typeof process.resourcesPath === 'string' && process.resourcesPath) {
      roots.add(path.join(process.resourcesPath, 'builtin-skills'))
      roots.add(path.join(process.resourcesPath, 'app.asar', BUILTIN_SKILL_RESOURCE_DIRECTORY))
      roots.add(path.join(process.resourcesPath, 'app.asar.unpacked', BUILTIN_SKILL_RESOURCE_DIRECTORY))
    }

    return [...roots].map((root) => path.resolve(root))
  }

  /** Copy a built-in skill's other files (scripts, references) next to its SKILL.md; symlinks are skipped. */
  private async copyLocalSkillResources(sourceDir: string, destDir: string): Promise<void> {
    for (const item of await fs.promises.readdir(sourceDir, { withFileTypes: true })) {
      if (this.isSkillMarkdownFile(item.name)) continue

      const from = path.join(sourceDir, item.name)
      const to = path.join(destDir, item.name)
      const stats = await fs.promises.lstat(from)

      if (stats.isSymbolicLink()) {
        logger.warn('Skipping symlink while copying local skill resource', { sourcePath: from })
      } else if (stats.isDirectory()) {
        await this.rejectSymlinkPath(to)
        await fs.promises.mkdir(to, { recursive: true })
        await this.copyLocalSkillResources(from, to)
      } else if (stats.isFile()) {
        await this.rejectSymlinkPath(to)
        await fs.promises.mkdir(path.dirname(to), { recursive: true })
        await fs.promises.copyFile(from, to)
      }
    }
  }

  private async rejectSymlinkPath(targetPath: string): Promise<void> {
    let stats: fs.Stats
    try {
      stats = await fs.promises.lstat(targetPath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    if (stats.isSymbolicLink()) {
      throw pluginError('INVALID_METADATA', {
        reason: 'Local skill resource copy refuses to follow symbolic links',
        path: targetPath
      })
    }
  }

  private isSkillMarkdownFile(filename: string): boolean {
    return filename.toLowerCase() === 'skill.md'
  }

  /** Append the missing un-ignore rules to an existing project .gitignore (never creates one). */
  private async ensureProjectSkillsTracked(workdir: string): Promise<void> {
    const gitignorePath = path.join(workdir, '.gitignore')
    if (!(await fileExists(gitignorePath))) return

    let content: string
    try {
      content = (await fs.promises.readFile(gitignorePath, 'utf8')).replace(/\r\n/g, '\n')
    } catch (error) {
      logger.warn('Failed to read project .gitignore when ensuring skills are tracked', {
        gitignorePath,
        error: (error as Error)?.message ?? String(error)
      })
      return
    }

    const missing = SKILL_TRACKING_RULES.filter((rule) => !content.includes(rule))
    if (missing.length === 0) return

    try {
      await fs.promises.writeFile(
        gitignorePath,
        `${content.trimEnd()}${['', '# EasyIdea Skills', ...missing].join('\n')}\n`,
        'utf8'
      )
    } catch (error) {
      logger.warn('Failed to update project .gitignore for skills tracking', {
        gitignorePath,
        error: (error as Error)?.message ?? String(error)
      })
    }
  }

  private resolveWorkdir(options: ScopedSkillBaseOptions): string {
    if (options.scope === 'global') {
      return app.getPath('userData')
    }

    if (!options.workdir) {
      throw pluginError('INVALID_METADATA', {
        reason: 'Project-scoped skill operations require a project workdir',
        path: ''
      })
    }

    return options.workdir
  }
}

export const scopedSkillService = ScopedSkillService.getInstance()
