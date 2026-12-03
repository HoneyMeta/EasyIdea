import type * as NodeFs from 'node:fs'
import type * as NodeOs from 'node:os'
import type * as NodePath from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The shared main-process setup stubs these; the tests work on a real temp folder.
vi.mock('node:fs', async () => {
  const actual = await vi.importActual<typeof NodeFs>('node:fs')
  return { ...actual, default: actual }
})
vi.mock('node:path', async () => {
  const actual = await vi.importActual<typeof NodePath>('node:path')
  return { ...actual, default: actual }
})

import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { copyEntriesInto, firstFreePath, moveEntriesInto, toTrashablePath } from '../externalEntries'

let root: string
const at = (...parts: string[]) => path.join(root, ...parts)
const write = (rel: string, text = rel) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true })
  fs.writeFileSync(at(rel), text)
}

beforeEach(async () => {
  const os = await vi.importActual<typeof NodeOs>('node:os')
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ei-entries-'))
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

describe('firstFreePath', () => {
  it('numbers names that are taken', () => {
    write('a.txt')
    write('a (1).txt')
    expect(firstFreePath(at('a.txt'))).toBe(at('a (2).txt'))
    expect(firstFreePath(at('b.txt'))).toBe(at('b.txt'))
  })

  it('works for names without an extension', () => {
    fs.mkdirSync(at('folder'))
    expect(firstFreePath(at('folder'))).toBe(at('folder (1)'))
  })
})

describe('copyEntriesInto', () => {
  it('keeps both on a name clash by default and copies folders recursively', async () => {
    write('src/note.md', 'new')
    write('src/dir/inner.txt', 'inner')
    write('dest/note.md', 'old')

    const created = await copyEntriesInto([at('src/note.md'), at('src/dir'), at('missing.txt')], at('dest'))

    expect(created).toEqual([at('dest/note (1).md'), at('dest/dir')])
    expect(fs.readFileSync(at('dest/note.md'), 'utf8')).toBe('old')
    expect(fs.readFileSync(at('dest/dir/inner.txt'), 'utf8')).toBe('inner')
  })

  it('replaces on a clash when asked to overwrite', async () => {
    write('src/note.md', 'new')
    write('dest/note.md', 'old')
    expect(await copyEntriesInto([at('src/note.md')], at('dest'), 'overwrite')).toEqual([at('dest/note.md')])
    expect(fs.readFileSync(at('dest/note.md'), 'utf8')).toBe('new')
  })

  it('duplicates an entry pasted into its own folder', async () => {
    write('dest/note.md')
    expect(await copyEntriesInto([at('dest/note.md')], at('dest'), 'overwrite')).toEqual([at('dest/note (1).md')])
  })
})

describe('moveEntriesInto', () => {
  it('moves and renames on a clash', async () => {
    write('src/a.txt', 'moved')
    write('dest/a.txt', 'stays')
    expect(await moveEntriesInto([at('src/a.txt')], at('dest'))).toEqual([at('dest/a (1).txt')])
    expect(fs.existsSync(at('src/a.txt'))).toBe(false)
  })

  it('overwrites when asked', async () => {
    write('src/a.txt', 'moved')
    write('dest/a.txt', 'stays')
    await moveEntriesInto([at('src/a.txt')], at('dest'), 'overwrite')
    expect(fs.readFileSync(at('dest/a.txt'), 'utf8')).toBe('moved')
  })
})

describe('toTrashablePath', () => {
  it('accepts absolute paths and file URLs', () => {
    expect(toTrashablePath(at('x.txt'))).toBe(path.normalize(at('x.txt')))
    expect(toTrashablePath(pathToFileURL(at('x.txt')).href)).toBe(path.normalize(at('x.txt')))
  })

  it('refuses empty and relative paths', () => {
    expect(() => toTrashablePath('  ')).toThrow('Path is required')
    expect(() => toTrashablePath('relative/x.txt')).toThrow('Path must be absolute')
  })
})
