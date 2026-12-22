import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// real files in a temporary folder
vi.unmock('node:fs')
vi.unmock('node:path')
vi.unmock('node:os')

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  freePath,
  removeOldScreenshots,
  saveFolder,
  screenshotFileName,
  TEMP_SCREENSHOT_MAX_AGE_MS,
  writeTempScreenshot
} from '../screenshotFiles'

const DAY = 24 * 60 * 60 * 1000

describe('screenshotFileName', () => {
  it('stamps the local date and time', () => {
    expect(screenshotFileName('EasyIdea截图', new Date(2026, 11, 7, 15, 30, 12))).toBe(
      'EasyIdea截图_20261207_153012.png'
    )
    expect(screenshotFileName('EasyIdea-screenshot', new Date(2027, 0, 3, 4, 5, 6))).toBe(
      'EasyIdea-screenshot_20270103_040506.png'
    )
  })
})

describe('screenshot files on disk', () => {
  let dir: string

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ei-shot-test-'))
  })

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const touch = (name: string, ageMs: number, now: number) => {
    const file = path.join(dir, name)
    fs.writeFileSync(file, 'x')
    const when = new Date(now - ageMs)
    fs.utimesSync(file, when, when)
    return file
  }

  it('removes only PNGs older than a week', async () => {
    const now = Date.now()
    touch('old.png', 8 * DAY, now)
    touch('OLD2.PNG', TEMP_SCREENSHOT_MAX_AGE_MS + 60_000, now)
    touch('fresh.png', 6 * DAY, now)
    touch('old-note.txt', 30 * DAY, now)
    fs.mkdirSync(path.join(dir, 'old-folder.png'))

    expect(await removeOldScreenshots(dir, now)).toBe(2)
    expect(fs.readdirSync(dir).sort()).toEqual(['fresh.png', 'old-folder.png', 'old-note.txt'])
  })

  it('finds nothing to do when the folder does not exist', async () => {
    expect(await removeOldScreenshots(path.join(dir, 'missing'))).toBe(0)
  })

  it('writes the picture under a free name, creating the folder', async () => {
    const target = path.join(dir, 'shots')
    const first = await writeTempScreenshot(target, 'a.png', Buffer.from('one'))
    const second = await writeTempScreenshot(target, 'a.png', Buffer.from('two'))
    expect(path.basename(first)).toBe('a.png')
    expect(path.basename(second)).toBe('a_2.png')
    expect(fs.readFileSync(second, 'utf8')).toBe('two')
    expect(path.basename(await freePath(target, 'a.png'))).toBe('a_3.png')
  })

  it('opens the save dialog in the last folder while it exists, else in Pictures', async () => {
    const pictures = path.join(dir, 'Pictures')
    fs.mkdirSync(pictures)
    const known = (name: string) => (name === 'home' ? dir : pictures)
    expect(await saveFolder(dir, known)).toBe(dir)
    expect(await saveFolder(path.join(dir, 'gone'), known)).toBe(pictures)
    expect(await saveFolder(touch('file.png', 0, Date.now()), known)).toBe(pictures)
    expect(await saveFolder(undefined, known)).toBe(pictures)
  })

  it('falls back to Desktop, then home, when Windows has no such folder in the profile', async () => {
    const desktop = path.join(dir, 'Desktop')
    fs.mkdirSync(desktop)
    const missing = (name: string): string => {
      throw new Error(`Failed to get '${name}' path`)
    }
    // Pictures cannot be named at all, Desktop exists
    expect(await saveFolder(undefined, (name) => (name === 'pictures' ? missing(name) : desktop))).toBe(desktop)
    // Pictures cannot be named, Desktop is named but missing
    const known = (name: string) =>
      name === 'pictures' ? missing(name) : name === 'desktop' ? path.join(dir, 'NoDesktop') : dir
    expect(await saveFolder(null, known)).toBe(dir)
  })
})
