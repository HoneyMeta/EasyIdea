/**
 * 课题工作台的 EasyIdea 领域 MCP 工具（project_* 组：科研Claw 与所有模块助手都可用）。
 * AI 只能从已有状态里选；所有改动以 source: 'ai' 记录，首页会标注「AI 更新」。
 */
import { db } from '@renderer/databases'
import i18n from '@renderer/i18n'
import type { Project, ProjectTodo } from '@renderer/types/easyidea'

import type { EasyIdeaDomainProjectToolDefinition } from './EasyIdeaGlobalMcpRegistryService'
import {
  findProjectStatus,
  getProjectStatusLabel,
  ProjectWorkbenchService,
  resolveProjectStatus,
  sortProjectTodos
} from './ProjectWorkbenchService'
import { resolveDigestRange, type WeeklyDigestProjectData } from './weeklyDigestCore'
import {
  buildWeeklyDigestToolPayload,
  collectWeeklyDigestForProject,
  saveWeeklyDigestMarkdown
} from './WeeklyDigestService'

const PROJECT_SELECTOR_PARAMETERS = {
  projectId: 'string - Optional project ID; defaults to the project of the current page/module',
  projectName: 'string - Optional exact project name when projectId is unknown'
}

export const PROJECT_WORKBENCH_MCP_TOOLS: EasyIdeaDomainProjectToolDefinition[] = [
  {
    name: 'project_status_get',
    description:
      "Read a project's research status, progress (0-100), todo list and the available status options shown on the EasyIdea home workbench.",
    parameters: { ...PROJECT_SELECTOR_PARAMETERS }
  },
  {
    name: 'project_status_set',
    description:
      'Update the research status and/or progress of a project on the home workbench (e.g. after submitting a paper or receiving reviews). The status must be one of availableStatuses from project_status_get (id or display name); new statuses cannot be created. Only change it when the user asked or the work clearly reached that stage.',
    parameters: {
      ...PROJECT_SELECTOR_PARAMETERS,
      status: 'string - Status id or display name, e.g. 已投稿 / submitted. Pass an empty string to clear the status',
      progress: 'number - Optional research progress 0-100',
      note: 'string - Optional short reason shown in the change history, e.g. 已提交到 IEEE TSP'
    }
  },
  {
    name: 'project_todo_add',
    description:
      'Add todo items to a project on the home workbench. Use either text (+ optional dueDate) for one item, or items for several at once. Keep each item short and actionable.',
    parameters: {
      ...PROJECT_SELECTOR_PARAMETERS,
      text: 'string - Todo text for a single item',
      dueDate: 'string - Optional due date YYYY-MM-DD for the single item',
      items: 'array - Optional list of todo objects, each {text, dueDate?}'
    }
  },
  {
    name: 'project_todo_update',
    description:
      'Update or remove one todo of a project: mark it done/undone, change its text or due date, or delete it. Get todo ids from project_status_get.',
    parameters: {
      ...PROJECT_SELECTOR_PARAMETERS,
      todoId: 'string - The todo id to update',
      done: 'boolean - Optional, mark the todo done (true) or not done (false)',
      text: 'string - Optional new text',
      dueDate: 'string - Optional new due date YYYY-MM-DD; empty string clears it',
      remove: 'boolean - Delete the todo instead of updating it'
    }
  },
  {
    name: 'project_weekly_digest',
    description:
      'Collect the recorded facts for a "本周进展" / weekly progress / group-meeting summary: archive commits (with changed files), status and progress changes, todos completed/added/overdue, and experiment runs with their metrics, for one project or all projects in a date range (default: last 7 days). Returns structured data, factsMarkdown and a writingGuide. Write the summary only from these facts; never add results, numbers or citations that are not in them.',
    parameters: {
      ...PROJECT_SELECTOR_PARAMETERS,
      allProjects: 'boolean - Optional, true to cover every project (e.g. a supervisor reviewing several projects)',
      since: 'string - Optional start date YYYY-MM-DD (inclusive)',
      until: 'string - Optional end date YYYY-MM-DD (inclusive), defaults to today',
      days: 'number - Optional number of days ending at until when since is not given, default 7'
    }
  },
  {
    name: 'project_weekly_digest_save',
    description:
      "Save a finished weekly progress Markdown into the project's reports/weekly/ folder (archived with the project). Only call when the user wants it saved; the file name is <until-date>-<title>.md and existing files are never overwritten.",
    parameters: {
      ...PROJECT_SELECTOR_PARAMETERS,
      markdown: 'string - The full Markdown to save',
      until: 'string - Optional end date YYYY-MM-DD of the summarized range, used in the file name',
      title: 'string - Optional short title for the file name, default 本周进展'
    }
  }
]

export const PROJECT_WORKBENCH_MCP_TOOL_NAMES = new Set(PROJECT_WORKBENCH_MCP_TOOLS.map((tool) => tool.name))

type ResolveProject = (projectId?: string, projectName?: string) => Promise<Project>

const translate = (key: string, defaultValue?: string) => i18n.t(key, { defaultValue }) as string

function readString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function serializeTodo(todo: ProjectTodo) {
  return {
    id: todo.id,
    text: todo.text,
    done: todo.done,
    dueDate: todo.dueDate || null,
    source: todo.source || 'user'
  }
}

async function buildProjectWorkbenchSnapshot(project: Project) {
  const definitions = await ProjectWorkbenchService.getStatusDefinitions()
  const status = resolveProjectStatus(project, definitions)
  return {
    projectId: project.id,
    projectName: project.name,
    status: status ? { id: status.id, name: getProjectStatusLabel(status, translate) } : null,
    progress: typeof project.progress === 'number' ? project.progress : null,
    todos: sortProjectTodos(project.todos).map(serializeTodo),
    availableStatuses: definitions.map((item) => ({ id: item.id, name: getProjectStatusLabel(item, translate) })),
    recentChanges: (project.statusHistory || []).slice(0, 3)
  }
}

/** 返回 null 表示不是本模块的工具 */
export async function executeProjectWorkbenchTool(
  toolName: string,
  args: Record<string, unknown>,
  resolveProject: ResolveProject
): Promise<Record<string, unknown> | null> {
  if (!PROJECT_WORKBENCH_MCP_TOOL_NAMES.has(toolName)) {
    return null
  }

  const statusLabelFor = async () => {
    const definitions = await ProjectWorkbenchService.getStatusDefinitions()
    return (statusId: string) => {
      const definition = definitions.find((item) => item.id === statusId)
      return definition ? getProjectStatusLabel(definition, translate) : statusId
    }
  }

  // 全部课题的本周进展不绑定单个项目
  if (toolName === 'project_weekly_digest' && args.allProjects === true) {
    const range = resolveDigestRange({ since: args.since, until: args.until, days: args.days })
    const statusLabel = await statusLabelFor()
    const projects = (await db.projects.toArray()).sort((left, right) => left.name.localeCompare(right.name))
    const data: WeeklyDigestProjectData[] = []
    for (const item of projects) {
      data.push(await collectWeeklyDigestForProject({ project: item, range, statusLabel }))
    }
    return buildWeeklyDigestToolPayload(range, data)
  }

  const project = await resolveProject(readString(args.projectId), readString(args.projectName))

  switch (toolName) {
    case 'project_status_get':
      return buildProjectWorkbenchSnapshot(project)

    case 'project_status_set': {
      const rawStatus = readString(args.status)
      let statusId: string | null | undefined
      if (rawStatus !== undefined) {
        if (!rawStatus.trim()) {
          statusId = null
        } else {
          const definitions = await ProjectWorkbenchService.getStatusDefinitions()
          const matched = findProjectStatus(definitions, rawStatus, translate)
          if (!matched) {
            const names = definitions.map((item) => getProjectStatusLabel(item, translate)).join('、')
            throw new Error(`未知状态「${rawStatus}」，可选：${names}`)
          }
          statusId = matched.id
        }
      }
      const progress = args.progress === undefined || args.progress === null ? undefined : Number(args.progress)
      if (progress !== undefined && !Number.isFinite(progress)) {
        throw new Error('progress 应为 0-100 的数字')
      }
      if (statusId === undefined && progress === undefined) {
        throw new Error('请至少提供 status 或 progress')
      }
      const updated = await ProjectWorkbenchService.updateStatus(project.id, {
        statusId,
        progress,
        note: readString(args.note),
        source: 'ai'
      })
      return { success: true, ...(await buildProjectWorkbenchSnapshot(updated)) }
    }

    case 'project_todo_add': {
      const entries: Array<{ text: string; dueDate?: string }> = []
      const singleText = readString(args.text)
      if (singleText?.trim()) {
        entries.push({ text: singleText, dueDate: readString(args.dueDate) })
      }
      if (Array.isArray(args.items)) {
        for (const item of args.items) {
          if (typeof item === 'string' && item.trim()) {
            entries.push({ text: item })
          } else if (item && typeof item === 'object' && typeof (item as { text?: unknown }).text === 'string') {
            const record = item as { text: string; dueDate?: unknown }
            entries.push({ text: record.text, dueDate: readString(record.dueDate) })
          }
        }
      }
      if (entries.length === 0) {
        throw new Error('请提供 text 或 items')
      }
      const added: ProjectTodo[] = []
      let latest = project
      for (const entry of entries.slice(0, 20)) {
        const result = await ProjectWorkbenchService.addTodo(project.id, { ...entry, source: 'ai' })
        added.push(result.todo)
        latest = result.project
      }
      return {
        success: true,
        added: added.map(serializeTodo),
        ...(await buildProjectWorkbenchSnapshot(latest))
      }
    }

    case 'project_todo_update': {
      const todoId = readString(args.todoId)?.trim()
      if (!todoId) {
        throw new Error('todoId is required')
      }
      if (args.remove === true) {
        const updated = await ProjectWorkbenchService.removeTodo(project.id, todoId)
        return { success: true, removed: todoId, ...(await buildProjectWorkbenchSnapshot(updated)) }
      }
      const dueDate = readString(args.dueDate)
      const { project: updated, todo } = await ProjectWorkbenchService.updateTodo(project.id, todoId, {
        done: typeof args.done === 'boolean' ? args.done : undefined,
        text: readString(args.text),
        dueDate: dueDate === undefined ? undefined : dueDate || null,
        source: 'ai'
      })
      return { success: true, todo: serializeTodo(todo), ...(await buildProjectWorkbenchSnapshot(updated)) }
    }

    case 'project_weekly_digest': {
      const range = resolveDigestRange({ since: args.since, until: args.until, days: args.days })
      const data = await collectWeeklyDigestForProject({ project, range, statusLabel: await statusLabelFor() })
      return buildWeeklyDigestToolPayload(range, [data])
    }

    case 'project_weekly_digest_save': {
      const markdown = readString(args.markdown) || ''
      const range = resolveDigestRange({ until: args.until })
      const saved = await saveWeeklyDigestMarkdown({
        project,
        markdown,
        untilDate: range.untilDate,
        title: readString(args.title)
      })
      return { success: true, projectId: project.id, projectName: project.name, ...saved }
    }

    default:
      return null
  }
}
