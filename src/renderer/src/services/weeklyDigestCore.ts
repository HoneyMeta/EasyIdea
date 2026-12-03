/**
 * 周报 / 组会汇报（本周进展）的数据收集：只整理已记录的事实（存档提交、状态与进度变化、待办、实验记录），
 * 文字由模型在可见对话里写。这里全部是纯函数，便于测试。
 */
import type { ExperimentRun } from './experimentRunsCore'
import { formatRunCitation } from './experimentRunsCore'

export interface DigestRange {
  since: Date
  until: Date
  sinceDate: string
  untilDate: string
}

export interface DigestCommitInput {
  oid: string
  message: string
  /** unix 秒 */
  timestamp: number
  author?: string
  files?: string[]
}

export interface DigestProjectInput {
  id: string
  name: string
  statusId?: string
  progress?: number
  todos?: Array<{ id: string; text: string; done: boolean; dueDate?: string; createdAt: string; doneAt?: string }>
  statusHistory?: Array<{ at: string; source?: string; statusId?: string; progress?: number; note?: string }>
}

export interface WeeklyDigestProjectData {
  projectId: string
  projectName: string
  range: { since: string; until: string }
  status: {
    current: string | null
    changes: Array<{ at: string; from: string | null; to: string | null; note?: string; source?: string }>
  }
  progress: {
    start: number | null
    end: number | null
    changes: Array<{ at: string; from: number | null; to: number | null; note?: string }>
  }
  notes: Array<{ at: string; note: string }>
  commits: Array<{ shortOid: string; date: string; message: string; files: string[]; fileCount: number }>
  todos: {
    completed: Array<{ text: string; doneAt: string }>
    added: Array<{ text: string; createdAt: string; done: boolean; dueDate?: string }>
    overdue: Array<{ text: string; dueDate: string }>
    upcoming: Array<{ text: string; dueDate?: string }>
    openCount: number
  }
  runs: Array<{
    seq: number
    citeAs: string
    command: string
    startedAt: string
    exitCode: number | null
    metrics: Record<string, number>
  }>
  failedRunCount: number
  isEmpty: boolean
}

const DAY_MS = 24 * 60 * 60 * 1000
const NOISE_FILES = new Set(['.easyidea/db_backup.json', 'opencode.json', '.easyidea/runs.jsonl'])
const MAX_COMMIT_FILES = 8
const MAX_RUN_METRICS = 8

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** 本地日期 YYYY-MM-DD */
export function formatLocalDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function parseLocalDate(value: unknown): Date | null {
  const match = String(value || '')
    .trim()
    .match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (!match) return null
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * 统计区间：默认最近 7 天（含今天）。since/until 为 YYYY-MM-DD（本地时间），until 含当天整天。
 * since 晚于 until 时互换。
 */
export function resolveDigestRange(input?: {
  since?: unknown
  until?: unknown
  days?: unknown
  now?: Date
}): DigestRange {
  const now = input?.now ?? new Date()
  const days = Math.min(92, Math.max(1, Math.trunc(Number(input?.days) || 7)))
  const untilDay = parseLocalDate(input?.until) ?? new Date(now.getFullYear(), now.getMonth(), now.getDate())
  let sinceDay = parseLocalDate(input?.since) ?? new Date(untilDay.getTime() - (days - 1) * DAY_MS)
  let endDay = untilDay
  if (sinceDay.getTime() > endDay.getTime()) {
    ;[sinceDay, endDay] = [endDay, sinceDay]
  }
  const since = new Date(sinceDay.getFullYear(), sinceDay.getMonth(), sinceDay.getDate(), 0, 0, 0, 0)
  const until = new Date(endDay.getFullYear(), endDay.getMonth(), endDay.getDate(), 23, 59, 59, 999)
  return { since, until, sinceDate: formatLocalDate(since), untilDate: formatLocalDate(until) }
}

function inRange(iso: string | undefined, range: DigestRange): boolean {
  if (!iso) return false
  const time = Date.parse(iso)
  return Number.isFinite(time) && time >= range.since.getTime() && time <= range.until.getTime()
}

function hasOwn(record: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key)
}

/** 自动备份、初版提交这类不是研究工作的存档不计入 */
export function isNoiseCommit(commit: DigestCommitInput): boolean {
  if (commit.message.trim() === '初版提交') return true
  if (commit.files && commit.files.length > 0) {
    return commit.files.every((file) => NOISE_FILES.has(file.replace(/\\/g, '/')))
  }
  return false
}

export function buildWeeklyDigestData(input: {
  project: DigestProjectInput
  range: DigestRange
  statusLabel: (statusId: string) => string
  commits: DigestCommitInput[]
  runs: ExperimentRun[]
  now?: Date
}): WeeklyDigestProjectData {
  const { project, range } = input
  const today = formatLocalDate(input.now ?? range.until)
  const label = (statusId?: string) => (statusId ? input.statusLabel(statusId) : null)

  // statusHistory 最新在前；每条只记变了的字段，"从什么变来"要看更早一条带该字段的记录
  const history = [...(project.statusHistory || [])].sort((left, right) => Date.parse(right.at) - Date.parse(left.at))
  const statusChanges: WeeklyDigestProjectData['status']['changes'] = []
  const progressChanges: WeeklyDigestProjectData['progress']['changes'] = []
  const notes: WeeklyDigestProjectData['notes'] = []
  history.forEach((change, index) => {
    if (!inRange(change.at, range)) return
    const older = history.slice(index + 1)
    if (hasOwn(change, 'statusId')) {
      const previous = older.find((item) => hasOwn(item, 'statusId'))
      statusChanges.push({
        at: change.at,
        from: previous ? label(previous.statusId) : null,
        to: label(change.statusId),
        note: change.note,
        source: change.source
      })
    }
    if (hasOwn(change, 'progress')) {
      const previous = older.find((item) => hasOwn(item, 'progress'))
      progressChanges.push({
        at: change.at,
        from: typeof previous?.progress === 'number' ? previous.progress : null,
        to: typeof change.progress === 'number' ? change.progress : null,
        note: change.note
      })
    }
    if (change.note && !hasOwn(change, 'statusId') && !hasOwn(change, 'progress')) {
      notes.push({ at: change.at, note: change.note })
    }
  })
  statusChanges.reverse()
  progressChanges.reverse()
  notes.reverse()

  const progressEnd = typeof project.progress === 'number' ? project.progress : null
  const progressStart = progressChanges.length > 0 ? progressChanges[0].from : progressEnd

  const commits = input.commits
    .filter((commit) => {
      const time = commit.timestamp * 1000
      return time >= range.since.getTime() && time <= range.until.getTime() && !isNoiseCommit(commit)
    })
    .sort((left, right) => left.timestamp - right.timestamp)
    .map((commit) => {
      const files = (commit.files || [])
        .map((file) => file.replace(/\\/g, '/'))
        .filter((file) => !NOISE_FILES.has(file))
      return {
        shortOid: commit.oid.slice(0, 7),
        date: formatLocalDate(new Date(commit.timestamp * 1000)),
        message: commit.message.trim(),
        files: files.slice(0, MAX_COMMIT_FILES),
        fileCount: files.length
      }
    })

  const todos = project.todos || []
  const completed = todos
    .filter((todo) => todo.done && inRange(todo.doneAt, range))
    .map((todo) => ({ text: todo.text, doneAt: todo.doneAt as string }))
  const added = todos
    .filter((todo) => inRange(todo.createdAt, range))
    .map((todo) => ({ text: todo.text, createdAt: todo.createdAt, done: todo.done, dueDate: todo.dueDate }))
  const open = todos.filter((todo) => !todo.done)
  const overdue = open
    .filter((todo) => todo.dueDate && todo.dueDate < today)
    .map((todo) => ({ text: todo.text, dueDate: todo.dueDate as string }))
  const upcoming = open
    .filter((todo) => !todo.dueDate || todo.dueDate >= today)
    .sort((left, right) => (left.dueDate || '9999').localeCompare(right.dueDate || '9999'))
    .slice(0, 8)
    .map((todo) => ({ text: todo.text, dueDate: todo.dueDate }))

  const runs = input.runs
    .filter((run) => inRange(run.startedAt, range))
    .map((run) => ({
      seq: run.seq,
      citeAs: formatRunCitation(run),
      command: run.command.length > 160 ? `${run.command.slice(0, 160)}…` : run.command,
      startedAt: run.startedAt,
      exitCode: run.exitCode,
      metrics: Object.fromEntries(Object.entries(run.metrics || {}).slice(0, MAX_RUN_METRICS))
    }))

  const data: WeeklyDigestProjectData = {
    projectId: project.id,
    projectName: project.name,
    range: { since: range.sinceDate, until: range.untilDate },
    status: { current: label(project.statusId), changes: statusChanges },
    progress: { start: progressStart, end: progressEnd, changes: progressChanges },
    notes,
    commits,
    todos: { completed, added, overdue, upcoming, openCount: open.length },
    runs,
    failedRunCount: runs.filter((run) => typeof run.exitCode === 'number' && run.exitCode !== 0).length,
    isEmpty: false
  }
  data.isEmpty =
    commits.length === 0 &&
    statusChanges.length === 0 &&
    progressChanges.length === 0 &&
    notes.length === 0 &&
    completed.length === 0 &&
    added.length === 0 &&
    runs.length === 0
  return data
}

function formatMetricList(metrics: Record<string, number>): string {
  return Object.entries(metrics)
    .map(([key, value]) => `${key}=${value}`)
    .join(', ')
}

/** 把收集到的事实列成 Markdown 清单，作为模型写作的唯一依据（也可直接给用户看） */
export function renderWeeklyDigestFacts(projects: WeeklyDigestProjectData[]): string {
  const lines: string[] = []
  for (const data of projects) {
    lines.push(`## ${data.projectName}（${data.range.since} ~ ${data.range.until}）`)
    if (data.isEmpty) {
      lines.push('- 这段时间没有存档提交、状态变化、待办变化或实验记录。')
    }
    const statusLine = data.status.changes.length
      ? data.status.changes.map((change) => `${change.from ?? '未设置'} → ${change.to ?? '未设置'}`).join('；')
      : `未变化（当前：${data.status.current ?? '未设置'}）`
    lines.push(`- 状态：${statusLine}`)
    if (data.progress.start !== data.progress.end || data.progress.changes.length > 0) {
      lines.push(`- 进度：${data.progress.start ?? '未设置'}% → ${data.progress.end ?? '未设置'}%`)
    } else if (data.progress.end !== null) {
      lines.push(`- 进度：${data.progress.end}%（未变化）`)
    }
    for (const note of [...data.status.changes, ...data.progress.changes]
      .map((change) => change.note)
      .filter(Boolean)
      .concat(data.notes.map((item) => item.note))) {
      lines.push(`- 状态备注：${note}`)
    }
    if (data.commits.length > 0) {
      lines.push(`- 存档提交（${data.commits.length}）：`)
      for (const commit of data.commits) {
        const files = commit.files.length
          ? `（${commit.files.join(', ')}${commit.fileCount > commit.files.length ? ` 等 ${commit.fileCount} 个文件` : ''}）`
          : ''
        lines.push(`  - ${commit.date} ${commit.shortOid} ${commit.message}${files}`)
      }
    }
    if (data.todos.completed.length > 0) {
      lines.push(`- 完成的待办：${data.todos.completed.map((todo) => todo.text).join('；')}`)
    }
    if (data.todos.added.length > 0) {
      lines.push(`- 新增的待办：${data.todos.added.map((todo) => todo.text).join('；')}`)
    }
    if (data.todos.overdue.length > 0) {
      lines.push(
        `- 已逾期未完成：${data.todos.overdue.map((todo) => `${todo.text}（截止 ${todo.dueDate}）`).join('；')}`
      )
    }
    if (data.todos.upcoming.length > 0) {
      lines.push(
        `- 未完成待办：${data.todos.upcoming
          .map((todo) => (todo.dueDate ? `${todo.text}（截止 ${todo.dueDate}）` : todo.text))
          .join('；')}`
      )
    }
    if (data.runs.length > 0) {
      lines.push(`- 实验运行（${data.runs.length}，失败 ${data.failedRunCount}）：`)
      for (const run of data.runs) {
        const exit = run.exitCode === null ? '退出码未知' : `退出码 ${run.exitCode}`
        const metrics = Object.keys(run.metrics).length ? `；指标 ${formatMetricList(run.metrics)}` : ''
        lines.push(`  - ${run.citeAs}：${run.command}（${exit}${metrics}）`)
      }
    }
    lines.push('')
  }
  return lines.join('\n').trim()
}

/** 保存文件名：reports/weekly/2026-11-10-本周进展.md（多次保存加序号由调用方处理） */
export function buildWeeklyDigestFileName(untilDate: string, title?: string): string {
  const safeTitle = String(title || '本周进展')
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .trim()
    .slice(0, 40)
  return `${untilDate}-${safeTitle || '本周进展'}.md`
}
