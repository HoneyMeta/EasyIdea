/**
 * 课题工作台：状态 / 进度 / 待办
 * 状态定义全局共用（存 db.settings），每个课题在 Project 上记录 statusId / progress / todos / statusHistory。
 * 纯函数部分（apply* / normalize* / find*）不碰数据库，便于测试和在 MCP 工具里复用。
 */
import { db } from '@renderer/databases'
import type {
  Project,
  ProjectStatusChange,
  ProjectStatusDefinition,
  ProjectTodo,
  ProjectWorkbenchChangeSource
} from '@renderer/types/easyidea'
import { v4 as uuid } from 'uuid'

export const PROJECT_STATUS_DEFINITIONS_SETTING_KEY = 'project_status_definitions'
export const PROJECT_STATUS_HISTORY_LIMIT = 20
export const PROJECT_TODO_TEXT_MAX_LENGTH = 200

export const DEFAULT_PROJECT_STATUS_DEFINITIONS: ProjectStatusDefinition[] = [
  { id: 'ideation', color: '#8b5cf6', builtin: true },
  { id: 'experimenting', color: '#0ea5e9', builtin: true },
  { id: 'writing', color: '#2563eb', builtin: true },
  { id: 'ready_to_submit', color: '#d97706', builtin: true },
  { id: 'submitted', color: '#0d9488', builtin: true },
  { id: 'revision_1', color: '#ea580c', builtin: true },
  { id: 'revision_2', color: '#dc2626', builtin: true },
  { id: 'accepted', color: '#16a34a', builtin: true },
  { id: 'paused', color: '#94a3b8', builtin: true }
]

const BUILTIN_STATUS_FALLBACK_NAMES: Record<string, string> = {
  ideation: '构思中',
  experimenting: '实验中',
  writing: '写作中',
  ready_to_submit: '待投稿',
  submitted: '已投稿',
  revision_1: '一轮返修',
  revision_2: '二轮返修',
  accepted: '已接收',
  paused: '已搁置'
}

// 与 react-i18next 的 t(key, defaultValue) 兼容；内置状态总会传入中文兜底
type Translate = (key: string, defaultValue: string) => string

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function normalizeProjectStatusDefinitions(raw: unknown): ProjectStatusDefinition[] {
  if (!Array.isArray(raw)) {
    return DEFAULT_PROJECT_STATUS_DEFINITIONS.map((item) => ({ ...item }))
  }
  const seen = new Set<string>()
  const result: ProjectStatusDefinition[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const id = typeof record.id === 'string' ? record.id.trim() : ''
    if (!id || seen.has(id)) continue
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    const builtin = record.builtin === true && id in BUILTIN_STATUS_FALLBACK_NAMES
    if (!builtin && !name) continue
    seen.add(id)
    result.push({
      id,
      ...(name ? { name: name.slice(0, 20) } : {}),
      color: typeof record.color === 'string' && HEX_COLOR_RE.test(record.color) ? record.color : '#64748b',
      ...(builtin ? { builtin: true } : {})
    })
  }
  return result.length > 0 ? result : DEFAULT_PROJECT_STATUS_DEFINITIONS.map((item) => ({ ...item }))
}

export function getProjectStatusLabel(definition: ProjectStatusDefinition, t?: Translate): string {
  if (definition.name) return definition.name
  const fallback = BUILTIN_STATUS_FALLBACK_NAMES[definition.id] || definition.id
  return t ? t(`projects.workbench.status.builtin.${definition.id}`, fallback) : fallback
}

/** 按 id 或显示名（忽略大小写）查找状态，供 MCP 工具接受「已投稿」这类自然输入 */
export function findProjectStatus(
  definitions: ProjectStatusDefinition[],
  idOrName: string,
  t?: Translate
): ProjectStatusDefinition | undefined {
  const needle = idOrName.trim().toLowerCase()
  if (!needle) return undefined
  return (
    definitions.find((item) => item.id.toLowerCase() === needle) ||
    definitions.find((item) => getProjectStatusLabel(item, t).toLowerCase() === needle) ||
    definitions.find((item) => (BUILTIN_STATUS_FALLBACK_NAMES[item.id] || '').toLowerCase() === needle)
  )
}

export function resolveProjectStatus(
  project: Pick<Project, 'statusId'>,
  definitions: ProjectStatusDefinition[]
): ProjectStatusDefinition | undefined {
  return project.statusId ? definitions.find((item) => item.id === project.statusId) : undefined
}

export function clampProjectProgress(value: unknown): number | undefined {
  const numeric = typeof value === 'string' && value.trim() ? Number(value) : value
  if (typeof numeric !== 'number' || !Number.isFinite(numeric)) return undefined
  return Math.min(100, Math.max(0, Math.round(numeric)))
}

export function normalizeTodoDueDate(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim().slice(0, 10)
  if (!DATE_RE.test(trimmed)) return undefined
  return Number.isNaN(Date.parse(`${trimmed}T00:00:00`)) ? undefined : trimmed
}

function normalizeTodoText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, PROJECT_TODO_TEXT_MAX_LENGTH) : ''
}

/** 未完成在前；有截止日期的按日期升序，其余按创建时间 */
export function sortProjectTodos(todos: ProjectTodo[] = []): ProjectTodo[] {
  return [...todos].sort((left, right) => {
    if (left.done !== right.done) return left.done ? 1 : -1
    if (left.dueDate !== right.dueDate) {
      if (!left.dueDate) return 1
      if (!right.dueDate) return -1
      return left.dueDate.localeCompare(right.dueDate)
    }
    return left.createdAt.localeCompare(right.createdAt)
  })
}

export function getPendingProjectTodos(project: Pick<Project, 'todos'>): ProjectTodo[] {
  return sortProjectTodos(project.todos).filter((todo) => !todo.done)
}

export function getNextProjectDueDate(project: Pick<Project, 'todos'>): string | undefined {
  return getPendingProjectTodos(project).find((todo) => todo.dueDate)?.dueDate
}

export interface ProjectStatusUpdateInput {
  /** undefined 不改；null 清除状态 */
  statusId?: string | null
  /** undefined 不改；null 清除进度 */
  progress?: number | null
  note?: string
  source: ProjectWorkbenchChangeSource
}

export function applyProjectStatusUpdate(
  project: Pick<Project, 'statusId' | 'progress' | 'statusHistory'>,
  input: ProjectStatusUpdateInput,
  now = new Date().toISOString()
): Partial<Project> {
  const patch: Partial<Project> = {}
  const change: ProjectStatusChange = { at: now, source: input.source }
  let changed = false

  if (input.statusId !== undefined) {
    const nextStatusId = input.statusId || undefined
    if (nextStatusId !== project.statusId) {
      patch.statusId = nextStatusId
      change.statusId = nextStatusId
      changed = true
    }
  }
  if (input.progress !== undefined) {
    const nextProgress = input.progress === null ? undefined : clampProjectProgress(input.progress)
    if (nextProgress !== project.progress) {
      patch.progress = nextProgress
      change.progress = nextProgress
      changed = true
    }
  }
  const note = input.note?.trim().slice(0, 200)
  if (note) {
    change.note = note
    changed = true
  }
  if (changed) {
    patch.statusHistory = [change, ...(project.statusHistory || [])].slice(0, PROJECT_STATUS_HISTORY_LIMIT)
  }
  return patch
}

export interface ProjectTodoAddInput {
  text: string
  dueDate?: string
  source: ProjectWorkbenchChangeSource
}

export function applyProjectTodoAdd(
  project: Pick<Project, 'todos'>,
  input: ProjectTodoAddInput,
  now = new Date().toISOString()
): { patch: Partial<Project>; todo: ProjectTodo } {
  const text = normalizeTodoText(input.text)
  if (!text) {
    throw new Error('待办内容不能为空')
  }
  const dueDate = normalizeTodoDueDate(input.dueDate)
  const todo: ProjectTodo = {
    id: uuid(),
    text,
    done: false,
    createdAt: now,
    source: input.source,
    ...(dueDate ? { dueDate } : {})
  }
  return { patch: { todos: [...(project.todos || []), todo] }, todo }
}

export interface ProjectTodoUpdateInput {
  text?: string
  done?: boolean
  /** undefined 不改；null 或空串清除 */
  dueDate?: string | null
  source: ProjectWorkbenchChangeSource
}

export function applyProjectTodoUpdate(
  project: Pick<Project, 'todos'>,
  todoId: string,
  input: ProjectTodoUpdateInput,
  now = new Date().toISOString()
): { patch: Partial<Project>; todo: ProjectTodo } {
  const todos = project.todos || []
  const index = todos.findIndex((todo) => todo.id === todoId)
  if (index < 0) {
    throw new Error(`未找到待办：${todoId}`)
  }
  const next: ProjectTodo = { ...todos[index], source: input.source }
  if (input.text !== undefined) {
    const text = normalizeTodoText(input.text)
    if (!text) throw new Error('待办内容不能为空')
    next.text = text
  }
  if (input.done !== undefined && input.done !== next.done) {
    next.done = input.done
    if (input.done) next.doneAt = now
    else delete next.doneAt
  }
  if (input.dueDate !== undefined) {
    const dueDate = input.dueDate ? normalizeTodoDueDate(input.dueDate) : undefined
    if (input.dueDate && !dueDate) throw new Error('截止日期格式应为 YYYY-MM-DD')
    if (dueDate) next.dueDate = dueDate
    else delete next.dueDate
  }
  const nextTodos = [...todos]
  nextTodos[index] = next
  return { patch: { todos: nextTodos }, todo: next }
}

export function applyProjectTodoRemove(project: Pick<Project, 'todos'>, todoId: string): Partial<Project> {
  const todos = project.todos || []
  if (!todos.some((todo) => todo.id === todoId)) {
    throw new Error(`未找到待办：${todoId}`)
  }
  return { todos: todos.filter((todo) => todo.id !== todoId) }
}

async function mutateProject<T>(
  projectId: string,
  mutate: (project: Project) => { patch: Partial<Project>; result: T }
): Promise<{ project: Project; result: T }> {
  return db.transaction('rw', db.projects, async () => {
    const project = await db.projects.get(projectId)
    if (!project) {
      throw new Error(`未找到项目：${projectId}`)
    }
    const { patch, result } = mutate(project)
    if (Object.keys(patch).length === 0) {
      return { project, result }
    }
    // updatedAt 变化会触发 useProjectAutoSave 把状态写进项目目录的 db_backup.json
    const next = { ...project, ...patch, updatedAt: new Date().toISOString() }
    await db.projects.put(next)
    return { project: next, result }
  })
}

export const ProjectWorkbenchService = {
  async getStatusDefinitions(): Promise<ProjectStatusDefinition[]> {
    const record = await db.settings.get(PROJECT_STATUS_DEFINITIONS_SETTING_KEY)
    return normalizeProjectStatusDefinitions(record?.value)
  },

  async saveStatusDefinitions(definitions: ProjectStatusDefinition[]): Promise<ProjectStatusDefinition[]> {
    const normalized = normalizeProjectStatusDefinitions(definitions)
    await db.settings.put({ id: PROJECT_STATUS_DEFINITIONS_SETTING_KEY, value: normalized })
    return normalized
  },

  createCustomStatus(name: string, color: string): ProjectStatusDefinition {
    return { id: `custom_${uuid().slice(0, 8)}`, name: name.trim().slice(0, 20), color }
  },

  async updateStatus(projectId: string, input: ProjectStatusUpdateInput): Promise<Project> {
    const { project } = await mutateProject(projectId, (current) => ({
      patch: applyProjectStatusUpdate(current, input),
      result: undefined
    }))
    return project
  },

  async addTodo(projectId: string, input: ProjectTodoAddInput): Promise<{ project: Project; todo: ProjectTodo }> {
    const { project, result } = await mutateProject(projectId, (current) => {
      const { patch, todo } = applyProjectTodoAdd(current, input)
      return { patch, result: todo }
    })
    return { project, todo: result }
  },

  async updateTodo(
    projectId: string,
    todoId: string,
    input: ProjectTodoUpdateInput
  ): Promise<{ project: Project; todo: ProjectTodo }> {
    const { project, result } = await mutateProject(projectId, (current) => {
      const { patch, todo } = applyProjectTodoUpdate(current, todoId, input)
      return { patch, result: todo }
    })
    return { project, todo: result }
  },

  async removeTodo(projectId: string, todoId: string): Promise<Project> {
    const { project } = await mutateProject(projectId, (current) => ({
      patch: applyProjectTodoRemove(current, todoId),
      result: undefined
    }))
    return project
  }
}

export default ProjectWorkbenchService
