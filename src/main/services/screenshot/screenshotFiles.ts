/**
 * Files of the screenshot feature: the default file name, the PNGs "ask AI" leaves in the temp folder
 * (removed after a week, at start-up) and the folder the save dialog opens in.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'

/** "Ask AI" pictures older than this are removed at start-up. */
export const TEMP_SCREENSHOT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

const pad = (value: number) => String(value).padStart(2, '0')

/** `<prefix>_YYYYMMDD_HHmmss.png` in local time, e.g. EasyIdea截图_20261207_153012.png. */
export function screenshotFileName(prefix: string, at: Date): string {
  const day = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}`
  const time = `${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`
  return `${prefix}_${day}_${time}.png`
}

/** `name` in `dir`, with _2, _3 … before the extension while a file of that name exists. */
export async function freePath(dir: string, name: string): Promise<string> {
  const extension = path.extname(name)
  const stem = name.slice(0, name.length - extension.length)
  for (let attempt = 1; ; attempt++) {
    const candidate = path.join(dir, attempt === 1 ? name : `${stem}_${attempt}${extension}`)
    try {
      await fs.access(candidate)
    } catch {
      return candidate
    }
  }
}

/** Writes the PNG into `dir` (created when missing) under a free name and returns its path. */
export async function writeTempScreenshot(dir: string, name: string, png: Buffer): Promise<string> {
  await fs.mkdir(dir, { recursive: true })
  const target = await freePath(dir, name)
  await fs.writeFile(target, png)
  return target
}

/** Removes the PNGs in `dir` last changed more than `maxAgeMs` before `now`; returns how many went. */
export async function removeOldScreenshots(
  dir: string,
  now: number = Date.now(),
  maxAgeMs: number = TEMP_SCREENSHOT_MAX_AGE_MS
): Promise<number> {
  let names: string[]
  try {
    names = await fs.readdir(dir)
  } catch {
    return 0
  }
  let removed = 0
  for (const name of names) {
    if (path.extname(name).toLowerCase() !== '.png') continue
    const file = path.join(dir, name)
    try {
      const info = await fs.stat(file)
      if (!info.isFile() || now - info.mtimeMs <= maxAgeMs) continue
      await fs.unlink(file)
      removed++
    } catch {
      // gone already or locked; the next start tries again
    }
  }
  return removed
}

type KnownFolder = 'pictures' | 'desktop' | 'home'

async function isFolder(candidate: string): Promise<boolean> {
  try {
    return (await fs.stat(candidate)).isDirectory()
  } catch {
    return false
  }
}

/**
 * The folder the save dialog opens in: the last one used, else Pictures, else Desktop, the first that exists, else
 * home. On Windows Electron throws ("Failed to get 'pictures' path") for some known folders missing from the profile
 * and names others that do not exist.
 */
export async function saveFolder(
  remembered: string | undefined | null,
  getPath: (name: KnownFolder) => string
): Promise<string> {
  const candidates = [() => remembered, () => getPath('pictures'), () => getPath('desktop')]
  for (const candidate of candidates) {
    let folder: string | undefined | null = null
    try {
      folder = candidate()
    } catch {
      // not in this profile
    }
    if (folder && (await isFolder(folder))) return folder
  }
  return getPath('home')
}
