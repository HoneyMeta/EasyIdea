import type { Project } from '@renderer/types/easyidea'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type * as ProjectWorkbenchServiceModule from '../ProjectWorkbenchService'
import type * as WeeklyDigestServiceModule from '../WeeklyDigestService'

const store = vi.hoisted(() => ({ project: null as Project | null, saved: [] as Array<{ markdown: string }> }))

vi.mock('@renderer/i18n', () => ({
  default: { t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key }
}))

// 用内存里的项目代替数据库，其余纯函数保持真实实现
vi.mock('../ProjectWorkbenchService', async (importOriginal) => {
  const actual = await importOriginal<typeof ProjectWorkbenchServiceModule>()
  const save = (patch: Partial<Project>) => {
    store.project = { ...(store.project as Project), ...patch }
    return store.project
  }
  return {
    ...actual,
    ProjectWorkbenchService: {
      ...actual.ProjectWorkbenchService,
      getStatusDefinitions: async () => actual.normalizeProjectStatusDefinitions(undefined),
      updateStatus: async (_id: string, input: Parameters<typeof actual.applyProjectStatusUpdate>[1]) =>
        save(actual.applyProjectStatusUpdate(store.project as Project, input)),
      addTodo: async (_id: string, input: Parameters<typeof actual.applyProjectTodoAdd>[1]) => {
        const { patch, todo } = actual.applyProjectTodoAdd(store.project as Project, input)
        return { project: save(patch), todo }
      },
      updateTodo: async (_id: string, todoId: string, input: Parameters<typeof actual.applyProjectTodoUpdate>[2]) => {
        const { patch, todo } = actual.applyProjectTodoUpdate(store.project as Project, todoId, input)
        return { project: save(patch), todo }
      },
      removeTodo: async (_id: string, todoId: string) =>
        save(actual.applyProjectTodoRemove(store.project as Project, todoId))
    }
  }
})

// 本周进展：不读 git 和实验记录文件，只用项目本身的数据；保存只记下内容
vi.mock('../WeeklyDigestService', async (importOriginal) => {
  const actual = await importOriginal<typeof WeeklyDigestServiceModule>()
  const core = await import('../weeklyDigestCore')
  return {
    ...actual,
    collectWeeklyDigestForProject: async (params: Parameters<typeof actual.collectWeeklyDigestForProject>[0]) =>
      core.buildWeeklyDigestData({ ...params, commits: [], runs: [] }),
    saveWeeklyDigestMarkdown: async (params: { markdown: string; untilDate: string }) => {
      store.saved.push({ markdown: params.markdown })
      return {
        filePath: `D:/p1/reports/weekly/${params.untilDate}-本周进展.md`,
        relativePath: `reports/weekly/${params.untilDate}-本周进展.md`
      }
    }
  }
})

vi.mock('@renderer/databases', () => ({
  db: { projects: { toArray: async () => (store.project ? [store.project] : []) } }
}))

import { executeProjectWorkbenchTool, PROJECT_WORKBENCH_MCP_TOOLS } from '../ProjectWorkbenchMcpTools'

const resolveProject = vi.fn(async () => store.project as Project)

describe('project workbench MCP tools', () => {
  beforeEach(() => {
    resolveProject.mockClear()
    store.project = {
      id: 'p1',
      name: '水声分类',
      language: 'zh',
      dataPath: 'D:/p1',
      gitInitialized: true,
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z'
    }
  })

  it('declares the project_* tools', () => {
    expect(PROJECT_WORKBENCH_MCP_TOOLS.map((tool) => tool.name)).toEqual([
      'project_status_get',
      'project_status_set',
      'project_todo_add',
      'project_todo_update',
      'project_weekly_digest',
      'project_weekly_digest_save'
    ])
  })

  it('collects the weekly digest for one project or all projects', async () => {
    await executeProjectWorkbenchTool('project_status_set', { status: '已投稿', note: '投了 TSP' }, resolveProject)
    const single = (await executeProjectWorkbenchTool('project_weekly_digest', {}, resolveProject)) as {
      projectCount: number
      projects: Array<{ status: { changes: Array<{ to: string }> } }>
      factsMarkdown: string
      writingGuide: string[]
    }
    expect(single.projectCount).toBe(1)
    expect(single.projects[0].status.changes[0].to).toBe('已投稿')
    expect(single.factsMarkdown).toContain('状态备注：投了 TSP')
    expect(single.writingGuide.join('')).toContain('不得补充或估算数字')

    resolveProject.mockClear()
    const all = (await executeProjectWorkbenchTool('project_weekly_digest', { allProjects: true }, resolveProject)) as {
      projectCount: number
    }
    expect(all.projectCount).toBe(1)
    expect(resolveProject).not.toHaveBeenCalled()
  })

  it('saves the weekly digest markdown into the project', async () => {
    const result = await executeProjectWorkbenchTool(
      'project_weekly_digest_save',
      { markdown: '# 本周进展', until: '2026-11-10' },
      resolveProject
    )
    expect(result).toMatchObject({
      success: true,
      projectId: 'p1',
      relativePath: 'reports/weekly/2026-11-10-本周进展.md'
    })
    expect(store.saved.at(-1)?.markdown).toBe('# 本周进展')
  })

  it('ignores unrelated tools', async () => {
    expect(await executeProjectWorkbenchTool('project_list', {}, resolveProject)).toBeNull()
    expect(resolveProject).not.toHaveBeenCalled()
  })

  it('sets status by display name and records it as an AI change', async () => {
    const result = await executeProjectWorkbenchTool(
      'project_status_set',
      { status: '已投稿', progress: 90, note: '投了 TSP' },
      resolveProject
    )
    expect(result).toMatchObject({ success: true, status: { id: 'submitted', name: '已投稿' }, progress: 90 })
    expect(store.project?.statusHistory?.[0]).toMatchObject({ source: 'ai', statusId: 'submitted', note: '投了 TSP' })
  })

  it('refuses unknown statuses and lists the options', async () => {
    await expect(
      executeProjectWorkbenchTool('project_status_set', { status: '已发表' }, resolveProject)
    ).rejects.toThrow(/未知状态.*已投稿/)
    await expect(executeProjectWorkbenchTool('project_status_set', {}, resolveProject)).rejects.toThrow(
      'status 或 progress'
    )
  })

  it('adds several todos at once, completes and removes them', async () => {
    const added = (await executeProjectWorkbenchTool(
      'project_todo_add',
      { items: [{ text: '回复意见 1', dueDate: '2026-11-03' }, '回复意见 2'] },
      resolveProject
    )) as { added: Array<{ id: string; source: string }>; todos: unknown[] }
    expect(added.added).toHaveLength(2)
    expect(added.added.every((todo) => todo.source === 'ai')).toBe(true)

    const firstId = added.added[0].id
    const done = await executeProjectWorkbenchTool(
      'project_todo_update',
      { todoId: firstId, done: true },
      resolveProject
    )
    expect(done).toMatchObject({ todo: { id: firstId, done: true } })

    const removed = (await executeProjectWorkbenchTool(
      'project_todo_update',
      { todoId: firstId, remove: true },
      resolveProject
    )) as { todos: Array<{ id: string }> }
    expect(removed.todos.map((todo) => todo.id)).not.toContain(firstId)

    const snapshot = await executeProjectWorkbenchTool(
      'project_status_get',
      { projectName: '水声分类' },
      resolveProject
    )
    expect(snapshot).toMatchObject({ projectId: 'p1', status: null, todos: [{ text: '回复意见 2', done: false }] })
    expect(resolveProject).toHaveBeenLastCalledWith(undefined, '水声分类')
  })
})
