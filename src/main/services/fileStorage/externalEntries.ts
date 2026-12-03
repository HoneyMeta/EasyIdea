/**
 * Copying, moving and trashing files and folders outside the managed store (the project file
 * trees, paste from the OS clipboard).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { loggerService } from '@logger'

const log = loggerService.withContext('FileStorage')

/** 'autoRename' keeps both (`name (1).ext`); 'overwrite' replaces what is there. */
export type ConflictStrategy = 'overwrite' | 'autoRename'

/** `target` if free, else the first of `name (1).ext`, `name (2).ext`, ... that is. */
export function firstFreePath(target: string): string {
  if (!fs.existsSync(target)) return target
  const dir = path.dirname(target)
  const ext = path.extname(target)
  const stem = path.basename(target, ext)
  for (let n = 1; ; n++) {
    const candidate = path.join(dir, `${stem} (${n})${ext}`)
    if (!fs.existsSync(candidate)) return candidate
  }
}

/**
 * Absolute path for the OS trash. Accepts `file://` URLs and the `/C:/...` form some URL
 * conversions leave behind on Windows; relative paths are refused.
 */
export function toTrashablePath(input: string): string {
  const raw = String(input || '').trim()
  if (!raw) throw new Error('Path is required')

  let candidate = raw
  if (/^file:\/\//i.test(raw)) {
    try {
      candidate = fileURLToPath(raw)
    } catch {
      throw new Error(`Invalid file URL: ${raw}`)
    }
  }
  if (process.platform === 'win32' && /^\/[A-Za-z]:[\\/]/.test(candidate)) candidate = candidate.slice(1)
  if (!path.isAbsolute(candidate)) throw new Error(`Path must be absolute: ${input}`)
  return path.normalize(path.resolve(candidate))
}

interface Placement {
  source: string
  stat: fs.Stats
  target: string
  /** The source already sits in the target folder. */
  inPlace: boolean
}

/** Where `source` lands in `targetDir`; dropping an entry onto its own folder always renames. */
async function place(source: string, targetDir: string, strategy: ConflictStrategy): Promise<Placement> {
  const resolved = path.resolve(source)
  const natural = path.join(targetDir, path.basename(resolved))
  const inPlace = path.normalize(resolved) === path.normalize(natural)
  const target = strategy === 'autoRename' || inPlace ? firstFreePath(natural) : natural
  return { source: resolved, stat: await fs.promises.stat(resolved), target, inPlace }
}

async function eachExisting(
  sources: string[],
  targetDir: string,
  strategy: ConflictStrategy,
  what: string,
  act: (placement: Placement) => Promise<boolean>
): Promise<string[]> {
  const dir = path.resolve(targetDir)
  await fs.promises.mkdir(dir, { recursive: true })

  const done: string[] = []
  for (const source of sources) {
    if (!fs.existsSync(path.resolve(source))) {
      log.warn(`Skip missing ${what}: ${path.resolve(source)}`)
      continue
    }
    const placement = await place(source, dir, strategy)
    if (await act(placement)) done.push(placement.target)
  }
  return done
}

/** Copy each existing source into `targetDir`; returns the paths created. */
export function copyEntriesInto(sources: string[], targetDir: string, strategy: ConflictStrategy = 'autoRename') {
  return eachExisting(sources, targetDir, strategy, 'clipboard entry', async ({ source, stat, target }) => {
    if (strategy === 'overwrite' && fs.existsSync(target)) {
      await fs.promises.rm(target, { recursive: true, force: true })
    }
    if (stat.isDirectory()) {
      await fs.promises.cp(source, target, { recursive: true, errorOnExist: false, force: false })
    } else {
      await fs.promises.mkdir(path.dirname(target), { recursive: true })
      await fs.promises.copyFile(source, target)
    }
    return true
  })
}

/** Move each existing file or folder into `targetDir`; returns the new paths. */
export function moveEntriesInto(sources: string[], targetDir: string, strategy: ConflictStrategy = 'autoRename') {
  return eachExisting(
    sources,
    targetDir,
    strategy,
    'external move entry',
    async ({ source, stat, target, inPlace }) => {
      if (strategy === 'overwrite' && !inPlace && fs.existsSync(target)) {
        await fs.promises.rm(target, { recursive: true, force: true })
      }
      await fs.promises.mkdir(path.dirname(target), { recursive: true })
      if (!stat.isDirectory() && !stat.isFile()) return false
      await fs.promises.rename(source, target)
      return true
    }
  )
}
