/**
 * Skills from the claude-plugins.dev marketplace.
 *
 * A source looks like `marketplace:skill:<owner>/<repo>/<name>`. The marketplace API resolves it to a
 * GitHub folder, which is fetched with a shallow (and, when possible, sparse) git clone.
 */
import { spawn } from 'node:child_process'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import path from 'node:path'

import { loggerService } from '@logger'
import { findAllSkillDirectories, findSkillMdPath } from '@main/utils/markdownParser'
import { findExecutable } from '@main/utils/process'
import type { ResolvedSkill, SkillsResolveResponse } from '@types'
import { SkillsResolveResponseSchema } from '@types'
import { app } from 'electron'

import { pluginError } from './skillLayout'

const log = loggerService.withContext('ScopedSkillService')

const RESOLVE_ENDPOINT = 'https://api.claude-plugins.dev/api/v2/skills/resolve'
const SOURCE_SCHEME = 'marketplace:'
/** How deep a repository is searched for SKILL.md when the API's folder does not have one. */
const SKILL_SEARCH_DEPTH = 8

export interface MarketplaceRef {
  kind: 'plugin' | 'skill'
  owner: string
  repository: string
  name: string
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const invalid = (reason: string, where: string) => pluginError('INVALID_METADATA', { reason, path: where })

export function parseMarketplaceRef(sourcePath: string): MarketplaceRef {
  const text = sourcePath.trim()
  if (!text.startsWith(SOURCE_SCHEME)) throw invalid('Invalid marketplace source path', sourcePath)

  const [, kind, identifier] = text.split(':')
  if ((kind !== 'plugin' && kind !== 'skill') || !identifier) {
    throw invalid('Marketplace source must include kind and identifier', sourcePath)
  }
  const [owner, repository, ...nameParts] = identifier.split('/').filter(Boolean)
  if (!owner || !repository || nameParts.length === 0) {
    throw invalid('Marketplace identifier must include owner/repo/name', sourcePath)
  }
  return { kind, owner, repository, name: nameParts.join('/') }
}

/** A fresh folder under the temp dir for one download. */
export async function newDownloadFolder(): Promise<string> {
  const stamp = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`
  const folder = path.join(app.getPath('temp'), 'ei-ss', stamp)
  await fs.promises.mkdir(folder, { recursive: true })
  return folder
}

async function resolveOnMarketplace(target: string): Promise<SkillsResolveResponse> {
  const response = await fetch(RESOLVE_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'EasyIdea' },
    body: JSON.stringify({ target, limit: 10, offset: 0 })
  })
  if (!response.ok) {
    throw pluginError('TRANSACTION_FAILED', {
      operation: 'marketplace-fetch',
      reason: `HTTP ${response.status}: ${response.statusText}`
    })
  }

  const checked = SkillsResolveResponseSchema.safeParse(await response.json())
  if (!checked.success) {
    log.warn('Invalid scoped skill resolve response', { error: checked.error.message, target })
    throw invalid(`Invalid skills resolve response: ${checked.error.message}`, RESOLVE_ENDPOINT)
  }
  return checked.data
}

/** The entry with the requested name (any case), else the API's first answer. */
const pickSkill = (skills: ResolvedSkill[], name: string): ResolvedSkill | null =>
  skills.find((skill) => skill.name.toLowerCase() === name.toLowerCase()) ?? skills[0] ?? null

/** https://github.com/o/r/tree/<branch>/<dir> → https://github.com/o/r */
function repositoryUrl(sourceUrl: string): string {
  return sourceUrl.match(/^(https:\/\/github\.com\/[^/]+\/[^/]+)\/(?:tree|blob)\//)?.[1] ?? sourceUrl
}

/** The branch in a GitHub tree/blob URL: what lies between the marker and the skill folder. */
function branchIn(sourceUrl: string, relDir: string): string | null {
  const folder = relDir.replace(/\\/g, '/').replace(/^\/+/, '')
  const marker = ['/tree/', '/blob/'].find((candidate) => sourceUrl.includes(candidate))
  if (!marker) return null

  const rest = decodeURIComponent(sourceUrl.slice(sourceUrl.indexOf(marker) + marker.length))
  if (rest.endsWith(`/${folder}`)) return rest.slice(0, -(folder.length + 1)) || null
  const cut = rest.indexOf('/')
  return (cut === -1 ? rest : rest.slice(0, cut)) || null
}

/** Run a command; rejects with its stderr on a non-zero exit. */
function run(command: string, args: string[], keepOutput = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'pipe' })
    const out: string[] = []
    const err: string[] = []
    child.stdout?.on('data', (chunk) => out.push(chunk.toString()))
    child.stderr?.on('data', (chunk) => err.push(chunk.toString()))
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve(keepOutput ? out.join('') : '')
      else reject(new Error(err.join('') || `Command failed with code ${code}`))
    })
  })
}

/** Long paths are common in skill repositories on Windows. */
const GIT_LONG_PATHS = ['-c', 'core.longpaths=true']

async function remoteDefaultBranch(git: string, repoUrl: string): Promise<string | null> {
  try {
    const listing = await run(git, ['ls-remote', '--symref', '--', repoUrl, 'HEAD'], true)
    return listing.match(/ref: refs\/heads\/([^\s]+)/)?.[1] ?? null
  } catch (error) {
    log.warn('Failed to resolve scoped skill default branch', { repoUrl, error: messageOf(error) })
    return null
  }
}

function shallowClone(git: string, repoUrl: string, into: string, branch?: string | null) {
  const pinned = branch ? ['--branch', branch, '--single-branch'] : []
  return run(git, [...GIT_LONG_PATHS, 'clone', '--depth', '1', ...pinned, '--progress', '--', repoUrl, into])
}

/** Blob-less sparse clone that checks out only `folder`. */
async function sparseClone(git: string, repoUrl: string, into: string, folder: string, branch: string | null) {
  const pinned = branch ? ['--branch', branch, '--single-branch'] : []
  const sparse = ['--depth', '1', '--filter=blob:none', '--sparse', '--progress']
  await run(git, [...GIT_LONG_PATHS, 'clone', ...sparse, ...pinned, '--', repoUrl, into])
  await run(git, ['-C', into, ...GIT_LONG_PATHS, 'sparse-checkout', 'set', '--no-cone', folder])
}

/**
 * Sparse clone of just the skill folder when that works, else a shallow clone of the branch;
 * without a known branch, the default branch and then "master" are tried.
 */
async function cloneSkillRepository(repoUrl: string, into: string, preferredBranch: string | null, relDir?: string) {
  const git = findExecutable('git') ?? 'git'
  const branch = preferredBranch || (await remoteDefaultBranch(git, repoUrl))
  const folder = relDir?.replace(/\\/g, '/').replace(/^\/+/, '')

  if (folder) {
    try {
      await sparseClone(git, repoUrl, into, folder, branch)
      return
    } catch (error) {
      log.warn('Scoped skill sparse clone failed, retrying with regular clone', {
        repoUrl,
        branch,
        sparsePath: folder,
        error: messageOf(error)
      })
      await fs.promises.rm(into, { recursive: true, force: true })
      await fs.promises.mkdir(into, { recursive: true })
    }
  }

  if (branch) {
    await shallowClone(git, repoUrl, into, branch)
    return
  }
  try {
    await shallowClone(git, repoUrl, into)
  } catch (error) {
    log.warn('Scoped skill clone failed, retrying with master branch', { repoUrl, error: messageOf(error) })
    await shallowClone(git, repoUrl, into, 'master')
  }
}

/** The folder with SKILL.md: the API's folder, else one named like the skill, else the only one. */
async function locateSkillFolder(repoDir: string, name: string, relDir: string | null): Promise<string> {
  if (relDir) {
    const expected = path.resolve(repoDir, relDir)
    if (await findSkillMdPath(expected)) return expected
  }
  const found = await findAllSkillDirectories(repoDir, repoDir, SKILL_SEARCH_DEPTH)
  const named = found.find((entry) => path.basename(entry.folderPath) === name)
  if (named) return named.folderPath
  if (found.length === 1) return found[0].folderPath
  throw invalid('Unable to locate skill directory', repoDir)
}

/** Download the skill into `workFolder`; resolves with the folder that holds its SKILL.md. */
export async function downloadMarketplaceSkill(ref: MarketplaceRef, workFolder: string): Promise<string> {
  const target = `${ref.owner}/${ref.repository}/${ref.name}`
  const skill = pickSkill((await resolveOnMarketplace(target)).skills, ref.name)
  if (!skill) throw invalid('Marketplace skill not found in resolve response', target)

  const branch = branchIn(skill.sourceUrl, skill.relDir)
  await cloneSkillRepository(repositoryUrl(skill.sourceUrl), workFolder, branch, skill.relDir)
  return locateSkillFolder(workFolder, ref.name, skill.relDir)
}
