/**
 * Works out how to start a stdio MCP server: which executable, which arguments, which environment.
 *
 * Servers are usually configured as `npx ...`, `bunx ...` or `uvx ...`. Those launchers are looked up in the
 * user's login-shell environment first; when they are missing the copies EasyIdea installs under
 * ~/.easyidea/bin (bun, uv) stand in. On Windows `npx`/`bunx` are `.cmd` shims, which cannot be spawned
 * without a shell, so they are run through PowerShell.
 */
import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

import { makeSureDirExists, removeEnvProxy } from '@main/utils'
import { findCommandInShellEnv, getBinaryPath, isBinaryExists } from '@main/utils/process'
import { buildPwshCmdShimArgs, resolveWindowsPwshExecutable } from '@main/utils/pwsh'
import getShellEnv from '@main/utils/shell-env'
import type { MCPServer } from '@types'

import { pythonRuntimeService } from '../PythonRuntimeService'
import { serverLogger } from './logging'

const run = promisify(execFile)

export interface StdioLaunch {
  command: string
  args: string[]
  env: Record<string, string>
  cwd?: string
}

/** Resolves a DXT bundle's manifest into the command to run (platform overrides and variables applied). */
export type DxtConfigResolver = (
  dxtPath: string
) => { command: string; args: string[]; env?: Record<string, string> } | null

type Env = Record<string, string>
type Located = { executable: string; viaShim: boolean }

/** The three ways out offered when a launcher cannot be found (shown to the user as the connection error). */
const remedies = (install: string, tool: string) =>
  [
    'Please either:',
    `1. ${install}`,
    '2. Run the MCP dependencies installer from Settings',
    `3. Restart the application if you recently installed ${tool}`
  ].join('\n')

const MISSING_NPX = [
  'npx not found in PATH and bundled bun is not available. This may indicate an installation issue.',
  remedies('Install Node.js (which includes npx) from https://nodejs.org', 'Node.js')
].join('\n')

const MISSING_BUNX =
  'bunx not found in PATH and bundled bun is not available. Please install bun or run the MCP dependencies installer.'

const missingUv = (tool: string) =>
  [
    `${tool} not found in PATH and bundled version is not available. This may indicate an installation issue.`,
    remedies('Install uv from https://github.com/astral-sh/uv', tool)
  ].join('\n')

/** Windows only: the first `.cmd`/`.bat` (or extension-less) hit of `where <name>`. */
async function findWindowsShim(name: string, env: Env): Promise<string | null> {
  if (process.platform !== 'win32') return null
  try {
    const { stdout } = await run('where', [name], { env, encoding: 'utf8', windowsHide: true })
    const runnable = (hit: string) => ['.cmd', '.bat', ''].includes(path.extname(hit).toLowerCase())
    const hits = stdout.split(/\r?\n/).map((hit) => hit.trim())
    return hits.find((hit) => hit && runnable(hit)) ?? null
  } catch {
    return null
  }
}

/** A launcher from the user's own environment: a real executable, or (Windows) a `.cmd` shim. */
async function locateOnShellPath(name: string, env: Env): Promise<Located | null> {
  const executable = await findCommandInShellEnv(name, env)
  if (executable) return { executable, viaShim: false }
  const shim = await findWindowsShim(name, env)
  return shim ? { executable: shim, viaShim: true } : null
}

async function bundled(tool: string): Promise<string | null> {
  return (await isBinaryExists(tool)) ? getBinaryPath(tool) : null
}

/** `bun x -y <args>` behaves like `npx -y <args>`. */
function asBunX(args: string[]): string[] {
  const next = [...args]
  if (!next.includes('-y')) next.unshift('-y')
  if (next[0] !== 'x') next.unshift('x')
  return next
}

/**
 * Builds the launch plan for `server` (which must have a `command`). `resolveDxt` turns an extracted DXT bundle
 * into its effective command; it is only consulted when the server has a `dxtPath`.
 */
export async function planStdioLaunch(server: MCPServer, resolveDxt: DxtConfigResolver): Promise<StdioLaunch> {
  const log = serverLogger(server)
  const { dxtPath, registryUrl } = server
  const launcher = server.command!
  // The login-shell environment is cached and shared, so it is copied before anything is removed from it.
  const shellEnv: Env = { ...(await getShellEnv()) }
  let command = launcher
  let args = [...(server.args ?? [])]
  const extraEnv: Env = { ...server.env }

  if (dxtPath) {
    const resolved = resolveDxt(dxtPath)
    if (resolved) {
      command = resolved.command
      args = resolved.args
      Object.assign(extraEnv, resolved.env)
      log.debug('Using resolved DXT config', { command, args })
    } else {
      log.warn('Failed to resolve DXT config, falling back to manifest values')
    }
  }

  const applyLocated = (found: Located) => {
    if (found.viaShim) {
      args = buildPwshCmdShimArgs(found.executable, args)
      command = resolveWindowsPwshExecutable()
      log.debug(`Running the Windows ${launcher} shim through PowerShell`, { command, args })
    } else {
      command = found.executable
      log.debug(`Using system ${launcher}`, { command })
    }
  }

  if (launcher === 'npx') {
    const found = await locateOnShellPath('npx', shellEnv)
    if (found) {
      applyLocated(found)
    } else {
      const bun = await bundled('bun')
      if (!bun) throw new Error(MISSING_NPX)
      command = bun
      if (args.length > 0) args = asBunX(args)
      log.info('Using bundled bun as fallback (npx not found in PATH)', { command })
    }
    if (registryUrl) {
      extraEnv.NPM_CONFIG_REGISTRY = registryUrl
      // The auto-installer keeps its registry index next to the bundled binaries.
      if (/mcp-auto-install/.test(server.name)) {
        const binDir = await getBinaryPath()
        makeSureDirExists(binDir)
        extraEnv.MCP_REGISTRY_PATH = path.join(binDir, '..', 'config', 'mcp-registry.json')
      }
    }
  } else if (launcher === 'bun' || launcher === 'bunx') {
    const found = await locateOnShellPath(launcher, shellEnv)
    if (found) {
      applyLocated(found)
    } else {
      const bun = (await findCommandInShellEnv('bun', shellEnv)) ?? (await bundled('bun'))
      if (!bun) throw new Error(MISSING_BUNX)
      command = bun
      if (launcher === 'bunx') args = asBunX(args)
    }
    if (registryUrl) extraEnv.NPM_CONFIG_REGISTRY = registryUrl
  } else if (launcher === 'uv' || launcher === 'uvx') {
    const onPath = await findCommandInShellEnv(launcher, shellEnv)
    if (onPath) {
      command = onPath
      log.debug(`Using system ${launcher}`, { command })
    } else {
      const own = await bundled(launcher)
      if (!own) throw new Error(missingUv(launcher))
      command = own
      log.info(`Using bundled ${launcher} as fallback (not found in PATH)`, { command })
    }
    if (registryUrl) Object.assign(extraEnv, { UV_DEFAULT_INDEX: registryUrl, PIP_INDEX_URL: registryUrl })
  }

  // bun ignores proxy settings and fails when they are present (oven-sh/bun#16812).
  if (command.includes('bun')) removeEnvProxy(shellEnv)

  let env: Record<string, string | undefined> = { ...shellEnv, ...extraEnv }
  if (launcher === 'uv' || launcher === 'uvx') env = await pythonRuntimeService.buildProcessEnv(env)

  const plan: StdioLaunch = {
    command,
    args,
    env: Object.fromEntries(Object.entries(env).filter((pair): pair is [string, string] => typeof pair[1] === 'string'))
  }
  // An extracted DXT bundle expects to run from its own folder.
  if (dxtPath) plan.cwd = dxtPath
  log.debug('Starting server', { command, args, cwd: plan.cwd })
  return plan
}
