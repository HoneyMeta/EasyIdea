import { describe, expect, it } from 'vitest'

import {
  findQuickDocxTabForFile,
  isPathInside,
  matchProjectForFile,
  matchWritingItemForFile,
  planDocxOpen,
  resolveWritingFocusItemId
} from '../docxOpenRouting'
import { buildQuickDocxRoute, encodeQuickDocxPath, getQuickDocxTabId } from '../quickDocxRoute'

const projects = [
  { id: 'thesis', dataPath: 'D:\\EasyIdeaProjects\\毕业 论文' },
  { id: 'nested', dataPath: 'D:/EasyIdeaProjects/毕业 论文/子课题' },
  { id: 'other', dataPath: 'D:\\EasyIdeaProjects\\毕业' },
  { id: 'no-folder', dataPath: '' }
]

describe('isPathInside', () => {
  it('compares Windows paths case-insensitively and with either separator', () => {
    expect(isPathInside('d:/easyideaprojects/毕业 论文/papers/main/a.docx', projects[0].dataPath, true)).toBe(true)
    expect(isPathInside('D:\\EasyIdeaProjects\\毕业 论文\\a.docx', 'D:\\EasyIdeaProjects\\毕业 论文\\', true)).toBe(
      true
    )
  })

  it('does not treat a sibling with a common prefix or the root itself as inside', () => {
    expect(isPathInside('D:\\EasyIdeaProjects\\毕业 论文2\\a.docx', projects[0].dataPath, true)).toBe(false)
    expect(isPathInside('D:\\EasyIdeaProjects\\毕业 论文', projects[0].dataPath, true)).toBe(false)
  })

  it('is case-sensitive when asked (macOS/Linux)', () => {
    expect(isPathInside('/Users/me/Proj/a.docx', '/Users/me/proj', false)).toBe(false)
    expect(isPathInside('/Users/me/proj/a.docx', '/Users/me/proj', false)).toBe(true)
  })
})

describe('matchProjectForFile', () => {
  it('picks the project whose folder contains the file, preferring the deepest one', () => {
    expect(matchProjectForFile('D:\\EasyIdeaProjects\\毕业 论文\\papers\\main\\论文.docx', projects, true)?.id).toBe(
      'thesis'
    )
    expect(matchProjectForFile('D:\\EasyIdeaProjects\\毕业 论文\\子课题\\稿.docx', projects, true)?.id).toBe('nested')
    expect(matchProjectForFile('D:\\EasyIdeaProjects\\毕业\\x.docx', projects, true)?.id).toBe('other')
  })

  it('returns null outside every project and ignores projects without a folder', () => {
    expect(matchProjectForFile('C:\\Users\\张三\\Desktop\\a.docx', projects, true)).toBeNull()
    expect(matchProjectForFile('\\a.docx', projects, true)).toBeNull()
  })
})

describe('matchWritingItemForFile', () => {
  const items = [
    { id: 'main', filePath: 'D:/EasyIdeaProjects/毕业 论文/papers/main' },
    { id: 'cover', filePath: 'D:/EasyIdeaProjects/毕业 论文/papers/cover_letter_1' },
    { id: 'empty' }
  ]

  it('finds the writing item folder holding the file', () => {
    expect(matchWritingItemForFile('D:\\EasyIdeaProjects\\毕业 论文\\papers\\main\\论文.docx', items, true)?.id).toBe(
      'main'
    )
    expect(
      matchWritingItemForFile('D:\\EasyIdeaProjects\\毕业 论文\\papers\\cover_letter_1\\sub\\c.docx', items, true)?.id
    ).toBe('cover')
  })

  it('returns null for project files outside every writing item', () => {
    expect(matchWritingItemForFile('D:\\EasyIdeaProjects\\毕业 论文\\references\\r.docx', items, true)).toBeNull()
  })
})

describe('planDocxOpen', () => {
  const outside = 'C:\\Users\\张三\\Desktop\\周报 11月.docx'

  it('opens a file inside a project in that project', () => {
    expect(
      planDocxOpen({
        filePath: 'D:\\EasyIdeaProjects\\毕业 论文\\papers\\main\\论文.docx',
        tabs: [{ id: 'home', path: '/projects' }],
        projects,
        caseInsensitive: true
      })
    ).toEqual({ kind: 'project', projectId: 'thesis' })
  })

  it('opens a file outside every project in a new quick-open tab', () => {
    expect(planDocxOpen({ filePath: outside, tabs: [], projects, caseInsensitive: true })).toEqual({
      kind: 'quick',
      route: buildQuickDocxRoute(outside)
    })
  })

  it('focuses the quick-open tab already showing the file, whatever the path casing', () => {
    const segment = encodeQuickDocxPath(outside)
    const tabs = [
      { id: 'home', path: '/projects' },
      { id: getQuickDocxTabId(segment), path: `/quick-docx/${segment}` }
    ]
    const sameFileOtherCase = 'c:\\users\\张三\\desktop\\周报 11月.DOCX'
    expect(findQuickDocxTabForFile(tabs, sameFileOtherCase, true)?.id).toBe(getQuickDocxTabId(segment))
    expect(planDocxOpen({ filePath: sameFileOtherCase, tabs, projects, caseInsensitive: true })).toEqual({
      kind: 'focus-quick-tab',
      route: `/quick-docx/${segment}`
    })
  })

  it('keeps using an open quick-open tab even after a project was created around the file', () => {
    const inProject = 'D:\\EasyIdeaProjects\\毕业 论文\\loose.docx'
    const segment = encodeQuickDocxPath(inProject)
    const tabs = [{ id: getQuickDocxTabId(segment), path: `/quick-docx/${segment}` }]
    expect(planDocxOpen({ filePath: inProject, tabs, projects, caseInsensitive: true }).kind).toBe('focus-quick-tab')
  })
})

describe('resolveWritingFocusItemId', () => {
  const file = 'D:\\EasyIdeaProjects\\毕业 论文\\papers\\cover\\c.docx'

  it('switches freely while the writing page has nothing selected or open', () => {
    expect(resolveWritingFocusItemId('cover', file, { activeItemId: null, openFilePaths: [] }, true)).toBe('cover')
    expect(resolveWritingFocusItemId('', file, { activeItemId: null, openFilePaths: [] }, true)).toBe('')
    expect(resolveWritingFocusItemId('cover', file, { activeItemId: 'main', openFilePaths: [] }, true)).toBe('cover')
    expect(resolveWritingFocusItemId('', file, { activeItemId: 'main', openFilePaths: [] }, true)).toBe('main')
  })

  it('never switches items when the file is already open (no reload, unsaved edits kept)', () => {
    expect(
      resolveWritingFocusItemId(
        'cover',
        file,
        { activeItemId: 'main', openFilePaths: ['d:/easyideaprojects/毕业 论文/papers/cover/C.docx'] },
        true
      )
    ).toBe('main')
  })

  it('keeps the current item when other tabs are open, opening the file as one more tab', () => {
    expect(
      resolveWritingFocusItemId(
        'cover',
        file,
        { activeItemId: 'main', openFilePaths: ['D:\\EasyIdeaProjects\\毕业 论文\\papers\\main\\main.tex'] },
        true
      )
    ).toBe('main')
  })
})
