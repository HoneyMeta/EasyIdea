import { describe, expect, it, vi } from 'vitest'

import * as files from '../file'

describe('paths', () => {
  it.each([
    ['path/to/file.txt', 'path/to'],
    ['file.txt', ''],
    ['/root/path/to/file.txt', '/root/path/to'],
    ['', '']
  ])('directory of %j is %j', (path, dir) => {
    expect(files.getFileDirectory(path)).toBe(dir)
  })

  it.each([
    ['document.pdf', '.pdf'],
    ['image.PNG', '.png'],
    ['README', '.'],
    ['.config.json', '.json'],
    ['archive.tar.gz', '.gz'],
    ['', '.']
  ])('extension of %j is %j', (path, ext) => {
    expect(files.getFileExtension(path)).toBe(ext)
  })
})

describe('sizes and names', () => {
  it.each([
    [1024 * 1024 * 1024 * 2.5, '2.5 GB'],
    [1024 * 1024, '1.0 MB'],
    [1024, '1 KB'],
    [500, '0.49 KB'],
    [0, '0.00 KB']
  ])('%d bytes -> %s', (size, text) => {
    expect(files.formatFileSize(size)).toBe(text)
  })

  it('replaces characters that are invalid in file names', () => {
    expect(files.removeSpecialCharactersForFileName('Hello:<>World\nTest')).toBe('Hello___World Test')
    expect(files.removeSpecialCharactersForFileName('v1.2 notes')).toBe('v1_2 notes')
    expect(files.removeSpecialCharactersForFileName('HelloWorld')).toBe('HelloWorld')
    expect(files.removeSpecialCharactersForFileName('')).toBe('')
  })

  it('parses known file types only', () => {
    expect(files.parseFileTypes('image')).toBe('image')
    expect(files.parseFileTypes('nonsense')).toBeNull()
  })
})

describe('supported files', () => {
  it('accepts listed extensions without asking, otherwise asks whether the file is text', async () => {
    const isText = vi.fn(async (path: string) => path.endsWith('.log'))
    Object.defineProperty(window, 'api', {
      value: { file: { isTextFile: isText } },
      writable: true,
      configurable: true
    })
    const exts = new Set(['.md'])
    expect(await files.isSupportedFile('a.md', exts)).toBe(true)
    expect(isText).not.toHaveBeenCalled()
    expect(await files.isSupportedFile('b.log', exts)).toBe(true)
    expect(await files.isSupportedFile('c.bin', exts)).toBe(false)

    isText.mockRejectedValueOnce(new Error('io'))
    expect(await files.isSupportedFile('d.bin', exts)).toBe(false)

    const list = [{ path: 'a.md' }, { path: 'c.bin' }, { path: 'b.log' }] as any[]
    expect((await files.filterSupportedFiles(list, ['.md'])).map((f) => f.path)).toEqual(['a.md', 'b.log'])
  })
})
