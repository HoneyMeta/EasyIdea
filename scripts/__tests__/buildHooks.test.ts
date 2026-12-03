import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

// The hooks are CommonJS files that electron-builder requires; load them the same way.
const require = createRequire(import.meta.url)
const beforePack = require('../before-pack.js')
const winSign = require('../win-sign.js')

const root = path.join(__dirname, '..', '..')
const kept = (target: { platform: string; arch: string }) => {
  const excluded = new Set<string>(beforePack.foreignPrebuildFilters(target))
  return (beforePack.nativePrebuildPackages() as string[]).filter((name) => !excluded.has(`!node_modules/${name}/**`))
}

describe('before-pack native prebuild filters', () => {
  it('treats the platform-specific optionalDependencies as prebuilds', () => {
    const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
    expect(beforePack.nativePrebuildPackages()).toEqual(Object.keys(manifest.optionalDependencies))
    expect(beforePack.nativePrebuildPackages()).toHaveLength(22)
  })

  it.each([
    [
      { platform: 'darwin', arch: 'arm64' },
      ['@img/sharp-darwin-arm64', '@img/sharp-libvips-darwin-arm64', '@libsql/darwin-arm64']
    ],
    [
      { platform: 'darwin', arch: 'x64' },
      ['@img/sharp-darwin-x64', '@img/sharp-libvips-darwin-x64', '@libsql/darwin-x64']
    ],
    [{ platform: 'win32', arch: 'x64' }, ['@img/sharp-win32-x64', '@libsql/win32-x64-msvc']],
    [{ platform: 'win32', arch: 'arm64' }, ['@img/sharp-win32-arm64', '@strongtz/win32-arm64-msvc']]
  ])('keeps only the prebuilds for %j', (target, expected) => {
    expect(kept(target).sort()).toEqual([...expected].sort())
  })

  it('keeps the glibc and musl prebuilds of a Linux target', () => {
    const linux = kept({ platform: 'linux', arch: 'x64' })
    expect(linux).toHaveLength(6)
    for (const name of linux) expect(name).toMatch(/linux(musl)?-x64/)
    expect(linux.filter((name) => name.includes('musl'))).toHaveLength(3)
  })

  it('adds the exclusions after electron-builder.yml files, without duplicates', () => {
    const configured: string[] = parse(readFileSync(path.join(root, 'electron-builder.yml'), 'utf8')).files
    const filters: string[] = beforePack.packagedFileFilters({ platform: 'win32', arch: 'x64' })
    expect(filters.slice(0, configured.length)).toEqual(configured)
    expect(new Set(filters).size).toBe(filters.length)
    expect(filters).toContain('!node_modules/@img/sharp-darwin-arm64/**')
    expect(filters).not.toContain('!node_modules/@img/sharp-win32-x64/**')
  })
})

describe('win-sign', () => {
  it('builds the signtool command for one file', () => {
    const args = winSign.signtoolArgs('C:/out/Easy Idea.exe', {
      certificate: 'C:/certs/ev.cer',
      provider: 'eToken Base Cryptographic Provider',
      keyContainer: 'container'
    })
    expect(args).toEqual([
      'sign',
      '/tr',
      'http://timestamp.comodoca.com',
      '/td',
      'sha256',
      '/fd',
      'sha256',
      '/v',
      '/f',
      'C:/certs/ev.cer',
      '/csp',
      'eToken Base Cryptographic Provider',
      '/k',
      'container',
      'C:/out/Easy Idea.exe'
    ])
  })

  it('does nothing unless WIN_SIGN is set', async () => {
    const saved = process.env.WIN_SIGN
    delete process.env.WIN_SIGN
    await expect(winSign.default({ path: 'C:/out/EasyIdea.exe' })).resolves.toBeUndefined()
    if (saved !== undefined) process.env.WIN_SIGN = saved
  })
})

describe('macOS notarization', () => {
  it('submits the app once, from the afterSign hook', () => {
    const config = parse(readFileSync(path.join(root, 'electron-builder.yml'), 'utf8'))
    expect(config.afterSign).toBe('scripts/notarize.js')
    // Left unset, electron-builder also notarizes by itself whenever APPLE_KEYCHAIN_PROFILE (or another
    // credential) is in the environment, so every release build waited for Apple twice.
    expect(config.mac.notarize).toBe(false)
  })
})
