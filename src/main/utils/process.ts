import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { loggerService } from '@logger'
import type { GitBashPathInfo, GitBashPathSource, GitPathInfo, GitPathSource } from '@shared/config/constant'
import { HOME_EASYIDEA_DIR } from '@shared/config/constant'

import { isWin } from '../constant'
import { ConfigKeys, configManager } from '../services/ConfigManager'
import { getResourcePath } from '.'
import { resolveManagedGitBinary } from './managedGit'
import getShellEnv, { refreshShellEnvCache } from './shell-env'

const log = loggerService.withContext('Utils:Process')

// =============================================================================================
// Bundled install scripts and ~/.easyidea/bin

/** Runs `resources/scripts/<scriptPath>` with Electron acting as plain Node. Rejects on a non-zero exit. */
export function runInstallScript(scriptName: string) {
  const script = path.join(getResourcePath(), 'scripts', scriptName)
  log.info(`Running install script ${script}`)

  return new Promise<void>((done, fail) => {
    const child = spawn(process.execPath, [script], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
    child.stdout.on('data', (chunk) => log.debug(`[${scriptName}] ${chunk}`))
    child.stderr.on('data', (chunk) => log.error(`[${scriptName}] ${chunk}`))
    child.once('close', (exitCode) => {
      if (exitCode === 0) {
        log.debug(`${scriptName} finished`)
        done()
        return
      }
      log.warn(`${scriptName} ended with exit code ${exitCode}`)
      fail(new Error(`Process exited with code ${exitCode}`))
    })
  })
}

const easyIdeaBinDir = () => path.join(os.homedir(), HOME_EASYIDEA_DIR, 'bin')

/** The file name of a tool binary on this platform (`bun` -> `bun.exe` on Windows). */
export async function getBinaryName(tool: string) {
  return isWin ? `${tool}.exe` : tool
}

/**
 * Without a name: the ~/.easyidea/bin folder. With a name: the tool's path inside that folder, or just
 * its file name (to be found on PATH) when the folder does not exist yet.
 */
export async function getBinaryPath(tool?: string) {
  const binDir = easyIdeaBinDir()
  if (!tool) return binDir
  const fileName = await getBinaryName(tool)
  return fs.existsSync(binDir) ? path.join(binDir, fileName) : fileName
}

export async function isBinaryExists(tool: string) {
  return fs.existsSync(await getBinaryPath(tool))
}

// =============================================================================================
// Looking a command up in the user's login-shell environment

type EnvMap = Record<string, string>

const LOOKUP_TIMEOUT_MS = 5000
const HARD_KILL = 'SIGKILL'
const LOOKUP_OUTPUT_LIMIT = 10 * 1024
// Letters, digits, '_' and '-', not starting with '-', at most 128 characters: nothing a shell could interpret.
const SAFE_COMMAND = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,127}$/

/** Runs a lookup tool and returns its stdout when it exits with 0; null on failure, error or timeout. */
function captureLookup(file: string, args: string[], env: EnvMap, label: string) {
  return new Promise<string | null>((answer) => {
    const run = { over: false, out: '' }
    const finish = (value: string | null) => {
      if (run.over) return
      run.over = true
      clearTimeout(watchdog)
      answer(value)
    }

    const child = spawn(file, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
    const watchdog = setTimeout(() => {
      if (run.over) return
      child.kill(HARD_KILL)
      log.debug(`Looking up '${label}' took too long`)
      finish(null)
    }, LOOKUP_TIMEOUT_MS)

    child.stdout.on('data', (chunk) => {
      if (run.out.length < LOOKUP_OUTPUT_LIMIT) run.out += chunk.toString()
    })
    child.once('close', (exitCode) => finish(exitCode === 0 ? run.out : null))
    child.once('error', (problem) => {
      log.warn(`Looking up '${label}' failed:`, { error: problem, platform: isWin ? 'windows' : 'unix' })
      finish(null)
    })
  })
}

/**
 * Absolute path of `command` as the user's shell would resolve it, or null.
 * - Windows asks `where` and only accepts a `.exe`: `.cmd`/`.bat` shims cannot be started with
 *   `spawn({ shell: false })`, which the MCP stdio transport uses.
 * - Elsewhere `/bin/sh -c 'command -v "$1"'` is used (the name is passed as an argument, never spliced
 *   into the script) and only absolute paths count, so aliases, functions and builtins are rejected.
 */
export async function findCommandInShellEnv(command: string, shellEnv: EnvMap) {
  if (!SAFE_COMMAND.test(command)) {
    log.warn(`Refusing to look up '${command}': only letters, digits, '_' and '-' are allowed`)
    return null
  }

  if (isWin) {
    const listing = await captureLookup('where', [command], shellEnv, command)
    const candidates = listing?.trim() ? listing.trim().split(/\r?\n/) : []
    const exe = candidates.find((candidate) => candidate.toLowerCase().endsWith('.exe'))
    if (!exe) {
      log.debug(
        candidates.length > 0
          ? `'${command}' resolves to ${candidates[0]}, which is not an .exe; ignoring it`
          : `'${command}' is not on the shell PATH`
      )
    }
    return exe ?? null
  }

  const listing = await captureLookup('/bin/sh', ['-c', 'command -v "$1"', '--', command], shellEnv, command)
  const first = listing?.trim() ? listing.trim().split('\n')[0] : undefined
  if (!first) {
    log.debug(`'${command}' is not on the shell PATH`)
    return null
  }
  if (!path.isAbsolute(first)) {
    log.debug(`'${command}' is an alias or builtin (${first}); ignoring it`)
    return null
  }
  return first
}

// =============================================================================================
// Locating executables

/** `commonPaths` are checked first on every platform; `extensions` (Windows, default ['.exe']) filter where.exe hits. */
export type FindExecutableOptions = { extensions?: string[]; commonPaths?: string[] }

const programFiles = () => process.env.ProgramFiles || 'C:\\Program Files'
const programFilesX86 = () => process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'

/** Folders where Git for Windows is usually installed. */
function gitInstallRoots(): string[] {
  const roots = [path.join(programFiles(), 'Git'), path.join(programFilesX86(), 'Git')]
  if (process.env.LOCALAPPDATA) roots.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Git'))
  return roots
}

const firstExisting = (candidates: string[]) => candidates.find((candidate) => fs.existsSync(candidate))

/** Runs a synchronous lookup tool and returns its trimmed stdout, or null when it fails. */
function lookupSync(tool: string, name: string): string | null {
  try {
    return execFileSync(tool, [name], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim()
  } catch (error) {
    log.debug(`${tool} ${name} found nothing`, { error })
    return null
  }
}

/** True when `file` sits in the current working directory or below it (a classic planted-binary trick). */
function isUnderWorkingDirectory(file: string): boolean {
  const cwd = process.cwd().toLowerCase()
  const folder = path.dirname(path.resolve(file)).toLowerCase()
  return folder === cwd || folder.startsWith(cwd + path.sep)
}

/**
 * Full path of an executable, or null.
 * Order: `commonPaths`; then on macOS/Linux `which`; on Windows the standard Git locations (for `git`)
 * followed by `where.exe`, keeping only allowed extensions and skipping anything under the working folder.
 */
export function findExecutable(program: string, options?: FindExecutableOptions): string | null {
  const preset = firstExisting(options?.commonPaths ?? [])
  if (preset) {
    log.debug(`Using preset location for ${program}`, { path: preset })
    return preset
  }

  if (!isWin) {
    const viaWhich = lookupSync('which', program)
    return viaWhich && fs.existsSync(viaWhich) ? viaWhich : null
  }

  if (program === 'git') {
    const standard = firstExisting([
      path.join(programFiles(), 'Git', 'cmd', 'git.exe'),
      path.join(programFilesX86(), 'Git', 'cmd', 'git.exe')
    ])
    if (standard) return standard
  }

  // where.exe is asked for the bare name so it lists npm, npm.cmd, npm.exe ...; we pick by extension.
  const listing = lookupSync('where.exe', program)
  if (!listing) return null
  const allowed = (options?.extensions ?? ['.exe']).map((extension) => extension.toLowerCase())

  for (const candidate of listing.split(/\r?\n/).map((line) => line.trim())) {
    if (!candidate || !allowed.some((extension) => candidate.toLowerCase().endsWith(extension))) continue
    if (isUnderWorkingDirectory(candidate)) {
      log.warn('Ignoring an executable that lives in the working directory', { path: candidate })
      continue
    }
    return candidate
  }
  return null
}

// =============================================================================================
// Git

/** Stores a discovered location in the config, marked as found automatically. */
function remember(pathKey: ConfigKeys, sourceKey: ConfigKeys, location: string) {
  configManager.set(pathKey, location)
  configManager.set(sourceKey, 'auto' satisfies GitPathSource & GitBashPathSource)
  log.info('Remembered discovered location', { key: pathKey, path: location })
}

/** git on PATH or, on Windows, in a standard install folder. */
export function findGit(): string | null {
  const onPath = findExecutable('git')
  if (onPath || !isWin) return onPath

  const installed = firstExisting(gitInstallRoots().map((root) => path.join(root, 'cmd', 'git.exe')))
  if (!installed) log.debug('No git.exe on PATH or in the usual install folders')
  return installed ?? null
}

/** The resolved path when `customPath` exists and is named git.exe (Windows) / git; otherwise null. */
export function validateGitPath(candidate?: string | null) {
  if (!candidate) return null
  const absolute = path.resolve(candidate)
  const expected = isWin ? 'git.exe' : 'git'
  const problem = !fs.existsSync(absolute)
    ? 'Configured git does not exist'
    : path.basename(absolute).toLowerCase() !== expected
      ? `Configured git is not ${expected}`
      : null
  if (problem) log.warn(problem, { path: absolute })
  return problem ? null : absolute
}

/**
 * The git to use: EASYIDEA_GIT_PATH, then the configured path, then discovery (remembered in the
 * config as source 'auto'), and finally the managed runtime in ~/.easyidea/git-runtime (never
 * remembered, so a later cleanup cannot leave a stale path behind).
 */
export function autoDiscoverGit(): string | null {
  const override = process.env.EASYIDEA_GIT_PATH
  if (override) {
    const usable = validateGitPath(override)
    if (usable) return usable
    log.warn('EASYIDEA_GIT_PATH does not point at a usable git', { path: override })
  }

  const configured = configManager.get<string | undefined>(ConfigKeys.GitPath)
  if (configured) {
    const usable = validateGitPath(configured)
    if (usable) return usable
    log.warn('Configured git is no longer usable; searching again', {
      path: configured,
      source: configManager.get<GitPathSource | undefined>(ConfigKeys.GitPathSource)
    })
  }

  const found = findGit()
  if (!found) {
    const managed = resolveManagedGitBinary()
    if (managed) log.info('Falling back to the managed git runtime', { path: managed })
    return managed
  }

  const usable = validateGitPath(found)
  if (!usable) {
    log.warn('Discovered git failed validation', { path: found })
    return null
  }
  remember(ConfigKeys.GitPath, ConfigKeys.GitPathSource, usable)
  return usable
}

/** The configured git (cleared from the config when it no longer exists), discovering one when none is set. */
export function getGitPathInfo(): GitPathInfo {
  const stored = configManager.get<string | null>(ConfigKeys.GitPath) ?? null
  if (stored) {
    const usable = validateGitPath(stored)
    if (usable) {
      return { path: usable, source: configManager.get<GitPathSource | null>(ConfigKeys.GitPathSource) ?? null }
    }
    configManager.set(ConfigKeys.GitPath, null)
    configManager.set(ConfigKeys.GitPathSource, null)
  }

  const discovered = autoDiscoverGit()
  return { path: discovered, source: discovered ? 'auto' : null }
}

let managedGitInstall: Promise<string | null> | null = null

/**
 * Makes sure some git exists: returns an existing one, or downloads the managed runtime
 * (resources/scripts/install-git.js). Concurrent callers share one download; after a failure
 * (e.g. offline) the next call tries again. Resolves null when no git could be provided.
 */
export async function ensureGitAvailable(): Promise<string | null> {
  const available = autoDiscoverGit() || findGit()
  if (available) return available

  managedGitInstall ??= (async () => {
    log.info('No git found; downloading the managed git runtime')
    try {
      await runInstallScript('install-git.js')
      const binary = resolveManagedGitBinary()
      if (binary) log.info('Managed git runtime ready', { path: binary })
      else log.warn('install-git.js finished but no git binary appeared')
      return binary
    } catch (error) {
      log.warn('Managed git download failed', { error: error instanceof Error ? error.message : String(error) })
      managedGitInstall = null
      return null
    }
  })()
  return managedGitInstall
}

/** Whether git can be used, preferring the configured one; re-reads the shell PATH to notice fresh installs. */
type GitAvailability = { available: boolean; path: string | null }

export async function checkGitAvailable(): Promise<GitAvailability> {
  const configured = getGitPathInfo().path
  if (configured) return { available: true, path: configured }

  let found: string | null
  if (isWin) {
    found = findGit()
  } else {
    refreshShellEnvCache()
    found = await findCommandInShellEnv('git', await getShellEnv())
  }
  log.debug(found ? `git available at ${found}` : 'git not available')
  return { available: found !== null, path: found }
}

// =============================================================================================
// Git Bash (Windows only)

/** The resolved path when `customPath` exists and is a bash.exe; otherwise null. */
export function validateGitBashPath(candidate?: string | null) {
  if (!candidate) return null
  const absolute = path.resolve(candidate)
  const problem = !fs.existsSync(absolute)
    ? 'Configured Git Bash does not exist'
    : !absolute.toLowerCase().endsWith('bash.exe')
      ? 'Configured Git Bash is not bash.exe'
      : null
  if (problem) log.warn(problem, { path: absolute })
  return problem ? null : absolute
}

/** Where bash.exe sits relative to git.exe in the common Git layouts. */
function bashBesideGit(gitExe: string): string[] {
  return [
    path.resolve(gitExe, '..', '..', 'bin', 'bash.exe'), // Git for Windows: Git\cmd\git.exe
    path.resolve(gitExe, '..', 'bash.exe'), // portable Git: Git\bin\git.exe
    path.resolve(gitExe, '..', '..', 'usr', 'bin', 'bash.exe') // MSYS2: msys64\usr\bin\git.exe
  ]
}

/**
 * bash.exe of Git for Windows, or null (always null off Windows).
 * Order: `customPath`, CLAUDE_CODE_GIT_BASH_PATH, next to the git.exe on PATH, the usual install folders.
 */
export function findGitBash(preferred?: string | null) {
  if (!isWin) return null

  if (preferred) {
    const usable = validateGitBashPath(preferred)
    if (usable) return usable
    log.warn('Configured Git Bash is not usable', { path: preferred })
  }

  const override = process.env.CLAUDE_CODE_GIT_BASH_PATH
  if (override) {
    const usable = validateGitBashPath(override)
    if (usable) return usable
    log.warn('CLAUDE_CODE_GIT_BASH_PATH does not point at bash.exe', { path: override })
  }

  const gitExe = findExecutable('git')
  if (gitExe) {
    const derived = firstExisting(bashBesideGit(gitExe))
    if (derived) return derived
    log.debug('No bash.exe next to git.exe', { gitExe })
  }

  const installed = firstExisting(gitInstallRoots().map((root) => path.join(root, 'bin', 'bash.exe')))
  if (!installed) log.debug('No bash.exe found')
  return installed ?? null
}

/**
 * The Git Bash to use on Windows: CLAUDE_CODE_GIT_BASH_PATH, then the configured path, then discovery
 * (remembered in the config as source 'auto').
 */
export function autoDiscoverGitBash() {
  if (!isWin) return null

  const override = process.env.CLAUDE_CODE_GIT_BASH_PATH
  if (override) {
    const usable = validateGitBashPath(override)
    if (usable) return usable
    log.warn('CLAUDE_CODE_GIT_BASH_PATH does not point at bash.exe', { path: override })
  }

  const configured = configManager.get<string | undefined>(ConfigKeys.GitBashPath)
  if (configured) {
    const usable = validateGitBashPath(configured)
    if (usable) return usable
    log.warn('Configured Git Bash is no longer usable; searching again', {
      path: configured,
      source: configManager.get<GitBashPathSource | undefined>(ConfigKeys.GitBashPathSource)
    })
  }

  const found = findGitBash()
  if (found) remember(ConfigKeys.GitBashPath, ConfigKeys.GitBashPathSource, found)
  return found
}

/** The configured Git Bash (as stored, not re-validated), discovering one when none is set. */
export function getGitBashPathInfo() {
  const none: GitBashPathInfo = { path: null, source: null }
  if (!isWin) return none

  const stored = configManager.get<string | null>(ConfigKeys.GitBashPath) ?? null
  if (stored) {
    return { path: stored, source: configManager.get<GitBashPathSource | null>(ConfigKeys.GitBashPathSource) ?? null }
  }
  const discovered = autoDiscoverGitBash()
  return { path: discovered, source: discovered ? 'auto' : null }
}
