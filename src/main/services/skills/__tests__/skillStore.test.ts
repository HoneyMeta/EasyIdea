import type * as NodeFs from 'node:fs'
import type * as NodeOs from 'node:os'
import type * as NodePath from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The shared main-process setup stubs these; the cache is exercised on a real temp folder.
vi.mock('node:fs', async () => {
  const actual = await vi.importActual<typeof NodeFs>('node:fs')
  return { ...actual, default: actual }
})
vi.mock('node:path', async () => {
  const actual = await vi.importActual<typeof NodePath>('node:path')
  return { ...actual, default: actual }
})
vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }))

import fs from 'node:fs'
import path from 'node:path'

import { forgetPlugin, listCachedPlugins, recordPlugin } from '../installedPluginsCache'
import { parseMarketplaceRef } from '../marketplaceSkill'
import { existingFolderName, toSkillFolderName } from '../skillLayout'

describe('skill folder names', () => {
  it('keeps only letters, digits, - and _ for new folders', () => {
    expect(toSkillFolderName('PDF tools/v2.0')).toBe('PDF_tools_v2_0')
    expect(toSkillFolderName('a\0b')).toBe('ab')
  })

  it('shortens long names with a stable hash suffix', () => {
    const long = 'x'.repeat(120)
    const name = toSkillFolderName(long)
    expect(name).toHaveLength(80)
    expect(name).toMatch(/^x{71}-[0-9a-f]{8}$/)
    expect(toSkillFolderName(long)).toBe(name)
    expect(toSkillFolderName(`${long}y`)).not.toBe(name)
  })

  it('accepts existing folders with dots but refuses escapes', () => {
    expect(existingFolderName(' skill-v3.2.15c ')).toBe('skill-v3.2.15c')
    for (const bad of ['', '.', '..', 'a/b', 'a\\b', 'a\0b']) {
      expect(() => existingFolderName(bad)).toThrow()
    }
  })
})

describe('parseMarketplaceRef', () => {
  it('splits kind, owner, repository and a nested name', () => {
    expect(parseMarketplaceRef(' marketplace:skill:anthropics/skills/document/pdf ')).toEqual({
      kind: 'skill',
      owner: 'anthropics',
      repository: 'skills',
      name: 'document/pdf'
    })
  })

  it('rejects other sources and incomplete identifiers', () => {
    expect(() => parseMarketplaceRef('local:skill:x')).toThrow()
    expect(() => parseMarketplaceRef('marketplace:theme:a/b/c')).toThrow()
    expect(() => parseMarketplaceRef('marketplace:skill:a/b')).toThrow()
  })
})

describe('installed plugins cache', () => {
  let workdir: string

  beforeEach(async () => {
    const os = await vi.importActual<typeof NodeOs>('node:os')
    workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'ei-skills-'))
    const skill = path.join(workdir, '.claude', 'skills', 'pdf-reader')
    fs.mkdirSync(skill, { recursive: true })
    fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: PDF reader\ndescription: Reads PDFs\n---\n\nBody\n')
  })

  afterEach(() => {
    fs.rmSync(workdir, { recursive: true, force: true })
  })

  it('rebuilds from disk and writes plugins.json when there is no cache', async () => {
    const plugins = await listCachedPlugins(workdir)
    expect(plugins.map((p) => [p.type, p.filename])).toEqual([['skill', 'pdf-reader']])

    const cache = JSON.parse(fs.readFileSync(path.join(workdir, '.claude', 'plugins.json'), 'utf8'))
    expect(cache).toMatchObject({ version: 1, plugins: [{ filename: 'pdf-reader', type: 'skill' }] })
  })

  it('adds, replaces and removes entries', async () => {
    const [existing] = await listCachedPlugins(workdir)
    await recordPlugin(workdir, { ...existing, metadata: { ...existing.metadata, installedAt: undefined } })
    let plugins = await listCachedPlugins(workdir)
    expect(plugins).toHaveLength(1)
    expect(plugins[0].metadata.installedAt).toEqual(expect.any(Number))

    await recordPlugin(workdir, { ...existing, filename: 'other' })
    expect((await listCachedPlugins(workdir)).map((p) => p.filename).sort()).toEqual(['other', 'pdf-reader'])

    await forgetPlugin(workdir, 'pdf-reader', 'skill')
    plugins = await listCachedPlugins(workdir)
    expect(plugins.map((p) => p.filename)).toEqual(['other'])
  })
})
