/**
 * DXT ("desktop extension") bundles: a zip with a manifest.json that describes one stdio MCP server.
 *
 * Importing a bundle unpacks it into ~/.easyidea/mcp/server-<name>; the renderer then stores an MCP server
 * whose `dxtPath` points there. When that server starts, the manifest is read again and its command is
 * resolved for the current platform (overrides, ${...} variables) before it is launched.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { loggerService } from '@logger'
import { getMcpDir, getTempDir } from '@main/utils/file'
import StreamZip from 'node-stream-zip'
import { v4 as uuidv4 } from 'uuid'

const log = loggerService.withContext('DXT')

type Launch = { command?: string; args?: string[]; env?: Record<string, string> }

/**
 * A DXT manifest. Only the fields EasyIdea checks are typed; the whole object (names, author, tools, ...) is
 * passed on to the renderer untouched.
 */
export type DxtManifest = {
  dxt_version: string
  name: string
  version: string
  server: { type: string; entry_point: string; mcp_config: Launch & { platform_overrides?: Record<string, Launch> } }
  [field: string]: unknown
}

export type DxtUploadResult = { success: boolean; data?: { manifest: DxtManifest; extractDir: string }; error?: string }

export type ResolvedMcpConfig = { command: string; args: string[]; env?: Record<string, string> }

// ---------------------------------------------------------------------------------------------
// Validation

/** `..` as a whole path segment, with either separator. */
const PARENT_SEGMENT = /(^|[/\\])\.\.([/\\]|$)/

/**
 * Returns the resolved `targetPath` if it sits directly inside `basePath` (one level, no deeper) and throws
 * otherwise. Checking the resolved result, rather than cleaning the input, catches every traversal trick.
 */
export function ensurePathWithin(root: string, candidate: string): string {
  const resolved = path.resolve(path.normalize(candidate))
  if (path.dirname(resolved) === path.resolve(root)) return resolved
  throw new Error(`Path traversal detected: target path must be direct child of base directory`)
}

/**
 * Accepts a command name looked up on PATH, an absolute path, or a `./` path inside the bundle. Rejects
 * anything that climbs out with `..` or carries a NUL byte. Returns the trimmed command.
 */
export function validateCommand(command: string): string {
  if (typeof command !== 'string' || command.length === 0) {
    throw new Error(`Invalid command: command must be a non-empty string`)
  }
  const value = command.trim()
  if (value.length === 0) throw new Error('Invalid command: command cannot be empty')
  if (PARENT_SEGMENT.test(value)) throw new Error(`Invalid command: path traversal detected in "${command}"`)
  if (value.includes('\0')) throw new Error('Invalid command: null byte detected')
  return value
}

/** Every argument must be a string without NUL bytes; arguments that look like paths may not use `..`. */
export function validateArgs(list: string[]): string[] {
  if (!Array.isArray(list)) throw new Error('Invalid args: must be an array')
  list.forEach((arg, i) => {
    if (typeof arg !== 'string') throw new Error(`Invalid args: argument at index ${i} must be a string`)
    const problem = arg.includes('\0')
      ? 'null byte'
      : /[/\\]/.test(arg) && PARENT_SEGMENT.test(arg)
        ? 'path traversal'
        : null
    if (problem) throw new Error(`Invalid args: ${problem} detected in argument at index ${i}`)
  })
  return [...list]
}

// ---------------------------------------------------------------------------------------------
// Manifest resolution

/**
 * Expands the DXT template variables: `${__dirname}` (the bundle folder), `${HOME}`, `${DESKTOP}`,
 * `${DOCUMENTS}`, `${DOWNLOADS}`, `${/}` / `${pathSeparator}`, and `${user_config.<key>}` (left untouched
 * when the user has not set that key).
 */
export function performVariableSubstitution(text: string, bundleDir: string, userConfig?: Record<string, any>): string {
  const userHome = os.homedir()
  const known = new Map<string, string>([
    ['__dirname', bundleDir],
    ['HOME', userHome],
    ['DESKTOP', path.join(userHome, 'Desktop')],
    ['DOCUMENTS', path.join(userHome, 'Documents')],
    ['DOWNLOADS', path.join(userHome, 'Downloads')],
    ['pathSeparator', path.sep],
    ['/', path.sep]
  ])
  return text.replace(/\$\{([^}]+)\}/g, (whole, name: string) => {
    const builtIn = known.get(name)
    if (builtIn !== undefined) return builtIn
    if (userConfig && name.startsWith('user_config.')) {
      return userConfig[name.slice('user_config.'.length)] || whole
    }
    return whole
  })
}

/**
 * The manifest's `mcp_config` as it applies on this machine: the entry in `platform_overrides` for the current
 * platform replaces `command`/`args` and adds to `env`, then variables are expanded and the result validated.
 */
export function applyPlatformOverrides(mcpConfig: any, bundleDir: string, userConfig?: Record<string, any>): any {
  const override: Launch | undefined = mcpConfig?.platform_overrides?.[process.platform]
  const expand = (text: string) => performVariableSubstitution(text, bundleDir, userConfig)
  const result = { ...mcpConfig }

  if (override?.command) result.command = override.command
  if (override?.args) result.args = override.args
  if (override?.env) result.env = { ...result.env, ...override.env }

  if (result.command) result.command = validateCommand(expand(result.command))
  if (result.args) result.args = validateArgs(result.args.map(expand))
  if (result.env) {
    result.env = Object.fromEntries(Object.entries(result.env).map(([key, text]) => [key, expand(text as string)]))
  }
  return result
}

function readManifest(dir: string): DxtManifest | null {
  const file = path.join(dir, 'manifest.json')
  if (!fs.existsSync(file)) return null
  return JSON.parse(fs.readFileSync(file, 'utf-8')) as DxtManifest
}

/** The command an imported bundle should be started with, or null when the bundle cannot be read. */
export function resolveDxtLaunchConfig(dxtPath: string, userConfig?: Record<string, any>): ResolvedMcpConfig | null {
  try {
    const manifest = readManifest(dxtPath)
    if (!manifest) {
      log.error(`Manifest not found: ${path.join(dxtPath, 'manifest.json')}`)
      return null
    }
    const launch = manifest.server?.mcp_config
    if (!launch) {
      log.error(`${dxtPath}: the manifest has no server.mcp_config`)
      return null
    }
    const resolved = applyPlatformOverrides(launch, dxtPath, userConfig) as ResolvedMcpConfig
    const { command, args, env } = resolved
    log.debug('Launch command resolved from the manifest', { command, args, envKeys: env && Object.keys(env) })
    return resolved
  } catch (error) {
    log.error(`${dxtPath}: the manifest could not be resolved`, error as Error)
    return null
  }
}

// ---------------------------------------------------------------------------------------------
// Import and removal

const uploadsDir = () => path.join(getTempDir(), 'dxt_uploads')

/** The folder a bundle named `name` is unpacked into; always a direct child of ~/.easyidea/mcp. */
function serverDir(name: string): string {
  const mcpDir = getMcpDir()
  return ensurePathWithin(mcpDir, path.join(mcpDir, `server-${name}`))
}

/** Throws with a precise message when a required manifest field is missing. */
function checkManifest(manifest: DxtManifest) {
  const config = manifest.server?.mcp_config
  const problem = !manifest.dxt_version
    ? 'missing dxt_version'
    : !manifest.name
      ? 'missing name'
      : !manifest.version
        ? 'missing version'
        : !manifest.server
          ? 'missing server configuration'
          : !config
            ? 'missing server.mcp_config'
            : !config.command
              ? 'missing server.mcp_config.command'
              : !Array.isArray(config.args)
                ? 'server.mcp_config.args must be an array'
                : null
  if (problem) throw new Error(`Invalid manifest: ${problem}`)
}

/** Renames when possible; across drives (EXDEV) it copies and then deletes the source. */
function moveDir(from: string, to: string) {
  try {
    fs.renameSync(from, to)
  } catch {
    log.debug('Rename failed (different drive?); copying the folder instead')
    fs.mkdirSync(path.dirname(to), { recursive: true })
    fs.cpSync(from, to, { recursive: true })
    fs.rmSync(from, { recursive: true, force: true })
  }
}

/**
 * Unpacks the bundle at `filePath` into its server folder, replacing an earlier version of the same server.
 * Never throws: failures come back as `{ success: false, error }`.
 */
export async function importDxtBundle(filePath: string): Promise<DxtUploadResult> {
  const staging = path.join(uploadsDir(), `dxt_${uuidv4()}`)
  try {
    if (!fs.existsSync(filePath)) throw new Error('DXT file not found')
    fs.mkdirSync(staging, { recursive: true })
    fs.mkdirSync(getMcpDir(), { recursive: true })

    log.debug('Unpacking DXT bundle', { filePath })
    const archive = new StreamZip.async({ file: filePath })
    try {
      await archive.extract(null, staging)
    } finally {
      await archive.close()
    }

    const manifest = readManifest(staging)
    if (!manifest) throw new Error('manifest.json not found in DXT file')
    checkManifest(manifest)

    const target = serverDir(manifest.name)
    if (fs.existsSync(target)) {
      log.debug(`Removing existing server directory: ${target}`)
      fs.rmSync(target, { recursive: true, force: true })
    }
    moveDir(staging, target)
    log.debug(`DXT server extracted to: ${target}`)

    if (filePath.startsWith(uploadsDir())) fs.unlinkSync(filePath)
    return { success: true, data: { manifest, extractDir: target } }
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true })
    log.error('DXT bundle could not be imported', error as Error)
    return { success: false, error: error instanceof Error ? error.message : 'Failed to process DXT file' }
  }
}

/** Deletes the unpacked folder of the bundle-based server `serverName`. Returns whether anything was removed. */
export function removeDxtServer(serverName: string): boolean {
  try {
    const folder = serverDir(serverName)
    const present = fs.existsSync(folder)
    if (present) fs.rmSync(folder, { recursive: true, force: true })
    else log.warn(`Nothing to remove at ${folder}`)
    return present
  } catch (error) {
    log.error(`The files of DXT server ${serverName} could not be removed`, error as Error)
    return false
  }
}
