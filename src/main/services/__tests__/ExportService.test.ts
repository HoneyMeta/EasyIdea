import { Paragraph, Table } from 'docx'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ savePath: '/out/doc.docx' as string | undefined, written: [] as unknown[][] }))

vi.mock('electron', () => ({ dialog: { showSaveDialogSync: vi.fn(() => h.savePath) } }))
vi.mock('@main/utils/locales', () => ({ t: (key: string) => key }))
vi.mock('../FileStorage', () => ({
  fileStorage: { writeFile: vi.fn(async (...args: unknown[]) => void h.written.push(args)) }
}))

import { dialog } from 'electron'

import { ExportService, markdownToDocxBlocks } from '../ExportService'

describe('markdownToDocxBlocks', () => {
  it('turns headings, paragraphs, list items, code, rules and quotes into paragraphs', () => {
    const blocks = markdownToDocxBlocks(
      [
        '# Title',
        '',
        'Some **bold** text.',
        '',
        '- one',
        '- two',
        '',
        '```',
        'code',
        '```',
        '',
        '---',
        '',
        '> quoted'
      ].join('\n')
    )
    expect(blocks).toHaveLength(7)
    expect(blocks.every((block) => block instanceof Paragraph)).toBe(true)
  })

  it('builds one table per markdown table', () => {
    const blocks = markdownToDocxBlocks(['| a | b |', '| - | - |', '| 1 | 2 |', '| 3 | 4 |'].join('\n'))
    expect(blocks).toHaveLength(1)
    expect(blocks[0]).toBeInstanceOf(Table)
  })

  it('keeps going after inline math, links, images and inline html', () => {
    const blocks = markdownToDocxBlocks(
      'E = $mc^2$ and $$x$$, see [site](https://example.com), H<sub>2</sub>O, ![missing](/nope.png)'
    )
    expect(blocks).toHaveLength(1)
  })
})

describe('ExportService.exportToWord', () => {
  beforeEach(() => {
    h.written = []
    h.savePath = '/out/doc.docx'
    vi.mocked(dialog.showSaveDialogSync).mockClear()
  })

  it('writes a .docx to the chosen path and returns it', async () => {
    const saved = await new ExportService().exportToWord({} as Electron.IpcMainInvokeEvent, '# Hi', 'doc.docx')
    expect(saved).toBe('/out/doc.docx')
    expect(vi.mocked(dialog.showSaveDialogSync).mock.calls[0][0]).toMatchObject({ defaultPath: 'doc.docx' })
    const [, target, bytes] = h.written[0] as [unknown, string, Buffer]
    expect(target).toBe('/out/doc.docx')
    expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK')
  })

  it('prefers the output path as the default and returns null when cancelled', async () => {
    h.savePath = undefined
    const saved = await new ExportService().exportToWord(
      {} as Electron.IpcMainInvokeEvent,
      'x',
      'doc.docx',
      '/p/x.docx'
    )
    expect(saved).toBeNull()
    expect(vi.mocked(dialog.showSaveDialogSync).mock.calls[0][0]).toMatchObject({ defaultPath: '/p/x.docx' })
    expect(h.written).toHaveLength(0)
  })
})
