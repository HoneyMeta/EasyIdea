import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { FILE_TYPE } from '@types'
import chardet from 'chardet'
import iconv from 'iconv-lite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  directoryExists,
  fileExists,
  getCacheDir,
  getConfigDir,
  getFilesDir,
  getFileType,
  getMcpDir,
  getTempDir,
  isPathInside,
  isValidFileName,
  pathExists,
  readTextFileWithAutoEncoding,
  sanitizeFilename,
  scanDir,
  untildify
} from '../file'

vi.mock('electron', () => ({
  app: { getPath: (key: string) => `/fake/${key}` }
}))

// tests/main.setup.ts mocks these globally; this suite works against a real temp folder
vi.unmock('node:fs')
vi.unmock('node:os')
vi.unmock('node:path')

const sandbox = mkdtempSync(path.join(os.tmpdir(), 'ei-file-test-'))

afterAll(() => {
  rmSync(sandbox, { recursive: true, force: true })
})

describe('getFileType', () => {
  it.each([
    ['.png', FILE_TYPE.IMAGE],
    ['.JPEG', FILE_TYPE.IMAGE],
    ['.mkv', FILE_TYPE.VIDEO],
    ['.Mp3', FILE_TYPE.AUDIO],
    ['.flac', FILE_TYPE.AUDIO],
    ['.md', FILE_TYPE.TEXT],
    ['.py', FILE_TYPE.TEXT],
    ['.HtMl', FILE_TYPE.TEXT],
    ['.pdf', FILE_TYPE.DOCUMENT],
    ['.Docx', FILE_TYPE.DOCUMENT],
    ['.xlsx', FILE_TYPE.DOCUMENT]
  ])('%s is %s', (ext, kind) => {
    expect(getFileType(ext)).toBe(kind)
  })

  it.each(['', '.', 'pdf', '.tar.gz', '.unknownext', '.文件'])('%j is OTHER', (ext) => {
    expect(getFileType(ext)).toBe(FILE_TYPE.OTHER)
  })
})

describe('untildify', () => {
  it('expands a leading ~ before a separator or at the end', () => {
    const spy = vi.spyOn(os, 'homedir').mockReturnValue('/home/me')
    expect(untildify('~')).toBe('/home/me')
    expect(untildify('~/')).toBe('/home/me/')
    expect(untildify('~/论文/draft.md')).toBe('/home/me/论文/draft.md')
    expect(untildify('~\\Documents')).toBe('/home/me\\Documents')
    spy.mockRestore()
  })

  it('leaves every other path alone', () => {
    for (const value of ['', ' ', '~user', '~backup.txt', 'a/~/b', '/x/~', './rel', 'C:\\Windows']) {
      expect(untildify(value)).toBe(value)
    }
  })

  it('does not treat $ in the home folder as a replacement pattern', () => {
    const spy = vi.spyOn(os, 'homedir').mockReturnValue('/home/$&')
    expect(untildify('~/x')).toBe('/home/$&/x')
    spy.mockRestore()
  })
})

describe('isPathInside', () => {
  const root = path.resolve(sandbox, 'root')

  it('accepts the folder itself and anything below it', () => {
    expect(isPathInside(root, root)).toBe(true)
    expect(isPathInside(path.join(root, 'a'), root)).toBe(true)
    expect(isPathInside(path.join(root, 'a', 'b', 'c.txt'), root)).toBe(true)
    expect(isPathInside(path.join(root, '..data'), root)).toBe(true)
  })

  it('compares whole segments, not string prefixes', () => {
    expect(isPathInside(`${root} aaa`, root)).toBe(false)
    expect(isPathInside(`${root}-data`, root)).toBe(false)
    expect(isPathInside(path.dirname(root), root)).toBe(false)
    expect(isPathInside(path.join(root, '..', 'other'), root)).toBe(false)
  })

  it('works with relative input', () => {
    expect(isPathInside(path.join('child', 'deep'), 'child')).toBe(true)
    expect(isPathInside('child', path.join('child', 'deep'))).toBe(false)
  })
})

describe('well-known folders', () => {
  it('build on userData, temp and ~/.easyidea', () => {
    const home = vi.spyOn(os, 'homedir').mockReturnValue(path.join(path.sep, 'home'))
    expect(getTempDir()).toBe(path.join('/fake/temp', 'EasyIdea'))
    expect(getFilesDir()).toBe(path.join('/fake/userData', 'Data', 'Files'))
    expect(getCacheDir()).toBe(path.join('/fake/userData', 'Cache'))
    expect(getConfigDir()).toBe(path.join(path.sep, 'home', '.easyidea', 'config'))
    expect(getMcpDir()).toBe(path.join(path.sep, 'home', '.easyidea', 'mcp'))
    home.mockRestore()
  })
})

describe('readTextFileWithAutoEncoding', () => {
  it('decodes with the detected encoding', async () => {
    const file = path.join(sandbox, 'gbk.txt')
    writeFileSync(file, iconv.encode('国标编码的研究笔记', 'GB18030'))
    vi.spyOn(chardet, 'detectFile').mockResolvedValueOnce('GB18030')
    expect(await readTextFileWithAutoEncoding(file)).toBe('国标编码的研究笔记')
  })

  it('falls back to UTF-8 when the guess produces garbage', async () => {
    const file = path.join(sandbox, 'utf8.txt')
    writeFileSync(file, '数据集 v2 已更新', 'utf-8')
    vi.spyOn(chardet, 'detectFile').mockResolvedValueOnce('GB18030')
    expect(await readTextFileWithAutoEncoding(file)).toBe('数据集 v2 已更新')
  })
})

describe('file names', () => {
  it('validates per platform', () => {
    expect(isValidFileName('notes.md', 'win32')).toBe(true)
    expect(isValidFileName('a:b', 'win32')).toBe(false)
    expect(isValidFileName('CON.txt', 'win32')).toBe(false)
    expect(isValidFileName('trailing.', 'win32')).toBe(false)
    expect(isValidFileName('a:b', 'linux')).toBe(true)
    expect(isValidFileName('a:b', 'darwin')).toBe(false)
    expect(isValidFileName('a/b', 'linux')).toBe(false)
    expect(isValidFileName('', 'linux')).toBe(false)
    expect(isValidFileName('x'.repeat(256), 'linux')).toBe(false)
  })

  it('sanitizes unsafe names', () => {
    expect(sanitizeFilename('a<b>:c?.md')).toBe('a_b__c_.md')
    expect(sanitizeFilename('CON.txt')).toBe('_.txt')
    expect(sanitizeFilename('draft. . ')).toBe('draft')
    expect(sanitizeFilename('...')).toBe('untitled')
    expect(sanitizeFilename('')).toBe('')
    expect(sanitizeFilename('x'.repeat(300))).toHaveLength(255)
  })
})

describe('existence checks', () => {
  it('tell files and folders apart and never throw', async () => {
    const file = path.join(sandbox, 'exists.txt')
    writeFileSync(file, 'x')
    expect(await fileExists(file)).toBe(true)
    expect(await directoryExists(file)).toBe(false)
    expect(await directoryExists(sandbox)).toBe(true)
    expect(await pathExists(file)).toBe(true)
    expect(await pathExists(path.join(sandbox, 'missing'))).toBe(false)
    expect(await fileExists(path.join(sandbox, 'missing'))).toBe(false)
  })
})

describe('scanDir', () => {
  let notes: string

  beforeAll(() => {
    notes = path.join(sandbox, 'notes')
    mkdirSync(path.join(notes, 'Chapter 1', 'deep'), { recursive: true })
    mkdirSync(path.join(notes, 'node_modules'))
    mkdirSync(path.join(notes, '.hidden'))
    writeFileSync(path.join(notes, 'intro.md'), '# hi')
    writeFileSync(path.join(notes, 'picture.png'), '')
    writeFileSync(path.join(notes, 'Chapter 1', 'methods.md'), '')
    writeFileSync(path.join(notes, 'Chapter 1', 'deep', 'appendix.md'), '')
    const old = new Date('2024-01-02T03:04:05Z')
    utimesSync(path.join(notes, 'intro.md'), old, old)
  })

  it('builds the tree of markdown files and folders', async () => {
    const tree = await scanDir(notes, 0, undefined, { excludeDirectories: ['NODE_MODULES'] })
    const byName = Object.fromEntries(tree.map((node) => [node.name, node]))

    expect(Object.keys(byName).sort()).toEqual(['Chapter 1', 'intro'])
    expect(byName.intro).toMatchObject({
      type: 'file',
      treePath: '/intro',
      externalPath: path.join(notes, 'intro.md').replace(/\\/g, '/'),
      updatedAt: '2024-01-02T03:04:05.000Z'
    })
    expect(byName.intro.id).toMatch(/^[0-9a-f]{40}$/)

    const chapter = byName['Chapter 1']
    expect(chapter.type).toBe('folder')
    expect(chapter.treePath).toBe('/Chapter 1')
    const methods = chapter.children?.find((node) => node.name === 'methods')
    expect(methods?.treePath).toBe('/Chapter 1/methods')
    const deep = chapter.children?.find((node) => node.name === 'deep')
    expect(deep?.children?.[0]?.treePath).toBe('/Chapter 1/deep/appendix')
  })

  it('honours depth, extension, recursion and entry limits', async () => {
    const shallow = await scanDir(notes, 0, undefined, { maxDepth: 1, excludeDirectories: ['node_modules'] })
    const chapter = shallow.find((node) => node.name === 'Chapter 1')
    expect(chapter?.children?.find((node) => node.name === 'deep')?.children).toEqual([])

    const everything = await scanDir(notes, 0, undefined, { fileExtensions: [], recursive: false })
    expect(everything.map((node) => node.name).sort()).toEqual(['Chapter 1', 'intro.md', 'node_modules', 'picture.png'])
    expect(everything.find((node) => node.name === 'Chapter 1')?.children).toEqual([])

    expect(await scanDir(notes, 0, undefined, { maxEntries: 1 })).toHaveLength(1)
    expect(await scanDir(path.join(notes, 'missing'))).toEqual([])
  })
})
