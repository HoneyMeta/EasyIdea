import { validateImportFolderName } from '@renderer/services/ProjectExportService'
import { DEFAULT_PROJECT_STATUS_DEFINITIONS } from '@renderer/services/ProjectWorkbenchService'
import type { Project } from '@renderer/types/easyidea'
import { describe, expect, it } from 'vitest'

import { filterAndSortProjects, PROJECT_STATUS_FILTER_ALL, PROJECT_STATUS_FILTER_NONE } from '../ProjectWorkbench'

function project(id: string, overrides: Partial<Project> = {}): Project {
  return {
    id,
    name: id,
    language: 'zh',
    dataPath: `D:/${id}`,
    gitInitialized: true,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    ...overrides
  }
}

describe('home workbench filtering and sorting', () => {
  // 输入顺序即「最近更新」顺序
  const projects = [
    project('a', { statusId: 'submitted' }),
    project('b'),
    project('c', {
      statusId: 'ideation',
      todos: [{ id: 't', text: 'x', done: false, createdAt: '', dueDate: '2026-11-01' }]
    }),
    project('d', {
      statusId: 'deleted-status',
      todos: [{ id: 't', text: 'x', done: false, createdAt: '', dueDate: '2026-10-30' }]
    })
  ]
  const ids = (list: Project[]) => list.map((item) => item.id)

  it('filters by status, treating unknown statuses as not set', () => {
    const defs = DEFAULT_PROJECT_STATUS_DEFINITIONS
    expect(ids(filterAndSortProjects(projects, defs, PROJECT_STATUS_FILTER_ALL, 'updated'))).toEqual([
      'a',
      'b',
      'c',
      'd'
    ])
    expect(ids(filterAndSortProjects(projects, defs, 'submitted', 'updated'))).toEqual(['a'])
    expect(ids(filterAndSortProjects(projects, defs, PROJECT_STATUS_FILTER_NONE, 'updated'))).toEqual(['b', 'd'])
  })

  it('sorts by status order and by nearest due date', () => {
    const defs = DEFAULT_PROJECT_STATUS_DEFINITIONS
    expect(ids(filterAndSortProjects(projects, defs, PROJECT_STATUS_FILTER_ALL, 'status'))).toEqual([
      'c',
      'a',
      'b',
      'd'
    ])
    expect(ids(filterAndSortProjects(projects, defs, PROJECT_STATUS_FILTER_ALL, 'due'))).toEqual(['d', 'c', 'a', 'b'])
  })
})

describe('import wizard custom folder names', () => {
  it('accepts normal and Chinese names', () => {
    expect(validateImportFolderName('课题A')).toBeNull()
    expect(validateImportFolderName('  Project 2 (rev) ')).toBeNull()
  })

  it('rejects empty, invalid, reserved, too long and duplicate names', () => {
    expect(validateImportFolderName('   ')).toBe('empty')
    expect(validateImportFolderName('a/b')).toBe('invalidChars')
    expect(validateImportFolderName('what?')).toBe('invalidChars')
    expect(validateImportFolderName('..')).toBe('reserved')
    expect(validateImportFolderName('.hidden')).toBe('reserved')
    expect(validateImportFolderName('CON')).toBe('reserved')
    expect(validateImportFolderName('x'.repeat(61))).toBe('tooLong')
    expect(validateImportFolderName('课题B', ['课题A'])).toBeNull()
    expect(validateImportFolderName('Data', ['data'])).toBe('duplicate')
  })
})
