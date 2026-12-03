import type { Project } from '@renderer/types/easyidea'
import { describe, expect, it } from 'vitest'

import {
  applyProjectStatusUpdate,
  applyProjectTodoAdd,
  applyProjectTodoRemove,
  applyProjectTodoUpdate,
  clampProjectProgress,
  DEFAULT_PROJECT_STATUS_DEFINITIONS,
  findProjectStatus,
  getNextProjectDueDate,
  getPendingProjectTodos,
  normalizeProjectStatusDefinitions,
  normalizeTodoDueDate,
  PROJECT_STATUS_HISTORY_LIMIT
} from '../ProjectWorkbenchService'

const NOW = '2026-10-27T08:00:00.000Z'

function project(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p1',
    name: '水声分类',
    language: 'zh',
    dataPath: 'D:/p1',
    gitInitialized: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides
  }
}

describe('project status definitions', () => {
  it('falls back to the built-in list when nothing is stored', () => {
    expect(normalizeProjectStatusDefinitions(undefined).map((item) => item.id)).toEqual(
      DEFAULT_PROJECT_STATUS_DEFINITIONS.map((item) => item.id)
    )
    expect(normalizeProjectStatusDefinitions([])).toHaveLength(DEFAULT_PROJECT_STATUS_DEFINITIONS.length)
  })

  it('keeps custom statuses, drops unnamed or duplicate ones and repairs colors', () => {
    const result = normalizeProjectStatusDefinitions([
      { id: 'submitted', builtin: true, color: '#0d9488' },
      { id: 'custom_a', name: ' 等待导师意见 ', color: 'red' },
      { id: 'custom_a', name: '重复', color: '#111111' },
      { id: 'custom_b', color: '#222222' }
    ])
    expect(result).toEqual([
      { id: 'submitted', builtin: true, color: '#0d9488' },
      { id: 'custom_a', name: '等待导师意见', color: '#64748b' }
    ])
  })

  it('finds statuses by id or display name', () => {
    const definitions = normalizeProjectStatusDefinitions([
      ...DEFAULT_PROJECT_STATUS_DEFINITIONS,
      { id: 'custom_x', name: 'Major Revision', color: '#000000' }
    ])
    expect(findProjectStatus(definitions, 'submitted')?.id).toBe('submitted')
    expect(findProjectStatus(definitions, '已投稿')?.id).toBe('submitted')
    expect(findProjectStatus(definitions, 'major revision')?.id).toBe('custom_x')
    expect(findProjectStatus(definitions, '不存在')).toBeUndefined()
  })
})

describe('status and progress updates', () => {
  it('records a history entry only when something changes', () => {
    const patch = applyProjectStatusUpdate(
      project(),
      { statusId: 'submitted', progress: 87.6, note: '已提交 TSP', source: 'ai' },
      NOW
    )
    expect(patch).toMatchObject({ statusId: 'submitted', progress: 88 })
    expect(patch.statusHistory).toEqual([
      { at: NOW, source: 'ai', statusId: 'submitted', progress: 88, note: '已提交 TSP' }
    ])

    expect(
      applyProjectStatusUpdate(project({ statusId: 'submitted' }), { statusId: 'submitted', source: 'user' })
    ).toEqual({})
  })

  it('clears status/progress with null and caps the history', () => {
    const history = Array.from({ length: PROJECT_STATUS_HISTORY_LIMIT }, (_, index) => ({
      at: `2026-01-${String(index + 1).padStart(2, '0')}`,
      source: 'user' as const
    }))
    const patch = applyProjectStatusUpdate(
      project({ statusId: 'writing', progress: 40, statusHistory: history }),
      { statusId: null, progress: null, source: 'user' },
      NOW
    )
    expect(patch.statusId).toBeUndefined()
    expect('statusId' in patch).toBe(true)
    expect(patch.progress).toBeUndefined()
    expect(patch.statusHistory).toHaveLength(PROJECT_STATUS_HISTORY_LIMIT)
    expect(patch.statusHistory?.[0].at).toBe(NOW)
  })

  it('clamps progress values', () => {
    expect(clampProjectProgress(-5)).toBe(0)
    expect(clampProjectProgress(140)).toBe(100)
    expect(clampProjectProgress('35')).toBe(35)
    expect(clampProjectProgress('abc')).toBeUndefined()
  })
})

describe('todos', () => {
  it('adds, completes, re-dates and removes todos', () => {
    const added = applyProjectTodoAdd(
      project(),
      { text: '  回复审稿意见   第 3 条 ', dueDate: '2026-11-05', source: 'user' },
      NOW
    )
    expect(added.todo).toMatchObject({
      text: '回复审稿意见 第 3 条',
      done: false,
      dueDate: '2026-11-05',
      source: 'user'
    })

    const withTodo = project({ todos: added.patch.todos })
    const done = applyProjectTodoUpdate(withTodo, added.todo.id, { done: true, source: 'ai' }, NOW)
    expect(done.todo).toMatchObject({ done: true, doneAt: NOW, source: 'ai' })

    const undone = applyProjectTodoUpdate(project({ todos: done.patch.todos }), added.todo.id, {
      done: false,
      dueDate: null,
      source: 'user'
    })
    expect(undone.todo.done).toBe(false)
    expect(undone.todo.doneAt).toBeUndefined()
    expect(undone.todo.dueDate).toBeUndefined()

    expect(applyProjectTodoRemove(project({ todos: undone.patch.todos }), added.todo.id).todos).toEqual([])
  })

  it('rejects empty text, bad dates and unknown ids', () => {
    expect(() => applyProjectTodoAdd(project(), { text: '   ', source: 'user' })).toThrow('不能为空')
    const added = applyProjectTodoAdd(project(), { text: 'a', source: 'user' })
    const withTodo = project({ todos: added.patch.todos })
    expect(() => applyProjectTodoUpdate(withTodo, added.todo.id, { dueDate: '11/05', source: 'user' })).toThrow(
      'YYYY-MM-DD'
    )
    expect(() => applyProjectTodoUpdate(withTodo, 'missing', { done: true, source: 'user' })).toThrow('未找到待办')
    expect(normalizeTodoDueDate('2026-11-05T10:00')).toBe('2026-11-05')
    expect(normalizeTodoDueDate('not a date')).toBeUndefined()
  })

  it('orders pending todos by due date and finds the next deadline', () => {
    const todos = [
      { id: 'a', text: 'no date', done: false, createdAt: '2026-10-01' },
      { id: 'b', text: 'later', done: false, createdAt: '2026-10-02', dueDate: '2026-12-01' },
      { id: 'c', text: 'done', done: true, createdAt: '2026-10-03', dueDate: '2026-10-28' },
      { id: 'd', text: 'soon', done: false, createdAt: '2026-10-04', dueDate: '2026-11-01' }
    ]
    expect(getPendingProjectTodos(project({ todos })).map((todo) => todo.id)).toEqual(['d', 'b', 'a'])
    expect(getNextProjectDueDate(project({ todos }))).toBe('2026-11-01')
    expect(getNextProjectDueDate(project())).toBeUndefined()
  })
})
