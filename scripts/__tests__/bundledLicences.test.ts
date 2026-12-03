import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { afterEach, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const pythonRuntime = require('../prepare-python-runtime.js')
const loadLicenceGenerator = () =>
  import(pathToFileURL(path.join(__dirname, '..', 'generate-third-party-licenses.mjs')).href)

const root = path.join(__dirname, '..', '..')
let scratch: string | undefined

afterEach(() => {
  if (scratch) fs.rmSync(scratch, { recursive: true, force: true })
  scratch = undefined
})

describe('licences of the bundled Python runtime', () => {
  it('keeps the python-build-standalone licences of the pinned release', () => {
    const dir = pythonRuntime.PYTHON_STANDALONE_LICENSES_DIR
    expect(dir).toBe(
      path.join(root, 'third_party', 'python-build-standalone', pythonRuntime.PYTHON_STANDALONE_RELEASE, 'licenses')
    )
    // the files the release's PYTHON.json names for the extension modules in the macOS runtime
    const files = fs.readdirSync(dir)
    for (const name of [
      'LICENSE.cpython.txt',
      'LICENSE.bzip2.txt',
      'LICENSE.expat.txt',
      'LICENSE.libedit.txt',
      'LICENSE.libffi.txt',
      'LICENSE.liblzma.txt',
      'LICENSE.libuuid.txt',
      'LICENSE.mpdecimal.txt',
      'LICENSE.ncurses.txt',
      'LICENSE.openssl-3.txt',
      'LICENSE.sqlite.txt',
      'LICENSE.tcl.txt',
      'LICENSE.zlib.txt'
    ]) {
      expect(files).toContain(name)
    }
  })

  it('stages the licence folder next to the runtime archive, and nothing for a bundle without one', () => {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ei-pyrt-'))
    pythonRuntime.stageRuntimeLicenses({ licensesDir: pythonRuntime.PYTHON_STANDALONE_LICENSES_DIR }, scratch)
    expect(fs.readFileSync(path.join(scratch, 'licenses', 'LICENSE.openssl-3.txt'), 'utf8')).toContain('Apache License')

    const windows = fs.mkdtempSync(path.join(scratch, 'win-'))
    pythonRuntime.stageRuntimeLicenses({}, windows)
    expect(fs.readdirSync(windows)).toEqual([])
  })
})

describe('licences of redistributables inside npm packages', () => {
  it('lists DirectML and the DirectX Shader Compiler with their licence files', async () => {
    const { describeVendoredNotices } = await loadLicenceGenerator()
    const components = describeVendoredNotices() as { name: string; version: string; files: { file: string }[] }[]
    const byName = (prefix: string) => components.find((component) => component.name.startsWith(prefix))

    expect(byName('DirectML')).toMatchObject({ version: '1.15.4' })
    expect(byName('DirectML')?.files.map((f) => f.file)).toEqual(['LICENSE.txt', 'ThirdPartyNotices.txt'])
    expect(byName('DirectX Shader Compiler')).toMatchObject({ version: '1.8.2502.8' })
    expect(byName('DirectX Shader Compiler')?.files.map((f) => f.file)).toEqual([
      'LICENSE-LLVM.txt',
      'LICENSE-MIT.txt',
      'LICENSE-MS.txt'
    ])
  })
})
