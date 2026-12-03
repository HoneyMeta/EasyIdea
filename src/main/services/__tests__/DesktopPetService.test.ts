/**
 * Desktop pet skins and settings on disk. The app ships no pet skin: without one, or when the stored
 * skin is gone (such as the removed built-in "boxcat"), the classic floating ball is used.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// the main setup replaces fs, os and path with stubs; this suite works on real temporary folders
vi.mock('node:fs', async () => await vi.importActual('node:fs'))
vi.mock('fs', async () => await vi.importActual('fs'))
vi.mock('node:path', async () => await vi.importActual('node:path'))
vi.mock('path', async () => await vi.importActual('path'))
vi.mock('node:os', async () => await vi.importActual('node:os'))
vi.mock('os', async () => await vi.importActual('os'))

const windows = vi.hoisted(() => ({
  applyResearchClawBubbleWindowSize: vi.fn(),
  getResearchClawBubbleWindow: vi.fn(() => null),
  getMainWindow: vi.fn(() => null)
}))
vi.mock('../WindowService', () => ({ windowService: windows }))

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { app, dialog } from 'electron'

let scratch = ''
let userData = ''
let codexHome = ''
const savedCodexHome = process.env.CODEX_HOME

/** A fresh service, so that nothing read by an earlier test is cached. */
async function freshService() {
  vi.resetModules()
  return (await import('../DesktopPetService')).desktopPetService
}

function writeSkin(folder: string, manifest: Record<string, unknown>, sheet = 'spritesheet.webp') {
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(path.join(folder, 'pet.json'), JSON.stringify(manifest))
  fs.writeFileSync(path.join(folder, sheet), 'not a real image')
}

const storeConfig = (config: unknown) =>
  fs.writeFileSync(path.join(userData, 'desktop-pet.json'), JSON.stringify(config), 'utf8')

beforeEach(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ei-pet-'))
  userData = path.join(scratch, 'userData')
  codexHome = path.join(scratch, 'codex')
  fs.mkdirSync(userData, { recursive: true })
  process.env.CODEX_HOME = codexHome
  vi.mocked(app.getPath).mockImplementation(() => userData)
  vi.clearAllMocks()
})

afterEach(() => {
  if (savedCodexHome === undefined) delete process.env.CODEX_HOME
  else process.env.CODEX_HOME = savedCodexHome
  if (scratch.startsWith(os.tmpdir()) && path.basename(scratch).startsWith('ei-pet-')) {
    fs.rmSync(scratch, { recursive: true, force: true })
  }
})

describe('DesktopPetService', () => {
  it('offers only the classic floating ball when no skin is installed', async () => {
    const pet = await freshService()

    expect(pet.listSkins()).toEqual([
      { slug: 'classic', displayName: '经典悬浮球', description: '原版科研Claw 悬浮球', source: 'classic' }
    ])
    expect(pet.getConfig()).toEqual({ skin: 'classic', size: 128 })
    expect(pet.getWindowSize()).toEqual({ width: 74, height: 74 })
  })

  it('falls back from a stored "boxcat" skin to the classic ball and keeps the size', async () => {
    storeConfig({ skin: 'boxcat', size: 200 })
    const pet = await freshService()

    expect(() => pet.getConfig()).not.toThrow()
    expect(pet.getConfig()).toEqual({ skin: 'classic', size: 200 })
    expect(pet.listSkins().map((skin) => skin.slug)).toEqual(['classic'])
    expect(pet.getWindowSize()).toEqual({ width: 74, height: 74 })
  })

  it('loads skins from its own folder and from Codex, and keeps a stored skin that is installed', async () => {
    const ownSheet = path.join(userData, 'pets', 'lab-cat', 'sheet.webp')
    writeSkin(
      path.join(userData, 'pets', 'lab-cat'),
      { id: 'lab-cat', displayName: 'Lab Cat', spritesheetPath: 'sheet.webp' },
      'sheet.webp'
    )
    writeSkin(path.join(codexHome, 'pets', 'ghost'), { name: 'Ghost', animations: { idle: { fps: 4 } } })
    // a folder without its spritesheet is skipped
    fs.mkdirSync(path.join(userData, 'pets', 'broken'), { recursive: true })
    fs.writeFileSync(path.join(userData, 'pets', 'broken', 'pet.json'), '{}')
    storeConfig({ skin: 'lab-cat', size: 168 })
    const pet = await freshService()

    expect(pet.listSkins()).toEqual([
      expect.objectContaining({ slug: 'classic' }),
      {
        slug: 'ghost',
        displayName: 'Ghost',
        spritesheetUrl: pathToFileURL(path.join(codexHome, 'pets', 'ghost', 'spritesheet.webp')).href,
        animations: { idle: { fps: 4 } },
        source: 'codex'
      },
      { slug: 'lab-cat', displayName: 'Lab Cat', spritesheetUrl: pathToFileURL(ownSheet).href, source: 'user' }
    ])
    expect(pet.getConfig()).toEqual({ skin: 'lab-cat', size: 168 })
    expect(pet.getWindowSize()).toEqual({ width: 216, height: 246 })
  })

  it('imports a skin folder picked in the dialog and can switch to it', async () => {
    const picked = path.join(scratch, 'downloads', 'fancy')
    writeSkin(picked, { id: 'fancy-cat', displayName: 'Fancy Cat' })
    vi.mocked(dialog.showOpenDialog).mockResolvedValue({ canceled: false, filePaths: [picked] })
    const pet = await freshService()

    const imported = await pet.importSkin()

    expect(imported).toMatchObject({ slug: 'fancy-cat', displayName: 'Fancy Cat', source: 'user' })
    expect(fs.existsSync(path.join(userData, 'pets', 'fancy-cat', 'spritesheet.webp'))).toBe(true)
    expect(pet.setConfig({ skin: 'fancy-cat' })).toEqual({ skin: 'fancy-cat', size: 128 })
    expect(JSON.parse(fs.readFileSync(path.join(userData, 'desktop-pet.json'), 'utf8'))).toEqual({
      skin: 'fancy-cat',
      size: 128
    })
    expect(windows.applyResearchClawBubbleWindowSize).toHaveBeenCalledWith(216, 203)
  })
})
