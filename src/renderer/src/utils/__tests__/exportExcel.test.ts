import { beforeEach, describe, expect, it, vi } from 'vitest'

import { exportTableToExcel, parseMarkdownTable } from '../exportExcel'

const fileApi = { selectFolder: vi.fn(), write: vi.fn() }

beforeEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(window, 'api', { value: { file: fileApi }, writable: true, configurable: true })
})

describe('markdown table parsing', () => {
  it('reads header and body rows, skipping dividers', () => {
    const table = ['| Name | Age |', '| --- | :-: |', '| Ann | 30 |', '| Bob | 25 |'].join('\n')
    expect(parseMarkdownTable(table)).toEqual([
      ['Name', 'Age'],
      ['Ann', '30'],
      ['Bob', '25']
    ])
  })

  it('trims cells, keeps empty ones and ignores surrounding text and blank lines', () => {
    const messy = ['Intro text', '', '|  a  |   | c |', '|---|---|---|', 'not a row', '| 1 | 2 | 3 |', ''].join('\n')
    expect(parseMarkdownTable(messy)).toEqual([
      ['a', '', 'c'],
      ['1', '2', '3']
    ])
    expect(parseMarkdownTable(['| Item |', '|------|', '| One |', '| Two |'].join('\n'))).toEqual([
      ['Item'],
      ['One'],
      ['Two']
    ])
  })

  it('keeps cell text that contains dashes', () => {
    expect(parseMarkdownTable('| a-b | c |\n| --- | --- |\n| x - y | z |')).toEqual([
      ['a-b', 'c'],
      ['x - y', 'z']
    ])
  })

  it('returns nothing for text without a table', () => {
    for (const text of ['', 'not a table', 'just some text\nwith lines']) expect(parseMarkdownTable(text)).toEqual([])
  })
})

describe('Excel export', () => {
  it('writes an xlsx into the chosen folder', async () => {
    fileApi.selectFolder.mockResolvedValue('/out')
    expect(await exportTableToExcel('| a | b |\n|---|---|\n| 1 | 2 |')).toBe(true)
    const [target, bytes] = fileApi.write.mock.calls[0]
    expect(target).toMatch(/^\/out\/table_\d{4}-\d{2}-\d{2}_\d{6}\.xlsx$/)
    expect(bytes).toBeInstanceOf(Uint8Array)
  })

  it('does nothing without a table or when the dialog is cancelled', async () => {
    expect(await exportTableToExcel('no table')).toBe(false)
    expect(fileApi.selectFolder).not.toHaveBeenCalled()
    fileApi.selectFolder.mockResolvedValue(null)
    expect(await exportTableToExcel('| a |\n| 1 |')).toBe(false)
    expect(fileApi.write).not.toHaveBeenCalled()
  })

  it('reports write failures with the target path', async () => {
    fileApi.selectFolder.mockResolvedValue('/out')
    fileApi.write.mockRejectedValue(new Error('disk full'))
    await expect(exportTableToExcel('| a |')).rejects.toThrow(/Failed to write Excel file to \/out\/table_.*disk full/)
  })
})
