import { beforeEach, describe, expect, it, vi } from 'vitest'

const dbMock = vi.hoisted(() => ({
  items: [] as Array<{ id: string; projectId: string; itemType: string; filePath?: string }>,
  primary: undefined as { id: string; value: unknown } | undefined
}))

vi.mock('@renderer/databases', () => ({
  db: {
    writing_items: {
      where: () => ({ equals: () => ({ toArray: async () => dbMock.items }) })
    },
    settings: { get: async () => dbMock.primary }
  }
}))

vi.mock('@renderer/config/constant', () => ({ isWin: true }))

import { addDocxToProject, AddDocxToProjectError, pickWritingCopyTarget } from '../addDocxToProject'

const copyExternalEntries = vi.fn()

beforeEach(() => {
  dbMock.items = []
  dbMock.primary = undefined
  copyExternalEntries.mockReset()
  vi.stubGlobal('api', { file: { copyExternalEntries } })
})

describe('pickWritingCopyTarget', () => {
  const items = [
    { id: 'cover', itemType: 'cover_letter' as const, filePath: 'D:/P/papers/cover_letter_1' },
    { id: 'main', itemType: 'main' as const, filePath: 'D:/P/papers/main' },
    { id: 'broken', itemType: 'supplementary' as const, filePath: '' }
  ]

  it('prefers the primary writing item, then "main", then the first one with a folder', () => {
    expect(pickWritingCopyTarget(items, 'cover', 'D:/P')).toEqual({
      itemId: 'cover',
      folderPath: 'D:/P/papers/cover_letter_1'
    })
    expect(pickWritingCopyTarget(items, 'broken', 'D:/P')).toEqual({ itemId: 'main', folderPath: 'D:/P/papers/main' })
    expect(pickWritingCopyTarget([items[0]], null, 'D:/P')?.itemId).toBe('cover')
  })

  it('falls back to <project>/papers/main for a project without writing items', () => {
    expect(pickWritingCopyTarget([], null, 'D:\\EasyIdeaProjects\\论文')).toEqual({
      itemId: '',
      folderPath: 'D:/EasyIdeaProjects/论文/papers/main'
    })
    expect(pickWritingCopyTarget([], null, '')).toBeNull()
  })
})

describe('addDocxToProject', () => {
  const project = { id: 'p1', dataPath: 'D:\\EasyIdeaProjects\\论文' }

  it('copies the original into the primary writing folder and never touches the original', async () => {
    dbMock.items = [{ id: 'main', projectId: 'p1', itemType: 'main', filePath: 'D:/EasyIdeaProjects/论文/papers/main' }]
    copyExternalEntries.mockResolvedValue(['D:\\EasyIdeaProjects\\论文\\papers\\main\\周报 (1).docx'])

    const result = await addDocxToProject(project, 'C:\\Users\\张三\\Desktop\\周报.docx')

    expect(copyExternalEntries).toHaveBeenCalledWith(
      ['C:\\Users\\张三\\Desktop\\周报.docx'],
      'D:/EasyIdeaProjects/论文/papers/main',
      'autoRename'
    )
    expect(result).toEqual({
      itemId: 'main',
      projectFilePath: 'D:\\EasyIdeaProjects\\论文\\papers\\main\\周报 (1).docx',
      copied: true
    })
  })

  it('opens a file already inside the project folder where it is', async () => {
    dbMock.items = [{ id: 'main', projectId: 'p1', itemType: 'main', filePath: 'D:/EasyIdeaProjects/论文/papers/main' }]
    const inside = 'd:\\easyideaprojects\\论文\\papers\\main\\a.docx'

    await expect(addDocxToProject(project, inside)).resolves.toEqual({
      itemId: 'main',
      projectFilePath: inside,
      copied: false
    })
    expect(copyExternalEntries).not.toHaveBeenCalled()
  })

  it('reports a failed copy and a project without a folder', async () => {
    copyExternalEntries.mockResolvedValue([])
    await expect(addDocxToProject(project, 'C:\\x.docx')).rejects.toBeInstanceOf(AddDocxToProjectError)
    await expect(addDocxToProject({ id: 'p2', dataPath: '' }, 'C:\\x.docx')).rejects.toMatchObject({
      reason: 'no-project-folder'
    })
  })
})
