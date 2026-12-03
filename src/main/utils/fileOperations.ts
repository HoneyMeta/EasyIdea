import type { Stats } from 'node:fs'
import { chmod, copyFile, lstat, mkdir, readdir, rm } from 'node:fs/promises'
import * as path from 'node:path'

import { loggerService } from '@logger'

import { isPathInside } from './file'

const log = loggerService.withContext('Utils:FileOperations')

// Guards against pathological trees (or a loop we failed to notice) blowing the stack.
const DEEPEST_LEVEL = 1000

type ScopeOptions = { allowedBasePath?: string }

/** Throws unless every path is non-empty, absolute and (when a base is given) inside the base. */
function checkPaths(named: Record<string, string>, options: ScopeOptions | undefined, depth: number): void {
  const entries = Object.entries(named)
  if (entries.some(([, value]) => !value)) {
    throw new TypeError(`${Object.keys(named).join(' and ')} path${entries.length > 1 ? 's are' : ' is'} required`)
  }
  for (const [label, value] of entries) {
    if (!path.isAbsolute(value)) throw new Error(`${label} path must be absolute`)
  }
  if (depth > DEEPEST_LEVEL) {
    throw new Error(`Maximum recursion depth exceeded: ${DEEPEST_LEVEL}`)
  }
  const base = options?.allowedBasePath
  if (base) {
    for (const [label, value] of entries) {
      if (!isPathInside(value, base)) throw new Error(`${label} path is outside allowed directory: ${value}`)
    }
  }
}

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'

/** What a directory entry is, judged without following symlinks. */
async function inspect(entryPath: string): Promise<{ kind: 'link' | 'dir' | 'file' | 'special'; info: Stats }> {
  const info = await lstat(entryPath)
  if (info.isSymbolicLink()) return { kind: 'link', info }
  if (info.isDirectory()) return { kind: 'dir', info }
  if (info.isFile()) return { kind: 'file', info }
  return { kind: 'special', info }
}

/**
 * Copies a directory tree. Symlinks and special files are skipped (never followed), file modes are kept,
 * and a file that vanishes mid-copy is skipped rather than failing the whole copy.
 */
export async function copyDirectoryRecursive(from: string, to: string, options?: ScopeOptions, depth = 0) {
  const [source, target] = [from, to]
  checkPaths({ Source: source, Destination: target }, options, depth)

  try {
    if (!(await lstat(source)).isDirectory()) {
      throw new Error(`Cannot copy ${source}: not a directory`)
    }
    await mkdir(target, { recursive: true })

    for (const entry of await readdir(source, { withFileTypes: true })) {
      const src = path.join(source, entry.name)
      const dst = path.join(target, entry.name)
      const { kind, info } = await inspect(src)

      if (kind === 'dir') {
        await copyDirectoryRecursive(src, dst, options, depth + 1)
      } else if (kind === 'file') {
        try {
          await copyFile(src, dst)
          await chmod(dst, info.mode)
        } catch (error) {
          if (!isMissing(error)) throw error
          log.warn('Source file vanished while copying; skipped', { src })
        }
      } else if (kind === 'link') {
        log.warn('Not following symlink while copying', { path: src })
      }
    }

    log.info('Copied directory tree', { source, target, depth })
  } catch (error) {
    log.error('Directory copy failed', { source, target, depth, error })
    throw error
  }
}

/** Removes a directory tree. A directory that is already gone counts as success. */
export async function deleteDirectoryRecursive(dirPath: string, options?: ScopeOptions): Promise<void> {
  checkPaths({ Directory: dirPath }, options, 0)

  try {
    let info: Stats
    try {
      info = await lstat(dirPath)
    } catch (error) {
      if (isMissing(error)) {
        log.warn('Nothing to delete, directory is already gone', { dirPath })
        return
      }
      throw error
    }
    if (!info.isDirectory()) {
      throw new Error(`Refusing to delete ${dirPath}: not a directory`)
    }

    await rm(dirPath, { recursive: true, force: true })
    log.info('Deleted directory tree', { dirPath })
  } catch (error) {
    log.error('Directory delete failed', { dirPath, error })
    throw error
  }
}

/** Bytes used by the regular files below `dirPath`; symlinks and special files are not counted. */
export async function getDirectorySize(dirPath: string, options?: ScopeOptions, depth = 0): Promise<number> {
  checkPaths({ Directory: dirPath }, options, depth)

  try {
    let bytes = 0
    for (const entry of await readdir(dirPath, { withFileTypes: true })) {
      const child = path.join(dirPath, entry.name)
      const { kind, info } = await inspect(child)
      if (kind === 'dir') {
        bytes += await getDirectorySize(child, options, depth + 1)
      } else if (kind === 'file') {
        bytes += info.size
      }
    }
    return bytes
  } catch (error) {
    log.error('Measuring directory size failed', { dirPath, depth, error })
    throw error
  }
}
