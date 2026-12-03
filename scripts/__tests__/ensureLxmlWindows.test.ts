import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// An ES module script run by `node`; loaded the way node loads it.
const load = () => import(pathToFileURL(path.join(__dirname, '..', 'ensure-lxml-windows.mjs')).href)

let scratch: string
let folder: string
let cacheDir: string

beforeEach(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'easyidea-ensure-lxml-'))
  folder = path.join(scratch, 'python-packages')
  cacheDir = path.join(scratch, 'wheels')
})

afterEach(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

describe('ensure-lxml-windows', () => {
  it('pins a CPython 3.13 wheel with its SHA-256 for both Windows archs', async () => {
    const { LXML_WHEELS, LXML_VERSION } = await load()
    expect(LXML_VERSION).toBe('6.0.2')
    expect(LXML_WHEELS.x64.file).toBe('lxml-6.0.2-cp313-cp313-win_amd64.whl')
    expect(LXML_WHEELS.arm64.file).toBe('lxml-6.0.2-cp313-cp313-win_arm64.whl')
    for (const wheel of Object.values<{ sha256: string }>(LXML_WHEELS)) expect(wheel.sha256).toMatch(/^[0-9a-f]{64}$/)
  })

  it('leaves a folder that already has lxml as it is', async () => {
    const { ensureWindowsLxml } = await load()
    fs.mkdirSync(path.join(folder, 'lxml'), { recursive: true })
    fs.writeFileSync(path.join(folder, 'lxml', '__init__.py'), '')
    fs.mkdirSync(path.join(folder, 'lxml-6.0.2.dist-info'))
    const download = vi.fn()

    await expect(ensureWindowsLxml({ folder, cacheDir, download })).resolves.toBe(folder)
    expect(download).not.toHaveBeenCalled()
  })

  it('tries every source and keeps nothing when the bytes are not the pinned wheel', async () => {
    const { ensureWindowsLxml, hasLxml } = await load()
    const download = vi.fn(async (_url: string, destination: string) => fs.writeFileSync(destination, 'not a wheel'))

    await expect(ensureWindowsLxml({ folder, cacheDir, download })).rejects.toThrow(
      /Could not download lxml-6\.0\.2-cp313-cp313-win_amd64\.whl[\s\S]*SHA-256 mismatch/
    )
    expect(download.mock.calls.length).toBeGreaterThanOrEqual(2)
    for (const [url] of download.mock.calls) expect(url).toMatch(/\/lxml-6\.0\.2-cp313-cp313-win_amd64\.whl$/)
    expect(fs.readdirSync(cacheDir)).toEqual([])
    expect(hasLxml(folder)).toBe(false)
  })

  it('has no wheel for other archs', async () => {
    const { ensureWindowsLxml } = await load()
    await expect(ensureWindowsLxml({ arch: 'ia32', folder, cacheDir, download: vi.fn() })).rejects.toThrow(
      'No pinned lxml wheel for Windows on ia32'
    )
  })
})
