import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import { access, open, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { loggerService } from '@logger'
import { renameWithRetry } from '@main/utils/renameWithRetry'
import { audioExts, documentExts, HOME_EASYIDEA_DIR, imageExts, MB, textExts, videoExts } from '@shared/config/constant'
import type { FileType, NotesTreeNode } from '@types'
import { FILE_TYPE } from '@types'
import chardet from 'chardet'
import { app } from 'electron'
import iconv from 'iconv-lite'

const log = loggerService.withContext('Utils:File')

// ---------------------------------------------------------------------------------------------
// File kinds

const KIND_BY_EXTENSION: ReadonlyMap<string, FileType> = new Map(
  (
    [
      [FILE_TYPE.IMAGE, imageExts],
      [FILE_TYPE.VIDEO, videoExts],
      [FILE_TYPE.AUDIO, audioExts],
      [FILE_TYPE.TEXT, textExts],
      [FILE_TYPE.DOCUMENT, documentExts]
    ] as const
  ).flatMap(([kind, extensions]) => extensions.map((extension): [string, FileType] => [extension, kind]))
)

/** Kind of file for an extension such as '.PDF' (the dot is required; case does not matter). */
export function getFileType(extension: string): FileType {
  return KIND_BY_EXTENSION.get(extension.toLowerCase()) ?? FILE_TYPE.OTHER
}

// ---------------------------------------------------------------------------------------------
// Paths

/** Expands a leading `~` (alone or followed by a slash/backslash) to the home folder. */
export function untildify(pathWithTilde: string): string {
  return pathWithTilde.replace(/^~(?=$|[/\\])/, () => os.homedir())
}

/**
 * True when `childPath` is `parentPath` itself or lies below it. Compares whole path segments, so
 * '/root/test aaa' is not inside '/root/test'.
 */
export function isPathInside(candidate: string, container: string): boolean {
  try {
    const child = path.normalize(path.resolve(candidate))
    const parent = path.normalize(path.resolve(container))
    if (child === parent) return true

    const route = path.relative(parent, child)
    return route !== '' && !path.isAbsolute(route) && route.split(/[\\/]/)[0] !== '..'
  } catch (error) {
    log.error('Could not compare paths:', error as Error)
    return false
  }
}

export async function hasWritePermission(dir: string): Promise<boolean> {
  log.info(`Probing whether ${dir} is writable`)
  return access(dir, fs.constants.W_OK).then(
    () => true,
    () => false
  )
}

const userDataPath = (...parts: string[]) => path.join(app.getPath('userData'), ...parts)
const homeEasyIdeaPath = (...parts: string[]) => path.join(os.homedir(), HOME_EASYIDEA_DIR, ...parts)

export function getTempDir(): string {
  return path.join(app.getPath('temp'), 'EasyIdea')
}

export function getFilesDir(): string {
  return userDataPath('Data', 'Files')
}

/** `{userData}/Data/Notes`, created when missing. */
export function getNotesDir(): string {
  const notes = userDataPath('Data', 'Notes')
  if (!fs.existsSync(notes)) {
    fs.mkdirSync(notes, { recursive: true })
    log.info(`Created notes folder ${notes}`)
  }
  return notes
}

export function getCacheDir(): string {
  return userDataPath('Cache')
}

export function getConfigDir(): string {
  return homeEasyIdeaPath('config')
}

export function getMcpDir(): string {
  return homeEasyIdeaPath('mcp')
}

// ---------------------------------------------------------------------------------------------
// Reading and writing

const REPLACEMENT_CHAR = '�'

/**
 * Reads a text file in whatever encoding it uses (GBK, Shift-JIS, UTF-16 ...). The guessed encoding is
 * tried first; if it yields replacement characters UTF-8 is tried; if both fail, UTF-8 is used anyway.
 */
export async function readTextFileWithAutoEncoding(textFile: string) {
  const filePath = textFile
  const guessed = (await chardet.detectFile(filePath, { sampleSize: MB })) || 'UTF-8'
  log.debug(`Guessed encoding ${guessed} for ${filePath}`)
  const bytes = await readFile(filePath)

  for (const encoding of [guessed, 'UTF-8']) {
    try {
      const text = iconv.decode(bytes, encoding)
      if (!text.includes(REPLACEMENT_CHAR)) return text
      log.warn(`Decoding ${filePath} as ${encoding} produced invalid characters, trying the next encoding`)
    } catch (error) {
      log.error(`Could not decode ${filePath} as ${encoding}: ${error}`)
    }
  }

  log.error(`No encoding decoded ${filePath} cleanly; returning it as UTF-8`)
  return iconv.decode(bytes, 'UTF-8')
}

type LockedWriteOptions = fs.ObjectEncodingOptions & {
  mode?: number
  flag?: string
  /** Write to `tempPath` first and rename it over the target. */
  atomic?: boolean
  tempPath?: string
  lockFilePath?: string
  retries?: number
  retryDelayMs?: number
  /** A lock file older than this is assumed to be left behind by a crashed writer and removed. 0 disables. */
  lockStaleMs?: number
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Tries to create the lock file exclusively; false when another writer holds it. */
async function tryTakeLock(lockFile: string): Promise<boolean> {
  try {
    await (await open(lockFile, 'wx')).close()
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw error
  }
}

/** Removes the lock when it is older than `staleMs`; returns whether it did. */
async function clearStaleLock(lockFile: string, staleMs: number): Promise<boolean> {
  if (staleMs <= 0) return false
  try {
    const { mtimeMs } = await stat(lockFile)
    if (Date.now() - mtimeMs <= staleMs) return false
    await unlink(lockFile)
    return true
  } catch {
    return false // the holder released it meanwhile, or we cannot tell
  }
}

/**
 * Writes a file while holding `<file>.lock`, so cooperating writers (other windows, other processes)
 * do not interleave. Waits up to `retries` times for the lock, clearing locks that look abandoned.
 */
export async function writeWithLock(
  filePath: string,
  content: string | NodeJS.ArrayBufferView,
  options: LockedWriteOptions = {}
): Promise<void> {
  const { atomic, tempPath, lockFilePath, retries, retryDelayMs, lockStaleMs, ...fileOptions } = options
  const lockFile = lockFilePath ?? `${filePath}.lock`
  const stagingFile = tempPath ?? `${filePath}.tmp`
  const maxRetries = retries ?? 50
  const staleAfterMs = lockStaleMs ?? 30_000

  for (let attempt = 0; ; attempt += 1) {
    if (await tryTakeLock(lockFile)) break
    if (attempt >= maxRetries) {
      throw Object.assign(new Error(`Lock is held: ${lockFile}`), { code: 'EEXIST' })
    }
    if (!(await clearStaleLock(lockFile, staleAfterMs))) {
      await pause(retryDelayMs ?? 50)
    }
  }

  try {
    if (atomic) {
      await writeFile(stagingFile, content, fileOptions)
      await renameWithRetry(stagingFile, filePath)
    } else {
      await writeFile(filePath, content, fileOptions)
    }
  } finally {
    await unlink(lockFile).catch(() => undefined)
  }
}

// ---------------------------------------------------------------------------------------------
// Notes tree

export interface ScanDirOptions {
  includeFiles?: boolean
  includeDirectories?: boolean
  /** Extensions to keep (lower case, with dot); an empty list keeps every file. */
  fileExtensions?: string[]
  ignoreHiddenFiles?: boolean
  recursive?: boolean
  maxDepth?: number
  /** Folder names to skip, compared case-insensitively. */
  excludeDirectories?: string[]
  /** Stop after this many entries per folder; 0 means no limit. */
  maxEntries?: number
}

// Defaults: markdown notes only, hidden entries skipped, ten levels deep, no entry limit.
const SCAN_DEFAULTS: Required<ScanDirOptions> = {
  ...{ includeFiles: true, includeDirectories: true, recursive: true, ignoreHiddenFiles: true },
  ...{ fileExtensions: ['.md'], excludeDirectories: [], maxDepth: 10, maxEntries: 0 }
}

const forwardSlashes = (value: string) => value.replace(/\\/g, '/')
const nodeId = (externalPath: string) => createHash('sha1').update(externalPath).digest('hex')

/**
 * Builds the notes tree below `dirPath`. Paths in the tree use forward slashes; `treePath` is relative
 * to the top folder, and for files it drops the extension. Node ids are the SHA-1 of the absolute path.
 */
export async function scanDir(
  dirPath: string,
  depth = 0,
  basePath?: string,
  customOptions?: ScanDirOptions
): Promise<NotesTreeNode[]> {
  const settings = { ...SCAN_DEFAULTS, ...customOptions }
  const root = basePath ?? dirPath

  if (depth > settings.maxDepth) return []
  const present = fs.existsSync(dirPath)
  if (!present) {
    log.warn(`Dir not exist: ${dirPath}`)
    return []
  }

  const skippedFolders = new Set(settings.excludeDirectories.map((name) => name.toLowerCase()))
  const primaryExtension = settings.fileExtensions[0]
  const nodes: NotesTreeNode[] = []

  for (const entry of await readdir(dirPath, { withFileTypes: true })) {
    if (settings.ignoreHiddenFiles && entry.name.startsWith('.')) continue

    const fullPath = path.join(dirPath, entry.name)
    const externalPath = forwardSlashes(fullPath)

    if (entry.isDirectory()) {
      if (skippedFolders.has(entry.name.toLowerCase()) || !settings.includeDirectories) continue
      const info = await stat(fullPath)
      nodes.push({
        id: nodeId(externalPath),
        name: entry.name,
        treePath: `/${forwardSlashes(path.relative(root, fullPath))}`,
        externalPath,
        createdAt: info.birthtime.toISOString(),
        updatedAt: info.mtime.toISOString(),
        type: 'folder',
        children: settings.recursive ? await scanDir(fullPath, depth + 1, root, customOptions) : []
      })
    } else if (entry.isFile() && settings.includeFiles) {
      const extension = path.extname(entry.name).toLowerCase()
      if (settings.fileExtensions.length > 0 && !settings.fileExtensions.includes(extension)) continue

      const info = await stat(fullPath)
      const folder = forwardSlashes(path.relative(root, dirPath))
      const stem = path.basename(fullPath, path.extname(fullPath))
      nodes.push({
        id: nodeId(externalPath),
        name:
          primaryExtension && entry.name.endsWith(primaryExtension)
            ? entry.name.slice(0, -primaryExtension.length)
            : entry.name,
        treePath: folder ? `/${folder}/${stem}` : `/${stem}`,
        externalPath,
        createdAt: info.birthtime.toISOString(),
        updatedAt: info.mtime.toISOString(),
        type: 'file'
      })
    }

    if (settings.maxEntries > 0 && nodes.length >= settings.maxEntries) break
  }

  return nodes
}

// ---------------------------------------------------------------------------------------------
// File names

const WINDOWS_RESERVED = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)/i
// oxlint-disable-next-line no-control-regex
const UNSAFE_CHARACTERS = /[<>:"/\\|?*\x00-\x1f]/g

/**
 * Whether `fileName` is usable on `platform`: 1-255 characters, no NUL; on Windows none of < > : " / \ | ? *,
 * not a reserved device name and no trailing dot or space; elsewhere no '/', and on macOS no ':'.
 */
export function isValidFileName(fileName: string, platform: NodeJS.Platform = process.platform): boolean {
  if (!fileName || fileName.length > 255 || fileName.includes('\0')) return false
  const onWindows = platform === 'win32'
  if (onWindows) {
    return !/[<>:"/\\|?*]/.test(fileName) && !WINDOWS_RESERVED.test(fileName) && !/[. ]$/.test(fileName)
  }
  if (fileName.includes('/')) return false
  return platform !== 'darwin' || !fileName.includes(':')
}

/**
 * Makes a name safe on every platform: unsafe characters become `replacement`, a reserved device
 * name gets its first part replaced, trailing dots/spaces go, and the result is at most 255 characters.
 */
export function sanitizeFilename(rawName: string, replacement = '_'): string {
  if (!rawName) return ''
  const cleaned = rawName
    .replace(UNSAFE_CHARACTERS, replacement)
    .replace(WINDOWS_RESERVED, `${replacement}$2`)
    .replace(/[\s.]+$/, '')
    .substring(0, 255)
  return cleaned || 'untitled'
}

// ---------------------------------------------------------------------------------------------
// Existence checks (never throw)

export async function directoryExists(target: string) {
  return stat(target).then(
    (info) => info.isDirectory(),
    () => false
  )
}

export async function fileExists(target: string) {
  return stat(target).then(
    (info) => info.isFile(),
    () => false
  )
}

/** True when the path exists and is readable. */
export async function pathExists(target: string) {
  return access(target, fs.constants.R_OK).then(
    () => true,
    () => false
  )
}
