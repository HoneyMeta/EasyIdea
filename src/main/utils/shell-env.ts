import { spawn } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'

import { loggerService } from '@logger'
import { isMac, isWin } from '@main/constant'
import { buildPwshCommandArgs, resolveWindowsPwshExecutable } from '@main/utils/pwsh'

const log = loggerService.withContext('ShellEnv')

// Profiles get this long to load; a shell stuck on a prompt or `read` is killed afterwards.
const SHELL_TIMEOUT_MS = 15_000

type EnvMap = Record<string, string>

const homeFrom = (env: NodeJS.ProcessEnv | EnvMap): string =>
  env.HOME || env.Home || env.USERPROFILE || env.UserProfile || os.homedir()

/**
 * Adds ~/.easyidea/bin to the end of PATH (in place). Existing entries keep their order, empty and
 * duplicate entries are dropped (compared case-insensitively on Windows), and every PATH-like key keeps
 * its original spelling. Off Windows `PATH` itself is always set too.
 */
export function appendEasyIdeaBinToPath(env: EnvMap): void {
  const separator = isWin ? ';' : ':'
  const pathKeys = Object.keys(env).filter((key) => key.toLowerCase() === 'path')
  const primaryKey = pathKeys[0] ?? (isWin ? 'Path' : 'PATH')
  const current = env[primaryKey] || env.PATH || ''
  const comparable = (entry: string) => (isWin ? path.normalize(entry).toLowerCase() : path.normalize(entry))

  const seen = new Set<string>()
  const entries = [
    ...current.split(separator).map((entry) => entry.trim()),
    path.join(homeFrom(env), '.easyidea', 'bin')
  ]
  const kept = entries.filter((entry) => {
    if (!entry || seen.has(comparable(entry))) return false
    seen.add(comparable(entry))
    return true
  })

  const joined = kept.join(separator)
  for (const key of pathKeys.length > 0 ? pathKeys : [primaryKey]) {
    env[key] = joined
  }
  if (!isWin) env.PATH = joined
}

/** The program and arguments that print the login environment as NAME=value lines. */
function environmentDumpCommand(): { shell: string; args: string[] } {
  if (isWin) {
    const listing = "Get-ChildItem Env: | ForEach-Object { '{0}={1}' -f $_.Name, $_.Value }"
    return { shell: resolveWindowsPwshExecutable(), args: buildPwshCommandArgs(listing) }
  }

  let shell = process.env.SHELL
  if (!shell) {
    // Rare for a desktop session; fall back to the platform's default login shell.
    shell = isMac ? '/bin/zsh' : '/bin/bash'
    log.warn(`SHELL is not set; assuming ${shell}, which may not be the user's login shell`)
  }
  // -i -l: interactive login shell, so .profile/.zprofile/.bashrc are sourced as in a terminal.
  return { shell, args: ['-ilc', 'env'] }
}

/** NAME=value lines to a map; blank lines and lines without a name before '=' are ignored. */
function parseEnvListing(listing: string): EnvMap {
  const env: EnvMap = {}
  for (const raw of listing.split(/\r?\n/)) {
    const line = raw.trim()
    const cut = line.indexOf('=')
    if (cut > 0) env[line.slice(0, cut)] = line.slice(cut + 1)
  }
  return env
}

/**
 * Starts the user's login shell in their home folder and returns the environment it ends up with, so
 * tools installed through shell profiles (nvm, pyenv, Homebrew ...) are found. Rejects on timeout,
 * spawn failure or a non-zero exit.
 */
function readLoginShellEnvironment(): Promise<EnvMap> {
  const home = homeFrom(process.env)
  if (!home) return Promise.reject(new Error("Could not determine user's home directory."))

  const { shell, args } = environmentDumpCommand()
  const describe = () => `Shell: ${shell}. Args: ${args.join(' ')}. CWD: ${home}`
  log.debug(`Reading login environment via ${shell} ${args.join(' ')} in ${home}`)

  return new Promise<EnvMap>((resolve, reject) => {
    let done = false
    let stdout = ''
    let stderr = ''
    const settle = (outcome: () => void) => {
      if (done) return
      done = true
      clearTimeout(watchdog)
      outcome()
    }

    const child = spawn(shell, args, { cwd: home, detached: false, stdio: ['ignore', 'pipe', 'pipe'], shell: false })

    const watchdog = setTimeout(() => {
      const message = `Timed out after ${SHELL_TIMEOUT_MS}ms while retrieving shell environment. ${describe()}`
      log.error(message)
      child.kill()
      settle(() => reject(new Error(message)))
    }, SHELL_TIMEOUT_MS)

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => (stdout += chunk))
    child.stderr.on('data', (chunk: string) => (stderr += chunk))

    child.on('error', (error) => {
      log.error(`Could not start ${shell}`, error)
      settle(() => reject(new Error(`Failed to start shell: ${error.message}`)))
    })

    child.on('close', (code) => {
      if (done) return
      if (code !== 0) {
        const message = `Shell process exited with code ${code}. ${describe()}. Stderr: ${stderr.trim()}`
        log.error(message)
        settle(() => reject(new Error(message)))
        return
      }
      if (stderr.trim()) {
        // Profiles often print warnings; they are not fatal when the shell exits cleanly.
        log.warn(`Login shell wrote to stderr:\n${stderr.trim()}`)
      }

      const env = parseEnvListing(stdout)
      if (Object.keys(env).length === 0 && stdout.length < 100) {
        log.warn(`Login shell printed (almost) no environment. Raw output:\n${stdout}`)
      }
      appendEasyIdeaBinToPath(env)
      settle(() => resolve(env))
    })
  })
}

let cachedEnvironment: Promise<EnvMap> | undefined

/**
 * The user's login-shell environment with ~/.easyidea/bin on PATH, computed once and cached.
 * If the shell cannot be read, the app's own environment (plus ~/.easyidea/bin) is used instead.
 */
export default function getShellEnv(): Promise<EnvMap> {
  cachedEnvironment ??= readLoginShellEnvironment().catch((error) => {
    log.error('Using the app environment because the login shell could not be read', { error })
    const fallback: EnvMap = {}
    for (const [key, value] of Object.entries(process.env)) fallback[key] = value || ''
    appendEasyIdeaBinToPath(fallback)
    return fallback
  })
  return cachedEnvironment
}

/** Forgets the cached environment so the next call re-reads the shell (e.g. after installing a tool). */
export function refreshShellEnvCache(): void {
  cachedEnvironment = undefined
}
